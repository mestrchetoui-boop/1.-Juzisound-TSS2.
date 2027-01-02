import type {
  KorgKmpMultisample,
  KorgKmpZone,
  KorgPcgProgram,
  LazyArchiveEntry,
} from '../types/sampler';

function readFourCC(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return '';
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function readAsciiClean(view: DataView, offset: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const ch = view.getUint8(i);
    if (ch === 0) break;
    out += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

function isCleanPaName(s: string): boolean {
  if (s.length < 3 || s.length > 24) return false;
  let alnum = 0;
  let weird = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) return false;
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) alnum++;
    else if (c !== 32 && c !== 45 && c !== 95 && c !== 46 && c !== 47 && c !== 40 && c !== 41 && c !== 38 && c !== 43) {
      weird++;
    }
  }
  if (alnum < 2 || weird > 2) return false;
  if (/^(KORF|KORG|OC31|PRG1|PBK1|CBK1|MBK1|SBK1|MSP1|MSP2|SMP1|SMD1|RLP1|RMP1|DIV1|INI1|INI2|PRF1|KST1|RIFF|WAVE|DATA|USER\d*|EMPTY|INIT|NONE)$/i.test(s)) {
    return false;
  }
  return true;
}

export type KorgSetFamily = 'kronos' | 'pa3x' | 'pa4x-5x' | 'pa-mixed' | 'kontakt' | 'generic';

/**
 * Inspects folder/archive paths to detect exact Korg SET or Kontakt library family:
 * - Kronos (.PCG + .KSC + .KMP/.KSF)
 * - Pa3X (SOUND/ + PERFORM/*.PRF + MULTISMP/ + PCM/)
 * - Pa4X / Pa5X / Pa1000 / Pa700 (SOUND/ + KBDSET/*.KST + MULTISMP/ + PCM/)
 * - Kontakt (.NKI / .NKM / .NCW / .NKX)
 */
export function detectKorgSetFamily(entries: LazyArchiveEntry[]): KorgSetFamily {
  const paths = entries.map((e) => e.path.toLowerCase().replace(/\\/g, '/'));
  const hasKsc = paths.some((p) => p.endsWith('.ksc'));
  const hasKbdset = paths.some((p) => p.includes('/kbdset/') || p.endsWith('.kst'));
  const hasPerform = paths.some((p) => p.includes('/perform/') || p.endsWith('.prf'));
  const hasPaSound = paths.some((p) => p.includes('/sound/') && p.endsWith('.pcg'));
  const hasMultismp = paths.some((p) => p.includes('/multismp/') || p.includes('/pcm/'));
  const hasKontakt = paths.some(
    (p) => p.endsWith('.nki') || p.endsWith('.nkm') || p.endsWith('.ncw') || p.endsWith('.nkx')
  );

  if (hasKbdset && hasPerform) return 'pa-mixed';
  if (hasKbdset) return 'pa4x-5x';
  if (hasPerform) return 'pa3x';
  if (hasPaSound || hasMultismp) return 'pa4x-5x';
  if (hasKsc) return 'kronos';
  if (hasKontakt) return 'kontakt';
  return 'generic';
}

export function getSetFamilyLabel(family: KorgSetFamily): string {
  switch (family) {
    case 'kronos':
      return 'Korg Kronos';
    case 'pa3x':
      return 'Korg Pa3X';
    case 'pa4x-5x':
      return 'Korg Pa4X / Pa5X / Pa1000 / Pa700';
    case 'pa-mixed':
      return 'Korg Pa (Pa3X + Pa4X/Pa5X)';
    case 'kontakt':
      return 'Kontakt Library (.NKI)';
    default:
      return 'Korg / Sample Set';
  }
}

/**
 * Extracts Korg Pa `SOUND/*.PCG`, `PERFORM/*.PRF` (Pa3X), or `KBDSET/*.KST` (Pa4X/Pa5X/Pa1000/Pa700)
 * real entry names and linked Sound/Multisample references using real binary chunk walking.
 */
export function parsePaContainerEntries(
  buffer: ArrayBuffer,
  sourceFilePath: string,
  kind: 'program' | 'perform' | 'kbdset'
): KorgPcgProgram[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const len = buffer.byteLength;
  const fileBase =
    sourceFilePath.split(/[\\/]/).pop()?.replace(/\.(pcg|prf|kst)$/i, '') || 'USER';

  const bankPrefix =
    kind === 'perform' ? 'PRF' : kind === 'kbdset' ? 'KST' : 'PA-S';
  const bankLabel = `${bankPrefix}-${fileBase.slice(0, 6).toUpperCase()}`;

  const results: KorgPcgProgram[] = [];
  const seenNames = new Set<string>();

  // Strategy 1: Walk real Korg Pa `KORF` / `OC31` / `PRF1` / `KST1` / `PRG1` chunk headers
  const chunkOffsets: number[] = [];
  for (let i = 0; i + 16 < len; i++) {
    const b0 = bytes[i];
    if (b0 !== 0x4b && b0 !== 0x4f && b0 !== 0x50) continue;
    const tag = readFourCC(view, i);
    if (tag === 'KORF' || tag === 'OC31' || tag === 'PRF1' || tag === 'KST1' || tag === 'PRG1') {
      chunkOffsets.push(i);
    }
  }

  for (let idx = 0; idx < chunkOffsets.length; idx++) {
    const start = chunkOffsets[idx];
    const nextEnd = idx + 1 < chunkOffsets.length ? Math.min(len, chunkOffsets[idx + 1]) : Math.min(len, start + 4096);
    const windowEnd = Math.min(nextEnd, start + 256);

    // Locate the record's primary ASCII name (usually 16..24 byte null-terminated right after header)
    let entryName = '';
    for (let off = start + 8; off < windowEnd - 12; off++) {
      // Names in Korg Pa records typically sit aligned on 2/4 byte boundary and followed by null byte
      if (bytes[off] < 32 || bytes[off] > 126) continue;
      const cand = readAsciiClean(view, off, 20);
      if (isCleanPaName(cand) && off + cand.length < len && bytes[off + cand.length] === 0) {
        entryName = cand;
        break;
      }
    }

    if (!entryName || seenNames.has(entryName.toLowerCase())) continue;
    seenNames.add(entryName.toLowerCase());

    // For PERFORM / KBDSET, also harvest referenced Sound/Multisample tokens inside the same block (up to 4KB)
    const linkedSoundNames: string[] = [];
    const linkedIndices: number[] = [];
    if (kind === 'perform' || kind === 'kbdset') {
      const blockText = new TextDecoder('latin1').decode(bytes.subarray(start, nextEnd));
      const strMatches = blockText.match(/[A-Za-z][A-Za-z0-9 _\-&+]{3,20}/g) || [];
      const localSeen = new Set<string>([entryName.toLowerCase()]);
      for (const sm of strMatches) {
        const clean = sm.trim();
        if (isCleanPaName(clean) && !localSeen.has(clean.toLowerCase())) {
          localSeen.add(clean.toLowerCase());
          linkedSoundNames.push(clean);
          if (linkedSoundNames.length >= 6) break;
        }
      }
    }

    // Check embedded multisample index hints (Pa SOUND records store RAM/User MS indices as u16)
    for (let off = start + 32; off < Math.min(nextEnd - 4, start + 192); off += 2) {
      const val = view.getUint16(off, false);
      if (val >= 1 && val <= 1024) {
        linkedIndices.push(val);
        if (linkedIndices.length >= 4) break;
      }
    }

    results.push({
      id: `pa:${kind}:${sourceFilePath}:${results.length}`,
      kind,
      bankName: bankLabel,
      bankId: 0,
      programIndex: results.length + 1,
      name: entryName,
      sourceFilePath,
      linkedMultisampleNames: [entryName, ...linkedSoundNames],
      linkedMultisampleIndices: linkedIndices,
      linkedTimbres: [],
      linkedSoundNames,
    });
  }

  // Strategy 2: If Korg Pa compressed/packed directory format yielded 0 KORF headers,
  // scan fixed 16-byte/24-byte null-padded readable sound slots cleanly.
  if (results.length === 0) {
    const step = 4;
    for (let off = 0; off + 20 < len; off += step) {
      const b = bytes[off];
      if (b < 0x41 || b > 0x7a) continue;
      // Ensure preceding byte is null/control so we start at beginning of a name slot
      if (off > 0 && bytes[off - 1] >= 32 && bytes[off - 1] <= 126) continue;
      const cand = readAsciiClean(view, off, 20);
      if (
        cand.length >= 4 &&
        isCleanPaName(cand) &&
        off + cand.length < len &&
        bytes[off + cand.length] === 0 &&
        !seenNames.has(cand.toLowerCase())
      ) {
        seenNames.add(cand.toLowerCase());
        results.push({
          id: `pa:${kind}:${sourceFilePath}:${results.length}`,
          kind,
          bankName: bankLabel,
          bankId: 0,
          programIndex: results.length + 1,
          name: cand,
          sourceFilePath,
          linkedMultisampleNames: [cand],
          linkedMultisampleIndices: [],
          linkedTimbres: [],
        });
        off += 16;
        if (results.length >= 256) break;
      }
    }
  }

  return results;
}

/**
 * Parses Korg Pa `MULTISMP/*.KMP` (including multi-multisample `RAM.KMP` containers
 * that pack multiple `MSP1` + `RLP1`/`RMP1` blocks inside a single file!).
 */
export function parsePaMultiKmpBuffer(
  buffer: ArrayBuffer,
  sourceFilePath: string
): KorgKmpMultisample[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const len = buffer.byteLength;
  const list: KorgKmpMultisample[] = [];
  const fileBase = sourceFilePath.split(/[\\/]/).pop()?.replace(/\.kmp$/i, '') || 'PA_MS';

  // Scan every MSP1 / MSP2 header across the entire file so Pa RAM.KMP yields ALL multisamples!
  const mspOffsets: number[] = [];
  for (let i = 0; i + 16 < len; i++) {
    if (bytes[i] !== 0x4d) continue;
    const tag = readFourCC(view, i);
    if (tag === 'MSP1' || tag === 'MSP2') {
      mspOffsets.push(i);
    }
  }

  if (mspOffsets.length <= 1) return []; // Let standard parseKmpBuffer handle single-MSP files

  for (let m = 0; m < mspOffsets.length; m++) {
    const start = mspOffsets[m];
    const end = m + 1 < mspOffsets.length ? mspOffsets[m + 1] : len;
    const sizeBE = view.getUint32(start + 4, false);
    const sizeLE = view.getUint32(start + 4, true);
    const mspSize = sizeBE > 0 && sizeBE <= end - start - 8 ? sizeBE : sizeLE <= end - start - 8 ? sizeLE : 16;
    const msName = readAsciiClean(view, start + 8, Math.min(16, mspSize)) || `${fileBase}_${m + 1}`;
    if (!isCleanPaName(msName) && msName.length < 2) continue;

    const zones: KorgKmpZone[] = [];
    // Find RLP1 / RMP1 inside [start, end)
    for (let ptr = start + 8 + mspSize; ptr + 12 < end; ptr++) {
      if (bytes[ptr] !== 0x52) continue;
      const rTag = readFourCC(view, ptr);
      if (rTag !== 'RLP1' && rTag !== 'RMP1') continue;

      const rSizeBE = view.getUint32(ptr + 4, false);
      const rSizeLE = view.getUint32(ptr + 4, true);
      const rSize = rSizeBE > 0 && rSizeBE <= end - ptr - 8 ? rSizeBE : rSizeLE <= end - ptr - 8 ? rSizeLE : 0;
      if (rSize < 18) continue;

      const entrySize = rSize % 18 === 0 ? 18 : rSize % 24 === 0 ? 24 : 18;
      const count = Math.floor(rSize / entrySize);

      const scoreLayout = (rOff: number, hOff: number): number => {
        let s = 0;
        let prev = -1;
        let nzR = 0;
        let nzH = 0;
        for (let i = 0; i < count; i++) {
          const off = ptr + 8 + i * entrySize;
          if (off + entrySize > len) break;
          const r = view.getUint8(off + rOff) & 0x7f;
          const h = view.getUint8(off + hOff) & 0x7f;
          if (r >= 12 && r <= 108) { s += 2; nzR++; }
          if (h >= 12 && h <= 127) { s += 2; nzH++; }
          if (h > prev && h <= 127) { s += 3; prev = h; }
        }
        return nzR === 0 || nzH === 0 ? -100 : s;
      };
      const useA = scoreLayout(0, 1) >= scoreLayout(2, 3) && scoreLayout(0, 1) > 0;
      const rootOff = useA ? 0 : 2;
      const highOff = useA ? 1 : 3;
      const tuneOff = useA ? 2 : 4;
      const levelOff = useA ? 3 : 5;
      const panOff = useA ? 4 : 6;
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
        const off = ptr + 8 + i * entrySize;
        if (off + entrySize > len) break;
        const rootKey = view.getUint8(off + rootOff) & 0x7f;
        const highKey = view.getUint8(off + highOff) & 0x7f;
        const tuneCents = view.getInt8(off + tuneOff);
        const level = entrySize === 18 ? Math.max(0, Math.min(127, 99 + view.getInt8(off + levelOff))) : (view.getUint8(off + levelOff) & 0x7f) || 100;
        const pan = entrySize >= 20 ? Math.max(-1, Math.min(1, view.getInt8(off + panOff) / 64)) : 0;
        const ksfFilename = readAsciiClean(view, off + fileOff, entrySize - fileOff);
        const lowVel = entrySize === 24 ? view.getUint8(off + 7) & 0x7f : 0;
        const highVel = 127;

        rawZones.push({
          ksfFilename: ksfFilename || `SMPL${String(i).padStart(4, '0')}.KSF`,
          rootKey: rootKey <= 127 ? rootKey : 0,
          highKey: highKey <= 127 ? highKey : 0,
          lowVel,
          highVel,
          tuneCents,
          level,
          pan,
        });
      }

      const hasValid = rawZones.some((z) => z.highKey > 0) && rawZones.some((z) => z.rootKey > 0);
      if (hasValid) {
        rawZones.sort((a, b) => a.highKey - b.highKey || a.lowVel - b.lowVel);
        let prevHigh = -1;
        for (let z = 0; z < rawZones.length; z++) {
          const rz = rawZones[z];
          const lowKey = rz.highKey === prevHigh ? Math.max(0, prevHigh - 12) : Math.min(rz.highKey, prevHigh + 1);
          zones.push({
            name: rz.ksfFilename.replace(/\.ksf$/i, ''),
            ksfFilename: rz.ksfFilename,
            lowKey,
            highKey: rz.highKey,
            rootKey: rz.rootKey > 0 ? rz.rootKey : Math.floor((lowKey + rz.highKey) / 2),
            lowVel: rz.lowVel,
            highVel: rz.highVel,
            tuneCents: rz.tuneCents,
            level: rz.level,
            pan: rz.pan,
          });
          prevHigh = rz.highKey;
        }
      } else {
        // Fallback distribution across C2 (36) to C7 (96) with midpoint rootKey
        const n = rawZones.length;
        const span = 96 - 36 + 1;
        rawZones.forEach((rz, idx) => {
          const lowKey = 36 + Math.floor((idx * span) / n);
          const nextLow = idx === n - 1 ? 97 : 36 + Math.floor(((idx + 1) * span) / n);
          const highKey = Math.max(lowKey, Math.min(127, nextLow - 1));
          zones.push({
            name: rz.ksfFilename.replace(/\.ksf$/i, ''),
            ksfFilename: rz.ksfFilename,
            lowKey,
            highKey,
            rootKey: Math.floor((lowKey + highKey) / 2),
            lowVel: 0,
            highVel: 127,
            tuneCents: rz.tuneCents,
            level: rz.level,
            pan: rz.pan,
          });
        });
      }
      break;
    }

    if (zones.length > 0) {
      list.push({
        id: `pa-kmp:${sourceFilePath}:${m}`,
        name: msName,
        sourceFilePath,
        zones,
      });
    }
  }

  return list;
}
