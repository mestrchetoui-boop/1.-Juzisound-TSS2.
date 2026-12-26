import type {
  KorgParsedSample,
  LoadedInstrument,
  LoadedSample,
  SavedInstrument,
  StoredSampleRecord,
  ZoneMetadata,
} from '../types/sampler';
import { ensureValidKeyZones } from './korgParser';

const DB_NAME = 'juzisound_tss2_db';
const DB_VERSION = 1;
const STORE_INSTRUMENTS = 'instruments';
const STORE_SAMPLES = 'samples';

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
      octaveShift: rawInst.settings?.octaveShift ?? 0,
      pitchBendRange: rawInst.settings?.pitchBendRange ?? 2,
    },
    zones: ensureValidKeyZones(
      (rawInst.zones || []).map((z) => ({
        ...z,
        lowVel: z.lowVel ?? 0,
        highVel: z.highVel ?? 127,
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
