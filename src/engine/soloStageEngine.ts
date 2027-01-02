import {
  DEFAULT_SOLO_PARAMS_BY_ID,
  SOLO_INSTRUMENT_MAP,
  type SoloInstrumentId,
  type SoloLiveTelemetry,
  type SoloStageParams,
} from '../types/soloStage';

export type SoloSoundMode = 'builtin' | 'library';

export interface LoadedSoloBuffer {
  buffer: AudioBuffer;
  rootKey: number;
  loopStart?: number;
  loopEnd?: number;
  loopEnabled?: boolean;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createHallImpulse(ctx: AudioContext, durationSec = 2.6, decay = 2.4): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay) * (i < 900 ? i / 900 : 1);
      const white = (Math.random() * 2 - 1) * env;
      lp = lp * 0.62 + white * 0.38;
      data[i] = lp * 0.72;
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function makeDriveCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.max(0.5, amount * 28);
  const samples = 512;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

/**
 * Expressive SWAM-style solo synthesizer & exclusive library sample engine.
 * - Exclusive Sound Mode: When `soundMode === 'library'`, the built-in synth/oscillators are
 *   100% muted and bypassed so ONLY the selected library sound plays.
 * - Hard Note-Off: Tracks every active source/gain node and immediately executes `stop(0)` +
 *   `disconnect()` when switching sounds, instruments, or modes so voices NEVER overlap or stick.
 */
export class SoloStageAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private driveNode: WaveShaperNode | null = null;
  private bodyFilters: BiquadFilterNode[] = [];
  private toneFilter: BiquadFilterNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Track ALL active scheduled sources & gain nodes for instant Hard Note-Off
  private activeSources = new Set<AudioScheduledSourceNode>();
  private activeGains = new Set<GainNode>();

  // Active voice pointers
  private voiceActive = false;
  private currentMidi: number | null = null;
  private heldNotes: number[] = [];
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private osc3: OscillatorNode | null = null;
  private osc2Gain: GainNode | null = null;
  private osc3Gain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private noiseSrc: AudioBufferSourceNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private vibratoLfo: OscillatorNode | null = null;
  private vibratoGain: GainNode | null = null;
  private tremoloLfo: OscillatorNode | null = null;
  private tremoloGain: GainNode | null = null;
  private sampleSrc: AudioBufferSourceNode | null = null;
  private sampleGain: GainNode | null = null;

  // Active instrument state
  private instrumentId: SoloInstrumentId = 'violin';
  private soundMode: SoloSoundMode = 'builtin';
  private params: SoloStageParams = { ...DEFAULT_SOLO_PARAMS_BY_ID.violin };
  private joyX = 0; // -1..1 pitch bend
  private joyY = 0; // -1..1 expression (+) / vibrato bloom (-)
  private extPitchBend = 0; // -1..1 from hardware wheel
  private tashreeqCents: number[] = new Array(12).fill(0);
  private customBuffers = new Map<SoloInstrumentId, LoadedSoloBuffer>();
  private lastVelocity = 0.85;
  private bowPhase = 0;
  private rafId: number | null = null;
  private lastTick = 0;
  private onTelemetry: ((t: SoloLiveTelemetry) => void) | null = null;

  constructor(private getSharedAudioContext: () => AudioContext) {}

  public setTelemetryListener(cb: ((t: SoloLiveTelemetry) => void) | null) {
    this.onTelemetry = cb;
    if (cb && this.rafId === null) {
      this.startTelemetryLoop();
    } else if (!cb && this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private ensureGraph(): AudioContext {
    const ctx = this.getSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (this.ctx === ctx && this.masterGain) {
      return ctx;
    }

    this.ctx = ctx;
    this.noiseBuffer = createNoiseBuffer(ctx, 2.5);

    const drive = ctx.createWaveShaper();
    drive.curve = makeDriveCurve(0.14);
    drive.oversample = '2x';
    this.driveNode = drive;

    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3200;
    tone.Q.value = 2.0;
    this.toneFilter = tone;

    // 4-band resonant acoustic body formant bank
    this.bodyFilters = Array.from({ length: 4 }, () => {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = 1000;
      f.Q.value = 2.0;
      f.gain.value = 0;
      return f;
    });

    const dry = ctx.createGain();
    dry.gain.value = 0.78;
    this.dryGain = dry;

    const wet = ctx.createGain();
    wet.gain.value = 0.42;
    this.wetGain = wet;

    const reverb = ctx.createConvolver();
    reverb.buffer = createHallImpulse(ctx, 2.6, 2.3);
    this.reverbNode = reverb;

    const master = ctx.createGain();
    master.gain.value = 0.72;
    this.masterGain = master;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 18;
    comp.ratio.value = 4.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.14;
    this.compressor = comp;

    // Chain: sources -> drive -> tone -> formants[0..3] -> dry/wet -> master -> comp -> dest
    drive.connect(tone);
    let node: AudioNode = tone;
    for (const bf of this.bodyFilters) {
      node.connect(bf);
      node = bf;
    }
    node.connect(dry);
    node.connect(reverb);
    reverb.connect(wet);
    dry.connect(master);
    wet.connect(master);
    master.connect(comp);
    comp.connect(ctx.destination);

    this.applyInstrumentAcoustics();
    return ctx;
  }

  private trackSource<T extends AudioScheduledSourceNode>(src: T): T {
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    };
    return src;
  }

  private trackGain(gain: GainNode): GainNode {
    this.activeGains.add(gain);
    return gain;
  }

  /**
   * Instant clean Hard Note-Off: immediately executes `stop(0)` and `disconnect()`
   * on EVERY playing audio source and zeros every tracked gain node so two sounds
   * can NEVER layer, overlap, or stick.
   */
  public hardKillAllVoices() {
    const now = this.ctx ? this.ctx.currentTime : 0;

    this.activeGains.forEach((g) => {
      try {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(0, now);
        g.disconnect();
      } catch {
        // ignore
      }
    });
    this.activeGains.clear();

    this.activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop(0);
      } catch {
        // ignore if not started or already stopped
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    });
    this.activeSources.clear();

    this.heldNotes = [];
    this.currentMidi = null;
    this.osc1 = null;
    this.osc2 = null;
    this.osc3 = null;
    this.osc2Gain = null;
    this.osc3Gain = null;
    this.voiceGain = null;
    this.vibratoLfo = null;
    this.vibratoGain = null;
    this.tremoloLfo = null;
    this.tremoloGain = null;
    this.noiseSrc = null;
    this.noiseFilter = null;
    this.noiseGain = null;
    this.sampleSrc = null;
    this.sampleGain = null;
    this.voiceActive = false;
  }

  public setSoundMode(mode: SoloSoundMode) {
    if (this.soundMode === mode) return;
    this.hardKillAllVoices();
    this.soundMode = mode;
    if (this.ctx) {
      this.applyInstrumentAcoustics();
    }
  }

  public getSoundMode(): SoloSoundMode {
    return this.soundMode;
  }

  public setInstrument(id: SoloInstrumentId, params: SoloStageParams, mode?: SoloSoundMode) {
    const changed = this.instrumentId !== id;
    const modeChanged = mode !== undefined && mode !== this.soundMode;
    if (changed || modeChanged) {
      this.hardKillAllVoices();
    }
    this.instrumentId = id;
    if (mode !== undefined) {
      this.soundMode = mode;
    }
    this.params = { ...params };
    if (this.ctx) {
      this.applyInstrumentAcoustics();
      this.applyLiveModulation();
    }
  }

  public setParams(params: SoloStageParams) {
    this.params = { ...params };
    if (this.ctx) {
      this.applyLiveModulation();
    }
  }

  public setJoystick(x: number, y: number) {
    this.joyX = Math.max(-1, Math.min(1, x));
    this.joyY = Math.max(-1, Math.min(1, y));
    if (this.ctx) {
      this.applyLiveModulation();
    }
  }

  public setExternalPitchBend(norm: number) {
    this.extPitchBend = Math.max(-1, Math.min(1, norm));
    if (this.ctx) {
      this.applyLiveModulation();
    }
  }

  public setTashreeqCents(cents: number[]) {
    this.tashreeqCents = cents.length === 12 ? [...cents] : new Array(12).fill(0);
    if (this.ctx && this.voiceActive && this.currentMidi !== null) {
      this.retuneActiveVoice(this.currentMidi, false);
    }
  }

  public setCustomSample(id: SoloInstrumentId, loaded: LoadedSoloBuffer | null) {
    // Hard kill active voices whenever replacing/clearing the sample on the active instrument
    if (id === this.instrumentId) {
      this.hardKillAllVoices();
    }
    if (loaded) {
      this.customBuffers.set(id, loaded);
    } else {
      this.customBuffers.delete(id);
    }
  }

  public hasCustomSample(id: SoloInstrumentId): boolean {
    return this.customBuffers.has(id);
  }

  private getMidiFrequency(midi: number): number {
    const def = SOLO_INSTRUMENT_MAP[this.instrumentId];
    const pc = ((midi % 12) + 12) % 12;
    const microCents = this.tashreeqCents[pc] || 0;
    const bendSemis = Math.max(-1, Math.min(1, this.joyX + this.extPitchBend)) * 2.0;
    const shifted = midi + def.physics.octaveShift * 12 + microCents / 100 + bendSemis;
    return midiToHz(shifted);
  }

  private applyInstrumentAcoustics() {
    const ctx = this.ctx;
    if (!ctx || !this.driveNode || !this.toneFilter) return;
    const p = SOLO_INSTRUMENT_MAP[this.instrumentId].physics;
    const now = ctx.currentTime;

    if (this.soundMode === 'library') {
      // Keep library samples pure & transparent with minimal coloration (zero synth buzz!)
      this.driveNode.curve = makeDriveCurve(0.02);
      this.bodyFilters.forEach((bf) => {
        bf.gain.setTargetAtTime(0, now, 0.015);
      });
    } else {
      this.driveNode.curve = makeDriveCurve(p.driveAmount + Math.max(0, this.joyY) * 0.25);
      this.bodyFilters.forEach((bf, idx) => {
        const spec = p.formants[idx];
        if (spec) {
          bf.frequency.setTargetAtTime(spec.freq, now, 0.02);
          bf.Q.setTargetAtTime(spec.q, now, 0.02);
          bf.gain.setTargetAtTime(spec.gainDb, now, 0.02);
        } else {
          bf.gain.setTargetAtTime(0, now, 0.02);
        }
      });
    }

    this.applyLiveModulation();
  }

  private applyLiveModulation() {
    const ctx = this.ctx;
    if (!ctx || !this.toneFilter || !this.dryGain || !this.wetGain || !this.driveNode) return;
    const p = SOLO_INSTRUMENT_MAP[this.instrumentId].physics;
    const now = ctx.currentTime;

    // Expression combines slider + Joystick Y-up swell
    const expr = Math.max(0.08, Math.min(1.25, this.params.expression + Math.max(0, this.joyY) * 0.35));
    // Vibrato combines slider + Joystick Y-down bloom
    const vib = Math.max(0, Math.min(1.4, this.params.vibrato + Math.max(0, -this.joyY) * 0.72));

    if (this.soundMode === 'library') {
      // Clean wide filter sweep for imported library samples (never muffles bright Korg/SF2 samples!)
      const cutoff = 1800 + 18200 * Math.min(1, expr * 0.95);
      this.toneFilter.frequency.setTargetAtTime(cutoff, now, 0.02);
      this.toneFilter.Q.setTargetAtTime(0.7, now, 0.02);
    } else {
      const cutoff = p.filterBaseHz + (p.filterMaxHz - p.filterBaseHz) * Math.min(1, expr * 0.92);
      this.toneFilter.frequency.setTargetAtTime(cutoff, now, 0.02);
      this.toneFilter.Q.setTargetAtTime(p.filterQ + Math.max(0, this.joyY) * 0.8, now, 0.02);
      if (this.instrumentId === 'saxophone' || this.instrumentId === 'mijwiz') {
        this.driveNode.curve = makeDriveCurve(p.driveAmount + Math.max(0, this.joyY) * 0.42);
      }
    }

    // Concert reverb wet/dry mix
    const rev = Math.max(0, Math.min(1, this.params.reverb));
    this.wetGain.gain.setTargetAtTime(rev * 0.82, now, 0.025);
    this.dryGain.gain.setTargetAtTime(0.9 - rev * 0.25, now, 0.025);

    if (this.vibratoLfo && this.vibratoGain) {
      this.vibratoLfo.frequency.setTargetAtTime(p.vibratoRateHz + vib * 1.1, now, 0.03);
      this.vibratoGain.gain.setTargetAtTime(vib * p.vibratoDepthCents, now, 0.025);
    }

    if (this.tremoloGain && p.isPlucked && this.soundMode === 'builtin') {
      const rashAmt = Math.max(0, this.joyY) * 0.42;
      this.tremoloGain.gain.setTargetAtTime(rashAmt, now, 0.02);
    } else if (this.tremoloGain) {
      this.tremoloGain.gain.setTargetAtTime(0, now, 0.02);
    }

    if (this.noiseGain && this.soundMode === 'builtin') {
      const targetNoise = this.voiceActive ? p.noiseLevel * (0.45 + expr * 0.75) : 0;
      this.noiseGain.gain.setTargetAtTime(targetNoise, now, 0.02);
    }

    if (this.voiceActive && this.currentMidi !== null) {
      this.retuneActiveVoice(this.currentMidi, false);
      if (this.soundMode === 'builtin' && this.voiceGain && !p.isPlucked) {
        this.voiceGain.gain.setTargetAtTime(0.55 * this.lastVelocity * Math.min(1.15, expr), now, 0.028);
      }
      if (this.soundMode === 'library' && this.sampleGain) {
        this.sampleGain.gain.setTargetAtTime(0.92 * this.lastVelocity * Math.min(1.2, expr), now, 0.025);
      }
    }
  }

  private retuneActiveVoice(midi: number, useGlide: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const def = SOLO_INSTRUMENT_MAP[this.instrumentId];
    const p = def.physics;
    const now = ctx.currentTime;
    const glideTime = useGlide ? 0.004 + this.params.glide * 0.24 : 0.014;

    if (this.soundMode === 'library') {
      if (this.sampleSrc) {
        const custom = this.customBuffers.get(this.instrumentId);
        if (custom) {
          const pc = ((midi % 12) + 12) % 12;
          const micro = this.tashreeqCents[pc] || 0;
          const bend = Math.max(-1, Math.min(1, this.joyX + this.extPitchBend)) * 2.0;
          const rate = Math.pow(2, (midi - custom.rootKey + micro / 100 + bend) / 12);
          this.sampleSrc.playbackRate.setTargetAtTime(rate, now, glideTime);
        }
      }
      return;
    }

    const freq = this.getMidiFrequency(midi);
    if (this.osc1) {
      this.osc1.frequency.setTargetAtTime(freq, now, glideTime);
    }
    if (this.osc2) {
      this.osc2.frequency.setTargetAtTime(freq * p.subOscRatio, now, glideTime);
    }
    if (this.osc3) {
      this.osc3.frequency.setTargetAtTime(freq * p.thirdOscRatio, now, glideTime);
    }
    if (this.noiseFilter && p.noiseTrackPitch) {
      this.noiseFilter.frequency.setTargetAtTime(Math.min(7200, Math.max(500, freq * 2.4)), now, glideTime);
    }
  }

  public noteOn(midi: number, velocity = 108) {
    const ctx = this.ensureGraph();
    if (!this.driveNode || !this.noiseBuffer) return;

    const vel = Math.max(0.2, Math.min(1, velocity / 127));
    this.lastVelocity = vel;
    const isLegato = this.voiceActive && this.heldNotes.length > 0;

    if (!this.heldNotes.includes(midi)) {
      this.heldNotes.push(midi);
    }
    this.currentMidi = midi;

    const def = SOLO_INSTRUMENT_MAP[this.instrumentId];
    const p = def.physics;

    /* ========== EXCLUSIVE MODE 1: LIBRARY SAMPLE ONLY (ZERO built-in synth!) ========== */
    if (this.soundMode === 'library') {
      const custom = this.customBuffers.get(this.instrumentId);
      if (!custom) {
        // Stay completely silent — NEVER fall back to built-in synth while in library mode!
        this.hardKillAllVoices();
        return;
      }

      if (isLegato && this.sampleSrc && !p.isPlucked) {
        this.retuneActiveVoice(midi, true);
        if (this.sampleGain) {
          const expr = Math.max(0.1, this.params.expression + Math.max(0, this.joyY) * 0.3);
          this.sampleGain.gain.setTargetAtTime(0.92 * vel * expr, ctx.currentTime, 0.02);
        }
        return;
      }

      // Hard-kill any previous voice before starting new sample so ZERO voices overlap
      const keptHeld = [...this.heldNotes];
      this.hardKillAllVoices();
      this.heldNotes = keptHeld;
      this.currentMidi = midi;

      const src = this.trackSource(ctx.createBufferSource());
      src.buffer = custom.buffer;
      if (custom.loopEnabled && custom.loopEnd !== undefined && custom.loopEnd > (custom.loopStart ?? 0)) {
        src.loop = true;
        src.loopStart = custom.loopStart ?? 0;
        src.loopEnd = Math.min(custom.buffer.duration, custom.loopEnd);
      } else if (!p.isPlucked && custom.buffer.duration > 0.25) {
        // Smooth sustain loop across body if user didn't supply explicit loop markers
        src.loop = true;
        src.loopStart = Math.min(0.08, custom.buffer.duration * 0.15);
        src.loopEnd = Math.max(src.loopStart + 0.08, custom.buffer.duration - Math.min(0.08, custom.buffer.duration * 0.15));
      }

      const sGain = this.trackGain(ctx.createGain());
      const now = ctx.currentTime;
      const expr = Math.max(0.1, this.params.expression + Math.max(0, this.joyY) * 0.3);
      sGain.gain.setValueAtTime(0.0005, now);
      sGain.gain.linearRampToValueAtTime(0.92 * vel * expr, now + Math.min(0.04, p.attackSec));

      // Expressive vibrato LFO -> detune
      const vibLfo = this.trackSource(ctx.createOscillator());
      vibLfo.type = 'sine';
      vibLfo.frequency.value = p.vibratoRateHz;
      const vibGain = this.trackGain(ctx.createGain());
      vibGain.gain.value = (this.params.vibrato + Math.max(0, -this.joyY) * 0.7) * p.vibratoDepthCents;
      vibLfo.connect(vibGain);
      vibGain.connect(src.detune);
      vibLfo.start(now);

      src.connect(sGain);
      sGain.connect(this.driveNode);

      const pc = ((midi % 12) + 12) % 12;
      const micro = this.tashreeqCents[pc] || 0;
      const bend = Math.max(-1, Math.min(1, this.joyX + this.extPitchBend)) * 2.0;
      src.playbackRate.value = Math.pow(2, (midi - custom.rootKey + micro / 100 + bend) / 12);
      src.start(now);

      this.sampleSrc = src;
      this.sampleGain = sGain;
      this.vibratoLfo = vibLfo;
      this.vibratoGain = vibGain;
      this.voiceActive = true;
      return;
    }

    /* ========== EXCLUSIVE MODE 2: BUILT-IN SYNTH ONLY (ZERO library samples!) ========== */
    if (isLegato && this.osc1 && !p.isPlucked) {
      this.retuneActiveVoice(midi, true);
      if (this.voiceGain) {
        const expr = Math.max(0.1, this.params.expression + Math.max(0, this.joyY) * 0.3);
        this.voiceGain.gain.setTargetAtTime(0.55 * vel * expr, ctx.currentTime, 0.02);
      }
      return;
    }

    const keptHeld = [...this.heldNotes];
    this.hardKillAllVoices();
    this.heldNotes = keptHeld;
    this.currentMidi = midi;

    const now = ctx.currentTime;
    const baseFreq = this.getMidiFrequency(midi);
    const expr = Math.max(0.1, this.params.expression + Math.max(0, this.joyY) * 0.32);

    const vGain = this.trackGain(ctx.createGain());
    vGain.gain.setValueAtTime(0.0005, now);
    if (p.isPlucked) {
      vGain.gain.linearRampToValueAtTime(0.68 * vel * expr, now + p.attackSec);
      vGain.gain.exponentialRampToValueAtTime(
        Math.max(0.001, p.sustainLevel * 0.25 * vel),
        now + p.pluckDecaySec
      );
    } else {
      vGain.gain.linearRampToValueAtTime(0.55 * vel * expr, now + p.attackSec);
    }

    const osc1 = this.trackSource(ctx.createOscillator());
    osc1.type = p.oscType;
    osc1.frequency.setValueAtTime(baseFreq, now);

    const osc2 = this.trackSource(ctx.createOscillator());
    osc2.type = p.subOscType;
    osc2.frequency.setValueAtTime(baseFreq * p.subOscRatio, now);
    osc2.detune.setValueAtTime(p.subOscDetuneCents, now);
    const osc2G = this.trackGain(ctx.createGain());
    osc2G.gain.value = p.subOscGain;

    const osc3 = this.trackSource(ctx.createOscillator());
    osc3.type = this.instrumentId === 'mijwiz' ? 'sawtooth' : 'sine';
    osc3.frequency.setValueAtTime(baseFreq * p.thirdOscRatio, now);
    osc3.detune.setValueAtTime(this.instrumentId === 'mijwiz' ? -p.subOscDetuneCents : 0, now);
    const osc3G = this.trackGain(ctx.createGain());
    osc3G.gain.value = p.thirdOscGain;

    const vibLfo = this.trackSource(ctx.createOscillator());
    vibLfo.type = 'sine';
    vibLfo.frequency.value = p.vibratoRateHz;
    const vibGain = this.trackGain(ctx.createGain());
    const vibAmt = this.params.vibrato + Math.max(0, -this.joyY) * 0.72;
    vibGain.gain.setValueAtTime(0.001, now);
    vibGain.gain.linearRampToValueAtTime(vibAmt * p.vibratoDepthCents, now + 0.16);
    vibLfo.connect(vibGain);
    vibGain.connect(osc1.detune);
    vibGain.connect(osc2.detune);
    vibGain.connect(osc3.detune);

    const tremLfo = this.trackSource(ctx.createOscillator());
    tremLfo.type = 'sine';
    tremLfo.frequency.value = 11.5;
    const tremGain = this.trackGain(ctx.createGain());
    tremGain.gain.value = p.isPlucked ? Math.max(0, this.joyY) * 0.42 : 0;
    tremLfo.connect(tremGain);
    tremGain.connect(vGain.gain);

    const nSrc = this.trackSource(ctx.createBufferSource());
    nSrc.buffer = this.noiseBuffer;
    nSrc.loop = true;
    const nFilter = ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.value = p.noiseTrackPitch
      ? Math.min(7200, Math.max(500, baseFreq * 2.4))
      : p.noiseFreqHz;
    nFilter.Q.value = p.noiseQ;
    const nGain = this.trackGain(ctx.createGain());
    if (p.isPlucked) {
      nGain.gain.setValueAtTime(p.noiseLevel * vel * 1.4, now);
      nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);
    } else {
      nGain.gain.setValueAtTime(0.0005, now);
      nGain.gain.linearRampToValueAtTime(
        p.noiseLevel * (0.45 + expr * 0.75),
        now + Math.max(0.02, p.attackSec * 0.6)
      );
    }

    osc1.connect(vGain);
    osc2.connect(osc2G);
    osc2G.connect(vGain);
    osc3.connect(osc3G);
    osc3G.connect(vGain);
    nSrc.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(this.driveNode);
    vGain.connect(this.driveNode);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    vibLfo.start(now);
    tremLfo.start(now);
    nSrc.start(now);

    this.osc1 = osc1;
    this.osc2 = osc2;
    this.osc3 = osc3;
    this.osc2Gain = osc2G;
    this.osc3Gain = osc3G;
    this.voiceGain = vGain;
    this.noiseSrc = nSrc;
    this.noiseFilter = nFilter;
    this.noiseGain = nGain;
    this.vibratoLfo = vibLfo;
    this.vibratoGain = vibGain;
    this.tremoloLfo = tremLfo;
    this.tremoloGain = tremGain;
    this.voiceActive = true;
  }

  public noteOff(midi: number) {
    this.heldNotes = this.heldNotes.filter((n) => n !== midi);
    if (this.heldNotes.length > 0) {
      const prev = this.heldNotes[this.heldNotes.length - 1];
      this.currentMidi = prev;
      this.retuneActiveVoice(prev, true);
      return;
    }
    this.currentMidi = null;
    this.fadeOutVoice();
  }

  public allNotesOff() {
    this.hardKillAllVoices();
  }

  private fadeOutVoice() {
    if (!this.ctx) return;
    const p = SOLO_INSTRUMENT_MAP[this.instrumentId].physics;
    const now = this.ctx.currentTime;
    const rel = Math.max(0.05, Math.min(0.45, p.releaseSec));

    if (this.voiceGain) {
      try {
        this.voiceGain.gain.cancelScheduledValues(now);
        this.voiceGain.gain.setTargetAtTime(0.0001, now, rel * 0.25);
      } catch {
        // ignore
      }
    }
    if (this.sampleGain) {
      try {
        this.sampleGain.gain.cancelScheduledValues(now);
        this.sampleGain.gain.setTargetAtTime(0.0001, now, rel * 0.25);
      } catch {
        // ignore
      }
    }
    if (this.noiseGain) {
      try {
        this.noiseGain.gain.cancelScheduledValues(now);
        this.noiseGain.gain.setTargetAtTime(0.0001, now, rel * 0.18);
      } catch {
        // ignore
      }
    }

    const oldSources = [
      this.osc1,
      this.osc2,
      this.osc3,
      this.vibratoLfo,
      this.tremoloLfo,
      this.noiseSrc,
      this.sampleSrc,
    ];
    this.osc1 = null;
    this.osc2 = null;
    this.osc3 = null;
    this.vibratoLfo = null;
    this.tremoloLfo = null;
    this.noiseSrc = null;
    this.sampleSrc = null;
    this.voiceActive = false;

    const stopAt = now + rel + 0.06;
    oldSources.forEach((n) => {
      if (!n) return;
      try {
        n.stop(stopAt);
      } catch {
        // already stopped
      }
    });
  }

  private startTelemetryLoop() {
    this.lastTick = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastTick) / 1000);
      this.lastTick = now;

      if (this.voiceActive) {
        const speed = 1.65 + this.params.expression * 1.4 + Math.max(0, this.joyY) * 1.1;
        this.bowPhase += dt * speed;
      }

      if (this.onTelemetry) {
        const expr = Math.max(0, Math.min(1, this.params.expression + Math.max(0, this.joyY) * 0.35));
        this.onTelemetry({
          activeMidi: this.currentMidi,
          activeCount: this.heldNotes.length,
          energy: this.voiceActive ? Math.min(1, expr * this.lastVelocity * 1.1) : 0,
          bowPhase: Math.sin(this.bowPhase * Math.PI * 0.75),
          joyX: this.joyX,
          joyY: this.joyY,
          isPlaying: this.voiceActive,
        });
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose() {
    this.hardKillAllVoices();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.onTelemetry = null;
  }
}
