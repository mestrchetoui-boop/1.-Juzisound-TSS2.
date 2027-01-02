import { inflateSync } from 'fflate';
import type { LazyArchiveEntry } from '../types/sampler';

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const latin1Decoder = new TextDecoder('latin1');

/**
 * Abstraction for any disk-backed file (browser File OR Android SAF content:// URI)
 * that supports random-access byte-range slicing WITHOUT loading the whole file into RAM.
 */
export interface RandomAccessFileSource {
  name: string;
  size: number;
  slice: (start: number, end: number) => Promise<ArrayBuffer>;
}

function readBlobSliceWithFileReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error('FileReader did not return an ArrayBuffer.'));
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader failed on slice.'));
    reader.onabort = () => reject(new Error('FileReader aborted on slice.'));
    reader.readAsArrayBuffer(blob);
  });
}

export function createFileRandomAccessSource(file: File): RandomAccessFileSource {
  let cachedObjectUrl: string | null = null;
  const getObjectUrl = () => {
    if (!cachedObjectUrl) cachedObjectUrl = URL.createObjectURL(file);
    return cachedObjectUrl;
  };

  return {
    name: file.name,
    size: file.size,
    slice: async (start: number, end: number): Promise<ArrayBuffer> => {
      const safeStart = Math.max(0, Math.floor(start));
      const safeEnd = Math.min(file.size, Math.max(safeStart, Math.floor(end)));
      const expectedLen = safeEnd - safeStart;
      if (expectedLen <= 0) return new ArrayBuffer(0);
      const sliced = file.slice(safeStart, safeEnd);

      try {
        const buf = await new Response(sliced).arrayBuffer();
        if (buf.byteLength === expectedLen || (buf.byteLength > 0 && safeEnd === file.size)) {
          return buf;
        }
      } catch {
        // fall through
      }
      try {
        const buf = await sliced.arrayBuffer();
        if (buf.byteLength === expectedLen || (buf.byteLength > 0 && safeEnd === file.size)) {
          return buf;
        }
      } catch {
        // fall through
      }
      try {
        const buf = await readBlobSliceWithFileReader(sliced);
        if (buf.byteLength === expectedLen || (buf.byteLength > 0 && safeEnd === file.size)) {
          return buf;
        }
      } catch {
        // fall through
      }
      const res = await fetch(getObjectUrl(), {
        headers: { Range: `bytes=${safeStart}-${safeEnd - 1}` },
      });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        return buf.byteLength === expectedLen ? buf : buf.slice(safeStart, safeEnd);
      }
      throw new Error(`Failed to read archive byte range [${safeStart}..${safeEnd}]`);
    },
  };
}

function toSource(input: File | RandomAccessFileSource): RandomAccessFileSource {
  if (typeof (input as File).slice === 'function' && input instanceof Blob) {
    return createFileRandomAccessSource(input as File);
  }
  return input as RandomAccessFileSource;
}

function getExt(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

function getBaseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function decodeZipString(bytes: Uint8Array, isUtf8: boolean): string {
  try {
    return isUtf8 ? textDecoder.decode(bytes) : latin1Decoder.decode(bytes);
  } catch {
    return latin1Decoder.decode(bytes);
  }
}

/**
 * Inflates ONLY a single compressed ZIP entry slice — NEVER touches the rest of the archive.
 * Uses native streaming DecompressionStream when available, with pure-JS fflate inflateSync
 * fallback for older Android WebViews / iOS WKWebView.
 */
async function inflateSingleEntry(compressedBuf: ArrayBuffer): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Blob([compressedBuf])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(stream).arrayBuffer();
    } catch {
      // Fall through to fflate single-entry inflate
    }
  }
  const input = new Uint8Array(compressedBuf);
  const inflated = inflateSync(input);
  // Return a tight detached ArrayBuffer copy so temporary inflated scratch memory can be GC'd
  const out = new ArrayBuffer(inflated.byteLength);
  new Uint8Array(out).set(inflated);
  return out;
}

/**
 * Memory-safe Streaming ZIP Indexer (Zero full-file arrayBuffer() calls!).
 * Works identically on 10MB and 2GB Korg Kronos .ZIP / .SET archives on Android & iOS:
 * 1) Reads ONLY the last <=64KB (EOCD record) via source.slice().
 * 2) Reads ZIP64 EOCD (56 bytes) if present via source.slice().
 * 3) Reads ONLY the Central Directory table to list all .KMP/.KSF/.PCG/.KSC entries (<10MB RAM).
 * 4) Each entry's readBytes() slices ONLY its own byte range on demand when selected by the user.
 */
export async function indexZipLazily(
  input: File | RandomAccessFileSource
): Promise<LazyArchiveEntry[]> {
  const source = toSource(input);
  const fileSize = source.size;
  if (fileSize < 22) {
    throw new Error('ملف الأرشيف صغير جداً أو تالف.');
  }

  const tailSize = Math.min(fileSize, 65536 + 22);
  const tailStart = fileSize - tailSize;
  let tailBuffer: ArrayBuffer | null = await source.slice(tailStart, fileSize);
  let tailView: DataView | null = new DataView(tailBuffer);

  // Locate EOCD signature 0x06054b50 scanning backwards
  let eocdOffset = -1;
  for (let i = tailBuffer.byteLength - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      const commentLen = tailView.getUint16(i + 20, true);
      if (i + 22 + commentLen <= tailBuffer.byteLength) {
        eocdOffset = i;
        break;
      }
    }
  }

  if (eocdOffset === -1) {
    tailView = null;
    tailBuffer = null;
    throw new Error('لم يتم العثور على فهرس ZIP المركزي (EOCD). تأكد أن الملف بصيغة ZIP سليمة.');
  }

  let totalEntries = tailView.getUint16(eocdOffset + 10, true);
  let cdSize = tailView.getUint32(eocdOffset + 12, true);
  let cdOffset = tailView.getUint32(eocdOffset + 16, true);

  // Check for ZIP64 locator immediately before EOCD
  if (
    (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) &&
    eocdOffset >= 20 &&
    tailView.getUint32(eocdOffset - 20, true) === 0x07064b50
  ) {
    const zip64EocdOffset = Number(tailView.getBigUint64(eocdOffset - 12, true));
    let z64Buf: ArrayBuffer | null = await source.slice(zip64EocdOffset, zip64EocdOffset + 56);
    const z64View = new DataView(z64Buf);
    if (z64View.getUint32(0, true) === 0x06064b50) {
      totalEntries = Number(z64View.getBigUint64(32, true));
      cdSize = Number(z64View.getBigUint64(40, true));
      cdOffset = Number(z64View.getBigUint64(48, true));
    }
    z64Buf = null;
  }

  // Release tail slice buffer immediately before reading Central Directory
  tailView = null;
  tailBuffer = null;

  if (cdOffset < 0 || cdSize < 0 || cdOffset + cdSize > fileSize) {
    throw new Error('فهرس ملف ZIP غير مكتمل أو تالف.');
  }

  let cdBuffer: ArrayBuffer | null = await source.slice(cdOffset, cdOffset + cdSize);
  let cdView: DataView | null = new DataView(cdBuffer);
  let cdBytes: Uint8Array | null = new Uint8Array(cdBuffer);
  const entries: LazyArchiveEntry[] = [];

  let ptr = 0;
  for (let i = 0; i < totalEntries && ptr + 46 <= cdBuffer.byteLength; i++) {
    const sig = cdView.getUint32(ptr, true);
    if (sig !== 0x02014b50) break;

    const flags = cdView.getUint16(ptr + 8, true);
    const method = cdView.getUint16(ptr + 10, true);
    let compSize = cdView.getUint32(ptr + 20, true);
    let uncompSize = cdView.getUint32(ptr + 24, true);
    const fileNameLen = cdView.getUint16(ptr + 28, true);
    const extraLen = cdView.getUint16(ptr + 30, true);
    const commentLen = cdView.getUint16(ptr + 32, true);
    let localOffset = cdView.getUint32(ptr + 42, true);

    const nameBytes = cdBytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
    const path = decodeZipString(nameBytes, (flags & 0x0800) !== 0);

    // Parse ZIP64 extended extra field if needed
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      let exPtr = ptr + 46 + fileNameLen;
      const exEnd = exPtr + extraLen;
      while (exPtr + 4 <= exEnd && exEnd <= cdBuffer.byteLength) {
        const headerId = cdView.getUint16(exPtr, true);
        const dataSize = cdView.getUint16(exPtr + 2, true);
        if (headerId === 0x0001) {
          let fieldPtr = exPtr + 4;
          if (uncompSize === 0xffffffff && fieldPtr + 8 <= exPtr + 4 + dataSize) {
            uncompSize = Number(cdView.getBigUint64(fieldPtr, true));
            fieldPtr += 8;
          }
          if (compSize === 0xffffffff && fieldPtr + 8 <= exPtr + 4 + dataSize) {
            compSize = Number(cdView.getBigUint64(fieldPtr, true));
            fieldPtr += 8;
          }
          if (localOffset === 0xffffffff && fieldPtr + 8 <= exPtr + 4 + dataSize) {
            localOffset = Number(cdView.getBigUint64(fieldPtr, true));
          }
          break;
        }
        exPtr += 4 + dataSize;
      }
    }

    ptr += 46 + fileNameLen + extraLen + commentLen;

    // Skip directories and macOS resource forks
    if (path.endsWith('/') || path.includes('__MACOSX/')) continue;
    const baseName = getBaseName(path);
    if (baseName.startsWith('._')) continue;

    const capturedOffset = localOffset;
    const capturedCompSize = compSize;
    const capturedMethod = method;

    entries.push({
      id: `zip:${i}:${path}`,
      path,
      name: baseName,
      ext: getExt(path),
      size: uncompSize,
      compressedSize: compSize,
      compressionMethod: method,
      localHeaderOffset: localOffset,
      readBytes: async () => {
        let lhBuf: ArrayBuffer | null = await source.slice(capturedOffset, capturedOffset + 30);
        const lhView = new DataView(lhBuf);
        if (lhView.getUint32(0, true) !== 0x04034b50) {
          lhBuf = null;
          throw new Error(`ترويسة ملف غير صالحة داخل الأرشيف: ${path}`);
        }
        const lhNameLen = lhView.getUint16(26, true);
        const lhExtraLen = lhView.getUint16(28, true);
        lhBuf = null;

        const dataStart = capturedOffset + 30 + lhNameLen + lhExtraLen;
        const dataEnd = dataStart + capturedCompSize;
        let rawSlice: ArrayBuffer | null = await source.slice(dataStart, dataEnd);

        if (capturedMethod === 0) {
          const out = rawSlice;
          rawSlice = null;
          return out;
        }
        if (capturedMethod === 8) {
          try {
            return await inflateSingleEntry(rawSlice);
          } finally {
            rawSlice = null;
          }
        }
        rawSlice = null;
        throw new Error(`طريقة الضغط غير مدعومة (${capturedMethod}) للملف: ${path}`);
      },
    });
  }

  // Release Central Directory buffers immediately after building lightweight metadata table
  cdBytes = null;
  cdView = null;
  cdBuffer = null;

  return entries;
}

/**
 * Indexes a FileList (from folder picker webkitdirectory or multi-file drop)
 * without reading any file bytes into RAM until readBytes() is invoked.
 */
export function indexFileListLazily(files: FileList | File[]): LazyArchiveEntry[] {
  const arr = Array.from(files);
  return arr.map((f, idx) => {
    const relPath = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    return {
      id: `file:${idx}:${relPath}`,
      path: relPath,
      name: f.name,
      ext: getExt(f.name),
      size: f.size,
      readBytes: async () => await f.arrayBuffer(),
    };
  });
}
