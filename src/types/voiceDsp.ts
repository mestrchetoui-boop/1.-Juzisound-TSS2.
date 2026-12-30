export type VoiceRole = 'upper' | 'layer' | 'lower';

export type VoiceInspectorTab =
  | 'volumePan'
  | 'fxSend'
  | 'eqGain'
  | 'tuning'
  | 'masterFx'
  | 'easyEdit';

/**
 * Per-slot / per-instrument DSP configuration mirroring Korg Pa4X / Pa5X
 * Sound & Mixer inspector screens. Persisted independently in localStorage.
 */
export interface SlotDspSettings {
  // Tab 1: Volume / Pan
  volume: number; // 0..127 (MIDI fader scale)
  gainBoostPct: number; // 100..250 (clean boost guarded by safety limiter)
  pan: number; // -64..+63 (L-64 .. C00 .. R+63)
  muted: boolean;
  dry: boolean;

  // Tab 2: FX Send
  fxSend1: number; // 0..127 -> Master FX 1 (Reverb SmoothHall)
  fxSend2: number; // 0..127 -> Master FX 2 (St. Dynamic Delay)
  fxSend3: number; // 0..127 -> Master FX 3 (Stereo Chorus / Enhancer)

  // Tab 3: EQ Gain (-18dB .. +18dB)
  eqHighDb: number; // -18..+18
  eqMidDb: number; // -18..+18
  eqLowDb: number; // -18..+18

  // Tab 4: Tuning & Pitch
  pbSensitivity: number; // 0..12 semitones (DEFAULT: 0 for Lower/Pad, 2 for Upper/Layer!)
  octTranspose: number; // -2..+2 octaves
  detune: number; // -64..+63 cents

  // Tab 6: Easy Sound Edit (offsets centered at 0 or normalized 0..127)
  attack: number; // 0..127 (default 0 = snappy / uses instrument setting)
  decay: number; // 0..127 (default 64 = neutral / no extra attenuation)
  release: number; // 0..127 (default 40)
  cutoff: number; // 0..127 (default 100 = open brightness)
  resonance: number; // 0..127 (default 12 = subtle musical resonance)
  lfoDepth: number; // 0..127 (default 22)
  lfoSpeed: number; // 0..127 (default 60)
  lfoDelay: number; // 0..127 (default 54)
  portamentoEnabled: boolean;
  portamentoTime: number; // 0..127 (default 24)
}

/**
 * Shared Master FX Rack (Tab 5: Master FX) persisted globally.
 */
export interface MasterFxSettings {
  // Master FX 1: Reverb SmoothHall
  mfx1Enabled: boolean;
  mfx1WetPct: number; // 0..100 (W/D: 36:64 => 36)

  // Master FX 2: St. Dynamic Delay
  mfx2Enabled: boolean;
  mfx2WetPct: number; // 0..100 (W/D: 50:50 => 50)
  mfx2DelayMs: number; // 60..900
  mfx2FeedbackPct: number; // 5..80
  mfx2ToMfx1: number; // 0..127 cross-send into Reverb SmoothHall

  // Master FX 3: Stereo Chorus / Enhancer
  mfx3Enabled: boolean;
  mfx3WetPct: number; // 0..100
}

const SLOT_DSP_STORAGE_KEY = 'juzisound_slot_dsp_v1';
const MASTER_FX_STORAGE_KEY = 'juzisound_master_fx_v1';

export function makeSlotDspKey(role: VoiceRole, instrumentId: string): string {
  return `${role}:${instrumentId}`;
}

export function getDefaultSlotDsp(role: VoiceRole): SlotDspSettings {
  return {
    volume: role === 'lower' ? 102 : role === 'layer' ? 88 : 112,
    gainBoostPct: 100,
    pan: 0,
    muted: false,
    dry: false,

    fxSend1: role === 'lower' ? 32 : 42,
    fxSend2: role === 'lower' ? 0 : 24,
    fxSend3: role === 'lower' ? 18 : 28,

    eqHighDb: 0,
    eqMidDb: 0,
    eqLowDb: 0,

    // STRICT REQUIREMENT: Pad / Lower defaults to PB Sensitivity = 0; Main / Upper / Layer defaults to 2!
    pbSensitivity: role === 'lower' ? 0 : 2,
    octTranspose: 0,
    detune: 0,

    attack: 8,
    decay: 64,
    release: 42,
    cutoff: 108,
    resonance: 10,
    lfoDepth: role === 'lower' ? 0 : 18,
    lfoSpeed: 60,
    lfoDelay: 56,
    portamentoEnabled: role !== 'lower',
    portamentoTime: 24,
  };
}

export function getDefaultMasterFx(): MasterFxSettings {
  return {
    mfx1Enabled: true,
    mfx1WetPct: 36,

    mfx2Enabled: true,
    mfx2WetPct: 45,
    mfx2DelayMs: 320,
    mfx2FeedbackPct: 36,
    mfx2ToMfx1: 58,

    mfx3Enabled: true,
    mfx3WetPct: 26,
  };
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function sanitizeSlotDsp(raw: Partial<SlotDspSettings> | undefined, role: VoiceRole): SlotDspSettings {
  const def = getDefaultSlotDsp(role);
  if (!raw) return def;
  return {
    volume: clamp(raw.volume ?? def.volume, 0, 127),
    gainBoostPct: clamp(raw.gainBoostPct ?? def.gainBoostPct, 100, 250),
    pan: clamp(raw.pan ?? def.pan, -64, 63),
    muted: Boolean(raw.muted ?? def.muted),
    dry: Boolean(raw.dry ?? def.dry),

    fxSend1: clamp(raw.fxSend1 ?? def.fxSend1, 0, 127),
    fxSend2: clamp(raw.fxSend2 ?? def.fxSend2, 0, 127),
    fxSend3: clamp(raw.fxSend3 ?? def.fxSend3, 0, 127),

    eqHighDb: clamp(raw.eqHighDb ?? def.eqHighDb, -18, 18),
    eqMidDb: clamp(raw.eqMidDb ?? def.eqMidDb, -18, 18),
    eqLowDb: clamp(raw.eqLowDb ?? def.eqLowDb, -18, 18),

    pbSensitivity: Math.round(clamp(raw.pbSensitivity ?? def.pbSensitivity, 0, 12)),
    octTranspose: Math.round(clamp(raw.octTranspose ?? def.octTranspose, -2, 2)),
    detune: Math.round(clamp(raw.detune ?? def.detune, -64, 63)),

    attack: Math.round(clamp(raw.attack ?? def.attack, 0, 127)),
    decay: Math.round(clamp(raw.decay ?? def.decay, 0, 127)),
    release: Math.round(clamp(raw.release ?? def.release, 0, 127)),
    cutoff: Math.round(clamp(raw.cutoff ?? def.cutoff, 0, 127)),
    resonance: Math.round(clamp(raw.resonance ?? def.resonance, 0, 127)),
    lfoDepth: Math.round(clamp(raw.lfoDepth ?? def.lfoDepth, 0, 127)),
    lfoSpeed: Math.round(clamp(raw.lfoSpeed ?? def.lfoSpeed, 0, 127)),
    lfoDelay: Math.round(clamp(raw.lfoDelay ?? def.lfoDelay, 0, 127)),
    portamentoEnabled: Boolean(raw.portamentoEnabled ?? def.portamentoEnabled),
    portamentoTime: Math.round(clamp(raw.portamentoTime ?? def.portamentoTime, 0, 127)),
  };
}

export function sanitizeMasterFx(raw: Partial<MasterFxSettings> | undefined): MasterFxSettings {
  const def = getDefaultMasterFx();
  if (!raw) return def;
  return {
    mfx1Enabled: Boolean(raw.mfx1Enabled ?? def.mfx1Enabled),
    mfx1WetPct: Math.round(clamp(raw.mfx1WetPct ?? def.mfx1WetPct, 0, 100)),
    mfx2Enabled: Boolean(raw.mfx2Enabled ?? def.mfx2Enabled),
    mfx2WetPct: Math.round(clamp(raw.mfx2WetPct ?? def.mfx2WetPct, 0, 100)),
    mfx2DelayMs: Math.round(clamp(raw.mfx2DelayMs ?? def.mfx2DelayMs, 60, 900)),
    mfx2FeedbackPct: Math.round(clamp(raw.mfx2FeedbackPct ?? def.mfx2FeedbackPct, 5, 80)),
    mfx2ToMfx1: Math.round(clamp(raw.mfx2ToMfx1 ?? def.mfx2ToMfx1, 0, 127)),
    mfx3Enabled: Boolean(raw.mfx3Enabled ?? def.mfx3Enabled),
    mfx3WetPct: Math.round(clamp(raw.mfx3WetPct ?? def.mfx3WetPct, 0, 100)),
  };
}

export function loadAllSlotDsp(): Record<string, SlotDspSettings> {
  try {
    const raw = window.localStorage.getItem(SLOT_DSP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<SlotDspSettings>>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, SlotDspSettings> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const role: VoiceRole = key.startsWith('lower:')
        ? 'lower'
        : key.startsWith('layer:')
          ? 'layer'
          : 'upper';
      out[key] = sanitizeSlotDsp(val, role);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveAllSlotDsp(map: Record<string, SlotDspSettings>): void {
  try {
    window.localStorage.setItem(SLOT_DSP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function loadMasterFx(): MasterFxSettings {
  try {
    const raw = window.localStorage.getItem(MASTER_FX_STORAGE_KEY);
    if (!raw) return getDefaultMasterFx();
    return sanitizeMasterFx(JSON.parse(raw) as Partial<MasterFxSettings>);
  } catch {
    return getDefaultMasterFx();
  }
}

export function saveMasterFx(cfg: MasterFxSettings): void {
  try {
    window.localStorage.setItem(MASTER_FX_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

export function formatPanReadout(pan: number): string {
  const p = Math.round(pan);
  if (p === 0) return 'C00';
  if (p < 0) return `L${p}`;
  return `R+${p}`;
}

export function formatSignedReadout(val: number, suffix = ''): string {
  const rounded = Math.round(val * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}${suffix}`;
}
