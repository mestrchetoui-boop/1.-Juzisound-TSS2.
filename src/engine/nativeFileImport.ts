import { Capacitor, registerPlugin } from '@capacitor/core';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import type { LazyArchiveEntry } from '../types/sampler';
import type { RandomAccessFileSource } from './lazyZip';

interface NativeListedFile {
  name: string;
  path: string;
  relativePath: string;
  size: number;
}

interface FolderPickerNativePlugin {
  getFileInfo: (options: { path: string }) => Promise<{
    name: string;
    size: number;
    path: string;
  }>;
  readSliceBase64: (options: { path: string; offset: number; length: number }) => Promise<{
    data: string;
    bytesRead: number;
  }>;
  listDirectory: (options: { path: string }) => Promise<{
    folderName: string;
    files: NativeListedFile[];
  }>;
  readFileBase64: (options: { path: string }) => Promise<{
    data: string;
  }>;
}

const FolderPickerNative = registerPlugin<FolderPickerNativePlugin>('FolderPicker');

// 2MB IPC chunk limit keeps Android Binder / V8 Base64 decoding memory minimal & fast
const NATIVE_SLICE_CHUNK_BYTES = 2 * 1024 * 1024;

function getExt(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

export function isNativeMobilePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroidPlatform(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  return base64ToUint8Array(base64).buffer as ArrayBuffer;
}

/**
 * Reads an arbitrary byte range [start, end) from an Android SAF content:// URI or file:// path
 * in safe 2MB chunks, never loading the entire file into Java or WebView RAM.
 */
export async function readNativeRangeChunked(
  path: string,
  start: number,
  end: number
): Promise<ArrayBuffer> {
  const safeStart = Math.max(0, Math.floor(start));
  const safeEnd = Math.max(safeStart, Math.floor(end));
  const totalLen = safeEnd - safeStart;
  if (totalLen <= 0) {
    return new ArrayBuffer(0);
  }

  // Fast path: single chunk <= 2MB
  if (totalLen <= NATIVE_SLICE_CHUNK_BYTES) {
    const res = await FolderPickerNative.readSliceBase64({
      path,
      offset: safeStart,
      length: totalLen,
    });
    if (!res?.data) return new ArrayBuffer(0);
    return base64ToArrayBuffer(res.data);
  }

  // Chunked path for larger entries (e.g. long stereo .KSF / .WAV files)
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  while (cursor < totalLen) {
    const chunkLen = Math.min(NATIVE_SLICE_CHUNK_BYTES, totalLen - cursor);
    const res = await FolderPickerNative.readSliceBase64({
      path,
      offset: safeStart + cursor,
      length: chunkLen,
    });
    if (!res?.data || res.bytesRead <= 0) break;
    let decoded: Uint8Array | null = base64ToUint8Array(res.data);
    const copyLen = Math.min(decoded.byteLength, totalLen - cursor);
    out.set(decoded.subarray(0, copyLen), cursor);
    decoded = null;
    cursor += copyLen;
    if (copyLen < chunkLen) break;
  }

  if (cursor === totalLen) {
    return out.buffer as ArrayBuffer;
  }
  return out.slice(0, cursor).buffer as ArrayBuffer;
}

/**
 * Creates a RandomAccessFileSource backed by Android's seekable SAF FileChannel
 * so 1GB+ Kronos .ZIP / .SET archives can be indexed and extracted slice-by-slice.
 */
export function createAndroidRandomAccessSource(
  path: string,
  name: string,
  size: number
): RandomAccessFileSource {
  return {
    name,
    size,
    slice: (start: number, end: number) => readNativeRangeChunked(path, start, Math.min(size, end)),
  };
}

function isPickerCancelledError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /cancel|abort|dismiss/i.test(msg);
}

export interface NativeDirectoryResult {
  cancelled: boolean;
  label: string;
  totalSize: number;
  entries: LazyArchiveEntry[];
}

/**
 * Opens the REAL native Android/iOS directory picker via @capawesome/capacitor-file-picker
 * (FilePicker.pickDirectory()) and recursively lists all supported sampler files
 * WITHOUT loading any audio bytes into RAM until an individual entry is requested.
 */
export async function pickNativeDirectoryEntries(): Promise<NativeDirectoryResult> {
  try {
    const dirRes = await FilePicker.pickDirectory();
    const dirPath = dirRes?.path;
    if (!dirPath) {
      return { cancelled: true, label: '', totalSize: 0, entries: [] };
    }

    const listed = await FolderPickerNative.listDirectory({ path: dirPath });
    const files = Array.isArray(listed?.files) ? listed.files : [];
    const totalSize = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);

    const entries: LazyArchiveEntry[] = files.map((f, idx) => {
      const fSize = Number(f.size) || 0;
      const fPath = f.path;
      return {
        id: `native-dir:${idx}:${f.relativePath || f.name}`,
        path: f.relativePath || f.name,
        name: f.name,
        ext: getExt(f.name),
        size: fSize,
        readBytes: async () => {
          if (fSize > 0) {
            return await readNativeRangeChunked(fPath, 0, fSize);
          }
          const res = await FolderPickerNative.readFileBase64({ path: fPath });
          if (!res?.data) throw new Error(`Could not read file: ${f.name}`);
          return base64ToArrayBuffer(res.data);
        },
      };
    });

    return {
      cancelled: false,
      label: listed?.folderName || 'Kronos Set Folder',
      totalSize,
      entries,
    };
  } catch (err) {
    if (isPickerCancelledError(err)) {
      return { cancelled: true, label: '', totalSize: 0, entries: [] };
    }
    throw err;
  }
}

export interface NativeFilesResult {
  cancelled: boolean;
  randomAccessArchive: RandomAccessFileSource | null;
  files: File[];
  lazyEntries: LazyArchiveEntry[];
  label: string;
  totalSize: number;
}

/**
 * Opens native Android multi-file picker via @capawesome/capacitor-file-picker with readData: false.
 * - For a single .ZIP / .SET archive: returns a seekable RandomAccessFileSource (ZERO full-file RAM load!).
 * - For multiple .KMP + .KSF files: returns lazy entries reading bytes on demand in 2MB chunks.
 */
export async function pickNativeMultiFiles(): Promise<NativeFilesResult> {
  try {
    const res = await FilePicker.pickFiles({
      limit: 0,
      readData: false,
    });
    const picked = Array.isArray(res?.files) ? res.files : [];
    if (picked.length === 0) {
      return {
        cancelled: true,
        randomAccessArchive: null,
        files: [],
        lazyEntries: [],
        label: '',
        totalSize: 0,
      };
    }

    const totalSize = picked.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
    const label = picked.length === 1 ? picked[0].name : `${picked.length} files`;

    // Single .ZIP / .SET / .SF2 / .Instrument archive on Android -> pure RandomAccessFileSource slice streaming!
    if (picked.length === 1 && /\.(zip|set|sf2|instrument)$/i.test(picked[0].name)) {
      const f = picked[0];
      if (f.path) {
        let size = Number(f.size) || 0;
        let name = f.name;
        if (size <= 0) {
          const info = await FolderPickerNative.getFileInfo({ path: f.path });
          size = Number(info.size) || 0;
          if (info.name) name = info.name;
        }
        return {
          cancelled: false,
          randomAccessArchive: createAndroidRandomAccessSource(f.path, name, size),
          files: [],
          lazyEntries: [],
          label: name,
          totalSize: size,
        };
      }
      if (f.blob) {
        const blobFile = new File([f.blob], f.name, { type: f.mimeType || 'application/octet-stream' });
        return {
          cancelled: false,
          randomAccessArchive: null,
          files: [blobFile],
          lazyEntries: [],
          label: f.name,
          totalSize: blobFile.size,
        };
      }
    }

    // Multiple files (.kmp + .ksf) — zero bytes read until user picks a sound!
    const lazyEntries: LazyArchiveEntry[] = picked.map((f, idx) => {
      const captured = f;
      const fSize = Number(captured.size) || 0;
      return {
        id: `native-file:${idx}:${captured.name}`,
        path: captured.name,
        name: captured.name,
        ext: getExt(captured.name),
        size: fSize,
        readBytes: async () => {
          if (captured.blob) {
            return await captured.blob.arrayBuffer();
          }
          if (captured.path) {
            if (fSize > 0) {
              return await readNativeRangeChunked(captured.path, 0, fSize);
            }
            const read = await FolderPickerNative.readFileBase64({ path: captured.path });
            return base64ToArrayBuffer(read.data);
          }
          throw new Error(`Could not read file: ${captured.name}`);
        },
      };
    });

    return {
      cancelled: false,
      randomAccessArchive: null,
      files: [],
      lazyEntries,
      label,
      totalSize,
    };
  } catch (err) {
    if (isPickerCancelledError(err)) {
      return {
        cancelled: true,
        randomAccessArchive: null,
        files: [],
        lazyEntries: [],
        label: '',
        totalSize: 0,
      };
    }
    throw err;
  }
}
