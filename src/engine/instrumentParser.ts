import type {
  Endianness,
  InstrumentSettings,
  KorgParsedSample,
  LazyArchiveEntry,
  RawPcmImportOptions,
  SavedInstrument,
  ZoneMetadata,
} from '../types/sampler';
import { ensureValidKeyZones, parseKsfBuffer, parsePcmContainer } from './korgParser';
import {
  compareSampleNamesNatural,
  parseNoteFromFilename,
} from './kontaktParser';
import {
  createFileRandomAccessSource,
  indexZipLazily,
  type RandomAccessFileSource,
} from './lazyZip';
import { extractSf2Preset, indexSf2Lazily, type Sf2LazyIndex } from './sf2Parser';
import { parseWavBuffer } from './wavParser';

export interface InstrumentZoneMeta {
  name: string;
  sampleRef?: string;
  offset?: number; // byte offset inside binary .Instrument file
  length?: number; // byte length inside binary .Instrument file
  encoding?: 'wav' | 'aiff' | 'ogg' | 'mp3' | 'caf' | 'ksf' | 'pcm16-le' | 'pcm16-be';
  sampleRate?: number;
  channels?: 1 | 2;
  lowKey?: number;
  highKey?: number;
  rootKey?: number;
  lowVel?: number;
  highVel?: number;
  loopEnabled?: boolean;
  loopStart?: number; // frames
  loopEnd?: number; // frames
  zipEntry?: LazyArchiveEntry;
}

export interface InstrumentPresetItem {
  id: string;
  name: string;
  bankLabel: string;
  zoneCount: number;
  formatLabel: string;
  zones: InstrumentZoneMeta[];
  sf2PresetIndex?: number;
}

export interface InstrumentLazyIndex {
  id: string;
  fileName: string;
  instrumentName: string;
  sizeBytes: number;
  containerKind: 'sf2' | 'zip' | 'wav' | 'aiff' | 'ogg' | 'binary' | 'raw-pcm';
  source: RandomAccessFileSource;
  presets: InstrumentPresetItem[];
  sf2Index?: Sf2LazyIndex;
}

const DEFAULT_INST_SETTINGS: InstrumentSettings = {
  attackMs: 10,
  releaseMs: 320,
  reverbMix: 0.28,
  chorusMix: 0.2,
  filterBrightness: 0.8,
  warmEqEnabled: true,
  glideMs: 40,
  playMode: 'mono',
  transpose: 0,
  octaveShift: 0,
  pitchBendRange: 2,
  splitEnabled: false,
  splitPoint: 60,
  lowerInstrumentId: null,
  lowerVolume: 0.78,
  lowerOctave: 0,
  lowerHold: false,
};

const AUDIO_EXTS = new Set(['.wav', '.aif', '.aiff', '.ogg', '.mp3', '.caf', '.ksf', '.pcm']);
const META_EXTS = new Set(['.json', '.xml', '.plist', '.txt', '.cfg', '.ini', '.kmp']);
const SCAN_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_BINARY_SCAN_BYTES = 64 * 1024 * 1024;
const MAX_META_FILE_BYTES = 2 * 1024 * 1024;

function stripExt(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(0, dot) : base;
}

function readFourCC(view: DataView, offset: number): string {
  if (offset < 0 || offset + 4 > view.byteLength) return '';
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function clampMidi(val: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(127, Math.round(val)));
}

function toSource(input: File | RandomAccessFileSource): RandomAccessFileSource {
  if (typeof (input as File).slice === 'function' && input instanceof Blob) {
    return createFileRandomAccessSource(input as File);
  }
  return input as RandomAccessFileSource;
}

/**
 * Decodes 80-bit IEEE 754 extended float (used for AIFF sample rate in COMM chunk).
 */
function readExtended80(view: DataView, offset: number): number {
  if (offset + 10 > view.byteLength) return 44100;
  const expon = view.getUint16(offset, false);
  const hiMant = view.getUint32(offset + 2, false);
  const loMant = view.getUint32(offset + 6, false);
  if (expon === 0 && hiMant === 0 && loMant === 0) return 0;
  const sign = (expon & 0x8000) !== 0 ? -1 : 1;
  const e = (expon & 0x7fff) - 16383;
  const frac = hiMant / 0x80000000 + loMant / (0x80000000 * 0x100000000);
  const rate = sign * frac * Math.pow(2, e);
  return rate >= 8000 && rate <= 192000 ? Math.round(rate) : 44100;
}

/**
 * Real binary AIFF / AIFC parser supporting 8/16/24/32-bit Big-Endian PCM,
 * plus MARK & INST chunks for exact hardware Root Key, Key Range, and Sustain Loop!
 */
export function parseAiffBuffer(buffer: ArrayBuffer, fallbackName: string): KorgParsedSample {
  const view = new DataView(buffer);
  if (buffer.byteLength < 12) {
    throw new Error(`AIFF file too short: ${fallbackName}`);
  }
  const form = readFourCC(view, 0);
  const formType = readFourCC(view, 8);
  if (form !== 'FORM' || (formType !== 'AIFF' && formType !== 'AIFC')) {
    throw new Error(`Invalid AIFF header: ${fallbackName}`);
  }

  let channels: 1 | 2 = 1;
  let numFrames = 0;
  let sampleSize = 16;
  let sampleRate = 44100;
  let ssndOffset = -1;
  let ssndDataSize = 0;
  let isLittleEndianPcm = false;
  let rootKey: number | undefined;
  let loopEnabled = false;
  let loopStart = 0;
  let loopEnd = 0;
  const markers = new Map<number, number>();
  let sustainBeginId = -1;
  let sustainEndId = -1;
  let sustainPlayMode = 0;

  let ptr = 12;
  while (ptr + 8 <= buffer.byteLength) {
    const chunkId = readFourCC(view, ptr);
    const chunkSize = view.getUint32(ptr + 4, false);
    const start = ptr + 8;
    if (start > buffer.byteLength) break;

    if (chunkId === 'COMM' && chunkSize >= 18) {
      const ch = view.getUint16(start, false);
      channels = ch >= 2 ? 2 : 1;
      numFrames = view.getUint32(start + 2, false);
      sampleSize = view.getUint16(start + 6, false);
      sampleRate = readExtended80(view, start + 8);
      if (formType === 'AIFC' && chunkSize >= 22) {
        const compType = readFourCC(view, start + 18);
        if (compType === 'sowt') isLittleEndianPcm = true;
      }
    } else if (chunkId === 'SSND' && chunkSize >= 8) {
      const dataOff = view.getUint32(start, false);
      ssndOffset = start + 8 + dataOff;
      ssndDataSize = Math.max(0, Math.min(chunkSize - 8 - dataOff, buffer.byteLength - ssndOffset));
    } else if (chunkId === 'MARK' && chunkSize >= 2) {
      const count = view.getUint16(start, false);
      let mPtr = start + 2;
      for (let i = 0; i < count && mPtr + 8 <= Math.min(start + chunkSize, buffer.byteLength); i++) {
        const id = view.getUint16(mPtr, false);
        const pos = view.getUint32(mPtr + 2, false);
        const nameLen = view.getUint8(mPtr + 6);
        markers.set(id, pos);
        mPtr += 7 + nameLen + (nameLen % 2 === 0 ? 1 : 0);
      }
    } else if (chunkId === 'INST' && chunkSize >= 14) {
      const baseNote = view.getUint8(start);
      if (baseNote >= 0 && baseNote <= 127) rootKey = baseNote;
      sustainPlayMode = view.getUint16(start + 8, false);
      sustainBeginId = view.getUint16(start + 10, false);
      sustainEndId = view.getUint16(start + 12, false);
    }

    ptr = start + chunkSize + (chunkSize % 2);
  }

  if (ssndOffset < 0 || ssndDataSize <= 0) {
    throw new Error(`No SSND audio data found in AIFF: ${fallbackName}`);
  }

  const bytesPerSample = Math.max(1, Math.ceil(sampleSize / 8));
  const frameStride = channels * bytesPerSample;
  const maxFrames = Math.floor(ssndDataSize / frameStride);
  const actualFrames = numFrames > 0 ? Math.min(numFrames, maxFrames) : maxFrames;
  if (actualFrames <= 0) {
    throw new Error(`Empty AIFF audio payload: ${fallbackName}`);
  }

  const pcmFloat32 = new Float32Array(actualFrames * channels);
  for (let f = 0; f < actualFrames; f++) {
    for (let c = 0; c < channels; c++) {
      const off = ssndOffset + f * frameStride + c * bytesPerSample;
      let val = 0;
      if (bytesPerSample === 1) {
        val = view.getInt8(off) / 128;
      } else if (bytesPerSample === 2) {
        val = view.getInt16(off, isLittleEndianPcm) / 32768;
      } else if (bytesPerSample === 3) {
        let s = isLittleEndianPcm
          ? view.getUint8(off) | (view.getUint8(off + 1) << 8) | (view.getUint8(off + 2) << 16)
          : (view.getUint8(off) << 16) | (view.getUint8(off + 1) << 8) | view.getUint8(off + 2);
        if (s & 0x800000) s -= 0x1000000;
        val = s / 8388608;
      } else {
        val = view.getInt32(off, isLittleEndianPcm) / 2147483648;
      }
      pcmFloat32[f * channels + c] = Math.max(-1, Math.min(1, val));
    }
  }

  if (sustainPlayMode > 0 && sustainBeginId >= 0 && sustainEndId >= 0) {
    const ls = markers.get(sustainBeginId);
    const le = markers.get(sustainEndId);
    if (ls !== undefined && le !== undefined && le > ls) {
      loopEnabled = true;
      loopStart = Math.max(0, Math.min(ls, actualFrames - 2));
      loopEnd = Math.max(loopStart + 1, Math.min(le, actualFrames - 1));
    }
  }

  return {
    name: stripExt(fallbackName),
    sampleRate,
    channels,
    bitDepth: (sampleSize === 8 || sampleSize === 24 || sampleSize === 32 ? sampleSize : 16),
    endianness: isLittleEndianPcm ? 'le' : 'be',
    startFrame: 0,
    loopStart,
    loopEnd,
    loopEnabled,
    numFrames: actualFrames,
    pcmFloat32,
    rootKey,
  };
}

/**
 * Decodes compressed audio (.ogg / .mp3 / .caf / etc.) via Web Audio API into KorgParsedSample.
 */
async function decodeEncodedAudioBuffer(
  buf: ArrayBuffer,
  fallbackName: string
): Promise<KorgParsedSample> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    const ch: 1 | 2 = decoded.numberOfChannels >= 2 ? 2 : 1;
    const len = decoded.length;
    const pcmFloat32 = new Float32Array(len * ch);
    const c0 = decoded.getChannelData(0);
    if (ch === 2) {
      const c1 = decoded.getChannelData(1);
      for (let i = 0; i < len; i++) {
        pcmFloat32[i * 2] = c0[i];
        pcmFloat32[i * 2 + 1] = c1[i];
      }
    } else {
      pcmFloat32.set(c0);
    }
    return {
      name: stripExt(fallbackName),
      sampleRate: decoded.sampleRate,
      channels: ch,
      bitDepth: 16,
      endianness: 'le',
      startFrame: 0,
      loopStart: 0,
      loopEnd: Math.max(1, len - 1),
      loopEnabled: false,
      numFrames: len,
      pcmFloat32,
      rootKey: parseNoteFromFilename(fallbackName),
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Chooses the smoother endianness (LE vs BE) for raw 16-bit PCM using adjacent-sample derivative energy.
 */
function detectPcmEndianness(bytes: Uint8Array, offset: number, length: number): Endianness {
  const sampleLen = Math.min(length, 16384);
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, sampleLen);
  const n = Math.floor(sampleLen / 2);
  if (n < 64) return 'le';
  let diffLe = 0;
  let diffBe = 0;
  let prevLe = view.getInt16(0, true);
  let prevBe = view.getInt16(0, false);
  for (let i = 1; i < n; i++) {
    const curLe = view.getInt16(i * 2, true);
    const curBe = view.getInt16(i * 2, false);
    diffLe += Math.abs(curLe - prevLe);
    diffBe += Math.abs(curBe - prevBe);
    prevLe = curLe;
    prevBe = curBe;
  }
  return diffBe < diffLe * 0.85 ? 'be' : 'le';
}

interface ParsedMetaZoneHint {
  name?: string;
  sampleRef?: string;
  rootKey?: number;
  lowKey?: number;
  highKey?: number;
  lowVel?: number;
  highVel?: number;
  loopStart?: number;
  loopEnd?: number;
  loopEnabled?: boolean;
  sampleRate?: number;
}

function parseMetadataText(text: string): {
  instrumentName?: string;
  hints: ParsedMetaZoneHint[];
} {
  const hints: ParsedMetaZoneHint[] = [];
  let instrumentName: string | undefined;

  const trimmed = text.trim();
  if (!trimmed) return { hints };

  // 1) JSON mapping metadata
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof obj.name === 'string' && obj.name.trim()) {
        instrumentName = obj.name.trim();
      }
      const zonesRaw = Array.isArray(obj)
        ? obj
        : Array.isArray(obj.zones)
          ? obj.zones
          : Array.isArray(obj.samples)
            ? obj.samples
            : Array.isArray(obj.regions)
              ? obj.regions
              : [];
      for (const z of zonesRaw) {
        if (!z || typeof z !== 'object') continue;
        const zr = z as Record<string, unknown>;
        const sampleRef =
          (typeof zr.file === 'string' && zr.file) ||
          (typeof zr.sample === 'string' && zr.sample) ||
          (typeof zr.path === 'string' && zr.path) ||
          (typeof zr.filename === 'string' && zr.filename) ||
          undefined;
        const rootKey = Number(zr.rootKey ?? zr.root ?? zr.rootNote ?? zr.unityNote);
        const lowKey = Number(zr.lowKey ?? zr.loKey ?? zr.minKey ?? zr.lowNote);
        const highKey = Number(zr.highKey ?? zr.hiKey ?? zr.maxKey ?? zr.highNote);
        const loopStart = Number(zr.loopStart ?? zr.loop_start);
        const loopEnd = Number(zr.loopEnd ?? zr.loop_end);
        const sr = Number(zr.sampleRate ?? zr.sample_rate);
        hints.push({
          name: typeof zr.name === 'string' ? zr.name : undefined,
          sampleRef: sampleRef ? sampleRef.split(/[\\/]/).pop() : undefined,
          rootKey: Number.isFinite(rootKey) ? clampMidi(rootKey, 60) : undefined,
          lowKey: Number.isFinite(lowKey) ? clampMidi(lowKey, 0) : undefined,
          highKey: Number.isFinite(highKey) ? clampMidi(highKey, 127) : undefined,
          loopStart: Number.isFinite(loopStart) && loopStart >= 0 ? Math.floor(loopStart) : undefined,
          loopEnd: Number.isFinite(loopEnd) && loopEnd > 0 ? Math.floor(loopEnd) : undefined,
          loopEnabled:
            typeof zr.loop === 'boolean'
              ? zr.loop
              : typeof zr.loopEnabled === 'boolean'
                ? zr.loopEnabled
                : Number.isFinite(loopEnd) && loopEnd > (loopStart || 0),
          sampleRate: Number.isFinite(sr) && sr >= 8000 ? sr : undefined,
        });
      }
      return { instrumentName, hints };
    } catch {
      // fall through to XML/INI parsing
    }
  }

  // 2) XML / SFZ-like / plist mapping metadata
  const nameMatch = trimmed.match(/<(?:instrument|program|sound|patch)[^>]*\bname\s*=\s*"([^"]+)"/i);
  if (nameMatch?.[1]) instrumentName = nameMatch[1].trim();

  const regionRe = /<(?:zone|region|sample|keyzone)\b[^>]*\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = regionRe.exec(trimmed)) !== null && hints.length < 512) {
    const tag = m[0];
    const readAttr = (keys: string[]) => {
      for (const k of keys) {
        const rx = new RegExp(`\\b${k}\\s*=\\s*"([^"]+)"`, 'i');
        const hit = tag.match(rx);
        if (hit?.[1]) return hit[1].trim();
      }
      return undefined;
    };
    const file = readAttr(['file', 'sample', 'filename', 'path', 'src']);
    const rk = readAttr(['rootKey', 'root', 'rootNote', 'pitch_keycenter', 'unityNote']);
    const lk = readAttr(['lowKey', 'loKey', 'lokey', 'keyLow']);
    const hk = readAttr(['highKey', 'hiKey', 'hikey', 'keyHigh']);
    const ls = readAttr(['loopStart', 'loop_start']);
    const le = readAttr(['loopEnd', 'loop_end']);
    if (!file && !rk) continue;
    hints.push({
      sampleRef: file ? file.split(/[\\/]/).pop() : undefined,
      rootKey: rk !== undefined ? clampMidi(Number(rk), 60) : undefined,
      lowKey: lk !== undefined ? clampMidi(Number(lk), 0) : undefined,
      highKey: hk !== undefined ? clampMidi(Number(hk), 127) : undefined,
      loopStart: ls !== undefined ? Math.max(0, Number(ls) || 0) : undefined,
      loopEnd: le !== undefined ? Math.max(0, Number(le) || 0) : undefined,
      loopEnabled: ls !== undefined && le !== undefined && Number(le) > Number(ls),
    });
  }

  return { instrumentName, hints };
}

/**
 * Scans a binary `.Instrument` file in safe streaming 4MB slices to discover embedded
 * RIFF/WAVE, AIFF/AIFC, and Ogg Vorbis audio chunks WITHOUT loading the entire file into RAM!
 */
async function scanBinaryEmbeddedAudioChunks(
  source: RandomAccessFileSource,
  baseName: string
): Promise<{ zones: InstrumentZoneMeta[]; detectedName?: string }> {
  const zones: InstrumentZoneMeta[] = [];
  const totalScan = Math.min(source.size, MAX_BINARY_SCAN_BYTES);
  const overlap = 128;
  let offset = 0;
  let detectedName: string | undefined;

  while (offset < totalScan && zones.length < 128) {
    const end = Math.min(totalScan, offset + SCAN_CHUNK_BYTES + overlap);
    let chunkBuf: ArrayBuffer | null = await source.slice(offset, end);
    const bytes = new Uint8Array(chunkBuf);
    const view = new DataView(chunkBuf);
    const limit = Math.min(bytes.byteLength - 12, SCAN_CHUNK_BYTES);

    // Check early metadata header for instrument name (first chunk only)
    if (offset === 0 && bytes.byteLength >= 64) {
      const asciiHead = Array.from(bytes.subarray(0, Math.min(512, bytes.byteLength)))
        .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '\0'))
        .join('');
      const jsonMatch = asciiHead.match(/\{[^{}]{10,480}\}/);
      if (jsonMatch) {
        const meta = parseMetadataText(jsonMatch[0]);
        if (meta.instrumentName) detectedName = meta.instrumentName;
      }
    }

    let i = 0;
    while (i < limit && zones.length < 128) {
      const b0 = bytes[i];
      // RIFF....WAVE
      if (
        b0 === 0x52 && // 'R'
        bytes[i + 1] === 0x49 && // 'I'
        bytes[i + 2] === 0x46 && // 'F'
        bytes[i + 3] === 0x46 && // 'F'
        bytes[i + 8] === 0x57 && // 'W'
        bytes[i + 9] === 0x41 && // 'A'
        bytes[i + 10] === 0x56 && // 'V'
        bytes[i + 11] === 0x45 // 'E'
      ) {
        const riffSize = view.getUint32(i + 4, true) + 8;
        const absOff = offset + i;
        if (riffSize >= 44 && absOff + riffSize <= source.size + 8) {
          const safeLen = Math.min(riffSize, source.size - absOff);
          zones.push({
            name: `${baseName}_${zones.length + 1}`,
            offset: absOff,
            length: safeLen,
            encoding: 'wav',
          });
          i += Math.max(12, Math.min(safeLen, limit));
          continue;
        }
      }

      // FORM....AIFF / AIFC
      if (
        b0 === 0x46 && // 'F'
        bytes[i + 1] === 0x4f && // 'O'
        bytes[i + 2] === 0x52 && // 'R'
        bytes[i + 3] === 0x4d && // 'M'
        bytes[i + 8] === 0x41 && // 'A'
        bytes[i + 9] === 0x49 && // 'I'
        bytes[i + 10] === 0x46 && // 'F'
        (bytes[i + 11] === 0x46 || bytes[i + 11] === 0x43)
      ) {
        const formSize = view.getUint32(i + 4, false) + 8;
        const absOff = offset + i;
        if (formSize >= 44 && absOff + formSize <= source.size + 8) {
          const safeLen = Math.min(formSize, source.size - absOff);
          zones.push({
            name: `${baseName}_${zones.length + 1}`,
            offset: absOff,
            length: safeLen,
            encoding: 'aiff',
          });
          i += Math.max(12, Math.min(safeLen, limit));
          continue;
        }
      }

      // Embedded OggS stream start (serial header with BOS flag 0x02)
      if (
        b0 === 0x4f && // 'O'
        bytes[i + 1] === 0x67 && // 'g'
        bytes[i + 2] === 0x67 && // 'g'
        bytes[i + 3] === 0x53 && // 'S'
        bytes[i + 4] === 0x00 &&
        (bytes[i + 5] & 0x02) !== 0
      ) {
        const absOff = offset + i;
        // Record BOS; length finalized below to next chunk or EOF
        zones.push({
          name: `${baseName}_${zones.length + 1}`,
          offset: absOff,
          length: 0,
          encoding: 'ogg',
        });
        i += 27;
        continue;
      }

      i++;
    }

    chunkBuf = null;
    offset += SCAN_CHUNK_BYTES;
  }

  // Finalize lengths for Ogg BOS markers cleanly
  for (let z = 0; z < zones.length; z++) {
    if (zones[z].encoding === 'ogg' && (!zones[z].length || zones[z].length === 0)) {
      const nextOff = z + 1 < zones.length ? zones[z + 1].offset ?? source.size : source.size;
      zones[z].length = Math.max(0, Math.min(16 * 1024 * 1024, nextOff - (zones[z].offset ?? 0)));
    }
  }

  return { zones, detectedName };
}

/**
 * Indexes a `.Instrument` file lazily without loading full audio payloads into RAM.
 * Supports:
 * 1) SF2 SoundFont renamed to `.Instrument`
 * 2) ZIP archive renamed to `.Instrument` (WAV/AIFF/OGG/MP3/KSF/PCM + JSON/XML/PLIST metadata)
 * 3) Standalone WAV / AIFF / OGG renamed to `.Instrument`
 * 4) Binary container `.Instrument` (embedded WAV/AIFF/OGG chunks or raw 16-bit PCM)
 */
export async function indexInstrumentLazily(
  input: File | RandomAccessFileSource
): Promise<InstrumentLazyIndex> {
  const source = toSource(input);
  const baseName = stripExt(source.name);
  if (source.size < 16) {
    throw new Error(`ملف .Instrument صغير جداً أو تالف: ${source.name}`);
  }

  const headLen = Math.min(64, source.size);
  const headBuf = await source.slice(0, headLen);
  const headBytes = new Uint8Array(headBuf);
  const headView = new DataView(headBuf);
  const magic = readFourCC(headView, 0);
  const formType = readFourCC(headView, 8);

  // Case 1: SF2 SoundFont renamed to .Instrument (read-only delegation, zero changes to sf2Parser.ts)
  if (magic === 'RIFF' && formType === 'sfbk') {
    const sf2Idx = await indexSf2Lazily(source);
    return {
      id: `instf_sf2_${source.name}_${source.size}`,
      fileName: source.name,
      instrumentName: sf2Idx.soundFontName || baseName,
      sizeBytes: source.size,
      containerKind: 'sf2',
      source,
      sf2Index: sf2Idx,
      presets: sf2Idx.presets.map((p, idx) => ({
        id: `instp_sf2_${idx}_${p.id}`,
        name: p.name,
        bankLabel: `B${p.bank}:P${p.program + 1}`,
        zoneCount: 1,
        formatLabel: 'SF2',
        zones: [],
        sf2PresetIndex: idx,
      })),
    };
  }

  // Case 2: ZIP archive renamed to .Instrument (uses streaming Central Directory indexing!)
  const isZipSig =
    headBytes[0] === 0x50 &&
    headBytes[1] === 0x4b &&
    (headBytes[2] === 0x03 || headBytes[2] === 0x05 || headBytes[2] === 0x07);
  if (isZipSig) {
    try {
      const zipEntries = await indexZipLazily(source);
      const audioEntries = zipEntries.filter((e) => AUDIO_EXTS.has(e.ext));
      const metaEntries = zipEntries.filter((e) => META_EXTS.has(e.ext) && e.size <= MAX_META_FILE_BYTES);

      let metaName: string | undefined;
      const hintByName = new Map<string, ParsedMetaZoneHint>();
      for (const me of metaEntries.slice(0, 12)) {
        try {
          const mbuf = await me.readBytes();
          const text = new TextDecoder('utf-8', { fatal: false }).decode(mbuf);
          const parsed = parseMetadataText(text);
          if (!metaName && parsed.instrumentName) metaName = parsed.instrumentName;
          for (const h of parsed.hints) {
            if (h.sampleRef) {
              hintByName.set(h.sampleRef.toLowerCase(), h);
              hintByName.set(stripExt(h.sampleRef).toLowerCase(), h);
            }
          }
        } catch {
          // ignore unreadable metadata entry
        }
      }

      if (audioEntries.length > 0) {
        const encodingForExt = (ext: string): InstrumentZoneMeta['encoding'] => {
          if (ext === '.aif' || ext === '.aiff') return 'aiff';
          if (ext === '.ogg') return 'ogg';
          if (ext === '.mp3') return 'mp3';
          if (ext === '.caf') return 'caf';
          if (ext === '.ksf') return 'ksf';
          if (ext === '.pcm') return 'pcm16-le';
          return 'wav';
        };

        // Group by subfolder if multiple distinct sample subfolders exist; else one patch
        const groups = new Map<string, LazyArchiveEntry[]>();
        for (const ae of audioEntries) {
          const norm = ae.path.replace(/\\/g, '/');
          const slash = norm.lastIndexOf('/');
          const folderKey = slash >= 0 ? norm.slice(0, slash) : '';
          const arr = groups.get(folderKey) || [];
          arr.push(ae);
          groups.set(folderKey, arr);
        }

        const presets: InstrumentPresetItem[] = [];
        let gIdx = 0;
        for (const [folderKey, list] of groups.entries()) {
          gIdx++;
          const sortedList = [...list].sort((a, b) => {
            const na = parseNoteFromFilename(a.name);
            const nb = parseNoteFromFilename(b.name);
            if (na !== undefined && nb !== undefined && na !== nb) return na - nb;
            return compareSampleNamesNatural(a.name, b.name);
          });
          const pName =
            groups.size === 1
              ? metaName || baseName
              : folderKey.split('/').pop() || `${baseName} ${gIdx}`;
          const zones: InstrumentZoneMeta[] = sortedList.map((entry) => {
            const hint =
              hintByName.get(entry.name.toLowerCase()) ||
              hintByName.get(stripExt(entry.name).toLowerCase());
            return {
              name: hint?.name || stripExt(entry.name),
              sampleRef: entry.name,
              encoding: encodingForExt(entry.ext),
              sampleRate: hint?.sampleRate,
              lowKey: hint?.lowKey,
              highKey: hint?.highKey,
              rootKey: hint?.rootKey ?? parseNoteFromFilename(entry.name),
              loopEnabled: hint?.loopEnabled,
              loopStart: hint?.loopStart,
              loopEnd: hint?.loopEnd,
              zipEntry: entry,
            };
          });
          presets.push({
            id: `instp_zip_${gIdx}_${folderKey}`,
            name: pName,
            bankLabel: `INST ${String(gIdx).padStart(2, '0')}`,
            zoneCount: zones.length,
            formatLabel: 'INST/ZIP',
            zones,
          });
        }

        return {
          id: `instf_zip_${source.name}_${source.size}`,
          fileName: source.name,
          instrumentName: metaName || baseName,
          sizeBytes: source.size,
          containerKind: 'zip',
          source,
          presets,
        };
      }
    } catch {
      // fall through to binary container scanning
    }
  }

  // Case 3: Direct RIFF/WAVE file renamed to .Instrument
  if (magic === 'RIFF' && formType === 'WAVE') {
    return {
      id: `instf_wav_${source.name}_${source.size}`,
      fileName: source.name,
      instrumentName: baseName,
      sizeBytes: source.size,
      containerKind: 'wav',
      source,
      presets: [
        {
          id: `instp_wav_${baseName}`,
          name: baseName,
          bankLabel: 'INST 01',
          zoneCount: 1,
          formatLabel: 'INST/WAV',
          zones: [
            {
              name: baseName,
              offset: 0,
              length: source.size,
              encoding: 'wav',
            },
          ],
        },
      ],
    };
  }

  // Case 4: Direct AIFF / AIFC renamed to .Instrument
  if (magic === 'FORM' && (formType === 'AIFF' || formType === 'AIFC')) {
    return {
      id: `instf_aiff_${source.name}_${source.size}`,
      fileName: source.name,
      instrumentName: baseName,
      sizeBytes: source.size,
      containerKind: 'aiff',
      source,
      presets: [
        {
          id: `instp_aiff_${baseName}`,
          name: baseName,
          bankLabel: 'INST 01',
          zoneCount: 1,
          formatLabel: 'INST/AIFF',
          zones: [
            {
              name: baseName,
              offset: 0,
              length: source.size,
              encoding: 'aiff',
            },
          ],
        },
      ],
    };
  }

  // Case 5: Direct OGG stream renamed to .Instrument
  if (magic === 'OggS') {
    return {
      id: `instf_ogg_${source.name}_${source.size}`,
      fileName: source.name,
      instrumentName: baseName,
      sizeBytes: source.size,
      containerKind: 'ogg',
      source,
      presets: [
        {
          id: `instp_ogg_${baseName}`,
          name: baseName,
          bankLabel: 'INST 01',
          zoneCount: 1,
          formatLabel: 'INST/OGG',
          zones: [
            {
              name: baseName,
              offset: 0,
              length: source.size,
              encoding: 'ogg',
            },
          ],
        },
      ],
    };
  }

  // Case 6: Binary `.Instrument` container — scan in streaming chunks for embedded WAV / AIFF / OGG!
  const { zones: embeddedZones, detectedName } = await scanBinaryEmbeddedAudioChunks(source, baseName);
  if (embeddedZones.length > 0) {
    const finalName = detectedName || baseName;
    return {
      id: `instf_bin_${source.name}_${source.size}`,
      fileName: source.name,
      instrumentName: finalName,
      sizeBytes: source.size,
      containerKind: 'binary',
      source,
      presets: [
        {
          id: `instp_bin_${finalName}`,
          name: finalName,
          bankLabel: 'INST 01',
          zoneCount: embeddedZones.length,
          formatLabel: 'INST/BIN',
          zones: embeddedZones,
        },
      ],
    };
  }

  // Case 7: Raw PCM payload inside `.Instrument` (skip tiny header preamble, auto-detect LE/BE)
  const preambleSize = Math.min(source.size, 4096);
  const preBuf = await source.slice(0, preambleSize);
  const preBytes = new Uint8Array(preBuf);
  const pcmStart = source.size > 1024 ? Math.min(256, Math.floor(source.size * 0.01)) : 0;
  const endian = detectPcmEndianness(preBytes, Math.min(pcmStart, Math.max(0, preBytes.length - 64)), Math.max(0, preBytes.length - pcmStart));

  return {
    id: `instf_raw_${source.name}_${source.size}`,
    fileName: source.name,
    instrumentName: baseName,
    sizeBytes: source.size,
    containerKind: 'raw-pcm',
    source,
    presets: [
      {
        id: `instp_raw_${baseName}`,
        name: baseName,
        bankLabel: 'INST 01',
        zoneCount: 1,
        formatLabel: 'INST/PCM',
        zones: [
          {
            name: baseName,
            offset: pcmStart - (pcmStart % 2),
            length: Math.max(0, Math.min(12 * 1024 * 1024, source.size - pcmStart)),
            encoding: endian === 'be' ? 'pcm16-be' : 'pcm16-le',
            sampleRate: 44100,
            channels: 1,
            rootKey: parseNoteFromFilename(source.name) ?? 60,
          },
        ],
      },
    ],
  };
}

/**
 * Extracts a single preset from an indexed `.Instrument` file into a playable SavedInstrument,
 * slicing ONLY the audio ranges needed for that preset.
 */
export async function extractInstrumentFilePreset(
  index: InstrumentLazyIndex,
  preset: InstrumentPresetItem,
  programNumber: number,
  options: RawPcmImportOptions,
  onProgress?: (msg: string) => void,
  onStreamSample?: (instrumentId: string, sampleId: string, smp: KorgParsedSample) => Promise<number>
): Promise<{ instrument: SavedInstrument; parsedSamples: Map<string, KorgParsedSample> }> {
  // Delegate cleanly when the .Instrument file is an SF2 container
  if (index.containerKind === 'sf2' && index.sf2Index && preset.sf2PresetIndex !== undefined) {
    const sf2Preset = index.sf2Index.presets[preset.sf2PresetIndex];
    const instrumentId = `instf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    onProgress?.(`استخراج ${preset.name}...`);
    const { zones, parsedSamples } = await extractSf2Preset(index.sf2Index, sf2Preset, instrumentId);
    let totalBytes = 0;
    for (const s of parsedSamples.values()) totalBytes += s.numFrames * s.channels * 2;
    return {
      instrument: {
        id: instrumentId,
        programNumber,
        name: preset.name,
        sourceType: 'sf2',
        sourceName: index.fileName,
        bank: preset.bankLabel,
        programIndex: sf2Preset.program + 1,
        zones,
        settings: { ...DEFAULT_INST_SETTINGS },
        totalBytes,
        createdAt: Date.now(),
      },
      parsedSamples,
    };
  }

  const instrumentId = `instf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const parsedSamples = new Map<string, KorgParsedSample>();
  const collected: Array<{
    sampleId: string;
    meta: InstrumentZoneMeta;
    parsedMeta: {
      name: string;
      sampleRate: number;
      channels: 1 | 2;
      numFrames: number;
      loopEnabled: boolean;
      loopStart: number;
      loopEnd: number;
      endianness: Endianness;
      rootKey?: number;
    };
  }> = [];
  let totalBytes = 0;

  const targetZones = preset.zones.slice(0, 64);

  for (let i = 0; i < targetZones.length; i++) {
    const zm = targetZones[i];
    onProgress?.(`استخراج ${preset.name} (${i + 1}/${targetZones.length}): ${zm.name}`);
    let buf: ArrayBuffer | null = null;
    try {
      if (zm.zipEntry) {
        buf = await zm.zipEntry.readBytes();
      } else {
        const start = zm.offset ?? 0;
        const end = start + (zm.length ?? index.source.size - start);
        buf = await index.source.slice(start, Math.min(index.source.size, end));
      }

      let parsed: KorgParsedSample;
      if (zm.encoding === 'wav') {
        parsed = parseWavBuffer(buf, zm.name);
      } else if (zm.encoding === 'aiff') {
        parsed = parseAiffBuffer(buf, zm.name);
      } else if (zm.encoding === 'ksf') {
        parsed = parseKsfBuffer(buf, zm.name, options.endianness);
      } else if (zm.encoding === 'ogg' || zm.encoding === 'mp3' || zm.encoding === 'caf') {
        parsed = await decodeEncodedAudioBuffer(buf, zm.name);
      } else {
        const pcmOpts: RawPcmImportOptions = {
          endianness: zm.encoding === 'pcm16-be' ? 'be' : 'le',
          sampleRate: (zm.sampleRate === 22050 || zm.sampleRate === 32000 || zm.sampleRate === 48000
            ? zm.sampleRate
            : 44100),
          channels: zm.channels === 2 ? 2 : 1,
          rootKey: zm.rootKey ?? options.rootKey,
          autoLoop: options.autoLoop,
        };
        const list = parsePcmContainer(buf, zm.name, pcmOpts);
        parsed = list[0];
      }

      const sampleId = `${instrumentId}:s:${collected.length}`;
      const pMeta = {
        name: zm.name || parsed.name,
        sampleRate: parsed.sampleRate,
        channels: parsed.channels,
        numFrames: parsed.numFrames,
        loopEnabled: zm.loopEnabled ?? parsed.loopEnabled,
        loopStart: zm.loopStart ?? parsed.loopStart,
        loopEnd: zm.loopEnd ?? parsed.loopEnd,
        endianness: parsed.endianness,
        rootKey: zm.rootKey ?? parsed.rootKey ?? parseNoteFromFilename(zm.name),
      };

      if (onStreamSample) {
        totalBytes += await onStreamSample(instrumentId, sampleId, parsed);
      } else {
        parsedSamples.set(sampleId, parsed);
        totalBytes += parsed.numFrames * parsed.channels * 2;
      }

      collected.push({ sampleId, meta: zm, parsedMeta: pMeta });
    } catch {
      // Skip individual corrupted/unsupported slice and keep extracting playable samples
    } finally {
      buf = null;
    }
  }

  if (collected.length === 0) {
    parsedSamples.clear();
    throw new Error(`لم يتم العثور على عينات صوتية قابلة للتشغيل داخل الملف: ${index.fileName}`);
  }

  // Sort multi-samples by root key (when known) or natural name order
  const withRootCount = collected.filter((c) => typeof c.parsedMeta.rootKey === 'number').length;
  if (withRootCount >= Math.max(2, Math.ceil(collected.length * 0.5))) {
    collected.sort((a, b) => (a.parsedMeta.rootKey ?? 999) - (b.parsedMeta.rootKey ?? 999));
  } else {
    collected.sort((a, b) => compareSampleNamesNatural(a.parsedMeta.name, b.parsedMeta.name));
  }

  const zones: ZoneMetadata[] = collected.map((item, idx) => {
    const pm = item.parsedMeta;
    let lowKey = item.meta.lowKey;
    let highKey = item.meta.highKey;
    let rootKey = pm.rootKey ?? options.rootKey;

    if (lowKey === undefined || highKey === undefined) {
      if (collected.length === 1) {
        lowKey = 0;
        highKey = 127;
      } else if (collected.every((c) => typeof c.parsedMeta.rootKey === 'number')) {
        const prevRoot = idx > 0 ? collected[idx - 1].parsedMeta.rootKey ?? 0 : 0;
        const nextRoot = idx < collected.length - 1 ? collected[idx + 1].parsedMeta.rootKey ?? 127 : 127;
        lowKey = idx === 0 ? 0 : Math.floor((prevRoot + rootKey) / 2) + 1;
        highKey = idx === collected.length - 1 ? 127 : Math.floor((rootKey + nextRoot) / 2);
      } else {
        const span = 61; // C2..C7
        lowKey = 36 + Math.floor((idx * span) / collected.length);
        const nextLow =
          idx === collected.length - 1
            ? 97
            : 36 + Math.floor(((idx + 1) * span) / collected.length);
        highKey = Math.max(lowKey, Math.min(127, nextLow - 1));
        rootKey = pm.rootKey ?? Math.floor((lowKey + highKey) / 2);
      }
    }

    const defaultLoopStart = Math.floor(pm.numFrames * 0.22);
    const defaultLoopEnd = Math.max(defaultLoopStart + 1, Math.floor(pm.numFrames * 0.92));
    const loopEnabled = pm.loopEnabled || (options.autoLoop && pm.numFrames > 2048);

    return {
      id: `${instrumentId}:z:${idx}`,
      sampleId: item.sampleId,
      name: pm.name,
      lowKey: clampMidi(lowKey, 0),
      highKey: clampMidi(highKey, 127),
      rootKey: clampMidi(rootKey, 60),
      lowVel: item.meta.lowVel ?? 0,
      highVel: item.meta.highVel ?? 127,
      coarseTune: 0,
      fineTune: 0,
      gainDb: 0,
      pan: 0,
      sampleRate: pm.sampleRate,
      channels: pm.channels,
      numFrames: pm.numFrames,
      loopEnabled,
      loopStart: pm.loopEnabled ? pm.loopStart : defaultLoopStart,
      loopEnd: pm.loopEnabled ? pm.loopEnd : defaultLoopEnd,
      endianness: pm.endianness,
      sourcePath: item.meta.zipEntry?.path || index.fileName,
    };
  });

  const safeZones = ensureValidKeyZones(zones, 36, 96);

  return {
    instrument: {
      id: instrumentId,
      programNumber,
      name: preset.name,
      sourceType: 'instrument-file',
      sourceName: index.fileName,
      bank: preset.bankLabel,
      programIndex: 1,
      zones: safeZones,
      settings: { ...DEFAULT_INST_SETTINGS },
      totalBytes,
      createdAt: Date.now(),
    },
    parsedSamples,
  };
}
