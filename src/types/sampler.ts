export type Endianness = 'be' | 'le';

export type PlayMode = 'mono' | 'poly';

export type SampleSourceType =
  | 'korg-pcg'
  | 'korg-kmp'
  | 'korg-ksf'
  | 'korg-pcm'
  | 'kontakt-nki'
  | 'instrument-file'
  | 'wav'
  | 'sf2';

export interface ZoneMetadata {
  id: string;
  sampleId: string;
  name: string;
  lowKey: number; // 0..127
  highKey: number; // 0..127
  rootKey: number; // 0..127
  lowVel: number; // 0..127
  highVel: number; // 0..127
  coarseTune: number; // semitones
  fineTune: number; // cents
  gainDb: number;
  pan: number; // -1..1
  sampleRate: number;
  channels: 1 | 2;
  numFrames: number;
  loopEnabled: boolean;
  loopStart: number; // sample frames
  loopEnd: number; // sample frames
  endianness?: Endianness;
  sourcePath?: string;
}

export interface InstrumentSettings {
  volume?: number; // 0..1.2 persisted per sound
  attackMs: number; // 1..2000
  releaseMs: number; // 10..4000
  reverbMix: number; // 0..1
  chorusMix: number; // 0..1
  filterBrightness: number; // 0..1 (controls velocity-sensitive lowpass ceiling)
  warmEqEnabled: boolean; // 3-Band warm Kronos EQ (+2dB low, -1.5dB mid, +2dB high)
  glideMs: number; // 0..600
  playMode: PlayMode;
  transpose?: number; // -12..+12 semitones (applies to Upper & Lower together)
  octaveShift: -2 | -1 | 0 | 1 | 2; // Upper octave shift
  pitchBendRange: 2 | 5 | 7 | 12;
  layerInstrumentId?: string | null;
  layerVolume?: number; // 0..1.2 secondary Dual Layer gain
  splitEnabled?: boolean; // Upper / Lower Keyboard Split ON/OFF
  splitPoint?: number; // MIDI note number (keys < splitPoint => Lower, >= splitPoint => Upper)
  lowerInstrumentId?: string | null; // Left hand Lower sound ID (Bass / Strings Pad)
  lowerVolume?: number; // 0..1.2 independent Lower volume
  lowerOctave?: -2 | -1 | 0 | 1 | 2; // independent Lower octave shift
  lowerHold?: boolean; // Korg-style Lower Hold / Memory sustain for left hand
}

export type KronosSlotColor =
  | 'charcoal'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple'
  | 'gold';

export interface SavedInstrument {
  id: string;
  programNumber: number; // 1..999 for Kronos bank/slot & MIDI program recall
  name: string;
  sourceType: SampleSourceType;
  sourceName: string;
  bank?: string;
  programIndex?: number;
  slotColor?: KronosSlotColor;
  zones: ZoneMetadata[];
  settings: InstrumentSettings;
  totalBytes: number;
  createdAt: number;
}

/** Raw sample record stored compactly in IndexedDB (Int16 interleaved PCM saves 50% space). */
export interface StoredSampleRecord {
  id: string;
  instrumentId: string;
  sampleRate: number;
  channels: 1 | 2;
  numFrames: number;
  pcmInt16: Int16Array; // interleaved if stereo: [L0, R0, L1, R1, ...]
}

/** In-memory decoded sample ready for immediate zero-latency AudioBufferSourceNode playback. */
export interface LoadedSample {
  id: string;
  buffer: AudioBuffer;
  sampleRate: number;
  channels: 1 | 2;
  numFrames: number;
}

export interface LoadedInstrument {
  instrument: SavedInstrument;
  samples: Map<string, LoadedSample>;
}

export interface LazyArchiveEntry {
  id: string;
  path: string; // full normalized path inside archive/folder
  name: string; // basename
  ext: string; // lowercase extension with dot e.g. ".ksf"
  size: number;
  compressedSize?: number;
  compressionMethod?: number;
  localHeaderOffset?: number;
  readBytes: () => Promise<ArrayBuffer>;
}

export type KorgPcgKind = 'program' | 'combi' | 'setlist' | 'multisample' | 'perform' | 'kbdset';

export interface KorgCombiTimbre {
  bankId: number;
  programIndex: number; // 0-based inside bank
  lowKey: number;
  highKey: number;
}

export interface KorgKscEntry {
  index: number;
  path: string;
  filename: string;
  sourceKscPath: string;
}

export interface KorgPcgProgram {
  id: string;
  kind: KorgPcgKind;
  bankName: string;
  bankId: number;
  programIndex: number; // 1-based display index
  name: string;
  sourceFilePath: string;
  linkedMultisampleNames: string[];
  linkedMultisampleIndices: number[];
  linkedTimbres: KorgCombiTimbre[];
  /** Referenced sound names/tokens found inside Pa3X PERFORM or Pa4X/Pa5X KBDSET files. */
  linkedSoundNames?: string[];
}

export interface KorgKmpZone {
  name: string;
  ksfFilename: string;
  lowKey: number;
  highKey: number;
  rootKey: number;
  lowVel: number;
  highVel: number;
  tuneCents: number;
  level: number; // 0..127
  pan: number; // -1..1
}

export interface KorgKmpMultisample {
  id: string;
  name: string;
  sourceFilePath: string;
  zones: KorgKmpZone[];
  isRawFallback?: boolean;
}

export interface KorgParsedSample {
  name: string;
  sampleRate: number;
  channels: 1 | 2;
  bitDepth: 8 | 16 | 24 | 32;
  endianness: Endianness;
  startFrame: number;
  loopStart: number;
  loopEnd: number;
  loopEnabled: boolean;
  numFrames: number;
  pcmFloat32: Float32Array; // interleaved if stereo
  rootKey?: number;
}

export interface Sf2PresetHeader {
  id: string;
  name: string;
  bank: number;
  program: number;
  presetBagNdx: number;
}

export interface RawPcmImportOptions {
  endianness: Endianness;
  sampleRate: 22050 | 32000 | 44100 | 48000;
  channels: 1 | 2;
  rootKey: number;
  autoLoop: boolean;
}

export interface MidiState {
  supported: boolean;
  connected: boolean;
  inputs: { id: string; name: string; manufacturer: string }[];
  selectedInputId: string; // 'all' or specific id
  lastMessage: string;
  lastNote: number | null;
  lastVelocity: number;
  pitchBend: number; // -1..+1
  modulation: number; // 0..1
  sustain: boolean;
  error: string | null;
}

export interface VoiceTelemetry {
  activeNote: number | null;
  activeNoteName: string;
  frequencyHz: number;
  tashreeqCents: number;
  activeZoneName: string;
  activeZoneRoot: number | null;
  activeZoneLoop: boolean;
  activeZoneRate: number | null;
  velocity: number;
  playingCount: number;
  lowerPlayingCount?: number;
}
