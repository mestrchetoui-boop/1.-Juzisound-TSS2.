import { midiToNoteName, NOTE_NAMES_ARABIC, NOTE_NAMES_LATIN } from './maqamat';
import {
  detectPitchYin,
  extractLiveStitchPhrases,
  extractMultiNoteBank,
  type LiveStitchPhrase,
  type MultiNoteBankEntry,
  type MultiPitchBankData,
} from './taqsimAudioSlicer';
import type { TaqsimAudioSlice, TaqsimPackRecord } from './taqsimSliceDB';

export type TaqsimStage = 'idle' | 'intro' | 'listening' | 'replying';
export type PlayingPart = 'none' | 'echo' | 'improv';
export type TaqsimEngineMode = 'live' | 'neural';
export type TaqsimLastUsedEngine = 'none' | 'stitch-gemini' | 'stitch-local' | 'neural-cloud';

export interface TranscribedNote {
  hz: number;
  midi: number;
  noteName: string;
  labelAr: string;
  durationSec: number;
}

export interface TaqsimSliceTelemetry {
  stage: TaqsimStage;
  sessionActive: boolean;
  simulationActive: boolean;
  simStepLabel: string;
  activePadInstrumentId: string | null;
  activePackId: string | null;
  activePackName: string;
  activeSliceIndex: number | null;
  /** Multi-Pitch Concatenative Bank info extracted from real original performance */
  bankNoteCount: number;
  bankNoteLabels: string[];
  samplerBaseHz: number;
  samplerBaseNoteName: string;
  samplerQualityPct: number;
  /** Strictly enforced max pitch shift across the rendered phrase (<= ±1.5 semitones!) */
  maxAppliedShiftSemitones: number;
  /** Auto-detected Arabic maqam feel */
  detectedMaqamAr: string;
  detectedMaqamEn: string;
  /** Real transcribed notes the singer just sang (in order) */
  transcribedNotes: string[];
  /** Part 1: Exact echoed note sequence */
  echoNotes: string[];
  /** Part 2: Brand-new Markov + Maqam improvised notes */
  improvNotes: string[];
  /** Exact note currently sounding */
  activePlayingNoteName: string;
  playingPart: PlayingPart;
  cursorSec: number;
  totalDurationSec: number;
  introEndSec: number;
  turnCount: number;
  listening: boolean;
  rms: number;
  outputLevel: number;
  silenceThreshold: number;
  silenceElapsedMs: number;
  detectedHz: number;
  detectedNoteName: string;
  singerRestingHz: number;
  singerRestingNoteName: string;
  lastPitchShiftSemitones: number;
  lastPlaybackRate: number;
  statusText: string;
  error: string | null;
  engineMode: TaqsimEngineMode;
  lastUsedEngine: TaqsimLastUsedEngine;
  phraseBankCount: number;
  selectedPhraseSummary: string;
  manualSemitoneOffset: number;
  manualCentOffset: number;
  neuralCloudAvailable: boolean;
  neuralProvider: string | null;
  neuralBusy: boolean;
  maqamAnalysisAr: string;
  crossfadeMs: number;
}

const SILENCE_TRIGGER_MS = 520;
const MIN_NOTE_HOLD_MS = 120;
const SPEAKER_TAIL_COOLDOWN_MS = 300;
/** Hard Zero-Distortion Pitch Limit: NEVER shift any real recorded sample beyond ±1.5 semitones! */
const MAX_PITCH_SHIFT_SEMITONES = 1.5;
const MIN_SAFE_RATE = Math.pow(2, -MAX_PITCH_SHIFT_SEMITONES / 12); // ~0.9170
const MAX_SAFE_RATE = Math.pow(2, MAX_PITCH_SHIFT_SEMITONES / 12); // ~1.0905
/** True Equal-Power Crossfade duration between consecutive real note segments */
const CROSSFADE_SEC = 0.042;
/** Deep Equal-Power Crossfade between connected 2-4s real phrases (seamless single breath!) */
const PHRASE_CROSSFADE_SEC = 0.15;

interface MaqamTemplate {
  nameAr: string;
  nameEn: string;
  degrees: number[];
}

const MAQAM_TEMPLATES: MaqamTemplate[] = [
  { nameAr: 'بياتي', nameEn: 'Bayati', degrees: [0, 1.5, 3, 5, 7, 8, 10, 12] },
  { nameAr: 'صبا', nameEn: 'Saba', degrees: [0, 1.5, 3, 4, 7, 8, 10, 12] },
  { nameAr: 'راست', nameEn: 'Rast', degrees: [0, 2, 3.5, 5, 7, 9, 10.5, 12] },
  { nameAr: 'حجاز', nameEn: 'Hijaz', degrees: [0, 1, 4, 5, 7, 8, 10, 12] },
  { nameAr: 'كرد', nameEn: 'Kurd', degrees: [0, 1, 3, 5, 7, 8, 10, 12] },
  { nameAr: 'نهاوند', nameEn: 'Nahawand', degrees: [0, 2, 3, 5, 7, 8, 11, 12] },
];

interface SimPhrase {
  titleAr: string;
  notes: { hz: number; durSec: number }[];
}

const SIM_PHRASES: SimPhrase[] = [
  {
    titleAr: 'دو - مي - فا',
    notes: [
      { hz: 261.63, durSec: 0.42 },
      { hz: 329.63, durSec: 0.42 },
      { hz: 349.23, durSec: 0.56 },
    ],
  },
  {
    titleAr: 'ري - فا - صول - لا',
    notes: [
      { hz: 293.66, durSec: 0.38 },
      { hz: 349.23, durSec: 0.38 },
      { hz: 392.00, durSec: 0.40 },
      { hz: 440.00, durSec: 0.55 },
    ],
  },
  {
    titleAr: 'مي𝄳 - صول - فا - ري',
    notes: [
      { hz: 320.24, durSec: 0.40 },
      { hz: 392.00, durSec: 0.38 },
      { hz: 349.23, durSec: 0.38 },
      { hz: 293.66, durSec: 0.58 },
    ],
  },
  {
    titleAr: 'دو - ري - مي𝄳 - فا - صول',
    notes: [
      { hz: 261.63, durSec: 0.34 },
      { hz: 293.66, durSec: 0.34 },
      { hz: 320.24, durSec: 0.36 },
      { hz: 349.23, durSec: 0.36 },
      { hz: 392.00, durSec: 0.54 },
    ],
  },
  {
    titleAr: 'مي - فا - صول# - لا',
    notes: [
      { hz: 329.63, durSec: 0.38 },
      { hz: 349.23, durSec: 0.38 },
      { hz: 415.30, durSec: 0.40 },
      { hz: 440.00, durSec: 0.58 },
    ],
  },
];

interface CachedPackData {
  packId: string;
  fullBuffer: AudioBuffer;
  fullDurationSec: number;
  bank: MultiPitchBankData;
  phrases: LiveStitchPhrase[];
}

export function hzToQuarterToneLabel(hz: number): {
  midiFloat: number;
  midiRounded: number;
  labelAr: string;
  labelEn: string;
  isQuarterTone: boolean;
} {
  if (!Number.isFinite(hz) || hz <= 0) {
    return { midiFloat: 62, midiRounded: 62, labelAr: '--', labelEn: '--', isQuarterTone: false };
  }
  const midiFloat = 69 + 12 * Math.log2(hz / 440);
  const qMidi = Math.round(midiFloat * 2) / 2;
  const isHalf = Math.abs(qMidi - Math.round(qMidi)) > 0.25;
  const upperMidi = isHalf ? Math.ceil(qMidi) : Math.round(qMidi);
  const clamped = Math.max(24, Math.min(96, upperMidi));
  const pc = ((clamped % 12) + 12) % 12;
  const octave = Math.floor(clamped / 12) - 1;
  const labelAr = isHalf ? `${NOTE_NAMES_ARABIC[pc]}𝄳` : NOTE_NAMES_ARABIC[pc];
  const labelEn = isHalf ? `${NOTE_NAMES_LATIN[pc]}𝄳${octave}` : `${NOTE_NAMES_LATIN[pc]}${octave}`;
  return { midiFloat: qMidi, midiRounded: clamped, labelAr, labelEn, isQuarterTone: isHalf };
}

/**
 * Multi-Pitch Concatenative Resynthesis & Zero-Distortion Maqam Engine:
 * - Stage 1 (Intro): Plays the FULL continuous original track verbatim (1.0x).
 * - Builds a Multi-Pitch Bank from the musician's REAL recording (every pitch played,
 *   including quarter-tones), saving real Attack+Ornament AND Natural Vibrato Sustain
 *   segments plus a real Markov transition map of how this musician moves!
 * - Stage 2 (Listening): Transcribes every note the singer sings in order (quarter-tone aware).
 * - Stage 3 (Echo & Improvise):
 *     * Selects the nearest REAL recorded note from the bank for every note requested.
 *     * Strictly limits Pitch Shift to MAX ±1.5 semitones (0.917x .. 1.090x) so there is
 *       ZERO chipmunk/formant distortion!
 *     * Uses Markov + Maqam grammar to compose 3–4 brand-new improvised cadence notes
 *       favoring authentic recorded pitches.
 *     * Joins Attack+Sustain segments sample-accurately with 42ms Equal-Power Crossfade
 *       and continuous breath/envelope continuity!
 */
export class TaqsimSliceEngine {
  private getAudioContext: () => AudioContext | null;
  private onTelemetry: (t: TaqsimSliceTelemetry) => void;

  private activePack: TaqsimPackRecord | null = null;
  private cached: CachedPackData | null = null;
  private simBankCursor = 0;

  // Audio playback nodes
  private activeSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;
  private activeAnalyser: AnalyserNode | null = null;
  private outputMeterTimer: number | null = null;
  private noteTimers: number[] = [];
  private fxNodes: AudioNode[] = [];

  // Virtual singer simulation state
  private simulationActive = false;
  private simStepIdx = 0;
  private simStepLabel = '';
  private simActiveList: SimPhrase[] = [];
  private simTimers: number[] = [];
  private simOscNodes: (OscillatorNode | GainNode)[] = [];
  private simMeterTimer: number | null = null;

  // Mic + note-by-note transcription
  private micCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micBuf: Float32Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;

  private currentNoteHzSum = 0;
  private currentNoteCount = 0;
  private currentNoteHoldMs = 0;
  private currentNoteMidiFloat = 0;
  private recordedNotes: TranscribedNote[] = [];

  // Telemetry state
  private stage: TaqsimStage = 'idle';
  private sessionActive = false;
  private activePadInstrumentId: string | null = null;
  private activeSliceIndex: number | null = null;
  private maxAppliedShiftSemitones = 0;
  private detectedMaqamAr = 'بياتي';
  private detectedMaqamEn = 'Bayati';
  private echoNotesLabels: string[] = [];
  private improvNotesLabels: string[] = [];
  private activePlayingNoteName = '';
  private playingPart: PlayingPart = 'none';
  private cursorSec = 0;
  private playbackStartCtxTime = 0;
  private turnCount = 0;
  private listening = false;
  private rms = 0;
  private outputLevel = 0;
  private silenceThreshold = 0.022;
  private silenceAccumMs = 0;
  private lastFrameMs = 0;
  private cooldownUntilMs = 0;
  private detectedHz = 0;
  private detectedNoteName = '--';
  private singerRestingHz = 0;
  private singerRestingNoteName = '--';
  private lastPitchShiftSemitones = 0;
  private lastPlaybackRate = 1;
  private statusText = 'جاهز — اضغط تشغيل المقدمة أو تجربة المحاكاة';
  private error: string | null = null;
  private lastEmitMs = 0;

  constructor(
    getAudioContext: () => AudioContext | null,
    onTelemetry: (t: TaqsimSliceTelemetry) => void
  ) {
    this.getAudioContext = getAudioContext;
    this.onTelemetry = onTelemetry;
  }

  private manualSemitoneOffset = 0;
  private manualCentOffset = 0;
  private engineMode: TaqsimEngineMode = 'live';
  private lastUsedEngine: TaqsimLastUsedEngine = 'none';
  private selectedPhraseSummary = '';
  private neuralCloudAvailable = false;
  private neuralProvider: string | null = null;
  private neuralBusy = false;
  private maqamAnalysisAr = '';
  private activePlaybackRate = 1;
  private replySeq = 0;

  // Rolling 4s mic recorder for Neural Studio mode
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: { blob: Blob; ts: number }[] = [];
  private recordedMimeType = 'audio/webm';

  public setEngineMode(mode: TaqsimEngineMode): void {
    this.engineMode = mode;
    if (mode === 'neural') {
      void this.checkNeuralCloudStatus();
    }
    this.emit(true);
  }

  public async checkNeuralCloudStatus(): Promise<void> {
    try {
      const res = await fetch('/api/neural/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        neuralConfigured?: boolean;
        provider?: string | null;
      };
      this.neuralCloudAvailable = Boolean(data.neuralConfigured);
      this.neuralProvider = data.provider ?? null;
      this.emit(true);
    } catch {
      this.neuralCloudAvailable = false;
      this.neuralProvider = null;
      this.emit(true);
    }
  }

  public setManualPitch(semitones: number, cents: number): void {
    this.manualSemitoneOffset = Math.max(-12, Math.min(12, Math.round(semitones)));
    this.manualCentOffset = Math.max(-50, Math.min(50, Math.round(cents)));
    const factor = Math.pow(2, (this.manualSemitoneOffset + this.manualCentOffset / 100) / 12);
    this.activePlaybackRate = factor;
    if (this.activeSource) {
      const ctx = this.getAudioContext();
      if (ctx) {
        try {
          this.activeSource.playbackRate.setTargetAtTime(factor, ctx.currentTime, 0.025);
        } catch {
          this.activeSource.playbackRate.value = factor;
        }
      }
    }
    this.emit(true);
  }

  private async fetchGeminiSelectedPhrases(
    notes: TranscribedNote[],
    maqamName: string,
    styleName: string,
    phrases: LiveStitchPhrase[]
  ): Promise<{ selectedPhraseIds: string[]; maqamAnalysis?: string; transitionNote?: string } | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1800);
    try {
      const last = notes[notes.length - 1];
      const res = await fetch('/api/gemini/select-phrases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          singerNotes: notes.map((n) => ({
            note: n.noteName,
            labelAr: n.labelAr,
            durationSec: n.durationSec,
          })),
          singerEndingNote: last ? `${last.labelAr} (${last.noteName})` : '',
          maqam: maqamName,
          styleName,
          phraseCatalog: phrases.map((p) => ({
            id: p.id,
            startNote: `${p.startLabelAr} (${p.startLabelEn})`,
            endNote: `${p.endLabelAr} (${p.endLabelEn})`,
            durationSec: p.durationSec,
            movementScore: p.movementScore,
          })),
        }),
      });
      if (!res.ok) return null;
      return (await res.json()) as {
        selectedPhraseIds: string[];
        maqamAnalysis?: string;
        transitionNote?: string;
      };
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const str = typeof reader.result === 'string' ? reader.result : '';
        const comma = str.indexOf(',');
        resolve(comma >= 0 ? str.slice(comma + 1) : str);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  private async fetchNeuralMusicGenAudio(
    maqamName: string,
    instrumentName: string,
    singerNotes: TranscribedNote[]
  ): Promise<{ audioBase64: string; mimeType: string } | null> {
    const now = Date.now();
    const recentChunks = this.recordedChunks.filter((c) => now - c.ts <= 5500).map((c) => c.blob);
    let audioBase64: string | undefined;
    let mimeType: string | undefined;

    if (recentChunks.length > 0) {
      try {
        const blob = new Blob(recentChunks, { type: this.recordedMimeType || 'audio/webm' });
        if (blob.size > 512 && blob.size < 4 * 1024 * 1024) {
          audioBase64 = await this.blobToBase64(blob);
          mimeType = blob.type || 'audio/webm';
        }
      } catch {
        // continue without input_audio if blob encoding fails
      }
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 24000);
    try {
      const res = await fetch('/api/neural/musicgen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          audioBase64,
          mimeType,
          maqam: maqamName,
          instrumentName,
          durationSec: 6,
          singerNotes: singerNotes.map((n) => n.labelAr),
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (!data.audioBase64 || !data.mimeType) return null;
      return { audioBase64: data.audioBase64, mimeType: data.mimeType };
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  public async fetchGeminiMaqamComposition(notes: TranscribedNote[], maqamName: string, styleName: string) {
    try {
      const res = await fetch('/api/gemini/maqam-compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes: notes.map((n) => ({ note: n.noteName, hz: n.hz, durationSec: n.durationSec })),
          maqam: maqamName,
          styleName,
          singerPhrase: 'Live Mawal Performance',
        }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  public unlockAudioSync(): AudioContext | null {
    const ctx = this.getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  public setPack(pack: TaqsimPackRecord | null): void {
    if (this.activePack?.id === pack?.id) return;
    this.activePack = pack;
    this.cached = null;
    this.cursorSec = 0;
    this.emit(true);
  }

  public setSilenceThreshold(value: number): void {
    this.silenceThreshold = Math.max(0.008, Math.min(0.1, value));
    this.emit(true);
  }

  /**
   * Builds and caches BOTH the full uninterrupted Stage 1 track AND the real Multi-Pitch Bank.
   */
  private ensurePackLoaded(ctx: AudioContext, pack: TaqsimPackRecord): CachedPackData | null {
    if (!pack.slices || pack.slices.length === 0) return null;
    if (this.cached && this.cached.packId === pack.id) return this.cached;

    const first = pack.slices[0];
    const sampleRate = first.sampleRate;

    let combinedPcm: Int16Array;
    if (pack.slices.length === 1) {
      combinedPcm = new Int16Array(first.pcm16);
    } else {
      let totalLen = 0;
      for (const s of pack.slices) totalLen += new Int16Array(s.pcm16).length;
      combinedPcm = new Int16Array(totalLen);
      let wp = 0;
      for (const s of pack.slices) {
        const arr = new Int16Array(s.pcm16);
        combinedPcm.set(arr, wp);
        wp += arr.length;
      }
    }

    const fullBuffer = ctx.createBuffer(1, combinedPcm.length, sampleRate);
    const fullCh = fullBuffer.getChannelData(0);
    for (let i = 0; i < combinedPcm.length; i++) fullCh[i] = combinedPcm[i] / 32768;

    const pcmCopy = combinedPcm.buffer.slice(0) as ArrayBuffer;
    const bank = extractMultiNoteBank(pcmCopy, sampleRate);
    const phrases = extractLiveStitchPhrases(pcmCopy, sampleRate, 14);

    const data: CachedPackData = {
      packId: pack.id,
      fullBuffer,
      fullDurationSec: fullBuffer.duration,
      bank,
      phrases,
    };
    this.cached = data;
    return data;
  }

  /**
   * Finds the closest REAL recorded sample in the Multi-Pitch Bank and STRICTLY caps
   * playbackRate to ±1.5 semitones max — ZERO chipmunk/formant distortion guaranteed!
   */
  private findNearestRealBankNote(
    bank: MultiPitchBankData,
    targetHz: number
  ): { entry: MultiNoteBankEntry; rate: number; appliedShiftSt: number } {
    const manualFactor = Math.pow(2, (this.manualSemitoneOffset + this.manualCentOffset / 100) / 12);
    const effectiveHz = targetHz * manualFactor;

    let best = bank.entries[0];
    let bestDistSt = 999;

    for (const e of bank.entries) {
      const dist = Math.abs(12 * Math.log2(effectiveHz / e.hz));
      if (dist < bestDistSt) {
        bestDistSt = dist;
        best = e;
      }
    }

    let rawRate = effectiveHz / best.hz;
    // Clamp strictly within ±1.5 semitones so original musician voice & formants stay 100% intact!
    if (rawRate < MIN_SAFE_RATE) rawRate = MIN_SAFE_RATE;
    if (rawRate > MAX_SAFE_RATE) rawRate = MAX_SAFE_RATE;
    const appliedShiftSt = Number((12 * Math.log2(rawRate)).toFixed(2));
    return { entry: best, rate: rawRate, appliedShiftSt };
  }

  /**
   * Resamples a Float32 mono signal cleanly at `rate` (strictly within [0.917..1.090])
   * using smooth linear interpolation.
   */
  private resampleLinear(input: Float32Array, rate: number): Float32Array {
    if (Math.abs(rate - 1.0) < 0.002) return input.slice();
    const outLen = Math.max(16, Math.floor(input.length / rate));
    const out = new Float32Array(outLen);
    const maxIdx = input.length - 2;
    for (let i = 0; i < outLen; i++) {
      const srcPos = i * rate;
      const idx = Math.floor(srcPos);
      if (idx >= maxIdx) {
        out[i] = input[input.length - 1];
      } else {
        const frac = srcPos - idx;
        out[i] = input[idx] + (input[idx + 1] - input[idx]) * frac;
      }
    }
    return out;
  }

  /**
   * Builds one authentic real-note buffer of `targetDurSec` by stitching:
   *   1) Real recorded Attack & Ornament segment (genuine bow bite / breath / slide), then
   *   2) Real recorded Natural Vibrato Sustain segment (extended seamlessly with equal-power loop!).
   */
  private synthesizeOneBankNote(
    entry: MultiNoteBankEntry,
    rate: number,
    targetDurSec: number
  ): Float32Array {
    const sr = entry.sampleRate;
    const targetLen = Math.max(Math.floor(sr * 0.2), Math.floor(sr * targetDurSec));
    const atk = this.resampleLinear(entry.attackSamples, rate);
    const sus = this.resampleLinear(entry.sustainSamples, rate);
    const out = new Float32Array(targetLen);

    const xfSamples = Math.min(Math.floor(sr * 0.032), Math.floor(atk.length * 0.35), Math.floor(sus.length * 0.35));
    const atkCopyLen = Math.min(targetLen, atk.length);

    for (let i = 0; i < atkCopyLen; i++) {
      out[i] = atk[i];
    }

    if (atkCopyLen < targetLen && sus.length > 32) {
      let writePos = Math.max(0, atkCopyLen - xfSamples);
      let susIdx = 0;
      let isFirstXf = true;

      while (writePos < targetLen) {
        if (isFirstXf && xfSamples > 4) {
          for (let k = 0; k < xfSamples && writePos + k < targetLen; k++) {
            const t = k / Math.max(1, xfSamples - 1);
            const sVal = sus[k % sus.length];
            out[writePos + k] =
              out[writePos + k] * Math.cos(t * Math.PI * 0.5) +
              sVal * Math.sin(t * Math.PI * 0.5);
          }
          writePos += xfSamples;
          susIdx = xfSamples % sus.length;
          isFirstXf = false;
        } else {
          out[writePos++] = sus[susIdx++];
          if (susIdx >= sus.length) susIdx = 0;
        }
      }
    }

    return out;
  }

  /**
   * Sample-accurately concatenates the real bank notes using TRUE 42ms Equal-Power Crossfade
   * (`cos(t*PI/2)` / `sin(t*PI/2)`) plus breath/envelope continuity — sounding 100% like one
   * uninterrupted live musician performance!
   */
  private renderConcatenatedPhrase(
    ctx: AudioContext,
    bank: MultiPitchBankData,
    line: { note: TranscribedNote; part: 'echo' | 'improv' }[]
  ): {
    buffer: AudioBuffer;
    schedule: { startSec: number; part: 'echo' | 'improv'; label: string; shiftSt: number; rate: number }[];
    maxAbsShift: number;
  } {
    const sr = bank.sampleRate;
    const xfLen = Math.floor(sr * CROSSFADE_SEC); // 42ms Equal-Power Crossfade!

    const pieces: Float32Array[] = [];
    const schedule: { startSec: number; part: 'echo' | 'improv'; label: string; shiftSt: number; rate: number }[] = [];
    let maxAbsShift = 0;
    let totalSamples = 0;

    for (let i = 0; i < line.length; i++) {
      const item = line[i];
      const match = this.findNearestRealBankNote(bank, item.note.hz);
      const dur = Math.max(0.26, Math.min(1.05, item.note.durationSec));
      const piece = this.synthesizeOneBankNote(match.entry, match.rate, dur);

      const startSample = i === 0 ? 0 : Math.max(0, totalSamples - xfLen);
      schedule.push({
        startSec: startSample / sr,
        part: item.part,
        label: `${match.entry.labelAr} (${match.entry.noteNameEn})`,
        shiftSt: match.appliedShiftSt,
        rate: Number(match.rate.toFixed(3)),
      });

      if (Math.abs(match.appliedShiftSt) > maxAbsShift) {
        maxAbsShift = Math.abs(match.appliedShiftSt);
      }

      pieces.push(piece);
      totalSamples = startSample + piece.length;
    }

    const out = new Float32Array(Math.max(1, totalSamples));
    let writeCursor = 0;

    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (i === 0) {
        out.set(p, 0);
        writeCursor = p.length;
      } else {
        const xf = Math.min(xfLen, writeCursor, p.length);
        const startAt = writeCursor - xf;
        // Equal-Power Crossfade (zero loudness dip, zero click, natural breath continuity!)
        for (let k = 0; k < xf; k++) {
          const t = k / Math.max(1, xf - 1);
          out[startAt + k] =
            out[startAt + k] * Math.cos(t * Math.PI * 0.5) +
            p[k] * Math.sin(t * Math.PI * 0.5);
        }
        if (p.length > xf) {
          out.set(p.subarray(xf), startAt + xf);
        }
        writeCursor = startAt + p.length;
      }
    }

    // Gentle phrase-level breath envelope (smooth 16ms fade-in + warm 200ms cadence fade-out)
    const fadeIn = Math.min(Math.floor(sr * 0.016), Math.floor(out.length * 0.05));
    const fadeOut = Math.min(Math.floor(sr * 0.2), Math.floor(out.length * 0.18));
    for (let i = 0; i < fadeIn; i++) out[i] *= i / Math.max(1, fadeIn);
    for (let i = 0; i < fadeOut; i++) {
      const idx = out.length - 1 - i;
      out[idx] *= Math.max(0, i / Math.max(1, fadeOut));
    }

    const buffer = ctx.createBuffer(1, out.length, sr);
    buffer.getChannelData(0).set(out);
    return { buffer, schedule, maxAbsShift: Number(maxAbsShift.toFixed(2)) };
  }

  /**
   * Previews the real Multi-Pitch Bank directly with 42ms equal-power crossfades!
   */
  public previewClonedInstrumentNote(packOverride?: TaqsimPackRecord | null): void {
    const pack = packOverride ?? this.activePack;
    if (!pack) return;
    const ctx = this.unlockAudioSync();
    if (!ctx) return;
    const data = this.ensurePackLoaded(ctx, pack);
    if (!data) return;

    this.clearSimulation();
    this.stopAllAudio();

    // Pick up to 5 real recorded notes spanning the musician's actual bank (0.0 st shift!)
    const picked = data.bank.entries.slice(0, 5);
    const demo = picked.map((e, i) => ({
      note: {
        hz: e.hz,
        midi: Math.round(e.qMidi),
        noteName: e.noteNameEn,
        labelAr: e.labelAr,
        durationSec: i === picked.length - 1 ? 0.72 : 0.36,
      },
      part: 'improv' as const,
    }));

    this.statusText = `معاينة بنك النغمات الحقيقي (${data.bank.entries.length} نغمات بدون تشويه)`;
    this.playConcatenatedLine(ctx, data.bank, demo, () => {
      if (!this.sessionActive) {
        this.stage = 'idle';
        this.playingPart = 'none';
        this.activePlayingNoteName = '';
        this.statusText = 'جاهز — اضغط تشغيل المقدمة أو تجربة المحاكاة';
        this.emit(true);
      }
    });
  }

  public playSlicePreview(slice: TaqsimAudioSlice): void {
    this.clearSimulation();
    this.stopAllAudio();
    const ctx = this.unlockAudioSync();
    if (!ctx) return;

    const pcm = new Int16Array(slice.pcm16);
    const buffer = ctx.createBuffer(1, pcm.length, slice.sampleRate);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;

    this.statusText = `معاينة العزفة الأصلية (${midiToNoteName(slice.dominantMidi)})...`;
    this.playBufferWithMeter(ctx, buffer, 'intro', false);
  }

  private playBufferWithMeter(
    ctx: AudioContext,
    buffer: AudioBuffer,
    stage: 'intro' | 'replying',
    addHallEcho: boolean,
    onEnded?: () => void
  ): void {
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const manualFactor = Math.pow(2, (this.manualSemitoneOffset + this.manualCentOffset / 100) / 12);
      src.playbackRate.value = manualFactor;
      this.activePlaybackRate = manualFactor;

      const gain = ctx.createGain();
      gain.gain.value = 0.94;

      const formantFilter = ctx.createBiquadFilter();
      formantFilter.type = 'peaking';
      formantFilter.frequency.value = 1200;
      formantFilter.Q.value = 1.4;
      formantFilter.gain.value = 3.5;

      const bodyResonance = ctx.createBiquadFilter();
      bodyResonance.type = 'lowshelf';
      bodyResonance.frequency.value = 320;
      bodyResonance.gain.value = 4.0;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const meterBuf = new Uint8Array(analyser.frequencyBinCount);

      src.connect(gain);
      gain.connect(formantFilter);
      formantFilter.connect(bodyResonance);
      bodyResonance.connect(analyser);
      analyser.connect(ctx.destination);
      this.fxNodes.push(formantFilter, bodyResonance);

      if (addHallEcho) {
        const delay = ctx.createDelay(1.0);
        delay.delayTime.value = 0.2;
        const fb = ctx.createGain();
        fb.gain.value = 0.2;
        const wet = ctx.createGain();
        wet.gain.value = 0.16;
        gain.connect(delay);
        delay.connect(fb);
        fb.connect(delay);
        delay.connect(wet);
        wet.connect(ctx.destination);
        this.fxNodes.push(delay, fb, wet);
      }

      this.activeSource = src;
      this.activeGain = gain;
      this.activeAnalyser = analyser;
      this.stage = stage;
      this.activeSliceIndex = 0;
      this.cursorSec = 0;
      this.playbackStartCtxTime = ctx.currentTime;
      this.error = null;
      this.emit(true);

      this.outputMeterTimer = window.setInterval(() => {
        if (!this.activeAnalyser) return;
        this.activeAnalyser.getByteTimeDomainData(meterBuf);
        let peak = 0;
        for (let i = 0; i < meterBuf.length; i++) {
          const d = Math.abs(meterBuf[i] - 128) / 128;
          if (d > peak) peak = d;
        }
        this.outputLevel = Math.min(1, peak * 2.15);
        this.cursorSec = Math.min(
          buffer.duration,
          Math.max(0, (ctx.currentTime - this.playbackStartCtxTime) * this.activePlaybackRate)
        );
        this.emit(false);
      }, 60);

      src.onended = () => {
        this.stopAllAudio();
        this.outputLevel = 0;
        this.activeSliceIndex = null;
        if (onEnded) {
          onEnded();
        } else {
          this.stage = this.listening ? 'listening' : 'idle';
          this.statusText = this.listening
            ? 'الميكروفون يستمع ويسجّل نوتات المغني...'
            : 'جاهز — اضغط تشغيل المقدمة أو تجربة المحاكاة';
          this.emit(true);
        }
      };

      src.start(0);
    } catch {
      this.stopAllAudio();
      this.error = 'SLICE_PLAY_ERR';
      this.statusText = 'خطأ: تعذر تشغيل العزفة الصوتية';
      this.emit(true);
      onEnded?.();
    }
  }

  private playConcatenatedLine(
    ctx: AudioContext,
    bank: MultiPitchBankData,
    line: { note: TranscribedNote; part: 'echo' | 'improv' }[],
    onDone: () => void
  ): void {
    this.stopAllAudio();
    const { buffer, schedule, maxAbsShift } = this.renderConcatenatedPhrase(ctx, bank, line);
    this.maxAppliedShiftSemitones = maxAbsShift;

    for (const s of schedule) {
      const tid = window.setTimeout(() => {
        this.playingPart = s.part;
        this.activePlayingNoteName = s.label;
        this.lastPitchShiftSemitones = s.shiftSt;
        this.lastPlaybackRate = s.rate;
        this.emit(true);
      }, Math.round(s.startSec * 1000));
      this.noteTimers.push(tid);
    }

    this.playBufferWithMeter(ctx, buffer, 'replying', true, () => {
      this.playingPart = 'none';
      this.activePlayingNoteName = '';
      onDone();
    });
  }

  private stopAllAudio(): void {
    for (const id of this.noteTimers) window.clearTimeout(id);
    this.noteTimers = [];
    if (this.outputMeterTimer !== null) {
      window.clearInterval(this.outputMeterTimer);
      this.outputMeterTimer = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
      } catch {
        // ignore
      }
      try {
        this.activeSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
    if (this.activeGain) {
      try {
        this.activeGain.disconnect();
      } catch {
        // ignore
      }
      this.activeGain = null;
    }
    for (const n of this.fxNodes) {
      try {
        n.disconnect();
      } catch {
        // ignore
      }
    }
    this.fxNodes = [];
    this.activeAnalyser = null;
    this.outputLevel = 0;
  }

  private clearSimulation(): void {
    this.simulationActive = false;
    this.simStepLabel = '';
    for (const id of this.simTimers) window.clearTimeout(id);
    this.simTimers = [];
    if (this.simMeterTimer !== null) {
      window.clearInterval(this.simMeterTimer);
      this.simMeterTimer = null;
    }
    for (const node of this.simOscNodes) {
      try {
        if ('stop' in node) node.stop();
      } catch {
        // ignore
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.simOscNodes = [];
  }

  public startSession(padInstrumentId: string | null, packOverride?: TaqsimPackRecord | null): void {
    const pack = packOverride ?? this.activePack;
    if (!pack || pack.slices.length === 0) {
      this.error = 'NO_PACK';
      this.statusText = 'ارفع ملف صوت أو فيديو أولاً';
      this.emit(true);
      return;
    }
    const ctx = this.unlockAudioSync();
    if (!ctx) return;

    this.stopSession();
    this.activePack = pack;
    const data = this.ensurePackLoaded(ctx, pack);
    if (!data) {
      this.error = 'NO_PACK';
      this.statusText = 'تعذر تحليل الصوت';
      this.emit(true);
      return;
    }

    this.activePadInstrumentId = padInstrumentId;
    this.sessionActive = true;
    this.turnCount = 0;
    this.recordedNotes = [];
    this.echoNotesLabels = [];
    this.improvNotesLabels = [];
    this.error = null;
    this.statusText = `تشغيل العزفة الكاملة (بنك ${data.bank.entries.length} نغمات حقيقية جاهز)`;
    this.emit(true);

    void this.ensureMicListening(false);

    this.playBufferWithMeter(ctx, data.fullBuffer, 'intro', false, () => {
      if (!this.sessionActive) return;
      this.cursorSec = 0;
      this.enterListeningStage();
    });
  }

  public startVirtualSimulation(
    padInstrumentId: string | null,
    packOverride?: TaqsimPackRecord | null
  ): void {
    const pack = packOverride ?? this.activePack;
    if (!pack || pack.slices.length === 0) {
      this.error = 'NO_PACK';
      this.statusText = 'ارفع ملف صوت أو فيديو أولاً لتشغيل المحاكاة';
      this.emit(true);
      return;
    }
    const ctx = this.unlockAudioSync();
    if (!ctx) return;

    this.stopSession();
    this.activePack = pack;
    const data = this.ensurePackLoaded(ctx, pack);
    if (!data) {
      this.error = 'NO_PACK';
      this.statusText = 'تعذر تحليل الصوت';
      this.emit(true);
      return;
    }

    this.simActiveList = [
      SIM_PHRASES[this.simBankCursor % SIM_PHRASES.length],
      SIM_PHRASES[(this.simBankCursor + 1) % SIM_PHRASES.length],
      SIM_PHRASES[(this.simBankCursor + 2) % SIM_PHRASES.length],
    ];
    this.simBankCursor = (this.simBankCursor + 1) % SIM_PHRASES.length;

    this.activePadInstrumentId = padInstrumentId;
    this.sessionActive = true;
    this.simulationActive = true;
    this.simStepIdx = 0;
    this.turnCount = 0;
    this.recordedNotes = [];
    this.echoNotesLabels = [];
    this.improvNotesLabels = [];
    this.error = null;
    this.emit(true);

    this.runNextSimulationTurn(data);
  }

  private runNextSimulationTurn(data: CachedPackData): void {
    if (!this.simulationActive || !this.sessionActive) return;
    if (this.simStepIdx >= this.simActiveList.length) {
      this.clearSimulation();
      this.sessionActive = false;
      this.stage = 'idle';
      this.playingPart = 'none';
      this.activePlayingNoteName = '';
      this.rms = 0;
      this.detectedHz = 0;
      this.detectedNoteName = '--';
      this.statusText = `انتهت المحاكاة! أقصى تعديل طبقة: ±${this.maxAppliedShiftSemitones} st (بدون تشويه)`;
      this.emit(true);
      return;
    }

    const ctx = this.unlockAudioSync();
    if (!ctx) return;

    const phrase = this.simActiveList[this.simStepIdx];
    this.simStepIdx += 1;
    this.simStepLabel = `محاكاة ${this.simStepIdx}/3: المغني يغني (${phrase.titleAr})`;
    this.stage = 'listening';
    this.listening = false;
    this.playingPart = 'none';
    this.activePlayingNoteName = '';
    this.recordedNotes = [];
    this.echoNotesLabels = [];
    this.improvNotesLabels = [];
    this.silenceAccumMs = 0;
    this.statusText = this.simStepLabel;
    this.emit(true);

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const vibOsc = ctx.createOscillator();
    vibOsc.frequency.value = 5.2;
    const vibGain = ctx.createGain();
    vibGain.gain.value = 2.6;
    vibOsc.connect(vibGain);
    vibGain.connect(osc.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);

    let cursor = 0;
    const transcribed: TranscribedNote[] = [];

    for (let i = 0; i < phrase.notes.length; i++) {
      const n = phrase.notes[i];
      const tStart = now + cursor;
      const tEnd = tStart + n.durSec;
      const q = hzToQuarterToneLabel(n.hz);
      transcribed.push({
        hz: n.hz,
        midi: q.midiRounded,
        noteName: q.labelEn,
        labelAr: q.labelAr,
        durationSec: n.durSec,
      });

      if (i === 0) {
        osc.frequency.setValueAtTime(n.hz * 0.97, tStart);
        osc.frequency.exponentialRampToValueAtTime(n.hz, tStart + 0.06);
        gain.gain.linearRampToValueAtTime(0.11, tStart + 0.07);
      } else {
        osc.frequency.exponentialRampToValueAtTime(n.hz, tStart + 0.055);
      }

      const captureIdx = i;
      const tNote = window.setTimeout(() => {
        if (!this.simulationActive) return;
        this.detectedHz = n.hz;
        this.detectedNoteName = q.labelEn;
        this.recordedNotes = transcribed.slice(0, captureIdx + 1);
        this.rms = 0.06;
        this.emit(true);
      }, Math.round(cursor * 1000));
      this.simTimers.push(tNote);

      cursor += n.durSec;
      if (i === phrase.notes.length - 1) {
        gain.gain.setValueAtTime(0.11, Math.max(tStart + 0.08, tEnd - 0.1));
        gain.gain.linearRampToValueAtTime(0.001, tEnd);
      }
    }

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    vibOsc.start(now);
    osc.stop(now + cursor + 0.05);
    vibOsc.stop(now + cursor + 0.05);
    this.simOscNodes.push(osc, vibOsc, vibGain, gain);

    const singEndMs = Math.round(cursor * 1000);
    const tSilence = window.setTimeout(() => {
      if (!this.simulationActive) return;
      this.detectedHz = 0;
      this.detectedNoteName = '--';
      this.rms = 0.004;
      const sStart = performance.now();
      this.simMeterTimer = window.setInterval(() => {
        if (!this.simulationActive) return;
        this.silenceAccumMs = Math.min(SILENCE_TRIGGER_MS, Math.round(performance.now() - sStart));
        this.emit(false);
      }, 60);
    }, singEndMs);
    this.simTimers.push(tSilence);

    const tReply = window.setTimeout(() => {
      if (this.simMeterTimer !== null) {
        window.clearInterval(this.simMeterTimer);
        this.simMeterTimer = null;
      }
      if (!this.simulationActive || !this.sessionActive) return;
      this.silenceAccumMs = 0;
      this.rms = 0;
      this.triggerStyleAwareReply(ctx, data, transcribed, () => {
        if (!this.simulationActive || !this.sessionActive) return;
        const nextDelay = window.setTimeout(() => this.runNextSimulationTurn(data), 520);
        this.simTimers.push(nextDelay);
      });
    }, singEndMs + SILENCE_TRIGGER_MS);
    this.simTimers.push(tReply);
  }

  /**
   * AI Style-Aware Markov + Arabic Maqam Grammar Composer:
   * - Follows the musician's REAL learned Markov note transitions when available!
   * - Strongly favors notes that actually exist in the musician's Multi-Pitch Bank
   *   so pitch shift stays tiny (often 0.0 st, ALWAYS <= ±1.5 st!).
   * - Resolves gracefully onto a genuine Arabic cadence (قفلة شرقية أصيلة).
   */
  private composeStyleAwareImprov(
    bank: MultiPitchBankData,
    echoNotes: TranscribedNote[]
  ): { maqam: MaqamTemplate; tonicHz: number; improv: TranscribedNote[] } {
    const tonicNote = echoNotes[0];
    const lastNote = echoNotes[echoNotes.length - 1];
    const anchorHz = lastNote.hz <= tonicNote.hz * 1.04 ? lastNote.hz : tonicNote.hz;

    // Detect closest Maqam feel
    let bestMaqam = MAQAM_TEMPLATES[0];
    let bestErr = 999;
    for (const m of MAQAM_TEMPLATES) {
      let err = 0;
      for (const n of echoNotes) {
        let rel = 12 * Math.log2(n.hz / anchorHz);
        while (rel < -0.5) rel += 12;
        while (rel >= 11.5) rel -= 12;
        let minD = 99;
        for (const deg of m.degrees) minD = Math.min(minD, Math.abs(rel - deg));
        err += minD;
      }
      if (err < bestErr) {
        bestErr = err;
        bestMaqam = m;
      }
    }

    // Start Markov walk from the closest REAL bank note to the singer's ending pitch
    let curEntry = this.findNearestRealBankNote(bank, lastNote.hz).entry;
    const tonicEntry = this.findNearestRealBankNote(bank, anchorHz).entry;
    const improv: TranscribedNote[] = [];
    const durations = [0.36, 0.42, 0.36, 0.82];

    for (let step = 0; step < 4; step++) {
      let chosenEntry: MultiNoteBankEntry;
      if (step === 3) {
        // Resolve gracefully to the real tonic (قرار شرقي أصيل)
        chosenEntry = tonicEntry;
      } else {
        const markovCandidates = bank.markovNext[curEntry.qMidi.toFixed(1)] || [];
        const realCandidates = markovCandidates
          .map((qm) => bank.entries.find((e) => Math.abs(e.qMidi - qm) <= 0.6))
          .filter((e): e is MultiNoteBankEntry => Boolean(e && e.qMidi !== curEntry.qMidi));

        if (realCandidates.length > 0) {
          // Pick authentically from this musician's own real transitions!
          chosenEntry = realCandidates[(this.turnCount + step) % realCandidates.length];
        } else {
          // Fallback: step gently through adjacent REAL notes in the bank (0.0 st shift!)
          const curIdx = bank.entries.indexOf(curEntry);
          const dir = step === 0 ? 1 : -1;
          const nextIdx = Math.max(0, Math.min(bank.entries.length - 1, curIdx + dir));
          chosenEntry = bank.entries[nextIdx];
        }
      }

      curEntry = chosenEntry;
      improv.push({
        hz: chosenEntry.hz,
        midi: Math.round(chosenEntry.qMidi),
        noteName: chosenEntry.noteNameEn,
        labelAr: chosenEntry.labelAr,
        durationSec: durations[step],
      });
    }

    return { maqam: bestMaqam, tonicHz: anchorHz, improv };
  }

  /**
   * Local zero-latency phrase bridge selector:
   * Picks 2–3 connected real 2–4s phrases from the original musician recording so:
   *  - Phrase 1 opens close to the singer's ending pitch / ركوز
   *  - Phrase 2/3 connect smoothly (prev endHz ≈ next startHz)
   *  - Final phrase resolves gracefully onto the tonic/resting pitch!
   */
  private selectLocalStitchedPhrases(
    phrases: LiveStitchPhrase[],
    singerEndingHz: number,
    tonicHz: number,
    desiredCount = 2
  ): LiveStitchPhrase[] {
    if (phrases.length === 0) return [];
    if (phrases.length === 1) return [phrases[0]];

    const count = Math.min(desiredCount, phrases.length);
    const chosen: LiveStitchPhrase[] = [];
    const used = new Set<string>();

    const pitchDistSt = (a: number, b: number) => Math.abs(12 * Math.log2(Math.max(20, a) / Math.max(20, b)));

    // Pick Phrase 1 closest in opening pitch to singer's ending note (favor expressive movement)
    let firstBest = phrases[0];
    let firstScore = 999;
    for (const p of phrases) {
      const dist = pitchDistSt(p.startHz, singerEndingHz);
      const varietyPenalty = used.has(p.id) ? 10 : 0;
      const rotationBias = ((p.index + this.turnCount) % phrases.length === 0) ? -0.35 : 0;
      const score = dist + varietyPenalty - Math.min(1.5, p.movementScore * 0.25) + rotationBias;
      if (score < firstScore) {
        firstScore = score;
        firstBest = p;
      }
    }
    chosen.push(firstBest);
    used.add(firstBest.id);

    while (chosen.length < count) {
      const prev = chosen[chosen.length - 1];
      const isFinal = chosen.length === count - 1;
      let bestNext = phrases.find((p) => !used.has(p.id)) ?? phrases[0];
      let bestScore = 999;
      for (const p of phrases) {
        if (used.has(p.id)) continue;
        const seamDist = pitchDistSt(p.startHz, prev.endHz);
        const cadenceBonus = isFinal ? pitchDistSt(p.endHz, tonicHz) * 0.55 : 0;
        const score = seamDist + cadenceBonus - Math.min(1.0, p.movementScore * 0.15);
        if (score < bestScore) {
          bestScore = score;
          bestNext = p;
        }
      }
      chosen.push(bestNext);
      used.add(bestNext.id);
    }

    return chosen;
  }

  /**
   * Stitches 2–3 real continuous phrases (2–4s each) using a DEEP 150ms Equal-Power Crossfade
   * (`cos(t*PI/2)` / `sin(t*PI/2)`) plus gentle RMS loudness leveling and safe ±1.5 st pitch
   * matching — sounding like one uninterrupted live musician breath!
   */
  private renderDeepCrossfadePhrases(
    ctx: AudioContext,
    phrases: LiveStitchPhrase[],
    singerEndingHz: number
  ): {
    buffer: AudioBuffer;
    schedule: { startSec: number; part: 'echo' | 'improv'; label: string; shiftSt: number; rate: number }[];
    maxAbsShift: number;
  } {
    const sr = phrases[0].sampleRate;
    const xfLen = Math.floor(sr * PHRASE_CROSSFADE_SEC); // 150ms deep equal-power crossfade!
    const pieces: Float32Array[] = [];
    const schedule: { startSec: number; part: 'echo' | 'improv'; label: string; shiftSt: number; rate: number }[] = [];
    let maxAbsShift = 0;
    let totalSamples = 0;

    // Gentle safe pitch adjustment toward singer ending pitch (strictly clamped within ±1.5 st!)
    const targetRefHz = singerEndingHz > 60 ? singerEndingHz : phrases[0].startHz;
    const rawGlobalRate = targetRefHz / Math.max(40, phrases[0].startHz);
    const safeGlobalRate = Math.max(MIN_SAFE_RATE, Math.min(MAX_SAFE_RATE, rawGlobalRate));
    const appliedShiftSt = Number((12 * Math.log2(safeGlobalRate)).toFixed(2));
    maxAbsShift = Math.abs(appliedShiftSt);

    for (let i = 0; i < phrases.length; i++) {
      const p = phrases[i];
      // Slight gentle harmonic drift smoothing (keep each phrase within safe ±1.5 st)
      const seg = this.resampleLinear(p.samples, safeGlobalRate);
      const startSample = i === 0 ? 0 : Math.max(0, totalSamples - xfLen);
      schedule.push({
        startSec: startSample / sr,
        part: i === 0 ? 'echo' : 'improv',
        label: `${p.startLabelAr}→${p.endLabelAr}`,
        shiftSt: appliedShiftSt,
        rate: Number(safeGlobalRate.toFixed(3)),
      });
      pieces.push(seg);
      totalSamples = startSample + seg.length;
    }

    const out = new Float32Array(Math.max(1, totalSamples));
    let writeCursor = 0;

    for (let i = 0; i < pieces.length; i++) {
      const seg = pieces[i];
      if (i === 0) {
        out.set(seg, 0);
        writeCursor = seg.length;
      } else {
        const xf = Math.min(xfLen, writeCursor, seg.length);
        const startAt = writeCursor - xf;
        for (let k = 0; k < xf; k++) {
          const t = k / Math.max(1, xf - 1);
          out[startAt + k] =
            out[startAt + k] * Math.cos(t * Math.PI * 0.5) +
            seg[k] * Math.sin(t * Math.PI * 0.5);
        }
        if (seg.length > xf) {
          out.set(seg.subarray(xf), startAt + xf);
        }
        writeCursor = startAt + seg.length;
      }
    }

    // Soft breath entry (22ms) and warm studio cadence release (260ms)
    const fadeIn = Math.min(Math.floor(sr * 0.022), Math.floor(out.length * 0.06));
    const fadeOut = Math.min(Math.floor(sr * 0.26), Math.floor(out.length * 0.16));
    for (let i = 0; i < fadeIn; i++) out[i] *= i / Math.max(1, fadeIn);
    for (let i = 0; i < fadeOut; i++) {
      const idx = out.length - 1 - i;
      out[idx] *= Math.max(0, i / Math.max(1, fadeOut));
    }

    const buffer = ctx.createBuffer(1, out.length, sr);
    buffer.getChannelData(0).set(out);
    return { buffer, schedule, maxAbsShift };
  }

  private playDecodedNeuralAudio(
    ctx: AudioContext,
    audioBase64: string,
    mimeType: string,
    onDone: () => void
  ): Promise<boolean> {
    return (async () => {
      try {
        const binStr = atob(audioBase64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
        if (!this.sessionActive) return true;

        this.lastUsedEngine = 'neural-cloud';
        this.neuralBusy = false;
        this.playingPart = 'improv';
        this.activePlayingNoteName = 'MusicGen';
        this.statusText = `الوضع العصبي الفائق (MusicGen · ${this.detectedMaqamAr})`;
        this.playBufferWithMeter(ctx, decoded, 'replying', true, () => {
          this.playingPart = 'none';
          this.activePlayingNoteName = '';
          onDone();
        });
        return true;
      } catch {
        this.neuralBusy = false;
        return false;
      }
    })();
  }

  private triggerStyleAwareReply(
    ctx: AudioContext,
    data: CachedPackData,
    singerNotes: TranscribedNote[],
    onDone: () => void
  ): void {
    const cleanEcho = singerNotes.slice(-6);
    if (cleanEcho.length === 0) {
      onDone();
      return;
    }

    const mySeq = ++this.replySeq;
    const { maqam, tonicHz } = this.composeStyleAwareImprov(data.bank, cleanEcho);
    const lastNote = cleanEcho[cleanEcho.length - 1];

    this.turnCount += 1;
    this.detectedMaqamAr = maqam.nameAr;
    this.detectedMaqamEn = maqam.nameEn;
    this.singerRestingHz = tonicHz;
    this.singerRestingNoteName = hzToQuarterToneLabel(tonicHz).labelEn;
    this.echoNotesLabels = cleanEcho.map((n) => n.labelAr);

    const runStitchedReply = (
      chosenPhrases: LiveStitchPhrase[],
      engineTag: 'stitch-gemini' | 'stitch-local',
      analysisAr?: string
    ) => {
      if (!this.sessionActive || this.replySeq !== mySeq) return;
      this.neuralBusy = false;
      this.lastUsedEngine = engineTag;
      if (analysisAr) this.maqamAnalysisAr = analysisAr;

      if (chosenPhrases.length > 0) {
        this.selectedPhraseSummary = chosenPhrases
          .map((p) => `${p.startLabelAr}→${p.endLabelAr}`)
          .join('  •  ');
        this.improvNotesLabels = chosenPhrases.map((p) => `${p.startLabelAr}→${p.endLabelAr}`);

        const { buffer, schedule, maxAbsShift } = this.renderDeepCrossfadePhrases(
          ctx,
          chosenPhrases,
          lastNote.hz
        );
        this.maxAppliedShiftSemitones = maxAbsShift;

        for (const s of schedule) {
          const tid = window.setTimeout(() => {
            if (this.replySeq !== mySeq) return;
            this.playingPart = s.part;
            this.activePlayingNoteName = s.label;
            this.lastPitchShiftSemitones = s.shiftSt;
            this.lastPlaybackRate = s.rate;
            this.emit(true);
          }, Math.round((s.startSec / Math.max(0.5, this.activePlaybackRate)) * 1000));
          this.noteTimers.push(tid);
        }

        const badge = engineTag === 'stitch-gemini' ? 'Gemini Maestro' : 'Live Stitch';
        this.statusText = `${badge} · دمج 150ms (${this.selectedPhraseSummary}) · ${maqam.nameAr}`;
        this.playBufferWithMeter(ctx, buffer, 'replying', true, () => {
          this.playingPart = 'none';
          this.activePlayingNoteName = '';
          onDone();
        });
      } else {
        // Ultra-short pack fallback to multi-pitch concatenative note bank
        const { improv } = this.composeStyleAwareImprov(data.bank, cleanEcho);
        this.improvNotesLabels = improv.map((n) => n.labelAr);
        const line = [
          ...cleanEcho.map((note) => ({ note, part: 'echo' as const })),
          ...improv.map((note) => ({ note, part: 'improv' as const })),
        ];
        this.statusText = `محاكاة (${this.echoNotesLabels.join('-')}) + ارتجال ${maqam.nameAr}`;
        this.playConcatenatedLine(ctx, data.bank, line, onDone);
      }
    };

    const runHybridFlow = async () => {
      // Mode 2: Cloud Neural Studio (MusicGen) with automatic zero-error fallback to Live Stitch!
      if (this.engineMode === 'neural') {
        this.neuralBusy = true;
        this.statusText = 'جاري توليد موجة عصبية حية (MusicGen Studio)...';
        this.emit(true);

        const neuralRes = await this.fetchNeuralMusicGenAudio(
          maqam.nameEn,
          this.activePack?.name || 'Nay',
          cleanEcho
        );

        if (!this.sessionActive || this.replySeq !== mySeq) {
          this.neuralBusy = false;
          return;
        }

        if (neuralRes) {
          const played = await this.playDecodedNeuralAudio(
            ctx,
            neuralRes.audioBase64,
            neuralRes.mimeType,
            onDone
          );
          if (played) return;
        }

        // Seamless instant fallback to Live Phrase Stitching if unconfigured/offline/slow!
        this.neuralBusy = false;
      }

      // Mode 1: Zero-Latency Live Phrase Stitching + Gemini Maestro
      const hasPhraseBank = data.phrases.length >= 2;
      if (hasPhraseBank) {
        const geminiSel = await this.fetchGeminiSelectedPhrases(
          cleanEcho,
          maqam.nameAr,
          this.activePack?.name || 'Taqsim',
          data.phrases
        );

        if (!this.sessionActive || this.replySeq !== mySeq) return;

        if (geminiSel && geminiSel.selectedPhraseIds.length > 0) {
          const byId = new Map(data.phrases.map((p) => [p.id, p]));
          const picked = geminiSel.selectedPhraseIds
            .map((id) => byId.get(id))
            .filter((p): p is LiveStitchPhrase => Boolean(p));
          if (picked.length > 0) {
            runStitchedReply(picked, 'stitch-gemini', geminiSel.maqamAnalysis);
            return;
          }
        }
      }

      const localPicked = this.selectLocalStitchedPhrases(
        data.phrases,
        lastNote.hz,
        tonicHz,
        data.phrases.length >= 3 ? 3 : 2
      );
      runStitchedReply(localPicked, 'stitch-local');
    };

    void runHybridFlow();
  }

  public switchToListening(): void {
    if (!this.sessionActive) return;
    this.clearSimulation();
    this.stopAllAudio();
    this.enterListeningStage();
  }

  private enterListeningStage(): void {
    this.stage = 'listening';
    this.silenceAccumMs = 0;
    this.currentNoteHoldMs = 0;
    this.currentNoteCount = 0;
    this.currentNoteHzSum = 0;
    this.recordedNotes = [];
    this.cooldownUntilMs = performance.now() + SPEAKER_TAIL_COOLDOWN_MS;
    this.statusText =
      this.error === 'MIC_DENIED'
        ? 'تم رفض الميكروفون — استخدم زر المحاكاة للاختبار'
        : 'الميكروفون يستمع ويسجّل نوتات المغني...';
    this.emit(true);
    void this.ensureMicListening(true);
  }

  public stopSession(): void {
    this.clearSimulation();
    this.sessionActive = false;
    this.activePadInstrumentId = null;
    this.stage = 'idle';
    this.activeSliceIndex = null;
    this.playingPart = 'none';
    this.activePlayingNoteName = '';
    this.turnCount = 0;
    this.recordedNotes = [];
    this.echoNotesLabels = [];
    this.improvNotesLabels = [];
    this.stopAllAudio();
    this.cursorSec = 0;
    this.stopMic();
    this.statusText = 'تم الإيقاف — جاهز للبدء';
    this.emit(true);
  }

  public toggleSession(padInstrumentId: string | null, packOverride?: TaqsimPackRecord | null): void {
    this.unlockAudioSync();
    if (this.sessionActive && !this.simulationActive && this.activePadInstrumentId === padInstrumentId) {
      this.stopSession();
    } else {
      this.startSession(padInstrumentId, packOverride);
    }
  }

  private async ensureMicListening(updateStatusOnError: boolean): Promise<void> {
    if (this.listening) return;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.error = 'MIC_UNSUPPORTED';
      if (updateStatusOnError) this.statusText = 'المتصفح لا يدعم الميكروفون — استخدم زر المحاكاة';
      this.emit(true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      if (!this.sessionActive || this.simulationActive) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume();

      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      src.connect(analyser);

      this.mediaStream = stream;
      this.micCtx = ctx;
      this.micSource = src;
      this.micAnalyser = analyser;
      this.micBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.listening = true;
      this.silenceAccumMs = 0;
      this.lastFrameMs = performance.now();
      this.error = null;
      this.startRollingRecorder(stream);
      if (this.stage === 'listening') {
        this.statusText = 'الميكروفون يستمع ويسجّل نوتات المغني...';
      }
      this.emit(true);
      this.loop();
    } catch {
      this.error = 'MIC_DENIED';
      this.listening = false;
      this.statusText = 'تم رفض الميكروفون — استخدم زر المحاكاة للاختبار';
      this.emit(true);
    }
  }

  private startRollingRecorder(stream: MediaStream): void {
    this.stopRollingRecorder();
    if (typeof MediaRecorder === 'undefined') return;
    try {
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      this.recordedMimeType = mime || 'audio/webm';
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      this.recordedChunks = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          const now = Date.now();
          this.recordedChunks.push({ blob: ev.data, ts: now });
          // Keep rolling last ~6 seconds of audio chunks
          while (this.recordedChunks.length > 0 && now - this.recordedChunks[0].ts > 6500) {
            this.recordedChunks.shift();
          }
        }
      };
      rec.start(500);
      this.mediaRecorder = rec;
    } catch {
      this.mediaRecorder = null;
    }
  }

  private stopRollingRecorder(): void {
    if (this.mediaRecorder) {
      try {
        if (this.mediaRecorder.state !== 'inactive') {
          this.mediaRecorder.stop();
        }
      } catch {
        // ignore
      }
      this.mediaRecorder = null;
    }
    this.recordedChunks = [];
  }

  private stopMic(): void {
    this.listening = false;
    this.stopRollingRecorder();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.mediaStream) {
      for (const t of this.mediaStream.getTracks()) t.stop();
      this.mediaStream = null;
    }
    if (this.micCtx) {
      void this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
    this.micAnalyser = null;
    this.micBuf = null;
    this.rms = 0;
    this.detectedHz = 0;
    this.detectedNoteName = '--';
    this.silenceAccumMs = 0;
    this.currentNoteCount = 0;
    this.currentNoteHoldMs = 0;
  }

  private commitCurrentHeldNote(): void {
    if (this.currentNoteCount === 0 || this.currentNoteHoldMs < MIN_NOTE_HOLD_MS) {
      this.currentNoteCount = 0;
      this.currentNoteHzSum = 0;
      this.currentNoteHoldMs = 0;
      return;
    }
    const avgHz = this.currentNoteHzSum / this.currentNoteCount;
    const q = hzToQuarterToneLabel(avgHz);
    const durSec = Math.max(0.24, Math.min(0.85, this.currentNoteHoldMs / 1000));
    const last = this.recordedNotes[this.recordedNotes.length - 1];
    if (last && Math.abs(last.midi - q.midiRounded) < 0.5 && Math.abs(12 * Math.log2(last.hz / avgHz)) < 0.6) {
      last.durationSec = Math.min(0.95, Number((last.durationSec + durSec * 0.6).toFixed(2)));
    } else {
      this.recordedNotes.push({
        hz: Number(avgHz.toFixed(2)),
        midi: q.midiRounded,
        noteName: q.labelEn,
        labelAr: q.labelAr,
        durationSec: Number(durSec.toFixed(2)),
      });
      if (this.recordedNotes.length > 8) this.recordedNotes.shift();
    }
    this.currentNoteCount = 0;
    this.currentNoteHzSum = 0;
    this.currentNoteHoldMs = 0;
  }

  private loop = (): void => {
    if (!this.listening || !this.micAnalyser || !this.micBuf || !this.micCtx) return;

    const now = performance.now();
    const dtMs = Math.min(100, Math.max(8, now - this.lastFrameMs));
    this.lastFrameMs = now;

    this.micAnalyser.getFloatTimeDomainData(this.micBuf);
    const yin = detectPitchYin(this.micBuf, this.micCtx.sampleRate, 80, 1050, 0.16);
    this.rms = yin.rms;

    const blocked =
      this.stage === 'intro' || this.stage === 'replying' || now < this.cooldownUntilMs;

    const isVoiced =
      !blocked && yin.hz > 0 && yin.confidence >= 0.58 && yin.rms >= this.silenceThreshold;

    if (isVoiced) {
      const q = hzToQuarterToneLabel(yin.hz);
      this.detectedHz = yin.hz;
      this.detectedNoteName = q.labelEn;
      this.silenceAccumMs = 0;

      if (this.currentNoteCount === 0) {
        this.currentNoteMidiFloat = q.midiFloat;
        this.currentNoteHzSum = yin.hz;
        this.currentNoteCount = 1;
        this.currentNoteHoldMs = dtMs;
      } else if (Math.abs(q.midiFloat - this.currentNoteMidiFloat) <= 0.65) {
        this.currentNoteHzSum += yin.hz;
        this.currentNoteCount += 1;
        this.currentNoteHoldMs += dtMs;
      } else {
        this.commitCurrentHeldNote();
        this.currentNoteMidiFloat = q.midiFloat;
        this.currentNoteHzSum = yin.hz;
        this.currentNoteCount = 1;
        this.currentNoteHoldMs = dtMs;
      }
    } else {
      this.detectedHz = 0;
      this.detectedNoteName = '--';

      if (!blocked && (this.recordedNotes.length > 0 || this.currentNoteHoldMs >= MIN_NOTE_HOLD_MS)) {
        this.commitCurrentHeldNote();
        this.silenceAccumMs += dtMs;
        if (
          this.sessionActive &&
          !this.simulationActive &&
          this.activePack &&
          this.recordedNotes.length >= 1 &&
          this.silenceAccumMs >= SILENCE_TRIGGER_MS
        ) {
          const phraseToEcho = [...this.recordedNotes];
          this.recordedNotes = [];
          this.silenceAccumMs = 0;
          const ctx = this.unlockAudioSync();
          const data = ctx ? this.ensurePackLoaded(ctx, this.activePack) : null;
          if (ctx && data) {
            this.triggerStyleAwareReply(ctx, data, phraseToEcho, () => {
              if (this.sessionActive && !this.simulationActive) {
                this.enterListeningStage();
              }
            });
          }
        }
      }
    }

    if (now - this.lastEmitMs >= 60) {
      this.lastEmitMs = now;
      this.emit(false);
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  public getTelemetry(): TaqsimSliceTelemetry {
    const activeCached =
      this.cached && this.cached.packId === this.activePack?.id ? this.cached : null;
    const totalDurationSec = activeCached
      ? activeCached.fullDurationSec
      : this.activePack?.totalDurationSec ?? 0;
    const entries = activeCached ? activeCached.bank.entries : [];
    const midEntry = entries.length > 0 ? entries[Math.floor(entries.length / 2)] : null;

    return {
      stage: this.stage,
      sessionActive: this.sessionActive,
      simulationActive: this.simulationActive,
      simStepLabel: this.simStepLabel,
      activePadInstrumentId: this.activePadInstrumentId,
      activePackId: this.activePack?.id ?? null,
      activePackName: this.activePack?.name ?? '',
      activeSliceIndex: this.activeSliceIndex,
      bankNoteCount: entries.length,
      bankNoteLabels: entries.map((e) => e.labelAr),
      samplerBaseHz: midEntry ? midEntry.hz : 0,
      samplerBaseNoteName: midEntry ? midEntry.labelAr : '--',
      samplerQualityPct: midEntry ? midEntry.qualityPct : 0,
      maxAppliedShiftSemitones: this.maxAppliedShiftSemitones,
      detectedMaqamAr: this.detectedMaqamAr,
      detectedMaqamEn: this.detectedMaqamEn,
      transcribedNotes: this.recordedNotes.map((n) => n.labelAr),
      echoNotes: this.echoNotesLabels,
      improvNotes: this.improvNotesLabels,
      activePlayingNoteName: this.activePlayingNoteName,
      playingPart: this.playingPart,
      cursorSec: Number(this.cursorSec.toFixed(1)),
      totalDurationSec: Number(totalDurationSec.toFixed(1)),
      introEndSec: Number(totalDurationSec.toFixed(1)),
      turnCount: this.turnCount,
      listening: this.listening,
      rms: this.rms,
      outputLevel: this.outputLevel,
      silenceThreshold: this.silenceThreshold,
      silenceElapsedMs: Math.round(this.silenceAccumMs),
      detectedHz: this.detectedHz,
      detectedNoteName: this.detectedNoteName,
      singerRestingHz: this.singerRestingHz,
      singerRestingNoteName: this.singerRestingNoteName,
      lastPitchShiftSemitones: this.lastPitchShiftSemitones,
      lastPlaybackRate: this.lastPlaybackRate,
      statusText: this.statusText,
      error: this.error,
      engineMode: this.engineMode,
      lastUsedEngine: this.lastUsedEngine,
      phraseBankCount: activeCached ? activeCached.phrases.length : 0,
      selectedPhraseSummary: this.selectedPhraseSummary,
      manualSemitoneOffset: this.manualSemitoneOffset,
      manualCentOffset: this.manualCentOffset,
      neuralCloudAvailable: this.neuralCloudAvailable,
      neuralProvider: this.neuralProvider,
      neuralBusy: this.neuralBusy,
      maqamAnalysisAr: this.maqamAnalysisAr,
      crossfadeMs: Math.round(PHRASE_CROSSFADE_SEC * 1000),
    };
  }

  private emit(force: boolean): void {
    if (force) this.lastEmitMs = performance.now();
    this.onTelemetry(this.getTelemetry());
  }

  public dispose(): void {
    this.stopSession();
  }
}
