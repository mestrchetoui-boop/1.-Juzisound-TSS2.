import type {
  KorgParsedSample,
  LoadedInstrument,
  LoadedSample,
  SavedInstrument,
  StoredSampleRecord,
  ZoneMetadata,
} from '../types/sampler';
import { ensureValidKeyZones } from './korgParser';

// PERMANENT STORAGE SCHEMA: Never rename DB_NAME or perform destructive upgrades
// so customer libraries, slot colors, and FX settings remain intact across all app updates.
const DB_NAME = 'juzisound_tss2_db';
const DB_VERSION = 1;
const STORE_INSTRUMENTS = 'instruments';
const STORE_SAMPLES = 'samples';
const PACK_MAGIC = 'JZPK';
const PACK_VERSION = 1;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error || new Error('تعذر فتح قاعدة بيانات IndexedDB.'));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_INSTRUMENTS)) {
        const instStore = db.createObjectStore(STORE_INSTRUMENTS, { keyPath: 'id' });
        instStore.createIndex('programNumber', 'programNumber', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SAMPLES)) {
        const sampleStore = db.createObjectStore(STORE_SAMPLES, { keyPath: 'id' });
        sampleStore.createIndex('instrumentId', 'instrumentId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

export function float32ToInt16(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return out;
}

export function int16ToAudioBuffer(
  ctx: AudioContext,
  pcmInt16: Int16Array,
  channels: 1 | 2,
  sampleRate: number
): AudioBuffer {
  const numFrames = Math.floor(pcmInt16.length / channels);
  const safeFrames = Math.max(1, numFrames);
  const safeRate = Math.max(8000, Math.min(192000, sampleRate || 44100));
  const buffer = ctx.createBuffer(channels, safeFrames, safeRate);

  if (channels === 1) {
    const ch0 = buffer.getChannelData(0);
    for (let f = 0; f < safeFrames; f++) {
      ch0[f] = pcmInt16[f] / 32768;
    }
  } else {
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.getChannelData(1);
    for (let f = 0; f < safeFrames; f++) {
      ch0[f] = pcmInt16[f * 2] / 32768;
      ch1[f] = pcmInt16[f * 2 + 1] / 32768;
    }
  }
  return buffer;
}

export function float32ToAudioBuffer(
  ctx: AudioContext,
  pcmFloat32: Float32Array,
  channels: 1 | 2,
  sampleRate: number
): AudioBuffer {
  const numFrames = Math.max(1, Math.floor(pcmFloat32.length / channels));
  const safeRate = Math.max(8000, Math.min(192000, sampleRate || 44100));
  const buffer = ctx.createBuffer(channels, numFrames, safeRate);

  if (channels === 1) {
    buffer.getChannelData(0).set(pcmFloat32.subarray(0, numFrames));
  } else {
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.getChannelData(1);
    for (let f = 0; f < numFrames; f++) {
      ch0[f] = pcmFloat32[f * 2];
      ch1[f] = pcmFloat32[f * 2 + 1];
    }
  }
  return buffer;
}

/**
 * Swaps endianness (16-bit BE <-> LE) on a stored Int16Array sample in-place or copied.
 * Useful when Korg Pa raw PCM/KSF dumps are little-endian instead of big-endian or vice versa.
 */
export function swapInt16Endianness(src: Int16Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const v = src[i] & 0xffff;
    const swapped = ((v & 0xff) << 8) | ((v >> 8) & 0xff);
    out[i] = swapped >= 0x8000 ? swapped - 0x10000 : swapped;
  }
  return out;
}

export async function listInstruments(): Promise<SavedInstrument[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_INSTRUMENTS, 'readonly');
    const req = tx.objectStore(STORE_INSTRUMENTS).getAll();
    req.onsuccess = () => {
      const rows = (req.result as SavedInstrument[]).sort((a, b) => a.programNumber - b.programNumber);
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function getNextProgramNumber(): Promise<number> {
  const list = await listInstruments();
  if (list.length === 0) return 1;
  const used = new Set(list.map((i) => i.programNumber));
  for (let n = 1; n <= 999; n++) {
    if (!used.has(n)) return n;
  }
  return list.length + 1;
}

export async function saveInstrumentWithSamples(
  instrument: SavedInstrument,
  parsedSamples: Map<string, KorgParsedSample>
): Promise<void> {
  const db = await openDB();

  const records: StoredSampleRecord[] = [];
  let totalBytes = 0;

  for (const [sampleId, smp] of parsedSamples.entries()) {
    const pcmInt16 = float32ToInt16(smp.pcmFloat32);
    totalBytes += pcmInt16.byteLength;
    records.push({
      id: sampleId,
      instrumentId: instrument.id,
      sampleRate: smp.sampleRate,
      channels: smp.channels,
      numFrames: smp.numFrames,
      pcmInt16,
    });
  }

  const finalInstrument: SavedInstrument = {
    ...instrument,
    totalBytes,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_INSTRUMENTS, STORE_SAMPLES], 'readwrite');
    tx.objectStore(STORE_INSTRUMENTS).put(finalInstrument);
    const sampleStore = tx.objectStore(STORE_SAMPLES);
    for (const rec of records) {
      sampleStore.put(rec);
    }
    records.length = 0;
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('فشل حفظ الصوت في قاعدة بيانات IndexedDB.'));
    };
  });
}

/**
 * Persists a SINGLE decoded sample immediately to IndexedDB so its Float32Array
 * can be garbage-collected before decoding the next .KSF / .WAV slice.
 * Returns the stored byte size (Int16).
 */
export async function putSingleSampleToDB(
  instrumentId: string,
  sampleId: string,
  smp: KorgParsedSample
): Promise<number> {
  let pcmInt16: Int16Array | null = float32ToInt16(smp.pcmFloat32);
  const byteLength = pcmInt16.byteLength;
  const record: StoredSampleRecord = {
    id: sampleId,
    instrumentId,
    sampleRate: smp.sampleRate,
    channels: smp.channels,
    numFrames: smp.numFrames,
    pcmInt16,
  };

  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SAMPLES, 'readwrite');
      tx.objectStore(STORE_SAMPLES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('فشل حفظ العينة في IndexedDB.'));
    });
  } finally {
    pcmInt16 = null;
    db.close();
  }
  return byteLength;
}

export async function putInstrumentRecordOnly(instrument: SavedInstrument): Promise<void> {
  return updateInstrumentMetadata(instrument);
}

export async function updateInstrumentMetadata(instrument: SavedInstrument): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_INSTRUMENTS, 'readwrite');
    tx.objectStore(STORE_INSTRUMENTS).put(instrument);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function deleteInstrument(instrumentId: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_INSTRUMENTS, STORE_SAMPLES], 'readwrite');
    tx.objectStore(STORE_INSTRUMENTS).delete(instrumentId);
    const idx = tx.objectStore(STORE_SAMPLES).index('instrumentId');
    const cursorReq = idx.openKeyCursor(IDBKeyRange.only(instrumentId));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        tx.objectStore(STORE_SAMPLES).delete(cursor.primaryKey);
        cursor.continue();
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      const already = await navigator.storage.persisted?.();
      if (already) return true;
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function loadInstrumentForPlayback(
  instrumentId: string,
  ctx: AudioContext
): Promise<LoadedInstrument> {
  const db = await openDB();
  const data = await new Promise<{ instrument: SavedInstrument | undefined; sampleRecords: StoredSampleRecord[] }>(
    (resolve, reject) => {
      const tx = db.transaction([STORE_INSTRUMENTS, STORE_SAMPLES], 'readonly');
      let instrument: SavedInstrument | undefined;
      const sampleRecords: StoredSampleRecord[] = [];

      const iReq = tx.objectStore(STORE_INSTRUMENTS).get(instrumentId);
      iReq.onsuccess = () => {
        instrument = iReq.result as SavedInstrument | undefined;
      };

      const sIdx = tx.objectStore(STORE_SAMPLES).index('instrumentId');
      const sReq = sIdx.getAll(IDBKeyRange.only(instrumentId));
      sReq.onsuccess = () => {
        const res = (sReq.result || []) as StoredSampleRecord[];
        sampleRecords.push(...res);
      };

      tx.oncomplete = () => {
        db.close();
        resolve({ instrument, sampleRecords });
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    }
  );

  if (!data.instrument) {
    throw new Error('لم يتم العثور على الصوت المطلوب في المكتبة.');
  }

  const samples = new Map<string, LoadedSample>();
  for (const rec of data.sampleRecords) {
    const buffer = int16ToAudioBuffer(ctx, rec.pcmInt16, rec.channels, rec.sampleRate);
    samples.set(rec.id, {
      id: rec.id,
      buffer,
      sampleRate: rec.sampleRate,
      channels: rec.channels,
      numFrames: rec.numFrames,
    });
  }

  const rawInst = data.instrument;
  const normalizedInstrument: SavedInstrument = {
    ...rawInst,
    settings: {
      volume: rawInst.settings?.volume ?? 0.85,
      attackMs: rawInst.settings?.attackMs ?? 10,
      releaseMs: rawInst.settings?.releaseMs ?? 280,
      reverbMix: rawInst.settings?.reverbMix ?? 0.26,
      chorusMix: rawInst.settings?.chorusMix ?? 0.22,
      filterBrightness: rawInst.settings?.filterBrightness ?? 0.78,
      warmEqEnabled: rawInst.settings?.warmEqEnabled ?? true,
      glideMs: rawInst.settings?.glideMs ?? 45,
      playMode: rawInst.settings?.playMode ?? 'mono',
      transpose: rawInst.settings?.transpose ?? 0,
      octaveShift: (Math.max(-2, Math.min(2, rawInst.settings?.octaveShift ?? 0)) as -2 | -1 | 0 | 1 | 2),
      pitchBendRange: rawInst.settings?.pitchBendRange ?? 2,
      layerInstrumentId: rawInst.settings?.layerInstrumentId ?? null,
      layerVolume: rawInst.settings?.layerVolume ?? 0.65,
      splitEnabled: rawInst.settings?.splitEnabled ?? false,
      splitPoint: rawInst.settings?.splitPoint ?? 60,
      lowerInstrumentId: rawInst.settings?.lowerInstrumentId ?? null,
      lowerVolume: rawInst.settings?.lowerVolume ?? 0.78,
      lowerOctave: (Math.max(-2, Math.min(2, rawInst.settings?.lowerOctave ?? 0)) as -2 | -1 | 0 | 1 | 2),
    },
    zones: ensureValidKeyZones(
      (rawInst.zones || []).map((z) => ({
        ...z,
        lowVel: z.lowVel ?? 0,
        highVel: z.highVel ?? 127,
        loopEnabled: Boolean(z.loopEnabled),
        loopStart: Number.isFinite(z.loopStart) ? z.loopStart : 0,
        loopEnd: Number.isFinite(z.loopEnd) ? z.loopEnd : 0,
      })),
      36,
      96
    ),
  };

  return {
    instrument: normalizedInstrument,
    samples,
  };
}

export async function swapSampleEndiannessInDB(
  instrument: SavedInstrument,
  zone: ZoneMetadata
): Promise<SavedInstrument> {
  const db = await openDB();
  const updatedSample = await new Promise<StoredSampleRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_SAMPLES, 'readwrite');
    const store = tx.objectStore(STORE_SAMPLES);
    const req = store.get(zone.sampleId);
    let result: StoredSampleRecord | null = null;
    req.onsuccess = () => {
      const rec = req.result as StoredSampleRecord | undefined;
      if (!rec) return;
      result = {
        ...rec,
        pcmInt16: swapInt16Endianness(rec.pcmInt16),
      };
      store.put(result);
    };
    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });

  if (!updatedSample) {
    throw new Error('تعذر العثور على العينة الصوتية لعكس البايتات.');
  }

  const nextEndian = zone.endianness === 'be' ? 'le' : 'be';
  const nextInstrument: SavedInstrument = {
    ...instrument,
    zones: instrument.zones.map((z) =>
      z.sampleId === zone.sampleId ? { ...z, endianness: nextEndian } : z
    ),
  };
  await updateInstrumentMetadata(nextInstrument);
  return nextInstrument;
}

export async function getStorageUsage(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usage: est.usage || 0,
        quota: est.quota || 0,
      };
    } catch {
      return null;
    }
  }
  return null;
}

interface PackSampleManifest {
  id: string;
  instrumentId: string;
  sampleRate: number;
  channels: 1 | 2;
  numFrames: number;
  byteOffset: number;
  byteLength: number;
}

interface PackManifest {
  app: string;
  formatVersion: number;
  exportedAt: number;
  instruments: SavedInstrument[];
  samples: PackSampleManifest[];
}

/**
 * Exports all saved instruments (including slotColor, FX settings, Dual Layer links,
 * and key/velocity zones) plus lossless Int16 PCM sample buffers into one binary .jzpack Blob.
 */
export async function exportSoundPackBlob(): Promise<{
  blob: Blob;
  instrumentCount: number;
  sampleCount: number;
}> {
  const db = await openDB();
  const { instruments, sampleRecords } = await new Promise<{
    instruments: SavedInstrument[];
    sampleRecords: StoredSampleRecord[];
  }>((resolve, reject) => {
    const tx = db.transaction([STORE_INSTRUMENTS, STORE_SAMPLES], 'readonly');
    let insts: SavedInstrument[] = [];
    let smps: StoredSampleRecord[] = [];
    const iReq = tx.objectStore(STORE_INSTRUMENTS).getAll();
    iReq.onsuccess = () => {
      insts = (iReq.result as SavedInstrument[]).sort((a, b) => a.programNumber - b.programNumber);
    };
    const sReq = tx.objectStore(STORE_SAMPLES).getAll();
    sReq.onsuccess = () => {
      smps = (sReq.result || []) as StoredSampleRecord[];
    };
    tx.oncomplete = () => {
      db.close();
      resolve({ instruments: insts, sampleRecords: smps });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذر قراءة المكتبة للتصدير.'));
    };
  });

  if (instruments.length === 0) {
    throw new Error('المكتبة فارغة — لا توجد أصوات للتصدير.');
  }

  let runningOffset = 0;
  const manifestSamples: PackSampleManifest[] = [];
  const pcmParts: BlobPart[] = [];

  for (const rec of sampleRecords) {
    const rawView = new Uint8Array(rec.pcmInt16.buffer, rec.pcmInt16.byteOffset, rec.pcmInt16.byteLength);
    // Copy into standalone ArrayBuffer so Blob typing stays strictly clean across TS versions
    const copy = new Uint8Array(rawView.byteLength);
    copy.set(rawView);
    manifestSamples.push({
      id: rec.id,
      instrumentId: rec.instrumentId,
      sampleRate: rec.sampleRate,
      channels: rec.channels,
      numFrames: rec.numFrames,
      byteOffset: runningOffset,
      byteLength: copy.byteLength,
    });
    pcmParts.push(copy);
    runningOffset += copy.byteLength;
  }

  const manifest: PackManifest = {
    app: 'Juzisound Total Solo Sampler 2',
    formatVersion: PACK_VERSION,
    exportedAt: Date.now(),
    instruments,
    samples: manifestSamples,
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(12);
  const headerView = new DataView(header.buffer);
  for (let i = 0; i < 4; i++) header[i] = PACK_MAGIC.charCodeAt(i);
  headerView.setUint32(4, PACK_VERSION, true);
  headerView.setUint32(8, jsonBytes.byteLength, true);

  const blob = new Blob([header, jsonBytes, ...pcmParts], { type: 'application/octet-stream' });
  return {
    blob,
    instrumentCount: instruments.length,
    sampleCount: manifestSamples.length,
  };
}

/**
 * Imports a .jzpack Sound Pack into IndexedDB non-destructively (merges/updates by ID
 * so existing customer sounds not in the pack remain untouched).
 */
export async function importSoundPackFromFile(
  file: File
): Promise<{ instrumentCount: number; sampleCount: number }> {
  if (file.size < 12) {
    throw new Error('ملف السيت غير صالح أو تالف.');
  }

  const headerBuf = await file.slice(0, 12).arrayBuffer();
  const headerBytes = new Uint8Array(headerBuf);
  const magic = String.fromCharCode(headerBytes[0], headerBytes[1], headerBytes[2], headerBytes[3]);
  if (magic !== PACK_MAGIC) {
    throw new Error('صيغة الملف غير مدعومة — يرجى اختيار ملف سيت (.jzpack) مُصدّر من التطبيق.');
  }

  const headerView = new DataView(headerBuf);
  const version = headerView.getUint32(4, true);
  if (version > PACK_VERSION) {
    throw new Error('إصدار ملف السيت أحدث من التطبيق الحالي — يرجى تحديث التطبيق أولاً.');
  }
  const metaLen = headerView.getUint32(8, true);
  const pcmBaseOffset = 12 + metaLen;
  if (pcmBaseOffset > file.size) {
    throw new Error('تلف في فهرس ملف السيت.');
  }

  const metaBuf = await file.slice(12, pcmBaseOffset).arrayBuffer();
  const manifest = JSON.parse(new TextDecoder().decode(metaBuf)) as PackManifest;
  if (!Array.isArray(manifest.instruments) || !Array.isArray(manifest.samples)) {
    throw new Error('بيانات السيت غير مكتملة.');
  }

  const sampleRecords: StoredSampleRecord[] = [];
  for (const s of manifest.samples) {
    const start = pcmBaseOffset + s.byteOffset;
    const end = start + s.byteLength;
    if (end > file.size || s.byteLength < 0 || s.byteLength % 2 !== 0) {
      throw new Error(`العينة «${s.id}» غير مكتملة داخل ملف السيت.`);
    }
    const buf = await file.slice(start, end).arrayBuffer();
    sampleRecords.push({
      id: s.id,
      instrumentId: s.instrumentId,
      sampleRate: s.sampleRate,
      channels: s.channels,
      numFrames: s.numFrames,
      pcmInt16: new Int16Array(buf),
    });
  }

  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_INSTRUMENTS, STORE_SAMPLES], 'readwrite');
    const instStore = tx.objectStore(STORE_INSTRUMENTS);
    const smpStore = tx.objectStore(STORE_SAMPLES);
    for (const inst of manifest.instruments) {
      instStore.put(inst);
    }
    for (const rec of sampleRecords) {
      smpStore.put(rec);
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('فشل حفظ السيت المستورد داخل IndexedDB.'));
    };
  });

  return {
    instrumentCount: manifest.instruments.length,
    sampleCount: sampleRecords.length,
  };
}
