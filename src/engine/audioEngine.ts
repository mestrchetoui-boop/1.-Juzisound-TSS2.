import type {
  InstrumentSettings,
  LoadedInstrument,
  VoiceTelemetry,
  ZoneMetadata,
} from '../types/sampler';
import {
  getDefaultMasterFx,
  getDefaultSlotDsp,
  type MasterFxSettings,
  type SlotDspSettings,
  type VoiceRole,
} from '../types/voiceDsp';
import { midiToFrequencyHz, midiToNoteName } from './maqamat';

const MAX_POLYPHONY = 4;

interface ChannelStrip {
  input: GainNode;
  gain: GainNode;
  pan: StereoPannerNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  dryTap: GainNode;
  send1: GainNode; // Master FX 1 (Reverb SmoothHall)
  send2: GainNode; // Master FX 2 (St. Dynamic Delay)
  send3: GainNode; // Master FX 3 (Stereo Chorus / Enhancer)
}

interface ActiveVoice {
  role: VoiceRole;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode;
  delayedVibratoGain: GainNode;
  lfoSourceNode: AudioBufferSourceNode;
  zone: ZoneMetadata;
  midiNote: number;
  rawNote: number;
  velocity: number;
  gainScale: number;
  isLowerHold: boolean;
  isReleasing: boolean;
  isDisconnected: boolean;
  cleanupTimerId: number | null;
}

/**
 * Generates a pure control-rate sine AudioBuffer for sample-accurate vibrato & chorus modulation
 * without ever constructing an OscillatorNode.
 */
function createControlSineBuffer(ctx: AudioContext, rateHz: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(512, Math.round(sampleRate / rateHz));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.sin((2 * Math.PI * i) / length);
  }
  return buffer;
}

/**
 * Juzisound Total Solo Sampler 2 — "روح الكرونوس" Realistic Live Synth Engine.
 * Signal Chain:
 *   AudioBufferSourceNode (Real PCM + Velocity Zones + Seamless Loop)
 *     -> Per-Voice Dynamic Lowpass BiquadFilterNode (responds to Key Velocity!)
 *     -> Voice Envelope GainNode (Attack/Release + Velocity Curve)
 *     -> StereoPannerNode
 *     -> 3-Band Warm Kronos EQ (+2dB Low @110Hz, -1.5dB Mid @1.2kHz, +2dB High @6.2kHz)
 *     -> Stereo Chorus (Dual Modulated DelayNode L/R, zero OscillatorNode!)
 *     -> Lightweight Stereo DelayNode + Feedback Reverb (low-CPU hall echo)
 *     -> Master Gain -> Stage Limiter Compressor -> AnalyserNode VU -> Destination
 */
export class JuzisoundAudioEngine {
  private ctx: AudioContext | null = null;
  private strips: Record<VoiceRole, ChannelStrip> | null = null;

  // Master FX 1: Reverb SmoothHall
  private mfx1Bus: GainNode | null = null;
  private mfx1WetGain: GainNode | null = null;
  private reverbDelayL: DelayNode | null = null;
  private reverbDelayR: DelayNode | null = null;
  private reverbFeedbackL: GainNode | null = null;
  private reverbFeedbackR: GainNode | null = null;

  // Master FX 2: St. Dynamic Delay
  private mfx2Bus: GainNode | null = null;
  private mfx2DelayL: DelayNode | null = null;
  private mfx2DelayR: DelayNode | null = null;
  private mfx2FeedbackL: GainNode | null = null;
  private mfx2FeedbackR: GainNode | null = null;
  private mfx2WetGain: GainNode | null = null;
  private mfx2ToMfx1Gain: GainNode | null = null;

  // Master FX 3: Stereo Chorus / Enhancer
  private mfx3Bus: GainNode | null = null;
  private chorusWetGain: GainNode | null = null;
  private chorusLfoSrc: AudioBufferSourceNode | null = null;

  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private lfoSource: AudioBufferSourceNode | null = null;
  private lfoDepthGain: GainNode | null = null;
  private keepAliveOsc: OscillatorNode | null = null;
  private keepAliveGain: GainNode | null = null;
  private lowLatencyMode = true;

  private slotDsp: Record<VoiceRole, SlotDspSettings> = {
    upper: getDefaultSlotDsp('upper'),
    layer: getDefaultSlotDsp('layer'),
    lower: getDefaultSlotDsp('lower'),
  };
  private masterFx: MasterFxSettings = getDefaultMasterFx();

  private loaded: LoadedInstrument | null = null;
  private layerLoaded: LoadedInstrument | null = null;
  private layerVolume = 0.65;
  private lowerLoaded: LoadedInstrument | null = null;
  private lowerVolume = 0.78;
  private lowerLocked = false;
  private upperVolume = 0.85;
  private masterVolume = 1.0;
  private settings: InstrumentSettings = {
    attackMs: 10,
    releaseMs: 280,
    reverbMix: 0.26,
    chorusMix: 0.22,
    filterBrightness: 0.78,
    warmEqEnabled: true,
    glideMs: 45,
    playMode: 'mono',
    transpose: 0,
    octaveShift: 0,
    pitchBendRange: 2,
    layerInstrumentId: null,
    layerVolume: 0.65,
    splitEnabled: false,
    splitPoint: 60,
    lowerInstrumentId: null,
    lowerVolume: 0.78,
    lowerOctave: 0,
    lowerHold: false,
  };

  private tashreeqCents: number[] = new Array(12).fill(0);
  private pitchBend = 0;
  private modulation = 0;
  private superArticulation = false;
  private sustainPedal = false;

  private monoVoice: ActiveVoice | null = null;
  private layerMonoVoice: ActiveVoice | null = null;
  private monoNoteStack: Array<{ rawNote: number; velocity: number }> = [];
  private polyVoices: Map<number, ActiveVoice> = new Map();
  private layerPolyVoices: Map<number, ActiveVoice> = new Map();
  private lowerVoices: Map<number, ActiveVoice> = new Map();
  private heldLowerNotes: Set<number> = new Set();
  private sustainedNotes: Set<number> = new Set();

  private activeVoicesList: ActiveVoice[] = [];
  private auditionTimers: number[] = [];
  private auditionVoices: ActiveVoice[] = [];

  private analyserFloatBuf = new Float32Array(512);
  private peakHold = 0;
  private peakDecayTs = 0;

  private onTelemetry?: (t: VoiceTelemetry) => void;

  constructor(onTelemetry?: (t: VoiceTelemetry) => void) {
    this.onTelemetry = onTelemetry;
  }

  public setTelemetryCallback(cb: (t: VoiceTelemetry) => void): void {
    this.onTelemetry = cb;
  }

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.masterVolume;

      // Hard Safety Stage Limiter (keeps up to 250% Gain Boost loud, punchy & distortion-free)
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -1.0;
      compressor.knee.value = 2;
      compressor.ratio.value = 12;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.06;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;

      masterGain.connect(compressor);
      compressor.connect(analyser);
      analyser.connect(ctx.destination);

      // ===== Master FX 1: Reverb SmoothHall =====
      const mfx1Bus = ctx.createGain();
      mfx1Bus.gain.value = 1.0;

      const reverbDelayL = ctx.createDelay(0.5);
      reverbDelayL.delayTime.value = 0.067;
      const reverbDelayR = ctx.createDelay(0.5);
      reverbDelayR.delayTime.value = 0.103;

      const reverbDampL = ctx.createBiquadFilter();
      reverbDampL.type = 'lowpass';
      reverbDampL.frequency.value = 2900;
      reverbDampL.Q.value = 0.5;

      const reverbDampR = ctx.createBiquadFilter();
      reverbDampR.type = 'lowpass';
      reverbDampR.frequency.value = 2450;
      reverbDampR.Q.value = 0.5;

      const reverbFeedbackL = ctx.createGain();
      reverbFeedbackL.gain.value = 0.48;
      const reverbFeedbackR = ctx.createGain();
      reverbFeedbackR.gain.value = 0.48;

      const reverbPanL = ctx.createStereoPanner();
      reverbPanL.pan.value = -0.62;
      const reverbPanR = ctx.createStereoPanner();
      reverbPanR.pan.value = 0.62;

      const mfx1WetGain = ctx.createGain();
      mfx1WetGain.gain.value = 0.42;

      mfx1Bus.connect(reverbDelayL);
      mfx1Bus.connect(reverbDelayR);

      reverbDelayL.connect(reverbDampL);
      reverbDampL.connect(reverbFeedbackL);
      reverbFeedbackL.connect(reverbDelayR);

      reverbDelayR.connect(reverbDampR);
      reverbDampR.connect(reverbFeedbackR);
      reverbFeedbackR.connect(reverbDelayL);

      reverbDampL.connect(reverbPanL);
      reverbDampR.connect(reverbPanR);
      reverbPanL.connect(mfx1WetGain);
      reverbPanR.connect(mfx1WetGain);
      mfx1WetGain.connect(masterGain);

      // ===== Master FX 2: St. Dynamic Delay (with cross-send into MFX1 Reverb) =====
      const mfx2Bus = ctx.createGain();
      mfx2Bus.gain.value = 1.0;

      const mfx2DelayL = ctx.createDelay(1.2);
      mfx2DelayL.delayTime.value = 0.32;
      const mfx2DelayR = ctx.createDelay(1.2);
      mfx2DelayR.delayTime.value = 0.44;

      const mfx2DampL = ctx.createBiquadFilter();
      mfx2DampL.type = 'lowpass';
      mfx2DampL.frequency.value = 3400;
      const mfx2DampR = ctx.createBiquadFilter();
      mfx2DampR.type = 'lowpass';
      mfx2DampR.frequency.value = 3100;

      const mfx2FeedbackL = ctx.createGain();
      mfx2FeedbackL.gain.value = 0.36;
      const mfx2FeedbackR = ctx.createGain();
      mfx2FeedbackR.gain.value = 0.36;

      const mfx2PanL = ctx.createStereoPanner();
      mfx2PanL.pan.value = -0.68;
      const mfx2PanR = ctx.createStereoPanner();
      mfx2PanR.pan.value = 0.68;

      const mfx2WetGain = ctx.createGain();
      mfx2WetGain.gain.value = 0.35;

      const mfx2ToMfx1Gain = ctx.createGain();
      mfx2ToMfx1Gain.gain.value = 0.42;

      mfx2Bus.connect(mfx2DelayL);
      mfx2Bus.connect(mfx2DelayR);

      mfx2DelayL.connect(mfx2DampL);
      mfx2DampL.connect(mfx2FeedbackL);
      mfx2FeedbackL.connect(mfx2DelayR);

      mfx2DelayR.connect(mfx2DampR);
      mfx2DampR.connect(mfx2FeedbackR);
      mfx2FeedbackR.connect(mfx2DelayL);

      mfx2DampL.connect(mfx2PanL);
      mfx2DampR.connect(mfx2PanR);
      mfx2PanL.connect(mfx2WetGain);
      mfx2PanR.connect(mfx2WetGain);
      mfx2WetGain.connect(masterGain);

      // Dynamic Delay cross-send into Reverb SmoothHall (just like Korg "to MFX1: 60")
      mfx2DampL.connect(mfx2ToMfx1Gain);
      mfx2DampR.connect(mfx2ToMfx1Gain);
      mfx2ToMfx1Gain.connect(mfx1Bus);

      // ===== Master FX 3: Stereo Chorus / Enhancer =====
      const mfx3Bus = ctx.createGain();
      mfx3Bus.gain.value = 1.0;

      const chorusDelayL = ctx.createDelay(0.08);
      chorusDelayL.delayTime.value = 0.015;
      const chorusDelayR = ctx.createDelay(0.08);
      chorusDelayR.delayTime.value = 0.021;

      const chorusPanL = ctx.createStereoPanner();
      chorusPanL.pan.value = -0.82;
      const chorusPanR = ctx.createStereoPanner();
      chorusPanR.pan.value = 0.82;

      const chorusLfoBuf = createControlSineBuffer(ctx, 0.72);
      const chorusLfoSrc = ctx.createBufferSource();
      chorusLfoSrc.buffer = chorusLfoBuf;
      chorusLfoSrc.loop = true;

      const chorusDepthL = ctx.createGain();
      chorusDepthL.gain.value = 0.0028;
      const chorusDepthR = ctx.createGain();
      chorusDepthR.gain.value = -0.0031;

      chorusLfoSrc.connect(chorusDepthL);
      chorusLfoSrc.connect(chorusDepthR);
      chorusDepthL.connect(chorusDelayL.delayTime);
      chorusDepthR.connect(chorusDelayR.delayTime);
      chorusLfoSrc.start();

      const chorusWetGain = ctx.createGain();
      chorusWetGain.gain.value = 0.28;

      mfx3Bus.connect(chorusDelayL);
      mfx3Bus.connect(chorusDelayR);
      chorusDelayL.connect(chorusPanL);
      chorusDelayR.connect(chorusPanR);
      chorusPanL.connect(chorusWetGain);
      chorusPanR.connect(chorusWetGain);
      chorusWetGain.connect(masterGain);

      // ===== 3 Persistent Zero-Overhead Channel Strips (UPPER / LAYER / LOWER) =====
      const buildStrip = (): ChannelStrip => {
        const input = ctx.createGain();
        input.gain.value = 1.0;

        const gain = ctx.createGain();
        gain.gain.value = 1.0;

        const pan = ctx.createStereoPanner();
        pan.pan.value = 0;

        const eqLow = ctx.createBiquadFilter();
        eqLow.type = 'lowshelf';
        eqLow.frequency.value = 110;
        eqLow.gain.value = 0;

        const eqMid = ctx.createBiquadFilter();
        eqMid.type = 'peaking';
        eqMid.frequency.value = 1200;
        eqMid.Q.value = 1.1;
        eqMid.gain.value = 0;

        const eqHigh = ctx.createBiquadFilter();
        eqHigh.type = 'highshelf';
        eqHigh.frequency.value = 6200;
        eqHigh.gain.value = 0;

        const dryTap = ctx.createGain();
        dryTap.gain.value = 1.0;
        const send1 = ctx.createGain();
        send1.gain.value = 0.3;
        const send2 = ctx.createGain();
        send2.gain.value = 0.2;
        const send3 = ctx.createGain();
        send3.gain.value = 0.2;

        input.connect(gain);
        gain.connect(pan);
        pan.connect(eqLow);
        eqLow.connect(eqMid);
        eqMid.connect(eqHigh);

        eqHigh.connect(dryTap);
        eqHigh.connect(send1);
        eqHigh.connect(send2);
        eqHigh.connect(send3);

        dryTap.connect(masterGain);
        send1.connect(mfx1Bus);
        send2.connect(mfx2Bus);
        send3.connect(mfx3Bus);

        return { input, gain, pan, eqLow, eqMid, eqHigh, dryTap, send1, send2, send3 };
      };

      const strips: Record<VoiceRole, ChannelStrip> = {
        upper: buildStrip(),
        layer: buildStrip(),
        lower: buildStrip(),
      };

      // Shared control-rate vibrato LFO (Mod Wheel CC1)
      const lfoBuffer = createControlSineBuffer(ctx, 5.5);
      const lfoSource = ctx.createBufferSource();
      lfoSource.buffer = lfoBuffer;
      lfoSource.loop = true;
      const lfoDepthGain = ctx.createGain();
      lfoDepthGain.gain.value = this.modulation * 36;
      lfoSource.connect(lfoDepthGain);
      lfoSource.start();

      this.ctx = ctx;
      this.strips = strips;
      this.mfx1Bus = mfx1Bus;
      this.mfx1WetGain = mfx1WetGain;
      this.reverbDelayL = reverbDelayL;
      this.reverbDelayR = reverbDelayR;
      this.reverbFeedbackL = reverbFeedbackL;
      this.reverbFeedbackR = reverbFeedbackR;

      this.mfx2Bus = mfx2Bus;
      this.mfx2DelayL = mfx2DelayL;
      this.mfx2DelayR = mfx2DelayR;
      this.mfx2FeedbackL = mfx2FeedbackL;
      this.mfx2FeedbackR = mfx2FeedbackR;
      this.mfx2WetGain = mfx2WetGain;
      this.mfx2ToMfx1Gain = mfx2ToMfx1Gain;

      this.mfx3Bus = mfx3Bus;
      this.chorusWetGain = chorusWetGain;
      this.chorusLfoSrc = chorusLfoSrc;

      this.masterGain = masterGain;
      this.compressor = compressor;
      this.analyser = analyser;
      this.lfoSource = lfoSource;
      this.lfoDepthGain = lfoDepthGain;

      this.applyAllChannelStrips();
      this.applyMasterTone();
    }

    if (this.lowLatencyMode) {
      this.startKeepAlive();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private startKeepAlive(): void {
    if (!this.ctx || !this.lowLatencyMode || this.keepAliveOsc) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 1; // inaudible sub-sonic keep-alive keeps mobile DAC awake
      gain.gain.value = 0.00001; // effectively silent (-100 dB)
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      this.keepAliveOsc = osc;
      this.keepAliveGain = gain;
    } catch {
      // ignore if context closed or blocked
    }
  }

  private stopKeepAlive(): void {
    try {
      this.keepAliveOsc?.stop();
    } catch {
      // already stopped
    }
    try {
      this.keepAliveOsc?.disconnect();
      this.keepAliveGain?.disconnect();
    } catch {
      // already disconnected
    }
    this.keepAliveOsc = null;
    this.keepAliveGain = null;
  }

  public setLowLatencyMode(enabled: boolean): void {
    this.lowLatencyMode = enabled;
    if (enabled) {
      if (this.ctx) this.startKeepAlive();
    } else {
      this.stopKeepAlive();
    }
  }

  public isLowLatencyMode(): boolean {
    return this.lowLatencyMode;
  }

  public setSlotDsp(role: VoiceRole, cfg: SlotDspSettings): void {
    this.slotDsp[role] = { ...cfg };
    this.applyChannelStrip(role);
    this.updateActiveVoicesForRole(role);
  }

  public getSlotDsp(role: VoiceRole): SlotDspSettings {
    return { ...this.slotDsp[role] };
  }

  public setMasterFx(cfg: MasterFxSettings): void {
    this.masterFx = { ...cfg };
    this.applyMasterTone();
  }

  public getMasterFx(): MasterFxSettings {
    return { ...this.masterFx };
  }

  private applyAllChannelStrips(): void {
    this.applyChannelStrip('upper');
    this.applyChannelStrip('layer');
    this.applyChannelStrip('lower');
  }

  private applyChannelStrip(role: VoiceRole): void {
    if (!this.ctx || !this.strips) return;
    const strip = this.strips[role];
    const dsp = this.slotDsp[role];
    const now = this.ctx.currentTime;

    const baseRoleNorm = role === 'lower' ? 102 : role === 'layer' ? 88 : 112;
    const faderMult = dsp.volume / baseRoleNorm;
    const boostMult = Math.max(1, Math.min(2.5, dsp.gainBoostPct / 100));
    const stripGain = dsp.muted ? 0 : faderMult * boostMult;
    strip.gain.gain.setTargetAtTime(stripGain, now, 0.015);

    const panVal = Math.max(-1, Math.min(1, dsp.pan / 64));
    strip.pan.pan.setTargetAtTime(panVal, now, 0.015);

    const warmLow = this.settings.warmEqEnabled ? 2.0 : 0;
    const warmMid = this.settings.warmEqEnabled ? -1.5 : 0;
    const warmHigh = this.settings.warmEqEnabled ? 2.0 : 0;
    strip.eqLow.gain.setTargetAtTime(Math.max(-18, Math.min(18, dsp.eqLowDb + warmLow)), now, 0.02);
    strip.eqMid.gain.setTargetAtTime(Math.max(-18, Math.min(18, dsp.eqMidDb + warmMid)), now, 0.02);
    strip.eqHigh.gain.setTargetAtTime(Math.max(-18, Math.min(18, dsp.eqHighDb + warmHigh)), now, 0.02);

    // Per-slot FX sends (zeroed when Dry checkbox is ON)
    strip.send1.gain.setTargetAtTime(dsp.dry ? 0 : (dsp.fxSend1 / 127) * 1.15, now, 0.02);
    strip.send2.gain.setTargetAtTime(dsp.dry ? 0 : (dsp.fxSend2 / 127) * 0.95, now, 0.02);
    strip.send3.gain.setTargetAtTime(dsp.dry ? 0 : (dsp.fxSend3 / 127) * 0.95, now, 0.02);
  }

  private updateActiveVoicesForRole(role: VoiceRole): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const dsp = this.slotDsp[role];
    const lfoRate = this.computeLfoRateHz(dsp);
    for (const v of this.activeVoicesList) {
      if (v.role !== role || v.isReleasing || v.isDisconnected) continue;
      v.filter.frequency.setTargetAtTime(this.computeVelocityCutoff(v.velocity, role), now, 0.02);
      v.filter.Q.setTargetAtTime(this.computeFilterQ(role), now, 0.02);
      const targetRate = this.computePlaybackRate(v.midiNote, v.zone, role);
      v.source.playbackRate.setTargetAtTime(targetRate, now, 0.01);
      v.lfoSourceNode.playbackRate.setTargetAtTime(lfoRate / 5.5, now, 0.02);
    }
  }

  private computeLfoRateHz(dsp: SlotDspSettings): number {
    // 0..127 -> 0.5 Hz .. 11.5 Hz
    return 0.5 + (dsp.lfoSpeed / 127) * 11;
  }

  private computeFilterQ(role: VoiceRole): number {
    const dsp = this.slotDsp[role];
    const base = this.isSuperArticulationActive() ? 0.72 : 0.85;
    return base + (dsp.resonance / 127) * 9.5;
  }

  public getAudioContext(): AudioContext {
    return this.ensureContext();
  }

  public getLoadedInstrument(): LoadedInstrument | null {
    return this.loaded;
  }

  public getLayerInstrument(): LoadedInstrument | null {
    return this.layerLoaded;
  }

  public setLayerInstrument(loaded: LoadedInstrument | null): void {
    if (this.layerMonoVoice) {
      this.releaseVoice(this.layerMonoVoice, true);
      this.layerMonoVoice = null;
    }
    for (const v of this.layerPolyVoices.values()) {
      this.releaseVoice(v, true);
    }
    this.layerPolyVoices.clear();
    this.layerLoaded = loaded;
    this.emitTelemetry();
  }

  public getLayerVolume(): number {
    return this.layerVolume;
  }

  public setLayerVolume(vol: number): void {
    this.layerVolume = Math.max(0, Math.min(1.2, vol));
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const updateGain = (v: ActiveVoice) => {
      if (v.isReleasing) return;
      const velScale = Math.pow(Math.max(0.08, v.velocity / 127), 1.35);
      const zoneGain = Math.pow(10, (v.zone.gainDb || 0) / 20);
      v.gainScale = this.layerVolume * this.upperVolume;
      v.gain.gain.setTargetAtTime(Math.min(1.0, velScale * zoneGain * 0.94 * v.gainScale), now, 0.02);
    };
    if (this.layerMonoVoice) updateGain(this.layerMonoVoice);
    for (const v of this.layerPolyVoices.values()) updateGain(v);
  }

  public getLowerInstrument(): LoadedInstrument | null {
    return this.lowerLoaded;
  }

  public setLowerInstrument(loaded: LoadedInstrument | null): void {
    this.stopLower();
    this.lowerLoaded = loaded;
    this.emitTelemetry();
  }

  /** Smoothly fades out ONLY the left-hand (Lower) voices over 20ms without touching Upper. */
  public stopLower(): void {
    const hadAny = this.lowerVoices.size > 0 || this.heldLowerNotes.size > 0;
    for (const [note, v] of this.lowerVoices.entries()) {
      this.sustainedNotes.delete(note);
      this.releaseVoice(v, true, 0.02);
    }
    this.lowerVoices.clear();
    this.heldLowerNotes.clear();
    if (hadAny) this.emitTelemetry();
  }

  private releaseUnheldLowerVoices(relSec = 0.025): void {
    for (const [note, v] of Array.from(this.lowerVoices.entries())) {
      if (!this.heldLowerNotes.has(note)) {
        this.releaseVoice(v, true, relSec);
        this.lowerVoices.delete(note);
      }
    }
  }

  public setLowerLocked(locked: boolean): void {
    this.lowerLocked = locked;
  }

  public isLowerLocked(): boolean {
    return this.lowerLocked;
  }

  public getLowerVolume(): number {
    return this.lowerVolume;
  }

  public setLowerVolume(vol: number): void {
    this.lowerVolume = Math.max(0, Math.min(1.2, vol));
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of this.lowerVoices.values()) {
      if (v.isReleasing) continue;
      const velScale = Math.pow(Math.max(0.08, v.velocity / 127), 1.35);
      const zoneGain = Math.pow(10, (v.zone.gainDb || 0) / 20);
      v.gainScale = this.lowerVolume;
      v.gain.gain.setTargetAtTime(Math.min(1.0, velScale * zoneGain * 0.94 * this.lowerVolume), now, 0.02);
    }
  }

  public setLoadedInstrument(loaded: LoadedInstrument | null): void {
    if (this.lowerLocked) {
      this.panicUpperOnly();
    } else {
      this.panic();
    }
    this.loaded = loaded;
    if (loaded) {
      const prevSplitEnabled = this.settings.splitEnabled;
      const prevSplitPoint = this.settings.splitPoint;
      const prevLowerId = this.settings.lowerInstrumentId;
      const prevLowerVol = this.settings.lowerVolume;
      const prevLowerOct = this.settings.lowerOctave;
      const prevLowerHold = this.settings.lowerHold;

      this.settings = {
        attackMs: loaded.instrument.settings.attackMs ?? 10,
        releaseMs: loaded.instrument.settings.releaseMs ?? 280,
        reverbMix: loaded.instrument.settings.reverbMix ?? 0.26,
        chorusMix: loaded.instrument.settings.chorusMix ?? 0.22,
        filterBrightness: loaded.instrument.settings.filterBrightness ?? 0.78,
        warmEqEnabled: loaded.instrument.settings.warmEqEnabled ?? true,
        glideMs: loaded.instrument.settings.glideMs ?? 45,
        playMode: loaded.instrument.settings.playMode ?? 'mono',
        transpose: loaded.instrument.settings.transpose ?? 0,
        octaveShift: (Math.max(-2, Math.min(2, loaded.instrument.settings.octaveShift ?? 0)) as -2 | -1 | 0 | 1 | 2),
        pitchBendRange: loaded.instrument.settings.pitchBendRange ?? 2,
        layerInstrumentId: loaded.instrument.settings.layerInstrumentId ?? null,
        layerVolume: loaded.instrument.settings.layerVolume ?? 0.65,
        splitEnabled: this.lowerLocked ? prevSplitEnabled : (loaded.instrument.settings.splitEnabled ?? false),
        splitPoint: this.lowerLocked ? prevSplitPoint : (loaded.instrument.settings.splitPoint ?? 60),
        lowerInstrumentId: this.lowerLocked ? prevLowerId : (loaded.instrument.settings.lowerInstrumentId ?? null),
        lowerVolume: this.lowerLocked ? prevLowerVol : (loaded.instrument.settings.lowerVolume ?? 0.78),
        lowerOctave: this.lowerLocked
          ? prevLowerOct
          : (Math.max(-2, Math.min(2, loaded.instrument.settings.lowerOctave ?? 0)) as -2 | -1 | 0 | 1 | 2),
        lowerHold: this.lowerLocked ? prevLowerHold : (loaded.instrument.settings.lowerHold ?? false),
      };
      this.layerVolume = this.settings.layerVolume ?? 0.65;
      if (!this.lowerLocked) {
        this.lowerVolume = this.settings.lowerVolume ?? 0.78;
      }
      this.applyMasterTone();
    }
    this.emitTelemetry();
  }

  public updateLoadedInstrumentMeta(instrument: LoadedInstrument['instrument']): void {
    if (this.loaded && this.loaded.instrument.id === instrument.id) {
      this.loaded = { ...this.loaded, instrument };
    }
  }

  public updateSettings(partial: Partial<InstrumentSettings>): void {
    this.settings = { ...this.settings, ...partial };
    if (
      partial.reverbMix !== undefined ||
      partial.chorusMix !== undefined ||
      partial.warmEqEnabled !== undefined ||
      partial.filterBrightness !== undefined
    ) {
      this.applyMasterTone();
    }
    if (partial.playMode !== undefined) {
      if (this.lowerLocked) this.panicUpperOnly();
      else this.panic();
    }
    if (partial.lowerHold === true) {
      this.enableEndlessLoopOnActiveLowerVoices();
    }
    if (partial.lowerHold === false && !this.lowerLocked) {
      this.releaseUnheldLowerVoices(0.03);
    }
    if (partial.splitEnabled === false && !this.lowerLocked) {
      this.stopLower();
    }
    this.emitTelemetry();
  }

  private enableEndlessLoopOnActiveLowerVoices(): void {
    for (const v of this.lowerVoices.values()) {
      if (v.isReleasing || v.isDisconnected) continue;
      v.isLowerHold = true;
      const buf = v.source.buffer;
      if (!buf || v.source.loop) continue;
      const bufDur = buf.duration;
      if (bufDur > 0.006) {
        const startSec = bufDur > 0.4 ? Math.min(bufDur * 0.1, 0.08) : 0;
        const endSec = bufDur > 0.4 ? Math.max(startSec + 0.05, bufDur - 0.008) : bufDur;
        v.source.loopStart = startSec;
        v.source.loopEnd = endSec;
        v.source.loop = true;
      }
    }
  }

  public getSettings(): InstrumentSettings {
    return { ...this.settings };
  }

  /** Independent Upper (Solo) volume — never affects the Lower (left hand) channel! */
  public setMasterVolume(vol: number): void {
    this.upperVolume = Math.max(0, Math.min(1.25, vol));
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const updateUpperGain = (v: ActiveVoice, scaleFactor: number) => {
      if (v.isReleasing) return;
      const velScale = Math.pow(Math.max(0.08, v.velocity / 127), 1.35);
      const zoneGain = Math.pow(10, (v.zone.gainDb || 0) / 20);
      v.gainScale = scaleFactor;
      v.gain.gain.setTargetAtTime(Math.min(1.0, velScale * zoneGain * 0.94 * scaleFactor), now, 0.015);
    };
    if (this.monoVoice) updateUpperGain(this.monoVoice, this.upperVolume);
    for (const v of this.polyVoices.values()) updateUpperGain(v, this.upperVolume);
    if (this.layerMonoVoice) updateUpperGain(this.layerMonoVoice, this.layerVolume * this.upperVolume);
    for (const v of this.layerPolyVoices.values()) updateUpperGain(v, this.layerVolume * this.upperVolume);
  }

  private applyMasterTone(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const mfx = this.masterFx;
    const rMix = Math.max(0, Math.min(1, this.settings.reverbMix));
    const cMix = Math.max(0, Math.min(1, this.settings.chorusMix));

    // Master FX 1: Reverb SmoothHall
    const mfx1Wet = mfx.mfx1Enabled ? (mfx.mfx1WetPct / 100) * (0.45 + rMix * 0.9) : 0;
    if (this.mfx1WetGain) this.mfx1WetGain.gain.setTargetAtTime(Math.min(1.1, mfx1Wet), now, 0.025);
    const fbGain = mfx.mfx1Enabled ? Math.min(0.72, 0.32 + (mfx.mfx1WetPct / 100) * 0.34) : 0;
    if (this.reverbFeedbackL) this.reverbFeedbackL.gain.setTargetAtTime(fbGain, now, 0.025);
    if (this.reverbFeedbackR) this.reverbFeedbackR.gain.setTargetAtTime(fbGain, now, 0.025);

    // Master FX 2: St. Dynamic Delay
    const dlySecL = Math.max(0.06, Math.min(0.95, mfx.mfx2DelayMs / 1000));
    const dlySecR = Math.max(0.06, Math.min(1.15, dlySecL * 1.333));
    if (this.mfx2DelayL) this.mfx2DelayL.delayTime.setTargetAtTime(dlySecL, now, 0.03);
    if (this.mfx2DelayR) this.mfx2DelayR.delayTime.setTargetAtTime(dlySecR, now, 0.03);
    const dlyFb = mfx.mfx2Enabled ? Math.max(0.05, Math.min(0.8, mfx.mfx2FeedbackPct / 100)) : 0;
    if (this.mfx2FeedbackL) this.mfx2FeedbackL.gain.setTargetAtTime(dlyFb, now, 0.025);
    if (this.mfx2FeedbackR) this.mfx2FeedbackR.gain.setTargetAtTime(dlyFb, now, 0.025);
    if (this.mfx2WetGain) {
      this.mfx2WetGain.gain.setTargetAtTime(mfx.mfx2Enabled ? (mfx.mfx2WetPct / 100) * 0.85 : 0, now, 0.025);
    }
    if (this.mfx2ToMfx1Gain) {
      this.mfx2ToMfx1Gain.gain.setTargetAtTime(
        mfx.mfx2Enabled && mfx.mfx1Enabled ? (mfx.mfx2ToMfx1 / 127) * 0.65 : 0,
        now,
        0.025
      );
    }

    // Master FX 3: Stereo Chorus / Enhancer
    const mfx3Wet = mfx.mfx3Enabled ? (mfx.mfx3WetPct / 100) * (0.45 + cMix * 0.85) : 0;
    if (this.chorusWetGain) this.chorusWetGain.gain.setTargetAtTime(Math.min(0.95, mfx3Wet), now, 0.025);

    this.applyAllChannelStrips();

    for (const v of this.activeVoicesList) {
      if (!v.isReleasing && !v.isDisconnected) {
        v.filter.frequency.setTargetAtTime(this.computeVelocityCutoff(v.velocity, v.role), now, 0.025);
      }
    }
  }

  /**
   * Computes expressive velocity-sensitive Lowpass Filter cutoff frequency (Hz),
   * incorporating the slot's Easy Sound Edit Cutoff knob (0..127).
   */
  private computeVelocityCutoff(velocity: number, role: VoiceRole = 'upper'): number {
    const velNorm = Math.pow(Math.max(0.05, Math.min(1, velocity / 127)), 1.55);
    const slotCutoffNorm = Math.max(0.08, Math.min(1, this.slotDsp[role].cutoff / 108));
    const bright = Math.max(0.08, Math.min(1, this.settings.filterBrightness * slotCutoffNorm));
    const minHz = 320 + bright * 1280;
    const maxHz = 1400 + bright * 17600;
    return minHz + (maxHz - minHz) * velNorm;
  }

  public setTashreeqCents(cents12: number[]): void {
    this.tashreeqCents = cents12.slice(0, 12);
    this.retuneAllActiveVoices(0.012);
    this.emitTelemetry();
  }

  public setPitchBend(normalized: number): void {
    this.pitchBend = Math.max(-1, Math.min(1, normalized));
    this.retuneAllActiveVoices(0.008);
    this.emitTelemetry();
  }

  public setModulation(normalized: number): void {
    this.modulation = Math.max(0, Math.min(1, normalized));
    if (this.ctx && this.lfoDepthGain) {
      this.lfoDepthGain.gain.setTargetAtTime(this.modulation * 36, this.ctx.currentTime, 0.02);
    }
    if (this.modulation >= 0.45) {
      this.applyActiveArticulationBloom();
    }
  }

  public setSuperArticulation(enabled: boolean): void {
    this.superArticulation = enabled;
    if (enabled) {
      this.applyActiveArticulationBloom();
    }
  }

  public isSuperArticulationActive(): boolean {
    return this.superArticulation || this.modulation >= 0.45;
  }

  private applyActiveArticulationBloom(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const activeVoices: ActiveVoice[] = [];
    if (this.monoVoice && !this.monoVoice.isReleasing) activeVoices.push(this.monoVoice);
    if (this.layerMonoVoice && !this.layerMonoVoice.isReleasing) activeVoices.push(this.layerMonoVoice);
    for (const v of this.polyVoices.values()) {
      if (!v.isReleasing) activeVoices.push(v);
    }
    for (const v of this.layerPolyVoices.values()) {
      if (!v.isReleasing) activeVoices.push(v);
    }
    for (const v of activeVoices) {
      // Gentle warm filter bloom + expressive singing vibrato when activated mid-note
      const bloomCutoff = Math.min(19500, this.computeVelocityCutoff(v.velocity) * 1.18 + 380);
      v.filter.frequency.setTargetAtTime(bloomCutoff, now, 0.045);
      v.delayedVibratoGain.gain.cancelScheduledValues(now);
      v.delayedVibratoGain.gain.setValueAtTime(v.delayedVibratoGain.gain.value, now);
      v.delayedVibratoGain.gain.linearRampToValueAtTime(16, now + 0.14);
    }
  }

  public setSustainPedal(down: boolean): void {
    this.sustainPedal = down;
    if (!down) {
      const toRelease = Array.from(this.sustainedNotes);
      this.sustainedNotes.clear();
      for (const note of toRelease) {
        if (this.settings.lowerHold && this.lowerVoices.has(note)) continue;
        this.releaseNoteNow(note);
      }
    }
  }

  private selectZone(
    midiNote: number,
    velocity: number,
    instrumentOverride?: LoadedInstrument
  ): ZoneMetadata | null {
    const target = instrumentOverride || this.loaded;
    if (!target || target.instrument.zones.length === 0) return null;
    const zones = target.instrument.zones;

    // 1. Exact key + Velocity Zone match (switches smoothly between soft/loud layers!)
    const exactVel = zones.filter(
      (z) =>
        midiNote >= z.lowKey &&
        midiNote <= z.highKey &&
        velocity >= z.lowVel &&
        velocity <= z.highVel &&
        target.samples.has(z.sampleId)
    );
    if (exactVel.length > 0) {
      exactVel.sort((a, b) => Math.abs(a.rootKey - midiNote) - Math.abs(b.rootKey - midiNote));
      return exactVel[0];
    }

    // 2. Exact key match (fallback closest velocity center)
    const exactKey = zones.filter(
      (z) => midiNote >= z.lowKey && midiNote <= z.highKey && target.samples.has(z.sampleId)
    );
    if (exactKey.length > 0) {
      exactKey.sort((a, b) => {
        const velDistA = Math.abs((a.lowVel + a.highVel) / 2 - velocity);
        const velDistB = Math.abs((b.lowVel + b.highVel) / 2 - velocity);
        return velDistA - velDistB || Math.abs(a.rootKey - midiNote) - Math.abs(b.rootKey - midiNote);
      });
      return exactKey[0];
    }

    // 3. Nearest key zone outside mapped range
    const valid = zones.filter((z) => target.samples.has(z.sampleId));
    if (valid.length === 0) return null;
    valid.sort((a, b) => {
      const distA =
        midiNote < a.lowKey ? a.lowKey - midiNote : midiNote > a.highKey ? midiNote - a.highKey : 0;
      const distB =
        midiNote < b.lowKey ? b.lowKey - midiNote : midiNote > b.highKey ? midiNote - b.highKey : 0;
      return distA - distB || Math.abs(a.rootKey - midiNote) - Math.abs(b.rootKey - midiNote);
    });
    return valid[0];
  }

  private computePlaybackRate(midiNote: number, zone: ZoneMetadata, role: VoiceRole = 'upper'): number {
    const pc = ((midiNote % 12) + 12) % 12;
    const tashreeq = this.tashreeqCents[pc] || 0;
    const dsp = this.slotDsp[role];
    // STRICT: Per-slot PB Sensitivity (0 default for Lower/Pad, 2 default for Upper/Layer!)
    const pbSens = dsp.pbSensitivity;
    const bendSemitones = this.pitchBend * pbSens;
    const octSemitones = (dsp.octTranspose || 0) * 12;
    const totalSemitones =
      midiNote -
      zone.rootKey +
      zone.coarseTune +
      octSemitones +
      bendSemitones +
      (zone.fineTune + (dsp.detune || 0) + tashreeq) / 100;
    return Math.max(0.0625, Math.min(16, Math.pow(2, totalSemitones / 12)));
  }

  private retuneAllActiveVoices(timeConstSec: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of this.activeVoicesList) {
      if (!v.isReleasing && !v.isDisconnected) {
        const targetRate = this.computePlaybackRate(v.midiNote, v.zone, v.role);
        v.source.playbackRate.setTargetAtTime(targetRate, now, Math.max(0.002, timeConstSec));
      }
    }
  }

  private createVoice(
    rawNote: number,
    midiNote: number,
    velocity: number,
    zone: ZoneMetadata,
    instrumentOverride?: LoadedInstrument,
    options?: {
      skipAttackMs?: number;
      gainScale?: number;
      isLayer?: boolean;
      isLowerHold?: boolean;
      role?: VoiceRole;
    }
  ): ActiveVoice | null {
    const ctx = this.ensureContext();
    const target = instrumentOverride || this.loaded;
    const sample = target?.samples.get(zone.sampleId);
    if (!sample || !this.strips || !this.lfoDepthGain || !this.lfoSource) return null;

    const role: VoiceRole = options?.role ?? (options?.isLayer ? 'layer' : 'upper');
    const dsp = this.slotDsp[role];
    const strip = this.strips[role];

    // Enforce strict Max Polyphony = 4 to prevent crackling on weak Android CPUs.
    // Protect active Lower Hold voices from being stolen by Upper solo notes whenever possible!
    while (this.activeVoicesList.length >= MAX_POLYPHONY) {
      const releasingIdx = this.activeVoicesList.findIndex((v) => v.isReleasing);
      const nonHoldIdx = this.activeVoicesList.findIndex((v) => !v.isLowerHold);
      const victim =
        releasingIdx >= 0
          ? this.activeVoicesList[releasingIdx]
          : nonHoldIdx >= 0
            ? this.activeVoicesList[nonHoldIdx]
            : this.activeVoicesList[0];
      this.forceStopVoice(victim);
    }

    const targetRate = this.computePlaybackRate(midiNote, zone, role);
    const superArt = this.isSuperArticulationActive() && role !== 'lower';
    const now = ctx.currentTime;

    const source = ctx.createBufferSource();
    source.buffer = sample.buffer;
    if (superArt) {
      const slideStartRate = Math.max(0.0625, targetRate * Math.pow(2, -1 / 12));
      source.playbackRate.setValueAtTime(slideStartRate, now);
      source.playbackRate.exponentialRampToValueAtTime(targetRate, now + 0.068);
    } else {
      source.playbackRate.value = targetRate;
    }

    // Mod Wheel (CC1) vibrato — only modulate voices with pbSensitivity > 0 or Upper/Layer
    if (role !== 'lower' || dsp.pbSensitivity > 0) {
      this.lfoDepthGain.connect(source.detune);
    }

    // Per-voice control-rate LFO (Easy Sound Edit: Lfo Dpt / Lfo Spd / Lfo Del)
    const lfoBuffer = createControlSineBuffer(ctx, 5.5);
    const lfoSourceNode = ctx.createBufferSource();
    lfoSourceNode.buffer = lfoBuffer;
    lfoSourceNode.loop = true;
    lfoSourceNode.playbackRate.value = this.computeLfoRateHz(dsp) / 5.5;

    const delayedVibratoGain = ctx.createGain();
    delayedVibratoGain.gain.setValueAtTime(0, now);
    const lfoDepthCents = superArt
      ? Math.max(16, (dsp.lfoDepth / 127) * 48)
      : (dsp.lfoDepth / 127) * 42;
    const lfoDelaySec = superArt ? 0.16 : Math.max(0.02, (dsp.lfoDelay / 127) * 0.9);
    if (lfoDepthCents > 0.2) {
      delayedVibratoGain.gain.setValueAtTime(0, now + lfoDelaySec);
      delayedVibratoGain.gain.linearRampToValueAtTime(lfoDepthCents, now + lfoDelaySec + 0.35);
    }
    lfoSourceNode.connect(delayedVibratoGain);
    delayedVibratoGain.connect(source.detune);
    lfoSourceNode.start(now);

    // Activate exact sample loop points whenever present so notes sustain cleanly until Note Off.
    const effectiveSampleRate =
      sample.buffer.sampleRate > 0
        ? sample.buffer.sampleRate
        : zone.sampleRate > 0
          ? zone.sampleRate
          : sample.sampleRate;
    const bufDur = sample.buffer.duration;
    const rawLoopStart = Number.isFinite(zone.loopStart) ? zone.loopStart : 0;
    const rawLoopEnd = Number.isFinite(zone.loopEnd) ? zone.loopEnd : 0;
    const hasValidZoneLoop =
      zone.loopEnabled && rawLoopEnd > rawLoopStart + 2 && effectiveSampleRate > 0 && bufDur > 0.006;

    if (hasValidZoneLoop) {
      const startSec = Math.max(0, Math.min(rawLoopStart / effectiveSampleRate, bufDur - 0.004));
      const endSec = Math.max(startSec + 0.002, Math.min(rawLoopEnd / effectiveSampleRate, bufDur));
      if (endSec > startSec + 0.001) {
        source.loop = true;
        source.loopStart = startSec;
        source.loopEnd = endSec;
      }
    } else if (options?.isLowerHold && bufDur > 0.006) {
      const fallbackStartSec = bufDur > 0.4 ? Math.min(bufDur * 0.1, 0.08) : 0;
      const fallbackEndSec = bufDur > 0.4 ? Math.max(fallbackStartSec + 0.05, bufDur - 0.008) : bufDur;
      source.loop = true;
      source.loopStart = fallbackStartSec;
      source.loopEnd = fallbackEndSec;
    }

    // Dynamic Velocity-Sensitive Lowpass Filter + Easy Sound Edit Cutoff & Resonance
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = this.computeFilterQ(role);
    const baseCutoff = this.computeVelocityCutoff(velocity, role);
    const targetCutoff = superArt ? Math.min(19500, baseCutoff * 1.18 + 380) : baseCutoff;
    const attackStartCutoff = Math.min(targetCutoff, Math.max(420, targetCutoff * (superArt ? 0.52 : 0.62)));

    // Attack: combine global setting with per-slot Easy Edit knob (0..127 -> 0..900ms)
    const slotAttackMs = dsp.attack <= 8 ? this.settings.attackMs : Math.round((dsp.attack / 127) * 900);
    const attackSec =
      this.lowLatencyMode && slotAttackMs <= 12
        ? 0.001
        : Math.max(0.001, slotAttackMs / 1000);

    if (this.lowLatencyMode && slotAttackMs <= 12 && !superArt) {
      filter.frequency.setValueAtTime(targetCutoff, now);
    } else {
      filter.frequency.setValueAtTime(attackStartCutoff, now);
      filter.frequency.exponentialRampToValueAtTime(targetCutoff, now + Math.min(0.18, attackSec + (superArt ? 0.065 : 0.04)));
    }

    const gain = ctx.createGain();
    const velScale = Math.pow(Math.max(0.08, velocity / 127), 1.35);
    const zoneGain = Math.pow(10, (zone.gainDb || 0) / 20);
    const gainScale = options?.gainScale ?? 1.0;
    const targetPeak = Math.min(1.0, velScale * zoneGain * 0.94 * gainScale);

    const skipSec = options?.skipAttackMs ? Math.max(0, options.skipAttackMs / 1000) : 0;
    const safeOffset = skipSec > 0 ? Math.min(skipSec, Math.max(0, sample.buffer.duration - 0.015)) : 0;

    gain.gain.setValueAtTime(0.0001, now);
    if (safeOffset > 0) {
      gain.gain.linearRampToValueAtTime(targetPeak, now + (this.lowLatencyMode ? 0.005 : 0.012));
    } else {
      gain.gain.linearRampToValueAtTime(targetPeak, now + attackSec);
    }

    // Optional Decay shaping when Decay knob is lowered below neutral (64)
    if (dsp.decay < 60 && !options?.isLowerHold) {
      const decaySec = Math.max(0.05, (dsp.decay / 60) * 1.15);
      const sustainRatio = Math.max(0.18, dsp.decay / 64);
      gain.gain.setTargetAtTime(targetPeak * sustainRatio, now + attackSec, decaySec * 0.35);
    }

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, zone.pan || 0));

    source.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(strip.input);

    source.start(now, safeOffset);

    const voice: ActiveVoice = {
      role,
      source,
      filter,
      gain,
      panner,
      delayedVibratoGain,
      lfoSourceNode,
      zone,
      midiNote,
      rawNote,
      velocity,
      gainScale,
      isLowerHold: Boolean(options?.isLowerHold),
      isReleasing: false,
      isDisconnected: false,
      cleanupTimerId: null,
    };

    this.activeVoicesList.push(voice);

    source.onended = () => {
      this.disconnectVoice(voice);
    };

    return voice;
  }

  private disconnectVoice(voice: ActiveVoice): void {
    if (voice.isDisconnected) return;
    voice.isDisconnected = true;
    if (voice.cleanupTimerId !== null) {
      window.clearTimeout(voice.cleanupTimerId);
      voice.cleanupTimerId = null;
    }
    try {
      voice.source.onended = null;
      this.lfoDepthGain?.disconnect(voice.source.detune);
    } catch {
      // already disconnected
    }
    try {
      voice.lfoSourceNode.stop();
      voice.lfoSourceNode.disconnect();
    } catch {
      // already stopped
    }
    try {
      voice.source.disconnect();
    } catch {
      // already disconnected
    }
    try {
      voice.delayedVibratoGain.disconnect();
      voice.filter.disconnect();
      voice.gain.disconnect();
      voice.panner.disconnect();
    } catch {
      // already disconnected
    }
    this.activeVoicesList = this.activeVoicesList.filter((v) => v !== voice);
    if (this.monoVoice === voice) this.monoVoice = null;
    if (this.layerMonoVoice === voice) this.layerMonoVoice = null;
    if (this.polyVoices.get(voice.rawNote) === voice) this.polyVoices.delete(voice.rawNote);
    if (this.layerPolyVoices.get(voice.rawNote) === voice) this.layerPolyVoices.delete(voice.rawNote);
    if (this.lowerVoices.get(voice.rawNote) === voice) this.lowerVoices.delete(voice.rawNote);
    this.auditionVoices = this.auditionVoices.filter((v) => v !== voice);
  }

  private forceStopVoice(voice: ActiveVoice): void {
    if (voice.isDisconnected) return;
    voice.isReleasing = true;
    try {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(0, now);
      }
      voice.source.stop();
    } catch {
      // source already stopped
    }
    this.disconnectVoice(voice);
  }

  private releaseVoice(voice: ActiveVoice, fast = false, customRelSec?: number): void {
    if (!this.ctx || voice.isReleasing || voice.isDisconnected) return;
    voice.isReleasing = true;
    const now = this.ctx.currentTime;
    const dsp = this.slotDsp[voice.role];
    const slotRelSec =
      dsp.release === 42
        ? Math.max(0.015, this.settings.releaseMs / 1000)
        : Math.max(0.015, (dsp.release / 127) * 2.8);
    const relSec =
      customRelSec !== undefined
        ? Math.max(0.008, customRelSec)
        : fast
          ? 0.025
          : slotRelSec;

    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + relSec);
      voice.source.stop(now + relSec + 0.03);
    } catch {
      this.disconnectVoice(voice);
      return;
    }

    voice.cleanupTimerId = window.setTimeout(() => {
      this.disconnectVoice(voice);
    }, Math.ceil((relSec + 0.08) * 1000));
  }

  private computeGlideSec(role: VoiceRole): number {
    const dsp = this.slotDsp[role];
    if (!dsp.portamentoEnabled) return 0;
    const knobMs = dsp.portamentoTime === 24 ? this.settings.glideMs : (dsp.portamentoTime / 127) * 450;
    return knobMs <= 2 ? 0 : knobMs / 1000;
  }

  private glideMonoVoice(
    voice: ActiveVoice,
    rawNote: number,
    midiNote: number,
    velocity: number
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const dsp = this.slotDsp[voice.role];
    voice.midiNote = midiNote;
    voice.rawNote = rawNote;
    voice.velocity = velocity;

    voice.filter.frequency.setTargetAtTime(this.computeVelocityCutoff(velocity, voice.role), now, 0.025);
    const velScale = Math.pow(Math.max(0.08, velocity / 127), 1.35);
    const zoneGain = Math.pow(10, (voice.zone.gainDb || 0) / 20);
    voice.gain.gain.setTargetAtTime(Math.min(1.0, velScale * zoneGain * 0.94 * voice.gainScale), now, 0.02);

    const lfoDepthCents = (dsp.lfoDepth / 127) * 42;
    const lfoDelaySec = Math.max(0.02, (dsp.lfoDelay / 127) * 0.9);
    voice.delayedVibratoGain.gain.cancelScheduledValues(now);
    voice.delayedVibratoGain.gain.setValueAtTime(0, now);
    if (lfoDepthCents > 0.2) {
      voice.delayedVibratoGain.gain.setValueAtTime(0, now + lfoDelaySec);
      voice.delayedVibratoGain.gain.linearRampToValueAtTime(lfoDepthCents, now + lfoDelaySec + 0.35);
    }

    const targetRate = this.computePlaybackRate(midiNote, voice.zone, voice.role);
    const glideSec = this.computeGlideSec(voice.role);
    voice.source.playbackRate.cancelScheduledValues(now);
    voice.source.playbackRate.setValueAtTime(voice.source.playbackRate.value, now);
    if (glideSec <= 0.002) {
      voice.source.playbackRate.setValueAtTime(targetRate, now);
    } else {
      voice.source.playbackRate.exponentialRampToValueAtTime(targetRate, now + glideSec);
    }
  }

  private triggerLayerNoteOn(rawNote: number, midiNote: number, velocity: number, isLegato: boolean): void {
    if (!this.layerLoaded || this.layerVolume <= 0.001) return;

    if (this.settings.playMode === 'mono') {
      if (this.layerMonoVoice && !this.layerMonoVoice.isReleasing) {
        const nextZone = this.selectZone(midiNote, velocity, this.layerLoaded);
        const zoneChanged =
          nextZone &&
          (nextZone.sampleId !== this.layerMonoVoice.zone.sampleId ||
            Math.abs(midiNote - this.layerMonoVoice.midiNote) > 7);
        if (zoneChanged && nextZone) {
          this.releaseVoice(this.layerMonoVoice, true);
          const v = this.createVoice(rawNote, midiNote, velocity, nextZone, this.layerLoaded, {
            skipAttackMs: 35,
            gainScale: this.layerVolume * this.upperVolume,
            isLayer: true,
          });
          if (v) this.layerMonoVoice = v;
        } else {
          this.glideMonoVoice(this.layerMonoVoice, rawNote, midiNote, velocity);
        }
        return;
      }
      const zone = this.selectZone(midiNote, velocity, this.layerLoaded);
      if (!zone) return;
      const v = this.createVoice(rawNote, midiNote, velocity, zone, this.layerLoaded, {
        skipAttackMs: isLegato ? 35 : 0,
        gainScale: this.layerVolume * this.upperVolume,
        isLayer: true,
      });
      if (v) this.layerMonoVoice = v;
    } else {
      const existing = this.layerPolyVoices.get(rawNote);
      if (existing) this.releaseVoice(existing, true);
      const zone = this.selectZone(midiNote, velocity, this.layerLoaded);
      if (!zone) return;
      const v = this.createVoice(rawNote, midiNote, velocity, zone, this.layerLoaded, {
        gainScale: this.layerVolume * this.upperVolume,
        isLayer: true,
      });
      if (v) this.layerPolyVoices.set(rawNote, v);
    }
  }

  public noteOn(rawNote: number, velocity = 100): void {
    if (velocity <= 0) return;
    this.ensureContext();
    this.sustainedNotes.delete(rawNote);

    const transpose = this.settings.transpose ?? 0;
    const splitEnabled = Boolean(this.settings.splitEnabled);
    const splitPoint = this.settings.splitPoint ?? 60;

    // Keyboard Split: Left Hand (Lower) with Korg-style Memory / Hold
    if (splitEnabled && rawNote < splitPoint) {
      if (!this.lowerLoaded || this.lowerVolume <= 0.001) return;
      if (this.settings.lowerHold && this.heldLowerNotes.size === 0 && this.lowerVoices.size > 0) {
        // Starting a new left-hand note/chord: smoothly stop the previous latched Lower chord
        for (const [prevNote, prevVoice] of this.lowerVoices.entries()) {
          this.sustainedNotes.delete(prevNote);
          this.releaseVoice(prevVoice, true, 0.02);
        }
        this.lowerVoices.clear();
      }
      this.heldLowerNotes.add(rawNote);
      const lowerOct = this.settings.lowerOctave ?? 0;
      const lowerMidi = Math.max(0, Math.min(127, rawNote + lowerOct * 12 + transpose));
      const existing = this.lowerVoices.get(rawNote);
      if (existing) this.releaseVoice(existing, true, 0.02);
      const zone = this.selectZone(lowerMidi, velocity, this.lowerLoaded);
      const isHold = Boolean(this.settings.lowerHold);
      if (zone) {
        const v = this.createVoice(rawNote, lowerMidi, velocity, zone, this.lowerLoaded, {
          gainScale: this.lowerVolume,
          isLowerHold: isHold,
          role: 'lower',
        });
        if (v) this.lowerVoices.set(rawNote, v);
      }
      this.emitTelemetry();
      return;
    }

    if (!this.loaded) return;
    const midiNote = Math.max(0, Math.min(127, rawNote + this.settings.octaveShift * 12 + transpose));

    if (this.settings.playMode === 'mono') {
      const hadActiveLegatoNote = this.monoNoteStack.length > 0;
      this.monoNoteStack = this.monoNoteStack.filter((item) => item.rawNote !== rawNote);
      this.monoNoteStack.push({ rawNote, velocity });

      if (this.monoVoice && !this.monoVoice.isReleasing && this.ctx) {
        const nextZone = this.selectZone(midiNote, velocity);
        const zoneChanged =
          nextZone &&
          (nextZone.sampleId !== this.monoVoice.zone.sampleId ||
            Math.abs(midiNote - this.monoVoice.midiNote) > 7);

        if (zoneChanged && nextZone) {
          this.releaseVoice(this.monoVoice, true);
          const legatoVoice = this.createVoice(rawNote, midiNote, velocity, nextZone, undefined, {
            skipAttackMs: 35,
            gainScale: this.upperVolume,
          });
          if (legatoVoice) this.monoVoice = legatoVoice;
        } else {
          this.glideMonoVoice(this.monoVoice, rawNote, midiNote, velocity);
        }
        this.triggerLayerNoteOn(rawNote, midiNote, velocity, true);
        this.emitTelemetry();
        return;
      }

      const zone = this.selectZone(midiNote, velocity);
      if (zone) {
        const voice = this.createVoice(rawNote, midiNote, velocity, zone, undefined, {
          skipAttackMs: hadActiveLegatoNote ? 35 : 0,
          gainScale: this.upperVolume,
        });
        if (voice) this.monoVoice = voice;
      }
      this.triggerLayerNoteOn(rawNote, midiNote, velocity, hadActiveLegatoNote);
      this.emitTelemetry();
    } else {
      const existing = this.polyVoices.get(rawNote);
      if (existing) this.releaseVoice(existing, true);

      const zone = this.selectZone(midiNote, velocity);
      if (zone) {
        const voice = this.createVoice(rawNote, midiNote, velocity, zone, undefined, {
          gainScale: this.upperVolume,
        });
        if (voice) this.polyVoices.set(rawNote, voice);
      }
      this.triggerLayerNoteOn(rawNote, midiNote, velocity, false);
      this.emitTelemetry();
    }
  }

  private releaseNoteNow(rawNote: number): void {
    const lowerVoice = this.lowerVoices.get(rawNote);
    if (lowerVoice) {
      this.heldLowerNotes.delete(rawNote);
      if (this.settings.lowerHold) {
        this.emitTelemetry();
        return;
      }
      this.releaseVoice(lowerVoice);
      this.lowerVoices.delete(rawNote);
      this.emitTelemetry();
      return;
    }
    this.heldLowerNotes.delete(rawNote);
    if (this.settings.playMode === 'mono') this.noteOffMono(rawNote);
    else this.noteOffPoly(rawNote);
  }

  public noteOff(rawNote: number): void {
    if (this.heldLowerNotes.has(rawNote)) {
      this.heldLowerNotes.delete(rawNote);
      if (this.settings.lowerHold) {
        this.emitTelemetry();
        return;
      }
    } else if (this.settings.lowerHold && this.lowerVoices.has(rawNote)) {
      return;
    }
    if (this.sustainPedal) {
      this.sustainedNotes.add(rawNote);
      return;
    }
    this.releaseNoteNow(rawNote);
  }

  private noteOffMono(rawNote: number): void {
    this.monoNoteStack = this.monoNoteStack.filter((item) => item.rawNote !== rawNote);
    if (this.monoNoteStack.length > 0 && this.ctx) {
      const prev = this.monoNoteStack[this.monoNoteStack.length - 1];
      const transpose = this.settings.transpose ?? 0;
      const prevMidi = Math.max(0, Math.min(127, prev.rawNote + this.settings.octaveShift * 12 + transpose));
      const now = this.ctx.currentTime;
      const slideBack = (v: ActiveVoice) => {
        if (v.isReleasing) return;
        v.rawNote = prev.rawNote;
        v.midiNote = prevMidi;
        v.velocity = prev.velocity;
        const targetRate = this.computePlaybackRate(prevMidi, v.zone, v.role);
        v.source.playbackRate.cancelScheduledValues(now);
        v.source.playbackRate.setValueAtTime(v.source.playbackRate.value, now);
        const effGlide = this.computeGlideSec(v.role);
        if (effGlide <= 0.002) {
          v.source.playbackRate.setValueAtTime(targetRate, now);
        } else {
          v.source.playbackRate.exponentialRampToValueAtTime(targetRate, now + effGlide);
        }
      };
      if (this.monoVoice) slideBack(this.monoVoice);
      if (this.layerMonoVoice) slideBack(this.layerMonoVoice);
      this.emitTelemetry();
      return;
    }

    if (this.monoVoice) {
      this.releaseVoice(this.monoVoice);
      this.monoVoice = null;
    }
    if (this.layerMonoVoice) {
      this.releaseVoice(this.layerMonoVoice);
      this.layerMonoVoice = null;
    }
    this.emitTelemetry();
  }

  private noteOffPoly(rawNote: number): void {
    const voice = this.polyVoices.get(rawNote);
    if (voice) {
      this.releaseVoice(voice);
      this.polyVoices.delete(rawNote);
    }
    const layerVoice = this.layerPolyVoices.get(rawNote);
    if (layerVoice) {
      this.releaseVoice(layerVoice);
      this.layerPolyVoices.delete(rawNote);
    }
    this.emitTelemetry();
  }

  public auditionZone(zone: ZoneMetadata): void {
    if (!this.loaded) return;
    this.ensureContext();
    const voice = this.createVoice(zone.rootKey, zone.rootKey, Math.min(115, zone.highVel || 108), zone);
    if (!voice) return;
    window.setTimeout(() => {
      this.releaseVoice(voice);
    }, 850);
  }

  public stopAudition(): void {
    for (const id of this.auditionTimers) {
      window.clearTimeout(id);
    }
    this.auditionTimers = [];
    for (const v of this.auditionVoices) {
      this.releaseVoice(v, true);
    }
    this.auditionVoices = [];
  }

  /**
   * Plays an expressive real-PCM audition through the full Kronos DSP chain
   * (Dynamic Lowpass Filter + 3-Band Warm EQ + Stereo Chorus + Hall Reverb).
   */
  public auditionInstrumentQuick(preview: LoadedInstrument, onFinished?: () => void): void {
    this.stopAudition();
    this.ensureContext();

    const phrase: Array<[number, number]> =
      preview.instrument.zones.length > 0
        ? [
            [62, 82],  // Warm soft note
            [65, 102], // Expressive mid note
            [69, 122], // Sparkling bright note
          ]
        : [[60, 104]];
    const stepMs = 460;
    const holdMs = 400;

    phrase.forEach(([midiNote, vel], idx) => {
      const tStart = window.setTimeout(() => {
        const zone = this.selectZone(midiNote, vel, preview);
        if (!zone) return;
        const voice = this.createVoice(midiNote, midiNote, vel, zone, preview);
        if (!voice) return;
        this.auditionVoices.push(voice);

        const tStop = window.setTimeout(() => {
          this.releaseVoice(voice);
          this.auditionVoices = this.auditionVoices.filter((item) => item !== voice);
          if (idx === phrase.length - 1) onFinished?.();
        }, holdMs);
        this.auditionTimers.push(tStop);
      }, idx * stepMs);
      this.auditionTimers.push(tStart);
    });
  }

  /** Stops ONLY Upper (right hand) voices — keeps Lower playing untouched when Lower Lock is ON. */
  public panicUpperOnly(): void {
    this.stopAudition();
    this.monoNoteStack = [];
    for (const note of Array.from(this.sustainedNotes)) {
      if (!this.lowerVoices.has(note)) {
        this.sustainedNotes.delete(note);
      }
    }
    if (this.monoVoice) {
      this.releaseVoice(this.monoVoice, true);
      this.monoVoice = null;
    }
    if (this.layerMonoVoice) {
      this.releaseVoice(this.layerMonoVoice, true);
      this.layerMonoVoice = null;
    }
    for (const v of this.polyVoices.values()) {
      this.releaseVoice(v, true);
    }
    this.polyVoices.clear();
    for (const v of this.layerPolyVoices.values()) {
      this.releaseVoice(v, true);
    }
    this.layerPolyVoices.clear();
    this.emitTelemetry();
  }

  public panic(): void {
    this.panicUpperOnly();
    this.sustainedNotes.clear();
    for (const v of this.lowerVoices.values()) {
      this.releaseVoice(v, true, 0.02);
    }
    this.lowerVoices.clear();
    this.heldLowerNotes.clear();
    this.emitTelemetry();
  }

  public getMeterData(): { rms: number; peak: number; peakHold: number; waveform: Float32Array } {
    if (!this.analyser) {
      return { rms: 0, peak: 0, peakHold: 0, waveform: this.analyserFloatBuf };
    }
    this.analyser.getFloatTimeDomainData(this.analyserFloatBuf);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.analyserFloatBuf.length; i++) {
      const a = Math.abs(this.analyserFloatBuf[i]);
      sumSq += a * a;
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sumSq / this.analyserFloatBuf.length);
    const now = performance.now();
    if (peak > this.peakHold || now - this.peakDecayTs > 1100) {
      this.peakHold = peak;
      this.peakDecayTs = now;
    } else {
      this.peakHold = Math.max(peak, this.peakHold * 0.94);
    }
    return { rms, peak, peakHold: this.peakHold, waveform: this.analyserFloatBuf };
  }

  public getTelemetry(): VoiceTelemetry {
    const active =
      this.settings.playMode === 'mono'
        ? this.monoVoice && !this.monoVoice.isReleasing
          ? this.monoVoice
          : null
        : Array.from(this.polyVoices.values()).pop() || null;

    const playingCount =
      (this.monoVoice && !this.monoVoice.isReleasing ? 1 : 0) +
      (this.layerMonoVoice && !this.layerMonoVoice.isReleasing ? 1 : 0) +
      this.polyVoices.size +
      this.layerPolyVoices.size +
      this.lowerVoices.size;

    const lowerPlayingCount = this.lowerVoices.size;

    if (!active) {
      return {
        activeNote: null,
        activeNoteName: '--',
        frequencyHz: 0,
        tashreeqCents: 0,
        activeZoneName: '--',
        activeZoneRoot: null,
        activeZoneLoop: false,
        activeZoneRate: null,
        velocity: 0,
        playingCount: lowerPlayingCount,
        lowerPlayingCount,
      };
    }

    const pc = ((active.midiNote % 12) + 12) % 12;
    const tashreeq = this.tashreeqCents[pc] || 0;
    const bendCents = this.pitchBend * this.slotDsp[active.role].pbSensitivity * 100;
    const freq = midiToFrequencyHz(active.midiNote, tashreeq + active.zone.fineTune + bendCents);

    return {
      activeNote: active.midiNote,
      activeNoteName: midiToNoteName(active.midiNote),
      frequencyHz: freq,
      tashreeqCents: tashreeq,
      activeZoneName: active.zone.name,
      activeZoneRoot: active.zone.rootKey,
      activeZoneLoop: active.zone.loopEnabled,
      activeZoneRate: active.zone.sampleRate,
      velocity: active.velocity,
      playingCount,
      lowerPlayingCount,
    };
  }

  private emitTelemetry(): void {
    if (this.onTelemetry) {
      this.onTelemetry(this.getTelemetry());
    }
  }

  public dispose(): void {
    this.stopKeepAlive();
    this.panic();
    for (const v of [...this.activeVoicesList]) {
      this.forceStopVoice(v);
    }
    try {
      this.lfoSource?.stop();
      this.chorusLfoSrc?.stop();
      this.mfx1Bus?.disconnect();
      this.mfx1WetGain?.disconnect();
      this.mfx2Bus?.disconnect();
      this.mfx2DelayL?.disconnect();
      this.mfx2DelayR?.disconnect();
      this.mfx2FeedbackL?.disconnect();
      this.mfx2FeedbackR?.disconnect();
      this.mfx2WetGain?.disconnect();
      this.mfx2ToMfx1Gain?.disconnect();
      this.mfx3Bus?.disconnect();
      this.reverbDelayL?.disconnect();
      this.reverbDelayR?.disconnect();
      this.reverbFeedbackL?.disconnect();
      this.reverbFeedbackR?.disconnect();
      if (this.strips) {
        for (const r of ['upper', 'layer', 'lower'] as VoiceRole[]) {
          const s = this.strips[r];
          s.input.disconnect();
          s.gain.disconnect();
          s.pan.disconnect();
          s.eqLow.disconnect();
          s.eqMid.disconnect();
          s.eqHigh.disconnect();
          s.dryTap.disconnect();
          s.send1.disconnect();
          s.send2.disconnect();
          s.send3.disconnect();
        }
        this.strips = null;
      }
    } catch {
      // ignore
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
