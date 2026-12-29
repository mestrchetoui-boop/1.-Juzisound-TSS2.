import { Capacitor, registerPlugin } from '@capacitor/core';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import type { LazyArchiveEntry } from '../types/sampler';

interface NativeListedFile {
  name: string;
  path: string;
  relativePath: string;
  size: number;
}

interface FolderPickerNativePlugin {
  listDirectory: (options: { path: string }) => Promise<{
    folderName: string;
    files: NativeListedFile[];
  }>;
  readFileBase64: (options: { path: string }) => Promise<{
    data: string;
  }>;
}

const FolderPickerNative = registerPlugin<FolderPickerNativePlugin>('FolderPicker');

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

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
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
 * Opens the REAL native Android/iOS SAF directory picker via @capawesome/capacitor-file-picker
 * and recursively indexes all .kmp, .ksf, .wav, .pcm, .pcg, .ksc, .prf, .kst, .sf2, .zip, .set
 * files inside the folder & subfolders. Uses lazy Base64 reads via native FolderPickerPlugin on Android.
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

    const entries: LazyArchiveEntry[] = files.map((f, idx) => ({
      id: `native-dir:${idx}:${f.relativePath || f.name}`,
      path: f.relativePath || f.name,
      name: f.name,
      ext: getExt(f.name),
      size: Number(f.size) || 0,
      readBytes: async () => {
        const res = await FolderPickerNative.readFileBase64({ path: f.path });
        if (!res?.data) {
          throw new Error(`Could not read file: ${f.name}`);
        }
        return base64ToArrayBuffer(res.data);
      },
    }));

    return {
      cancelled: false,
      label: listed?.folderName || 'KMP Folder',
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
  files: File[];
  lazyEntries: LazyArchiveEntry[];
  label: string;
  totalSize: number;
}

/**
 * Opens native multi-file picker via @capawesome/capacitor-file-picker.
 * Supports picking a .zip / .set archive (returned as File for JSZip unpacking)
 * OR picking a .kmp together with multiple .ksf files at once!
 */
export async function pickNativeMultiFiles(): Promise<NativeFilesResult> {
  try {
    const isAndroid = Capacitor.getPlatform() === 'android';
    // On Android, read lazily via FolderPickerNative to avoid OOM on large sets/samples;
    // on iOS, use readData: true so WKWebView gets base64 directly without extra Swift bridge.
    const res = await FilePicker.pickFiles({
      limit: 0,
      readData: !isAndroid,
    });
    const picked = Array.isArray(res?.files) ? res.files : [];
    if (picked.length === 0) {
      return { cancelled: true, files: [], lazyEntries: [], label: '', totalSize: 0 };
    }

    const totalSize = picked.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
    const label = picked.length === 1 ? picked[0].name : `${picked.length} files`;

    // If user picked a single ZIP / SET / SF2 / JZPACK archive, materialize it as a real File
    if (picked.length === 1 && /\.(zip|set|sf2|jzpack)$/i.test(picked[0].name)) {
      const f = picked[0];
      let buf: ArrayBuffer;
      if (f.data) {
        buf = base64ToArrayBuffer(f.data);
      } else if (f.blob) {
        buf = await f.blob.arrayBuffer();
      } else if (f.path) {
        const read = await FolderPickerNative.readFileBase64({ path: f.path });
        buf = base64ToArrayBuffer(read.data);
      } else {
        throw new Error(`Could not read archive: ${f.name}`);
      }
      const fileObj = new File([buf], f.name, { type: f.mimeType || 'application/octet-stream' });
      return {
        cancelled: false,
        files: [fileObj],
        lazyEntries: [],
        label: f.name,
        totalSize: fileObj.size,
      };
    }

    // Multiple files (e.g. .kmp + all .ksf files selected together)
    const lazyEntries: LazyArchiveEntry[] = picked.map((f, idx) => {
      const captured = f;
      return {
        id: `native-file:${idx}:${captured.name}`,
        path: captured.name,
        name: captured.name,
        ext: getExt(captured.name),
        size: Number(captured.size) || 0,
        readBytes: async () => {
          if (captured.data) {
            return base64ToArrayBuffer(captured.data);
          }
          if (captured.blob) {
            return await captured.blob.arrayBuffer();
          }
          if (captured.path) {
            const read = await FolderPickerNative.readFileBase64({ path: captured.path });
            return base64ToArrayBuffer(read.data);
          }
          throw new Error(`Could not read file: ${captured.name}`);
        },
      };
    });

    return {
      cancelled: false,
      files: [],
      lazyEntries,
      label,
      totalSize,
    };
  } catch (err) {
    if (isPickerCancelledError(err)) {
      return { cancelled: true, files: [], lazyEntries: [], label: '', totalSize: 0 };
    }
    throw err;
  }
}
