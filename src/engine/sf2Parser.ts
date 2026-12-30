import type { KorgParsedSample, Sf2PresetHeader, ZoneMetadata } from '../types/sampler';
import type { RandomAccessFileSource } from './lazyZip';

function readFourCC(view: DataView, offset: number): string {
  if (offset < 0 || offset + 4 > view.byteLength) return '';
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function readFixedString(view: DataView, offset: number, length: number): string {
  if (offset < 0 || offset >= view.byteLength) return '';
  const max = Math.min(view.byteLength, offset + length);
  let out = '';
  for (let i = offset; i < max; i++) {
    const ch = view.getUint8(i);
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readBlobWithFileReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('FileReader did not return an ArrayBuffer.'));
      }
    };
    reader.onerror = () => {
      reject(reader.error || new Error('FileReader failed to read SF2 slice.'));
    };
    reader.onabort = () => {
      reject(new Error('FileReader aborted while reading SF2 slice.'));
    };
    reader.readAsArrayBuffer(blob);
  });
}

function createSafeFileSliceReader(file: File): (start: number, end: number) => Promise<ArrayBuffer> {
  let cachedObjectUrl: string | null = null;
  const getObjectUrl = () => {
    if (!cachedObjectUrl) {
      cachedObjectUrl = URL.createObjectURL(file);
    }
    return cachedObjectUrl;
  };

  return async (start: number, end: number): Promise<ArrayBuffer> => {
    const safeStart = Math.max(0, Math.floor(start));
    const safeEnd = Math.min(file.size, Math.max(safeStart, Math.floor(end)));
    const expectedLen = safeEnd - safeStart;
    if (expectedLen <= 0) return new ArrayBuffer(0);

    const sliced = file.slice(safeStart, safeEnd);

    // 1. Primary (most reliable on modern Android WebView & iOS WKWebView content:// URIs)
    try {
      const buf = await new Response(sliced).arrayBuffer();
      if (buf.byteLength === expectedLen || (buf.byteLength > 0 && safeEnd === file.size)) {
        return buf;
      }
    } catch {
      // fall through
    }

    // 2. Fallback: direct Blob.arrayBuffer()
    try {
      const buf = await sliced.arrayBuffer();
      if (buf.byteLength === expectedLen || (buf.byteLength > 0 && safeEnd === file.size)) {
        return buf;
      }
    } catch {
      // fall through
    }

    // 3. Fallback: FileReader.readAsArrayBuffer()
    try {
      const buf = await readBlobWithFileReader(sliced);
      if (buf.byteLength === expectedLen || (buf.byteLength > 0 && safeEnd === file.size)) {
        return buf;
      }
    } catch {
      // fall through
    }

    // 4. Fallback: fetch(URL.createObjectURL(file)) with HTTP Range header (safe for large files)
    try {
      const url = getObjectUrl();
      const res = await fetch(url, {
        headers: { Range: `bytes=${safeStart}-${safeEnd - 1}` },
      });
      if (res.status === 206) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) return buf;
      } else if (res.ok && file.size <= 32 * 1024 * 1024) {
        const full = await res.arrayBuffer();
        if (full.byteLength >= safeEnd) {
          return full.slice(safeStart, safeEnd);
        }
      }
    } catch {
      // fall through
    }

    // Final attempt: return whatever Response/FileReader yields even if shorter than expected
    try {
      const buf = await new Response(file.slice(safeStart, safeEnd)).arrayBuffer();
      if (buf.byteLength > 0) return buf;
    } catch {
      // ignore
    }
    return new ArrayBuffer(0);
  };
}

function parsePdtaSubchunks(pdtaBuffer: ArrayBuffer): Map<string, { offset: number; size: number }> {
  const pdtaView = new DataView(pdtaBuffer);
  const pdtaChunks = new Map<string, { offset: number; size: number }>();
  let p = 0;
  while (p + 8 <= pdtaBuffer.byteLength) {
    const id = readFourCC(pdtaView, p);
    const sz = pdtaView.getUint32(p + 4, true);
    if (!id || !/^[a-z0-9 ]{4}$/i.test(id)) break;
    pdtaChunks.set(id, { offset: p + 8, size: Math.min(sz, Math.max(0, pdtaBuffer.byteLength - (p + 8))) });
    p += 8 + sz + (sz % 2);
  }
  return pdtaChunks;
}

/**
 * Searches backwards inside a tail buffer for `LIST <size> pdta` signature.
 * Works on huge SF2 files (e.g. 136MB+) where `sdta/smpl` sits at the front and `pdta` sits at the end.
 */
function findPdtaInBuffer(buf: ArrayBuffer): { listOffsetInBuf: number; listSize: number } | null {
  const view = new DataView(buf);
  const len = buf.byteLength;
  for (let i = len - 12; i >= 0; i--) {
    // 'L'=0x4C, 'I'=0x49, 'S'=0x53, 'T'=0x54
    if (
      view.getUint8(i) === 0x4c &&
      view.getUint8(i + 1) === 0x49 &&
      view.getUint8(i + 2) === 0x53 &&
      view.getUint8(i + 3) === 0x54 &&
      // 'p'=0x70, 'd'=0x64, 't'=0x74, 'a'=0x61
      view.getUint8(i + 8) === 0x70 &&
      view.getUint8(i + 9) === 0x64 &&
      view.getUint8(i + 10) === 0x74 &&
      view.getUint8(i + 11) === 0x61
    ) {
      const listSize = view.getUint32(i + 4, true);
      if (listSize >= 4 && i + 8 + listSize <= len + 16) {
        return { listOffsetInBuf: i, listSize };
      }
    }
  }
  return null;
}

function findSmplOffsetInHeader(buf: ArrayBuffer): { smplOffset: number; smplSize: number } | null {
  const view = new DataView(buf);
  const len = buf.byteLength;
  for (let i = 0; i <= len - 8; i++) {
    // 's'=0x73, 'm'=0x6d, 'p'=0x70, 'l'=0x6c
    if (
      view.getUint8(i) === 0x73 &&
      view.getUint8(i + 1) === 0x6d &&
      view.getUint8(i + 2) === 0x70 &&
      view.getUint8(i + 3) === 0x6c
    ) {
      const sz = view.getUint32(i + 4, true);
      if (sz > 0) {
        return { smplOffset: i + 8, smplSize: sz };
      }
    }
  }
  return null;
}

interface Sf2Index {
  file: { name: string; size: number };
  readRange: (start: number, end: number) => Promise<ArrayBuffer>;
  soundFontName: string;
  smplDataOffset: number; // byte offset in file where sdta/smpl payload begins
  smplDataSize: number;
  presets: Sf2PresetHeader[];
  pdtaBuffer: ArrayBuffer;
  pdtaChunks: Map<string, { offset: number; size: number }>;
}

/**
 * Android WebView & iOS WKWebView safe Lazy SoundFont 2 (`.SF2`) RIFF/sfbk indexer.
 * - Accepts both browser `File` (with multi-tier Response/Blob/FileReader/Range fallbacks for Android content:// URIs)
 *   and native Android SAF `RandomAccessFileSource` (seekable FileChannel with zero WebView RAM load).
 * - Reads the first 64 bytes to validate RIFF/sfbk and compute `smpl` offset, NEVER loading the huge `smpl` PCM pool.
 * - Jumps straight to the end of the file (`file.size - 512KB` expanding if needed) to find `pdta`/`phdr` immediately.
 */
export async function indexSf2Lazily(input: File | RandomAccessFileSource): Promise<Sf2Index> {
  const isBlobFile = typeof (input as File).slice === 'function' && input instanceof Blob;
  const fileName = input.name;
  const fileSize = input.size;
  const readRange = isBlobFile
    ? createSafeFileSliceReader(input as File)
    : (start: number, end: number) => (input as RandomAccessFileSource).slice(start, end);

  if (fileSize < 44) {
    throw new Error('ملف SF2 صغير جداً أو تالف.');
  }

  // Step 1: Read first 64 bytes once to verify RIFF/sfbk and inspect initial LIST headers
  const head64Len = Math.min(fileSize, 64);
  const headBuf = await readRange(0, head64Len);
  if (headBuf.byteLength < 12) {
    throw new Error('تعذر قراءة ترويسة ملف SF2 من ذاكرة الجهاز (Android WebView).');
  }
  const headView = new DataView(headBuf);
  if (readFourCC(headView, 0) !== 'RIFF' || readFourCC(headView, 8) !== 'sfbk') {
    throw new Error('ترويسة ملف SoundFont 2 (RIFF/sfbk) غير صالحة.');
  }

  let soundFontName = fileName.replace(/\.sf2$/i, '');
  let smplDataOffset = -1;
  let smplDataSize = 0;
  let pdtaFileOffset = -1;
  let pdtaFileSize = 0;

  // Step 2: Walk top-level RIFF LIST chunks using tiny header reads, jumping straight over smpl payload!
  let ptr = 12;
  let maxWalkIterations = 64;
  while (ptr + 12 <= fileSize && maxWalkIterations-- > 0) {
    let chBuf: ArrayBuffer;
    if (ptr + 12 <= headBuf.byteLength) {
      chBuf = headBuf.slice(ptr, ptr + 12);
    } else {
      chBuf = await readRange(ptr, ptr + 12);
    }
    if (chBuf.byteLength < 12) break;

    const chView = new DataView(chBuf);
    const id = readFourCC(chView, 0);
    const size = chView.getUint32(4, true);
    const listType = readFourCC(chView, 8);

    if (id === 'LIST') {
      if (listType === 'INFO') {
        const infoEnd = Math.min(fileSize, ptr + 8 + size);
        // Cap INFO read to 256KB so a malformed header can never blow up RAM
        if (infoEnd > ptr + 12 && infoEnd - (ptr + 12) <= 256 * 1024) {
          const infoBuf = await readRange(ptr + 12, infoEnd);
          const infoView = new DataView(infoBuf);
          let sub = 0;
          while (sub + 8 <= infoBuf.byteLength) {
            const sId = readFourCC(infoView, sub);
            const sSize = infoView.getUint32(sub + 4, true);
            if (sId === 'INAM' && sub + 8 + sSize <= infoBuf.byteLength) {
              const name = readFixedString(infoView, sub + 8, sSize);
              if (name) soundFontName = name;
            }
            sub += 8 + sSize + (sSize % 2);
          }
        }
      } else if (listType === 'sdta') {
        // Walk ONLY tiny sub-chunk headers inside sdta to get smpl offset & size (NEVER read PCM!)
        let subPtr = ptr + 12;
        const listEnd = Math.min(fileSize, ptr + 8 + size);
        let subGuard = 16;
        while (subPtr + 8 <= listEnd && subGuard-- > 0) {
          const sHead = await readRange(subPtr, subPtr + 8);
          if (sHead.byteLength < 8) break;
          const sView = new DataView(sHead);
          const sId = readFourCC(sView, 0);
          const sSize = sView.getUint32(4, true);
          if (sId === 'smpl') {
            smplDataOffset = subPtr + 8;
            smplDataSize = sSize;
            break;
          }
          if (sSize === 0 && !sId) break;
          subPtr += 8 + sSize + (sSize % 2);
        }
      } else if (listType === 'pdta') {
        pdtaFileOffset = ptr + 12;
        pdtaFileSize = Math.max(0, size - 4);
      }
    }

    if (size === 0) break;
    const nextPtr = ptr + 8 + size + (size % 2);
    if (nextPtr <= ptr) break;
    ptr = nextPtr;
    if (smplDataOffset >= 0 && pdtaFileOffset >= 0) break;
  }

  // Step 3: Guaranteed direct tail jump for `pdta` (last 512KB first, expanding if an orchestral SF2 has a larger pdta)
  let pdtaBuffer: ArrayBuffer | null = null;
  if (pdtaFileOffset >= 0 && pdtaFileSize > 0 && pdtaFileOffset + pdtaFileSize <= fileSize) {
    const buf = await readRange(pdtaFileOffset, pdtaFileOffset + pdtaFileSize);
    if (buf.byteLength >= 8) {
      pdtaBuffer = buf;
    }
  }

  if (!pdtaBuffer) {
    // Jump directly to the end of the file (512KB -> 2MB -> 4MB -> 8MB) without touching smpl!
    const tailWindows = [512 * 1024, 2 * 1024 * 1024, 4 * 1024 * 1024, 8 * 1024 * 1024];
    for (const winSize of tailWindows) {
      const readLen = Math.min(fileSize, winSize);
      const tailStart = fileSize - readLen;
      const tailBuf = await readRange(tailStart, fileSize);
      if (tailBuf.byteLength < 12) continue;

      const hit = findPdtaInBuffer(tailBuf);
      if (hit) {
        const pdtaPayloadStartInBuf = hit.listOffsetInBuf + 12;
        const pdtaPayloadLen = Math.max(0, hit.listSize - 4);
        const absStart = tailStart + pdtaPayloadStartInBuf;
        const absEnd = Math.min(fileSize, absStart + pdtaPayloadLen);

        if (pdtaPayloadStartInBuf + pdtaPayloadLen <= tailBuf.byteLength) {
          pdtaBuffer = tailBuf.slice(pdtaPayloadStartInBuf, pdtaPayloadStartInBuf + pdtaPayloadLen);
        } else {
          pdtaBuffer = await readRange(absStart, absEnd);
        }
        pdtaFileOffset = absStart;
        pdtaFileSize = pdtaBuffer.byteLength;
        break;
      }
      if (tailStart === 0) break;
    }
  }

  // Step 4: Fallback header scan if smpl offset wasn't found via top-level RIFF walk
  if (smplDataOffset < 0) {
    const scanLen = Math.min(fileSize, 512 * 1024);
    const earlyBuf = await readRange(0, scanLen);
    const hit = findSmplOffsetInHeader(earlyBuf);
    if (hit) {
      smplDataOffset = hit.smplOffset;
      smplDataSize = hit.smplSize;
    }
  }

  if (!pdtaBuffer || pdtaBuffer.byteLength < 8) {
    throw new Error('ملف SF2 يفتقد بيانات pdta أو تعذرت قراءة نهاية الملف على الأندرويد.');
  }

  if (smplDataOffset < 0) {
    throw new Error('ملف SF2 يفتقد بيانات العينات الصوتية (sdta/smpl).');
  }

  const pdtaChunks = parsePdtaSubchunks(pdtaBuffer);
  const pdtaView = new DataView(pdtaBuffer);

  const phdr = pdtaChunks.get('phdr');
  if (!phdr || phdr.size < 38) {
    throw new Error('ملف SF2 لا يحتوي على جدول الأصوات (phdr).');
  }

  const presets: Sf2PresetHeader[] = [];
  const count = Math.floor(phdr.size / 38);
  // Last phdr record is terminal sentinel "EOP"
  for (let i = 0; i < Math.max(0, count - 1); i++) {
    const off = phdr.offset + i * 38;
    if (off + 26 > pdtaBuffer.byteLength) break;
    const name = readFixedString(pdtaView, off, 20);
    const program = pdtaView.getUint16(off + 20, true);
    const bank = pdtaView.getUint16(off + 22, true);
    const presetBagNdx = pdtaView.getUint16(off + 24, true);
    presets.push({
      id: `sf2:${fileName}:${bank}:${program}:${i}`,
      name: name || `Preset ${program + 1}`,
      bank,
      program,
      presetBagNdx,
    });
  }

  presets.sort((a, b) => a.bank - b.bank || a.program - b.program);

  return {
    file: { name: fileName, size: fileSize },
    readRange,
    soundFontName,
    smplDataOffset,
    smplDataSize,
    presets,
    pdtaBuffer,
    pdtaChunks,
  };
}

export type Sf2LazyIndex = Sf2Index;

interface GenEntry {
  oper: number;
  amountU16: number;
  amountS16: number;
  lo: number;
  hi: number;
}

function readGens(view: DataView, pgen: { offset: number; size: number }, start: number, end: number): GenEntry[] {
  const out: GenEntry[] = [];
  const max = Math.floor(pgen.size / 4);
  for (let i = start; i < Math.min(end, max); i++) {
    const off = pgen.offset + i * 4;
    if (off + 4 > view.byteLength) break;
    const oper = view.getUint16(off, true);
    const amountU16 = view.getUint16(off + 2, true);
    const amountS16 = view.getInt16(off + 2, true);
    const lo = view.getUint8(off + 2);
    const hi = view.getUint8(off + 3);
    out.push({ oper, amountU16, amountS16, lo, hi });
  }
  return out;
}

/**
 * Extracts ONLY the referenced key zones and PCM slices for a single selected SF2 preset
 * directly via the Android-safe `index.readRange()` slice reader.
 */
export async function extractSf2Preset(
  index: Sf2Index,
  preset: Sf2PresetHeader,
  instrumentId: string
): Promise<{ zones: ZoneMetadata[]; parsedSamples: Map<string, KorgParsedSample> }> {
  const view = new DataView(index.pdtaBuffer);
  const phdr = index.pdtaChunks.get('phdr')!;
  const pbag = index.pdtaChunks.get('pbag')!;
  const pgen = index.pdtaChunks.get('pgen')!;
  const inst = index.pdtaChunks.get('inst')!;
  const ibag = index.pdtaChunks.get('ibag')!;
  const igen = index.pdtaChunks.get('igen')!;
  const shdr = index.pdtaChunks.get('shdr')!;

  const phdrCount = Math.floor(phdr.size / 38);
  // Find this preset's index inside phdr
  let pIdx = -1;
  for (let i = 0; i < phdrCount - 1; i++) {
    const off = phdr.offset + i * 38;
    const prog = view.getUint16(off + 20, true);
    const bank = view.getUint16(off + 22, true);
    const bag = view.getUint16(off + 24, true);
    if (prog === preset.program && bank === preset.bank && bag === preset.presetBagNdx) {
      pIdx = i;
      break;
    }
  }
  if (pIdx < 0) {
    throw new Error(`لم يتم العثور على الصوت ${preset.name} في جدول SF2.`);
  }

  const pBagStart = view.getUint16(phdr.offset + pIdx * 38 + 24, true);
  const pBagEnd = view.getUint16(phdr.offset + (pIdx + 1) * 38 + 24, true);
  const pBagCount = Math.floor(pbag.size / 4);
  const instCount = Math.floor(inst.size / 22);
  const iBagCount = Math.floor(ibag.size / 4);
  const shdrCount = Math.floor(shdr.size / 46);

  const zones: ZoneMetadata[] = [];
  const parsedSamples = new Map<string, KorgParsedSample>();

  let globalPLoKey = 0;
  let globalPHiKey = 127;
  let globalPLoVel = 0;
  let globalPHiVel = 127;
  let globalPCoarse = 0;
  let globalPFine = 0;

  for (let pb = pBagStart; pb < Math.min(pBagEnd, pBagCount - 1); pb++) {
    const pgStart = view.getUint16(pbag.offset + pb * 4, true);
    const pgEnd = view.getUint16(pbag.offset + (pb + 1) * 4, true);
    const pGens = readGens(view, pgen, pgStart, pgEnd);

    const instGen = pGens.find((g) => g.oper === 41); // instrument ID
    let pLoKey = globalPLoKey;
    let pHiKey = globalPHiKey;
    let pLoVel = globalPLoVel;
    let pHiVel = globalPHiVel;
    let pCoarse = globalPCoarse;
    let pFine = globalPFine;

    for (const g of pGens) {
      if (g.oper === 43) {
        pLoKey = g.lo;
        pHiKey = g.hi;
      } else if (g.oper === 44) {
        pLoVel = g.lo;
        pHiVel = g.hi;
      } else if (g.oper === 51) {
        pCoarse += g.amountS16;
      } else if (g.oper === 52) {
        pFine += g.amountS16;
      }
    }

    if (!instGen) {
      // Global preset zone
      globalPLoKey = pLoKey;
      globalPHiKey = pHiKey;
      globalPLoVel = pLoVel;
      globalPHiVel = pHiVel;
      globalPCoarse = pCoarse;
      globalPFine = pFine;
      continue;
    }

    const instId = instGen.amountU16;
    if (instId >= instCount - 1) continue;

    const iBagStart = view.getUint16(inst.offset + instId * 22 + 20, true);
    const iBagEnd = view.getUint16(inst.offset + (instId + 1) * 22 + 20, true);

    let globalILoKey = 0;
    let globalIHiKey = 127;
    let globalILoVel = 0;
    let globalIHiVel = 127;
    let globalICoarse = 0;
    let globalIFine = 0;
    let globalISampleModes = 0;
    let globalIRoot = -1;
    let globalIPan = 0;
    let globalIAtten = 0;

    for (let ib = iBagStart; ib < Math.min(iBagEnd, iBagCount - 1); ib++) {
      const igStart = view.getUint16(ibag.offset + ib * 4, true);
      const igEnd = view.getUint16(ibag.offset + (ib + 1) * 4, true);
      const iGens = readGens(view, igen, igStart, igEnd);

      const sampleGen = iGens.find((g) => g.oper === 53); // sampleID

      let loKey = globalILoKey;
      let hiKey = globalIHiKey;
      let loVel = globalILoVel;
      let hiVel = globalIHiVel;
      let coarse = globalICoarse;
      let fine = globalIFine;
      let sampleModes = globalISampleModes;
      let overrideRoot = globalIRoot;
      let pan = globalIPan;
      let atten = globalIAtten;
      let startLoopOff = 0;
      let endLoopOff = 0;

      for (const g of iGens) {
        if (g.oper === 43) {
          loKey = g.lo;
          hiKey = g.hi;
        } else if (g.oper === 44) {
          loVel = g.lo;
          hiVel = g.hi;
        } else if (g.oper === 51) {
          coarse += g.amountS16;
        } else if (g.oper === 52) {
          fine += g.amountS16;
        } else if (g.oper === 54) {
          sampleModes = g.amountU16;
        } else if (g.oper === 58) {
          overrideRoot = g.amountS16;
        } else if (g.oper === 17) {
          pan = g.amountS16 / 500;
        } else if (g.oper === 48) {
          atten = g.amountS16 / 10; // centibels to dB attenuation
        } else if (g.oper === 2) {
          startLoopOff += g.amountS16;
        } else if (g.oper === 3) {
          endLoopOff += g.amountS16;
        } else if (g.oper === 45) {
          startLoopOff += g.amountS16 * 32768;
        } else if (g.oper === 50) {
          endLoopOff += g.amountS16 * 32768;
        }
      }

      if (!sampleGen) {
        globalILoKey = loKey;
        globalIHiKey = hiKey;
        globalILoVel = loVel;
        globalIHiVel = hiVel;
        globalICoarse = coarse;
        globalIFine = fine;
        globalISampleModes = sampleModes;
        globalIRoot = overrideRoot;
        globalIPan = pan;
        globalIAtten = atten;
        continue;
      }

      const shdrId = sampleGen.amountU16;
      if (shdrId >= shdrCount - 1) continue;

      // Intersect preset & instrument key/velocity ranges
      const finalLoKey = Math.max(pLoKey, loKey);
      const finalHiKey = Math.min(pHiKey, hiKey);
      const finalLoVel = Math.max(pLoVel, loVel);
      const finalHiVel = Math.min(pHiVel, hiVel);
      if (finalLoKey > finalHiKey || finalLoVel > finalHiVel) continue;

      const sOff = shdr.offset + shdrId * 46;
      const sampleName = readFixedString(view, sOff, 20) || `S${shdrId}`;
      const start = view.getUint32(sOff + 20, true);
      const end = view.getUint32(sOff + 24, true);
      const startLoop = view.getUint32(sOff + 28, true) + startLoopOff;
      const endLoop = view.getUint32(sOff + 32, true) + endLoopOff;
      const sampleRate = view.getUint32(sOff + 36, true) || 44100;
      const originalPitch = view.getUint8(sOff + 40);
      const pitchCorrection = view.getInt8(sOff + 41);
      const sampleType = view.getUint16(sOff + 44, true);

      // Skip ROM samples (type >= 0x8000)
      if ((sampleType & 0x8000) !== 0) continue;
      if (end <= start) continue;

      const numFrames = end - start;
      const sampleId = `${instrumentId}:sf2s:${shdrId}`;

      if (!parsedSamples.has(sampleId)) {
        const byteStart = index.smplDataOffset + start * 2;
        const byteEnd = Math.min(index.smplDataOffset + index.smplDataSize, index.smplDataOffset + end * 2);
        const rawPcmBuf = await index.readRange(byteStart, byteEnd);
        const pcmView = new DataView(rawPcmBuf);
        const actualFrames = Math.min(numFrames, Math.floor(rawPcmBuf.byteLength / 2));
        if (actualFrames <= 0) continue;

        const pcmFloat32 = new Float32Array(actualFrames);
        for (let f = 0; f < actualFrames; f++) {
          pcmFloat32[f] = pcmView.getInt16(f * 2, true) / 32768;
        }

        const relLoopStart = Math.max(0, Math.min(startLoop - start, actualFrames - 2));
        const relLoopEnd = Math.max(relLoopStart + 1, Math.min(endLoop - start, actualFrames - 1));
        const loopEnabled = (sampleModes & 1) === 1 && relLoopEnd > relLoopStart;

        parsedSamples.set(sampleId, {
          name: sampleName,
          sampleRate,
          channels: 1,
          bitDepth: 16,
          endianness: 'le',
          startFrame: 0,
          loopStart: relLoopStart,
          loopEnd: relLoopEnd,
          loopEnabled,
          numFrames: actualFrames,
          pcmFloat32,
          rootKey: overrideRoot >= 0 && overrideRoot <= 127 ? overrideRoot : originalPitch <= 127 ? originalPitch : 60,
        });
      }

      const smp = parsedSamples.get(sampleId)!;
      const rootKey =
        overrideRoot >= 0 && overrideRoot <= 127
          ? overrideRoot
          : originalPitch <= 127
            ? originalPitch
            : 60;

      zones.push({
        id: `${instrumentId}:z:${zones.length}`,
        sampleId,
        name: sampleName,
        lowKey: finalLoKey,
        highKey: finalHiKey,
        rootKey,
        lowVel: finalLoVel,
        highVel: finalHiVel,
        coarseTune: pCoarse + coarse,
        fineTune: pFine + fine + pitchCorrection,
        gainDb: -Math.min(36, Math.max(0, atten * 0.4)),
        pan: Math.max(-1, Math.min(1, pan)),
        sampleRate: smp.sampleRate,
        channels: smp.channels,
        numFrames: smp.numFrames,
        loopEnabled: smp.loopEnabled,
        loopStart: smp.loopStart,
        loopEnd: smp.loopEnd,
        endianness: 'le',
      });
    }
  }

  return { zones, parsedSamples };
}
