export interface TaqsimAudioSlice {
  id: string;
  index: number;
  durationSec: number;
  /** Measured dominant pitch of this original audio slice (Hz) */
  dominantHz: number;
  /** Rounded MIDI note number of dominantHz (used only for display label) */
  dominantMidi: number;
  /** Real original musician audio stored as mono 16-bit PCM */
  pcm16: ArrayBuffer;
  sampleRate: number;
}

export interface TaqsimPackRecord {
  id: string;
  name: string;
  sourceFileName: string;
  totalDurationSec: number;
  sliceCount: number;
  slices: TaqsimAudioSlice[];
  /** True when stored as one uninterrupted full continuous performance */
  isFullTrack?: boolean;
  /** Natural end point (seconds) of the opening intro before listening to the singer */
  introEndSec?: number;
  /** Optional main-screen Pad slot (instrument ID) this audio pack is pinned to */
  assignedInstrumentId: string | null;
  createdAt: number;
}

const DB_NAME = 'juzisound_taqsim_slices_v1';
const DB_VERSION = 1;
const STORE_PACKS = 'packs';

let dbPromise: Promise<IDBDatabase> | null = null;

function openSliceDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PACKS)) {
        const store = db.createObjectStore(STORE_PACKS, { keyPath: 'id' });
        store.createIndex('by_createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open Taqsim audio slice database'));
    };
  });
  return dbPromise;
}

export async function listTaqsimPacks(): Promise<TaqsimPackRecord[]> {
  try {
    const db = await openSliceDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PACKS, 'readonly');
      const req = tx.objectStore(STORE_PACKS).getAll();
      req.onsuccess = () => {
        const rows = (req.result as TaqsimPackRecord[]) || [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error || new Error('Failed to list Taqsim packs'));
    });
  } catch {
    return [];
  }
}

export async function saveTaqsimPack(record: TaqsimPackRecord): Promise<void> {
  const db = await openSliceDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PACKS, 'readwrite');
    tx.objectStore(STORE_PACKS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save Taqsim pack'));
  });
}

export async function deleteTaqsimPack(id: string): Promise<void> {
  const db = await openSliceDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PACKS, 'readwrite');
    tx.objectStore(STORE_PACKS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete Taqsim pack'));
  });
}
