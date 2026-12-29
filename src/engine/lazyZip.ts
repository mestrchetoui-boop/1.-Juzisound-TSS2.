import JSZip from 'jszip';
import type { LazyArchiveEntry } from '../types/sampler';

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const latin1Decoder = new TextDecoder('latin1');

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

async function inflateRaw(compressed: Uint8Array): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressed as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(stream).arrayBuffer();
  }
  throw new Error('DECOMPRESSION_STREAM_UNAVAILABLE');
}

/**
 * Full JSZip archive unpacker — works reliably across all Android WebViews,
 * iOS WKWebView, and browsers even when DecompressionStream is absent.
 * Entries read bytes lazily via JSZip async('arraybuffer').
 */
export async function indexZipWithJSZip(file: File): Promise<LazyArchiveEntry[]> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const entries: LazyArchiveEntry[] = [];
  let idx = 0;

  zip.forEach((relativePath, zipObj) => {
    if (zipObj.dir || relativePath.includes('__MACOSX/')) return;
    const baseName = getBaseName(relativePath);
    if (baseName.startsWith('._')) return;

    const capturedObj = zipObj;
    const capturedIdx = idx++;
    entries.push({
      id: `jszip:${capturedIdx}:${relativePath}`,
      path: relativePath,
      name: baseName,
      ext: getExt(relativePath),
      size: 0,
      readBytes: async () => await capturedObj.async('arraybuffer'),
    });
  });

  return entries;
}

/**
 * Memory-safe Lazy ZIP reader.
 * Reads ONLY the End of Central Directory (last <=65KB) and Central Directory records
 * via Blob.slice(), never loading sample PCM payloads into RAM until readBytes() is called.
 */
export async function indexZipLazily(file: File): Promise<LazyArchiveEntry[]> {
  const fileSize = file.size;
  if (fileSize < 22) {
    throw new Error('ملف الأرشيف صغير جداً أو تالف.');
  }

  const tailSize = Math.min(fileSize, 65536 + 22);
  const tailStart = fileSize - tailSize;
  const tailBuffer = await file.slice(tailStart, fileSize).arrayBuffer();
  const tailView = new DataView(tailBuffer);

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
    const z64Buf = await file.slice(zip64EocdOffset, zip64EocdOffset + 56).arrayBuffer();
    const z64View = new DataView(z64Buf);
    if (z64View.getUint32(0, true) === 0x06064b50) {
      totalEntries = Number(z64View.getBigUint64(32, true));
      cdSize = Number(z64View.getBigUint64(40, true));
      cdOffset = Number(z64View.getBigUint64(48, true));
    }
  }

  if (cdOffset + cdSize > fileSize) {
    throw new Error('فهرس ملف ZIP غير مكتمل أو تالف.');
  }

  const cdBuffer = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdView = new DataView(cdBuffer);
  const cdBytes = new Uint8Array(cdBuffer);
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

    const capturedOffset = localOffset;
    const capturedCompSize = compSize;
    const capturedMethod = method;

    entries.push({
      id: `zip:${i}:${path}`,
      path,
      name: getBaseName(path),
      ext: getExt(path),
      size: uncompSize,
      compressedSize: compSize,
      compressionMethod: method,
      localHeaderOffset: localOffset,
      readBytes: async () => {
        const lhBuf = await file.slice(capturedOffset, capturedOffset + 30).arrayBuffer();
        const lhView = new DataView(lhBuf);
        if (lhView.getUint32(0, true) !== 0x04034b50) {
          throw new Error(`ترويسة ملف غير صالحة داخل الأرشيف: ${path}`);
        }
        const lhNameLen = lhView.getUint16(26, true);
        const lhExtraLen = lhView.getUint16(28, true);
        const dataStart = capturedOffset + 30 + lhNameLen + lhExtraLen;
        const dataEnd = dataStart + capturedCompSize;
        const rawSlice = await file.slice(dataStart, dataEnd).arrayBuffer();

        if (capturedMethod === 0) {
          return rawSlice;
        }
        if (capturedMethod === 8) {
          try {
            return await inflateRaw(new Uint8Array(rawSlice));
          } catch {
            // Fallback to JSZip on older Android/iOS WebViews without DecompressionStream
            const fullBuf = await file.arrayBuffer();
            const zip = await JSZip.loadAsync(fullBuf);
            const target = zip.file(path);
            if (!target) {
              throw new Error(`تعذر فك ضغط الملف داخل الأرشيف: ${path}`);
            }
            return await target.async('arraybuffer');
          }
        }
        throw new Error(`طريقة الضغط غير مدعومة (${capturedMethod}) للملف: ${path}`);
      },
    });
  }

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
