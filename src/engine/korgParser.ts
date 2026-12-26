import type {
  Endianness,
  KorgCombiTimbre,
  KorgKmpMultisample,
  KorgKmpZone,
  KorgKscEntry,
  KorgParsedSample,
  KorgPcgProgram,
  RawPcmImportOptions,
} from '../types/sampler';
import { parseWavBuffer } from './wavParser';

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const ch = view.getUint8(i);
    if (ch === 0) break;
    out += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

function readFourCC(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return '';
  return (
    String.fromCharCode(view.getUint8(offset)) +
    String.fromCharCode(view.getUint8(offset + 1)) +
    String.fromCharCode(view.getUint8(offset + 2)) +
    String.fromCharCode(view.getUint8(offset + 3))
  );
}

function isReadableName(s: string): boolean {
  if (s.length < 2 || s.length > 28) return false;
  let alnum = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) return false;
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) alnum++;
  }
  return alnum >= 2;
}

function isGenericInitName(name: string): boolean {
  const low = name.toLowerCase().trim();
  return (
    low === '' ||
    low === 'init program' ||
    low === 'init combi' ||
    low === 'init combination' ||
    low === 'init' ||
    low === 'empty' ||
    low === '---' ||
    /^(program|combi|combination|user)\s*\d*$/i.test(low) && low.length <= 10
  );
}

/**
 * Decodes real Korg Kronos / M3 / Oasys / Triton bank IDs into authentic labels
 * (I-A..I-G, U-A..U-G, U-AA..U-GG, GM).
 */
export function formatKorgBankName(bankId: number, fallback = 'BANK'): string {
  const letters = 'ABCDEFG';
  // Kronos internal banks: 0x00000000..0x00000006 -> I-A..I-G
  if (bankId >= 0 && bankId <= 6) {
    return `I-${letters[bankId]}`;
  }
  // Kronos User banks U-A..U-G: 0x00020000..0x00020006 (or 17..23)
  if (bankId >= 0x20000 && bankId <= 0x20006) {
    return `U-${letters[bankId - 0x20000]}`;
  }
  // Kronos User Extended banks U-AA..U-GG: 0x00020008..0x0002000E (or 0x00020007..0x0002000D)
  if (bankId >= 0x20007 && bankId <= 0x2000f) {
    const idx = bankId - 0x20007;
    const ch = letters[idx % 7];
    return `U-${ch}${ch}`;
  }
  // Kronos / Triton numeric bank IDs
  if (bankId >= 17 && bankId <= 23) {
    return `U-${letters[bankId - 17]}`;
  }
  if (bankId >= 24 && bankId <= 30) {
    const ch = letters[bankId - 24];
    return `U-${ch}${ch}`;
  }
  if (bankId >= 0x8000 && bankId <= 0x800f) {
    return `EXi-${bankId - 0x8000}`;
  }
  if (bankId >= 7 && bankId <= 16) {
    return `B-${bankId}`;
  }
  if (bankId === 6 || bankId === 0x0000000f || bankId === 0x00010000) {
    return 'GM';
  }
  return `${fallback}-${bankId}`;
}

/**
 * Decodes raw 8-bit or 16-bit PCM bytes (Big-Endian or Little-Endian) into Float32Array.
 */
export function decodeRawPcmBytes(
  view: DataView,
  dataOffset: number,
  byteLength: number,
  options: {
    channels: 1 | 2;
    bitDepth: 8 | 16;
    endianness: Endianness;
  }
): { pcmFloat32: Float32Array; numFrames: number } {
  const bytesPerSample = options.bitDepth === 8 ? 1 : 2;
  const frameStride = bytesPerSample * options.channels;
  const available = Math.max(0, Math.min(byteLength, view.byteLength - dataOffset));
  const numFrames = Math.floor(available / frameStride);
  const pcmFloat32 = new Float32Array(numFrames * options.channels);

  if (options.bitDepth === 16) {
    const littleEndian = options.endianness === 'le';
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < options.channels; c++) {
        const off = dataOffset + f * frameStride + c * 2;
        pcmFloat32[f * options.channels + c] = view.getInt16(off, littleEndian) / 32768;
      }
    }
  } else {
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < options.channels; c++) {
        const off = dataOffset + f * frameStride + c;
        pcmFloat32[f * options.channels + c] = view.getInt8(off) / 128;
      }
    }
  }

  return { pcmFloat32, numFrames };
}

/**
 * Parses a Korg Kronos / Triton `.KSC` script file (text-based multisample index).
 * Extracts every referenced `.KMP` / `.KSF` path and its numeric order.
 */
export function parseKscBuffer(buffer: ArrayBuffer, sourceKscPath: string): KorgKscEntry[] {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(buffer));
  const lines = text.split(/\r?\n/);
  const entries: KorgKscEntry[] = [];
  let autoIndex = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    // Match explicit index prefix like "000:PATH/TO/FILE.KMP" or just "FILE.KMP"
    const kmpMatch = line.match(/([^\s"']+\.(?:kmp|ksf))/i);
    if (!kmpMatch) continue;

    const path = kmpMatch[1].replace(/\\/g, '/');
    const filename = path.split('/').pop() || path;
    const idxMatch = line.match(/^(\d{1,4})\s*[:=]/);
    const index = idxMatch ? parseInt(idxMatch[1], 10) : autoIndex;

    entries.push({
      index,
      path,
      filename,
      sourceKscPath,
    });
    autoIndex = index + 1;
  }

  return entries;
}

/**
 * Parses a Korg `.KSF` (Korg Sample File) binary file.
 * Supports official Korg IFF chunks: `SMP1` (name, start/loopStart/end addresses),
 * `SMD1` (sampleRate, attributes, channels, sampleSize, numSamples + raw PCM),
 * and `SMF1` (sample filename).
 */
export function parseKsfBuffer(
  buffer: ArrayBuffer,
  fallbackName: string,
  endianOverride?: Endianness
): KorgParsedSample {
  const view = new DataView(buffer);
  let name = fallbackName.replace(/\.ksf$/i, '');
  let startFrame = 0;
  let loopStart = 0;
  let loopEnd = 0;
  let sampleRate = 48000;
  let channels: 1 | 2 = 1;
  let bitDepth: 8 | 16 = 16;
  let numFramesHeader = 0;
  let loopEnabled = false;
  let pcmOffset = -1;
  let pcmByteLen = 0;
  let foundSmp1 = false;
  let foundSmd1 = false;

  let ptr = 0;
  if (buffer.byteLength >= 16 && readFourCC(view, 0) === 'KORG') {
    ptr = 16;
  }

  while (ptr + 8 <= buffer.byteLength) {
    const id = readFourCC(view, ptr);
    const sizeBE = view.getUint32(ptr + 4, false);
    const sizeLE = view.getUint32(ptr + 4, true);

    let chunkSize = sizeBE;
    if (sizeBE > buffer.byteLength - ptr - 8 && sizeLE <= buffer.byteLength - ptr - 8) {
      chunkSize = sizeLE;
    }

    if (id === 'SMP1' && ptr + 8 + 32 <= buffer.byteLength) {
      foundSmp1 = true;
      const chunkStart = ptr + 8;
      const rawName = readAscii(view, chunkStart, 16);
      if (isReadableName(rawName)) name = rawName;
      if (chunkSize >= 32) {
        startFrame = view.getUint32(chunkStart + 20, false) & 0x00ffffff;
        loopStart = view.getUint32(chunkStart + 24, false) & 0x00ffffff;
        loopEnd = view.getUint32(chunkStart + 28, false) & 0x00ffffff;
      }
      if (chunkSize >= 36 && loopEnd === 0) {
        startFrame = view.getUint32(chunkStart + 24, false);
        loopStart = view.getUint32(chunkStart + 28, false);
        loopEnd = view.getUint32(chunkStart + 32, false);
      }
      ptr += 8 + chunkSize;
      continue;
    }

    if (id === 'SMD1' && ptr + 8 + 12 <= buffer.byteLength) {
      foundSmd1 = true;
      const chunkStart = ptr + 8;
      const sr = view.getUint32(chunkStart, false);
      if (sr >= 8000 && sr <= 192000) {
        sampleRate = sr;
      } else {
        const srLE = view.getUint32(chunkStart, true);
        if (srLE >= 8000 && srLE <= 192000) sampleRate = srLE;
      }
      const attrs = view.getUint8(chunkStart + 4);
      const chByte = view.getUint8(chunkStart + 6);
      const sizeByte = view.getUint8(chunkStart + 7);
      if (chByte === 1 || chByte === 2) channels = chByte;
      if (sizeByte === 8 || sizeByte === 16) bitDepth = sizeByte;
      numFramesHeader = view.getUint32(chunkStart + 8, false);
      const headerLen = 12;
      pcmOffset = chunkStart + headerLen;
      pcmByteLen = Math.max(0, Math.min(chunkSize - headerLen, buffer.byteLength - pcmOffset));
      if (numFramesHeader === 0 || numFramesHeader > pcmByteLen) {
        numFramesHeader = Math.floor(pcmByteLen / ((bitDepth >> 3) * channels));
      }
      loopEnabled = (attrs & 0x10) === 0 && loopEnd > loopStart;
      ptr += 8 + chunkSize;
      continue;
    }

    if (id === 'SMF1' && ptr + 8 + chunkSize <= buffer.byteLength) {
      const fName = readAscii(view, ptr + 8, Math.min(16, chunkSize));
      if (!foundSmp1 && isReadableName(fName)) name = fName;
      ptr += 8 + chunkSize;
      continue;
    }

    if (
      chunkSize > 0 &&
      chunkSize <= buffer.byteLength - ptr - 8 &&
      /^[A-Z0-9 _]{4}$/.test(id)
    ) {
      ptr += 8 + chunkSize;
    } else {
      break;
    }
  }

  if (!foundSmd1 || pcmOffset < 0 || pcmByteLen <= 0) {
    const startSkip = foundSmp1 ? Math.min(64, buffer.byteLength) : 0;
    pcmOffset = startSkip;
    pcmByteLen = buffer.byteLength - startSkip;
  }

  const endianness: Endianness = endianOverride || 'be';
  const { pcmFloat32, numFrames } = decodeRawPcmBytes(view, pcmOffset, pcmByteLen, {
    channels,
    bitDepth,
    endianness,
  });

  if (numFrames <= 0) {
    throw new Error(`تعذر استخراج بيانات PCM من ملف KSF: ${fallbackName}`);
  }

  const clampedStart = Math.max(0, Math.min(startFrame, numFrames - 1));
  let finalLoopStart = Math.max(clampedStart, Math.min(loopStart, numFrames - 2));
  let finalLoopEnd = Math.max(finalLoopStart + 1, Math.min(loopEnd || numFrames - 1, numFrames - 1));

  if (loopEnd > loopStart && loopEnd <= numFrames + 4) {
    loopEnabled = true;
    finalLoopStart = Math.max(0, Math.min(loopStart, numFrames - 2));
    finalLoopEnd = Math.max(finalLoopStart + 1, Math.min(loopEnd, numFrames - 1));
  } else {
    loopEnabled = false;
  }

  return {
    name,
    sampleRate,
    channels,
    bitDepth,
    endianness,
    startFrame: clampedStart,
    loopStart: finalLoopStart,
    loopEnd: finalLoopEnd,
    loopEnabled,
    numFrames,
    pcmFloat32,
  };
}

/**
 * Parses a Korg `.PCM` file (Korg Pa multi-sample container OR raw headerless PCM).
 */
export function parsePcmContainer(
  buffer: ArrayBuffer,
  fallbackName: string,
  options: RawPcmImportOptions
): KorgParsedSample[] {
  const view = new DataView(buffer);
  const results: KorgParsedSample[] = [];
  const baseName = fallbackName.replace(/\.pcm$/i, '');

  if (buffer.byteLength >= 44 && readFourCC(view, 0) === 'RIFF' && readFourCC(view, 8) === 'WAVE') {
    return [parseWavBuffer(buffer, fallbackName)];
  }

  let scan = 0;
  let pendingName = '';
  let pendingLoopStart = 0;
  let pendingLoopEnd = 0;
  let pendingStart = 0;
  let foundStructured = false;

  while (scan + 16 < buffer.byteLength) {
    const tag = readFourCC(view, scan);
    if (tag === 'SMP1') {
      const sizeBE = view.getUint32(scan + 4, false);
      const sizeLE = view.getUint32(scan + 4, true);
      const sz = sizeBE > 0 && sizeBE <= buffer.byteLength - scan - 8 ? sizeBE : sizeLE;
      if (sz >= 24 && sz <= 256) {
        const sName = readAscii(view, scan + 8, 16);
        if (isReadableName(sName)) pendingName = sName;
        if (sz >= 32) {
          pendingStart = view.getUint32(scan + 8 + 20, false) & 0x00ffffff;
          pendingLoopStart = view.getUint32(scan + 8 + 24, false) & 0x00ffffff;
          pendingLoopEnd = view.getUint32(scan + 8 + 28, false) & 0x00ffffff;
        }
        scan += 8 + sz;
        continue;
      }
    }
    if (tag === 'SMD1') {
      const sizeBE = view.getUint32(scan + 4, false);
      const sizeLE = view.getUint32(scan + 4, true);
      const sz = sizeBE > 12 && sizeBE <= buffer.byteLength - scan - 8 ? sizeBE : sizeLE;
      if (sz > 12 && sz <= buffer.byteLength - scan - 8) {
        const srBE = view.getUint32(scan + 8, false);
        const srLE = view.getUint32(scan + 8, true);
        const validSR = srBE >= 8000 && srBE <= 192000 ? srBE : srLE >= 8000 && srLE <= 192000 ? srLE : options.sampleRate;
        const chByte = view.getUint8(scan + 8 + 6);
        const channels: 1 | 2 = chByte === 2 ? 2 : chByte === 1 ? 1 : options.channels;
        const bitByte = view.getUint8(scan + 8 + 7);
        const bitDepth: 8 | 16 = bitByte === 8 ? 8 : 16;
        const dataOff = scan + 20;
        const dataLen = sz - 12;
        if (dataLen >= 64) {
          const decoded = decodeRawPcmBytes(view, dataOff, dataLen, {
            channels,
            bitDepth,
            endianness: options.endianness,
          });
          if (decoded.numFrames > 0) {
            foundStructured = true;
            const hasLoop = pendingLoopEnd > pendingLoopStart && pendingLoopEnd <= decoded.numFrames + 4;
            const ls = hasLoop ? Math.max(0, Math.min(pendingLoopStart, decoded.numFrames - 2)) : 0;
            const le = hasLoop ? Math.max(ls + 1, Math.min(pendingLoopEnd, decoded.numFrames - 1)) : decoded.numFrames - 1;
            results.push({
              name: pendingName || `${baseName}_${results.length + 1}`,
              sampleRate: validSR,
              channels,
              bitDepth,
              endianness: options.endianness,
              startFrame: Math.max(0, Math.min(pendingStart, decoded.numFrames - 1)),
              loopStart: ls,
              loopEnd: le,
              loopEnabled: hasLoop || options.autoLoop,
              numFrames: decoded.numFrames,
              pcmFloat32: decoded.pcmFloat32,
              rootKey: options.rootKey,
            });
            pendingName = '';
            pendingLoopStart = 0;
            pendingLoopEnd = 0;
            pendingStart = 0;
            scan += 8 + sz;
            continue;
          }
        }
      }
    }
    scan += 2;
  }

  if (foundStructured && results.length > 0) {
    return results;
  }

  const decoded = decodeRawPcmBytes(view, 0, buffer.byteLength, {
    channels: options.channels,
    bitDepth: 16,
    endianness: options.endianness,
  });

  if (decoded.numFrames <= 0) {
    throw new Error(`ملف PCM فارغ أو غير صالح: ${fallbackName}`);
  }

  const loopStart = options.autoLoop ? Math.floor(decoded.numFrames * 0.25) : 0;
  const loopEnd = options.autoLoop ? Math.floor(decoded.numFrames * 0.92) : decoded.numFrames - 1;

  return [
    {
      name: baseName,
      sampleRate: options.sampleRate,
      channels: options.channels,
      bitDepth: 16,
      endianness: options.endianness,
      startFrame: 0,
      loopStart,
      loopEnd,
      loopEnabled: options.autoLoop && loopEnd > loopStart,
      numFrames: decoded.numFrames,
      pcmFloat32: decoded.pcmFloat32,
      rootKey: options.rootKey,
    },
  ];
}

/**
 * Parses a Korg `.KMP` (Korg Multisample Parameters) binary file.
 * Extracts multisample name (`MSP1`) and full Key Zone map (`RLP1` / `RMP1` / `SMF1`).
 */
export function parseKmpBuffer(
  buffer: ArrayBuffer,
  sourceFilePath: string
): KorgKmpMultisample {
  const view = new DataView(buffer);
  const fileBase = sourceFilePath.split(/[\\/]/).pop()?.replace(/\.kmp$/i, '') || 'Multisample';
  let name = fileBase;
  const zones: KorgKmpZone[] = [];

  let ptr = 0;
  if (buffer.byteLength >= 16 && readFourCC(view, 0) === 'KORG') {
    ptr = 16;
  }

  let expectedSamples = 0;

  while (ptr + 8 <= buffer.byteLength) {
    const id = readFourCC(view, ptr);
    const sizeBE = view.getUint32(ptr + 4, false);
    const sizeLE = view.getUint32(ptr + 4, true);
    const chunkSize =
      sizeBE <= buffer.byteLength - ptr - 8 ? sizeBE : sizeLE <= buffer.byteLength - ptr - 8 ? sizeLE : 0;

    if (chunkSize === 0 && id !== 'MNO1') break;
    const chunkStart = ptr + 8;

    if (id === 'MSP1' || id === 'MSP2') {
      const mName = readAscii(view, chunkStart, Math.min(16, chunkSize));
      if (isReadableName(mName)) name = mName;
      if (chunkSize >= 17) {
        expectedSamples = view.getUint8(chunkStart + 16);
      }
      ptr += 8 + chunkSize;
      continue;
    }

    if (id === 'RLP1' || id === 'RMP1') {
      const entrySize =
        expectedSamples > 0 && chunkSize % expectedSamples === 0
          ? Math.floor(chunkSize / expectedSamples)
          : chunkSize % 18 === 0
            ? 18
            : chunkSize % 24 === 0
              ? 24
              : 18;

      const count = Math.floor(chunkSize / entrySize);

      // Official Korg Kronos/Triton/Trinity RLP1 (18-byte) layout:
      //   Layout A: byte 0 = origKey (rootKey), byte 1 = topKey (highKey), byte 2 = tune, byte 3 = level, 6..17 = filename
      //   Layout B (padded/older Pa): byte 2 = origKey (rootKey), byte 3 = topKey (highKey), byte 4 = tune, byte 5 = level, 6..17 = filename
      // Score both layouts strictly on real musical validity and pick the true one!
      const scoreLayout = (rootOff: number, highOff: number): number => {
        let score = 0;
        let prevTop = -1;
        let nonZeroRoots = 0;
        let nonZeroTops = 0;
        for (let i = 0; i < count; i++) {
          const off = chunkStart + i * entrySize;
          if (off + entrySize > buffer.byteLength) break;
          const r = view.getUint8(off + rootOff) & 0x7f;
          const h = view.getUint8(off + highOff) & 0x7f;
          if (r >= 12 && r <= 108) {
            score += 2;
            nonZeroRoots++;
          }
          if (h >= 12 && h <= 127) {
            score += 2;
            nonZeroTops++;
          }
          if (h >= r && h <= 127) score += 1;
          if (h > prevTop && h <= 127) {
            score += 3;
            prevTop = h;
          } else if (h === prevTop && h > 0) {
            // Valid velocity layer sharing same topKey
            score += 1;
          }
        }
        if (nonZeroRoots === 0 || nonZeroTops === 0) return -100;
        return score;
      };

      const scoreA = scoreLayout(0, 1);
      const scoreB = scoreLayout(2, 3);
      const useLayoutA = scoreA >= scoreB && scoreA > 0;
      const rootOff = useLayoutA ? 0 : 2;
      const highOff = useLayoutA ? 1 : 3;
      const tuneOff = useLayoutA ? 2 : 4;
      const levelOff = useLayoutA ? 3 : 5;
      const panOff = useLayoutA ? 4 : 6;
      const fileOff = entrySize === 18 ? 6 : 8;

      const rawZones: Array<{
        ksfFilename: string;
        rootKey: number;
        highKey: number;
        lowVel: number;
        highVel: number;
        tuneCents: number;
        level: number;
        pan: number;
      }> = [];

      for (let i = 0; i < count; i++) {
        const off = chunkStart + i * entrySize;
        if (off + entrySize > buffer.byteLength) break;

        const rootKey = view.getUint8(off + rootOff) & 0x7f;
        const highKey = view.getUint8(off + highOff) & 0x7f;
        const tuneCents = view.getInt8(off + tuneOff);
        const level =
          entrySize === 18
            ? Math.max(0, Math.min(127, 99 + view.getInt8(off + levelOff)))
            : (view.getUint8(off + levelOff) & 0x7f) || 100;
        const pan =
          entrySize >= 20
            ? Math.max(-1, Math.min(1, view.getInt8(off + panOff) / 64))
            : 0;
        const velByte = entrySize === 24 ? view.getUint8(off + 7) & 0x7f : 0;
        const ksfFilename = readAscii(view, off + fileOff, entrySize - fileOff);

        rawZones.push({
          ksfFilename: ksfFilename || `SMPL${String(i).padStart(4, '0')}.KSF`,
          rootKey: rootKey <= 127 ? rootKey : 60,
          highKey: highKey <= 127 ? highKey : 0,
          lowVel: velByte > 0 && velByte < 127 ? velByte : 0,
          highVel: 127,
          tuneCents,
          level,
          pan,
        });
      }

      // Check whether parsed key ranges are valid or degenerate (all 0/0/0)
      const hasValidKeys =
        rawZones.some((z) => z.highKey > 0) &&
        rawZones.some((z) => z.rootKey > 0);

      if (hasValidKeys) {
        // Group zones with identical highKey into true Velocity Layers (soft -> hard!)
        rawZones.sort((a, b) => a.highKey - b.highKey || a.level - b.level);
        const groups: Array<typeof rawZones> = [];
        for (const rz of rawZones) {
          const last = groups[groups.length - 1];
          if (last && last[0].highKey === rz.highKey) {
            last.push(rz);
          } else {
            groups.push([rz]);
          }
        }

        let nextLow = 0;
        for (const grp of groups) {
          const gHigh = grp[0].highKey;
          const gLow = Math.min(nextLow, gHigh);
          const layers = grp.length;

          grp.forEach((rz, lIdx) => {
            const cleanName = rz.ksfFilename.replace(/\.ksf$/i, '');
            let lowVel = rz.lowVel;
            let highVel = rz.highVel;
            if (layers > 1) {
              const vSpan = Math.floor(128 / layers);
              lowVel = lIdx * vSpan;
              highVel = lIdx === layers - 1 ? 127 : (lIdx + 1) * vSpan - 1;
            }
            const safeRoot =
              rz.rootKey > 0 ? rz.rootKey : Math.floor((gLow + gHigh) / 2);
            zones.push({
              name: cleanName,
              ksfFilename: rz.ksfFilename,
              lowKey: gLow,
              highKey: gHigh,
              rootKey: safeRoot,
              lowVel,
              highVel,
              tuneCents: rz.tuneCents,
              level: rz.level,
              pan: rz.pan,
            });
          });

          nextLow = Math.min(127, gHigh + 1);
        }
      } else {
        // Safety fallback: distribute zones evenly across C2 (36) to C7 (96) with midpoint rootKey
        rawZones.forEach((rz) => {
          zones.push({
            name: rz.ksfFilename.replace(/\.ksf$/i, ''),
            ksfFilename: rz.ksfFilename,
            lowKey: 0,
            highKey: 0,
            rootKey: 0,
            lowVel: 0,
            highVel: 127,
            tuneCents: rz.tuneCents,
            level: rz.level,
            pan: rz.pan,
          });
        });
      }

      ptr += 8 + chunkSize;
      continue;
    }

    ptr += 8 + chunkSize;
  }

  if (zones.length === 0) {
    const ksfRegex = /[A-Za-z0-9_\-.]{2,20}\.KSF/gi;
    const textSlice = new TextDecoder('latin1').decode(new Uint8Array(buffer));
    const matches = Array.from(new Set(textSlice.match(ksfRegex) || []));
    if (matches.length > 0) {
      matches.forEach((m) => {
        zones.push({
          name: m.replace(/\.ksf$/i, ''),
          ksfFilename: m,
          lowKey: 0,
          highKey: 0,
          rootKey: 0,
          lowVel: 0,
          highVel: 127,
          tuneCents: 0,
          level: 100,
          pan: 0,
        });
      });
    }
  }

  // Mandatory safety check: NEVER return all-zero Low/High/Root key zones!
  const safeZones = ensureValidKeyZones(zones);

  return {
    id: `kmp:${sourceFilePath}`,
    name,
    sourceFilePath,
    zones: safeZones,
  };
}

/**
 * Mandatory safety rule for key zones:
 * If zones are degenerate (e.g. every zone has lowKey=0, highKey=0, or rootKey=0),
 * distributes them evenly across C2 (36) to C7 (96) with ZERO overlap and sets
 * each zone's rootKey to Math.floor((lowKey + highKey) / 2).
 */
export function ensureValidKeyZones<T extends { lowKey: number; highKey: number; rootKey: number }>(
  zones: T[],
  rangeStart = 36, // C2
  rangeEnd = 96    // C7
): T[] {
  if (zones.length === 0) return zones;

  if (zones.length === 1) {
    const z = zones[0];
    const invalid = (z.lowKey === 0 && z.highKey === 0) || z.highKey < z.lowKey;
    const lowKey = invalid ? 0 : z.lowKey;
    const highKey = invalid ? 127 : z.highKey;
    const rootKey = z.rootKey > 0 && z.rootKey <= 127 ? z.rootKey : 60;
    return [{ ...z, lowKey, highKey, rootKey }];
  }

  const allZeroRange = zones.every((z) => z.lowKey === 0 && z.highKey === 0);
  const allZeroRoot = zones.every((z) => z.rootKey === 0);
  const maxHigh = Math.max(...zones.map((z) => z.highKey));
  const distinctRanges = new Set(zones.map((z) => `${z.lowKey}-${z.highKey}`)).size;
  const collapsed = allZeroRange || maxHigh <= 12 || (distinctRanges === 1 && zones[0].highKey <= 12);

  if (!collapsed && !allZeroRoot) {
    // Real key zones exist! Just guarantee no individual zone has rootKey = 0 or inverted range.
    return zones.map((z) => {
      const lowKey = Math.max(0, Math.min(127, z.lowKey));
      const highKey = Math.max(lowKey, Math.min(127, z.highKey));
      const rootKey =
        z.rootKey > 0 && z.rootKey <= 127 ? z.rootKey : Math.floor((lowKey + highKey) / 2);
      return { ...z, lowKey, highKey, rootKey };
    });
  }

  // Distribute evenly across C2 (36) .. C7 (96) with consecutive non-overlapping ranges
  const n = zones.length;
  const totalSpan = rangeEnd - rangeStart + 1; // 61 keys
  return zones.map((z, idx) => {
    const lowKey = rangeStart + Math.floor((idx * totalSpan) / n);
    const nextLow =
      idx === n - 1
        ? rangeEnd + 1
        : rangeStart + Math.floor(((idx + 1) * totalSpan) / n);
    const highKey = Math.max(lowKey, Math.min(127, nextLow - 1));
    const rootKey = Math.floor((lowKey + highKey) / 2);
    return {
      ...z,
      lowKey,
      highKey,
      rootKey,
    };
  });
}

/**
 * Extracts plausible multisample indices referenced by a Kronos/Triton HD-1 Program record.
 * Checks standard Triton, M3, Oasys, and Kronos OSC1 / OSC2 multisample index offsets.
 */
function extractProgramMultisampleIndices(view: DataView, pOff: number, progSize: number): number[] {
  const out = new Set<number>();
  // Check common Korg HD-1 multisample index positions (big-endian uint16)
  // On Kronos HD-1 (progSize ~ 4712 or 4728 bytes), OSC1/OSC2 multisamples live around offsets 0xB80..0xF00
  // On Triton/M3 (progSize ~ 536..1400 bytes), OSC1 multisample index is near +240/+256
  const candidates =
    progSize >= 3000
      ? [0x0b78, 0x0b80, 0x0b84, 0x0b96, 0x0c00, 0x0c88, 0x0d10, 0x0e80]
      : [238, 240, 242, 254, 256, 312];

  for (const rel of candidates) {
    if (rel + 2 <= progSize && pOff + rel + 2 <= view.byteLength) {
      const idx = view.getUint16(pOff + rel, false);
      if (idx > 0 && idx < 4000) out.add(idx);
    }
  }
  return Array.from(out);
}

/**
 * Extracts up to 16 Timbre Program references from a Korg Kronos/M3/Triton Combi record (`CBK1`).
 */
function extractCombiTimbres(view: DataView, cOff: number, combiSize: number): KorgCombiTimbre[] {
  const timbres: KorgCombiTimbre[] = [];
  // Kronos CBK1 timbre blocks start after common parameters (~432..512 bytes) with 16 slots
  // Each slot holds Program Index (0..127), Bank ID, Status, Key Zone Low/High.
  // We check Kronos layout (stride ~220 or ~188 bytes) and Triton layout (8 timbres @ +152, stride ~24/32 bytes).
  const layouts =
    combiSize >= 4000
      ? [
          { start: 0x03b8, count: 16, stride: 0x00bc, progOff: 0, bankOff: 1, loKeyOff: 0x1a, hiKeyOff: 0x19 },
          { start: 0x0380, count: 16, stride: 0x00c0, progOff: 0, bankOff: 1, loKeyOff: 0x1a, hiKeyOff: 0x19 },
          { start: 0x0200, count: 16, stride: 0x00b0, progOff: 0, bankOff: 1, loKeyOff: 0x16, hiKeyOff: 0x15 },
        ]
      : [
          { start: 152, count: 8, stride: 32, progOff: 0, bankOff: 1, loKeyOff: 14, hiKeyOff: 13 },
          { start: 128, count: 8, stride: 24, progOff: 0, bankOff: 1, loKeyOff: 12, hiKeyOff: 11 },
        ];

  for (const lay of layouts) {
    if (lay.start + lay.count * lay.stride > combiSize) continue;
    const candidate: KorgCombiTimbre[] = [];
    for (let t = 0; t < lay.count; t++) {
      const off = cOff + lay.start + t * lay.stride;
      if (off + 28 > view.byteLength) break;
      const progIdx = view.getUint8(off + lay.progOff);
      const bankRaw = view.getUint8(off + lay.bankOff);
      const loKey = view.getUint8(off + lay.loKeyOff);
      const hiKey = view.getUint8(off + lay.hiKeyOff);
      if (progIdx <= 127 && bankRaw <= 32 && loKey <= hiKey && hiKey <= 127 && hiKey > 0) {
        candidate.push({
          bankId: bankRaw,
          programIndex: progIdx,
          lowKey: loKey,
          highKey: hiKey,
        });
      }
    }
    if (candidate.length >= 2) {
      return candidate;
    }
  }
  return timbres;
}

/**
 * Full-depth Korg `.PCG` binary parser for **Kronos, Oasys, M3, Triton, and Korg Pa**!
 * Directly scans the ENTIRE binary for EVERY `PBK1` (Programs), `CBK1` (Combinations / Combi),
 * `MBK1` (Multisamples), and `SBK1` (Set List Slots) chunk — NEVER aborting prematurely on
 * `DIV1`, `INI1`, `GLB1`, checksum words, or unknown padding chunks!
 */
export function parsePcgBuffer(
  buffer: ArrayBuffer,
  sourceFilePath: string
): KorgPcgProgram[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const len = buffer.byteLength;
  const fileBase = sourceFilePath.split(/[\\/]/).pop()?.replace(/\.pcg$/i, '') || 'BANK';

  const results: KorgPcgProgram[] = [];
  const seenKeys = new Set<string>();

  const parseBankChunk = (
    kind: KorgPcgProgram['kind'],
    dataStart: number,
    chunkSize: number
  ): number => {
    if (chunkSize < 12 || dataStart + 12 > len) return 0;

    // Standard Korg bank chunk header: [numItems: u32 BE, itemSize: u32 BE, bankId: u32 BE]
    // On some Kronos/M3 variants there is an extra 4-byte checksum/sub-id before bankId -> test both!
    let numItems = view.getUint32(dataStart, false);
    let itemSize = view.getUint32(dataStart + 4, false);
    let bankId = view.getUint32(dataStart + 8, false);
    let itemsStart = dataStart + 12;

    const validStd =
      numItems > 0 &&
      numItems <= 256 &&
      itemSize >= 24 &&
      itemSize <= 16384 &&
      numItems * itemSize <= chunkSize - 8;

    if (!validStd && chunkSize >= 16) {
      // Alternate little-endian header or 4-byte shifted header
      const n2 = view.getUint32(dataStart + 4, false);
      const s2 = view.getUint32(dataStart + 8, false);
      const b2 = view.getUint32(dataStart + 12, false);
      if (n2 > 0 && n2 <= 256 && s2 >= 24 && s2 <= 16384 && n2 * s2 <= chunkSize - 12) {
        numItems = n2;
        itemSize = s2;
        bankId = b2;
        itemsStart = dataStart + 16;
      } else {
        const nLE = view.getUint32(dataStart, true);
        const sLE = view.getUint32(dataStart + 4, true);
        const bLE = view.getUint32(dataStart + 8, true);
        if (nLE > 0 && nLE <= 256 && sLE >= 24 && sLE <= 16384 && nLE * sLE <= chunkSize - 8) {
          numItems = nLE;
          itemSize = sLE;
          bankId = bLE;
          itemsStart = dataStart + 12;
        } else {
          return 0;
        }
      }
    } else if (!validStd) {
      return 0;
    }

    const bankPrefix =
      kind === 'combi' ? 'CMB' : kind === 'setlist' ? 'SL' : kind === 'multisample' ? 'MS' : 'PRG';
    const bankName = formatKorgBankName(bankId, bankPrefix);
    let added = 0;

    for (let i = 0; i < numItems; i++) {
      const pOff = itemsStart + i * itemSize;
      if (pOff + 24 > len) break;

      // Kronos / M3 / Oasys store 24-byte ASCII name right at offset 0 of each Program/Combi/SetList record.
      // Fallback: if first 4 bytes are flags/nulls (rare Pa/SetList variant), probe +4 / +16.
      let name = readAscii(view, pOff, 24);
      if (!isReadableName(name) && itemSize >= 40) {
        const alt1 = readAscii(view, pOff + 4, 24);
        const alt2 = readAscii(view, pOff + 16, 24);
        if (isReadableName(alt1)) name = alt1;
        else if (isReadableName(alt2)) name = alt2;
      }

      if (!isReadableName(name) || isGenericInitName(name)) continue;

      const dedupeKey = `${kind}:${bankId}:${i}:${name}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const linkedMultisampleIndices =
        kind === 'program' ? extractProgramMultisampleIndices(view, pOff, itemSize) : [];
      const linkedTimbres =
        kind === 'combi' ? extractCombiTimbres(view, pOff, itemSize) : [];

      results.push({
        id: `pcg:${sourceFilePath}:${kind}:${bankId}:${i}`,
        kind,
        bankName,
        bankId,
        programIndex: i + 1,
        name,
        sourceFilePath,
        linkedMultisampleNames: kind === 'multisample' ? [name] : [],
        linkedMultisampleIndices,
        linkedTimbres,
      });
      added++;
    }

    return added;
  };

  // Exhaustive byte-accurate scanner for ALL Korg bank headers across the entire PCG buffer.
  // Never stops early at DIV1 / INI1 / unknown padding or checksum words!
  for (let ptr = 0; ptr + 20 <= len; ptr++) {
    const b0 = bytes[ptr];
    // Fast skip unless starting letter is P (0x50), C (0x43), M (0x4D), or S (0x53)
    if (b0 !== 0x50 && b0 !== 0x43 && b0 !== 0x4d && b0 !== 0x53) continue;

    const tag = readFourCC(view, ptr);
    let kind: KorgPcgProgram['kind'] | null = null;
    if (tag === 'PBK1' || tag === 'PBK2' || tag === 'DBK1') kind = 'program';
    else if (tag === 'CBK1' || tag === 'CBK2') kind = 'combi';
    else if (tag === 'MBK1') kind = 'multisample';
    else if (tag === 'SBK1') kind = 'setlist';

    if (!kind) continue;

    const sizeBE = view.getUint32(ptr + 4, false);
    const sizeLE = view.getUint32(ptr + 4, true);
    const maxAvail = len - (ptr + 8);
    const chunkSize =
      sizeBE >= 36 && sizeBE <= maxAvail
        ? sizeBE
        : sizeLE >= 36 && sizeLE <= maxAvail
          ? sizeLE
          : 0;

    if (chunkSize === 0) continue;

    const added = parseBankChunk(kind, ptr + 8, chunkSize);
    if (added > 0) {
      // Jump cleanly to the end of this verified bank chunk so we don't accidentally re-match inside sample/program bytes
      ptr += 8 + chunkSize - 1;
    }
  }

  // Secondary Korg Pa Series fallback (`KORF` / `OC31` / `SOUND/*.PCG`) ONLY if zero bank chunks were found
  if (results.length === 0) {
    const seenPa = new Set<string>();
    for (let i = 0; i < bytes.length - 32; i++) {
      const b0 = bytes[i];
      if (b0 !== 0x4b && b0 !== 0x4f && b0 !== 0x50) continue;
      const tag = readFourCC(view, i);
      if (tag !== 'KORF' && tag !== 'OC31' && tag !== 'PRG1') continue;

      for (let off = i + 8; off < Math.min(i + 128, bytes.length - 16); off++) {
        const candidate = readAscii(view, off, 16);
        if (
          isReadableName(candidate) &&
          !isGenericInitName(candidate) &&
          candidate.length >= 3 &&
          !/^(KORF|KORG|OC31|PRG1|PBK1|CBK1|MSP1|SMP1|SMD1|DIV1|INI1|INI2)$/i.test(candidate) &&
          !seenPa.has(candidate)
        ) {
          seenPa.add(candidate);
          results.push({
            id: `pcg-pa:${sourceFilePath}:${results.length}`,
            kind: 'program',
            bankName: fileBase,
            bankId: 0,
            programIndex: results.length + 1,
            name: candidate,
            sourceFilePath,
            linkedMultisampleNames: [candidate],
            linkedMultisampleIndices: [],
            linkedTimbres: [],
          });
          break;
        }
      }
    }
  }

  if (results.length === 0 && isReadableName(fileBase)) {
    results.push({
      id: `pcg-file:${sourceFilePath}:0`,
      kind: 'program',
      bankName: fileBase,
      bankId: 0,
      programIndex: 1,
      name: fileBase,
      sourceFilePath,
      linkedMultisampleNames: [],
      linkedMultisampleIndices: [],
      linkedTimbres: [],
    });
  }

  return results;
}

/**
 * Matches a KMP zone's `.KSF` filename (case-insensitive, ignoring directory prefix)
 * against a list of lazy archive entries.
 */
export function findMatchingSamplePath(
  targetFilename: string,
  allPaths: { path: string; name: string; ext: string }[],
  preferredDir?: string
): string | null {
  const cleanTarget = targetFilename.trim().toLowerCase().split(/[\\/]/).pop() || '';
  if (!cleanTarget) return null;
  const targetStem = cleanTarget.replace(/\.ksf$/i, '');

  const exactMatches = allPaths.filter(
    (e) => e.name.toLowerCase() === cleanTarget && (e.ext === '.ksf' || e.ext === '.wav' || e.ext === '.pcm')
  );
  if (exactMatches.length > 0) {
    if (preferredDir) {
      const sameDir = exactMatches.find((e) => e.path.toLowerCase().startsWith(preferredDir.toLowerCase()));
      if (sameDir) return sameDir.path;
    }
    return exactMatches[0].path;
  }

  const stemMatch = allPaths.find(
    (e) =>
      (e.ext === '.ksf' || e.ext === '.wav') &&
      e.name.toLowerCase().replace(/\.(ksf|wav)$/i, '') === targetStem
  );
  return stemMatch ? stemMatch.path : null;
}
