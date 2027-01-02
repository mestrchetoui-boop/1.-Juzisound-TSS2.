import type { SoloCustomSampleMeta, SoloInstrumentId } from '../types/soloStage';

const DB_NAME = 'juzisound_solo_stage_samples_v1';
const DB_VERSION = 2;
const STORE_NAME = 'custom_samples';
const LIBRARIES_STORE = 'libraries';

interface StoredSoloSampleRecord extends SoloCustomSampleMeta {
  pcmData: ArrayBuffer;
  channels: number;
  isEncodedAudioFile: boolean;
}

export type SoloLibraryKind = 'sf2' | 'zip-set' | 'audio';

export interface SoloLibraryEntry {
  id: string;
  name: string;
  ext: string;
  sizeBytes: number;
  bank?: number;
  program?: number;
  presetBagNdx?: number;
  path?: string;
}

export interface SoloSavedLibraryMeta {
  id: string;
  name: string;
  kind: SoloLibraryKind;
  sizeBytes: number;
  presetCount: number;
  createdAt: number;
  entries: SoloLibraryEntry[];
}

export interface SoloSavedLibraryRecord extends SoloSavedLibraryMeta {
  rawBlob: Blob;
}

function openSoloDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'instrumentId' });
      }
      if (!db.objectStoreNames.contains(LIBRARIES_STORE)) {
        db.createObjectStore(LIBRARIES_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open solo stage DB'));
  });
}

export async function saveSoloCustomSample(
  meta: SoloCustomSampleMeta,
  pcmData: ArrayBuffer,
  channels: number,
  isEncodedAudioFile: boolean
): Promise<void> {
  const db = await openSoloDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: StoredSoloSampleRecord = {
        ...meta,
        pcmData,
        channels,
        isEncodedAudioFile,
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save solo custom sample'));
    });
  } finally {
    db.close();
  }
}

export async function loadSoloCustomSample(
  instrumentId: SoloInstrumentId
): Promise<StoredSoloSampleRecord | null> {
  const db = await openSoloDb();
  try {
    return await new Promise<StoredSoloSampleRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(instrumentId);
      req.onsuccess = () => resolve((req.result as StoredSoloSampleRecord | undefined) || null);
      req.onerror = () => reject(req.error || new Error('Failed to load solo custom sample'));
    });
  } finally {
    db.close();
  }
}

export async function listSoloCustomSampleMetas(): Promise<
  Partial<Record<SoloInstrumentId, SoloCustomSampleMeta>>
> {
  const db = await openSoloDb();
  try {
    const records = await new Promise<StoredSoloSampleRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredSoloSampleRecord[]) || []);
      req.onerror = () => reject(req.error || new Error('Failed to list solo custom samples'));
    });
    const out: Partial<Record<SoloInstrumentId, SoloCustomSampleMeta>> = {};
    for (const r of records) {
      out[r.instrumentId] = {
        instrumentId: r.instrumentId,
        name: r.name,
        sourceType: r.sourceType,
        rootKey: r.rootKey,
        sampleRate: r.sampleRate,
        sizeBytes: r.sizeBytes,
        loopStart: r.loopStart,
        loopEnd: r.loopEnd,
        loopEnabled: r.loopEnabled,
        savedAt: r.savedAt,
      };
    }
    return out;
  } finally {
    db.close();
  }
}

export async function deleteSoloCustomSample(instrumentId: SoloInstrumentId): Promise<void> {
  const db = await openSoloDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(instrumentId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete solo custom sample'));
    });
  } finally {
    db.close();
  }
}

/* ============================================================
 * Multiple Persistent Saved Libraries (SF2 / Korg .SET.zip / Audio)
 * Appends new libraries instead of overwriting previous ones!
 * ============================================================ */

export async function saveSoloLibrary(record: SoloSavedLibraryRecord): Promise<void> {
  const db = await openSoloDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LIBRARIES_STORE, 'readwrite');
      tx.objectStore(LIBRARIES_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save library'));
    });
  } finally {
    db.close();
  }
}

export async function listSoloLibrariesMeta(): Promise<SoloSavedLibraryMeta[]> {
  const db = await openSoloDb();
  try {
    const out: SoloSavedLibraryMeta[] = [];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LIBRARIES_STORE, 'readonly');
      const req = tx.objectStore(LIBRARIES_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as SoloSavedLibraryRecord;
        // Strip rawBlob so listing dozens of large libraries uses virtually ZERO RAM!
        out.push({
          id: val.id,
          name: val.name,
          kind: val.kind,
          sizeBytes: val.sizeBytes,
          presetCount: val.presetCount,
          createdAt: val.createdAt,
          entries: val.entries || [],
        });
        cursor.continue();
      };
      req.onerror = () => reject(req.error || new Error('Failed to list saved libraries'));
    });
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  } finally {
    db.close();
  }
}

export async function getSoloLibraryRecord(id: string): Promise<SoloSavedLibraryRecord | null> {
  const db = await openSoloDb();
  try {
    return await new Promise<SoloSavedLibraryRecord | null>((resolve, reject) => {
      const tx = db.transaction(LIBRARIES_STORE, 'readonly');
      const req = tx.objectStore(LIBRARIES_STORE).get(id);
      req.onsuccess = () => resolve((req.result as SoloSavedLibraryRecord | undefined) || null);
      req.onerror = () => reject(req.error || new Error('Failed to load library record'));
    });
  } finally {
    db.close();
  }
}

export async function deleteSoloLibrary(id: string): Promise<void> {
  const db = await openSoloDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LIBRARIES_STORE, 'readwrite');
      tx.objectStore(LIBRARIES_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete library'));
    });
  } finally {
    db.close();
  }
}
