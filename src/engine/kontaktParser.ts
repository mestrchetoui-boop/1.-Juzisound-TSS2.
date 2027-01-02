import { gunzipSync, inflateSync } from 'fflate';
import type { LazyArchiveEntry } from '../types/sampler';

export interface KontaktNkiZone {
  name: string;
  sampleFilename: string;
  lowKey: number; // 0..127
  highKey: number; // 0..127
  rootKey: number; // 0..127
  lowVel: number; // 0..127
  highVel: number; // 0..127
  loopEnabled: boolean;
  loopStart: number; // frames
  loopEnd: number; // frames
}

export interface KontaktNkiPatch {
  id: string;
  name: string;
  sourceFilePath: string;
  format: 'xml' | 'zlib-xml' | 'binary' | 'encrypted';
  zones: KontaktNkiZone[];
  referencedSamples: string[];
  hasProtectedSamples: boolean;
  protectedFormats: string[];
  matchedWavCount?: number;
}

export interface KontaktProtectionSummary {
  hasProtected: boolean;
  ncwCount: number;
  nkxCount: number;
  encryptedNkiCount: number;
  playableWavCount: number;
}

const NOTE_TO_SEMITONE: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

const MAX_SCAN_BYTES = 4 * 1024 * 1024;
const MAX_DECOMPRESSED_BYTES = 10 * 1024 * 1024;

function clampMidi(val: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(127, Math.round(val)));
}

function getBaseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function getDirPath(path: string): string {
  const norm = path.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx + 1) : '';
}

function stripExt(name: string): string {
  const base = getBaseName(name);
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(0, dot) : base;
}

/**
 * Extracts a musical MIDI note number (0..127) from a sample filename.
 * Handles scientific pitch notation (e.g. `Oud_C#3.wav`, `Violin-Bb4.wav`, `Ney_Gs2.wav`, `D4.wav`)
 * and explicit MIDI note tokens (e.g. `note_060.wav`, `key64.wav`).
 */
export function parseNoteFromFilename(filename: string): number | undefined {
  const stem = stripExt(filename);

  // 1) Scientific pitch notation with clear separators (prefer LAST match: e.g. "Piano_C3_v100" or "Oud_F#4")
  const noteRegex = /(?:^|[\s_\-.\[\]()/\\])([A-Ga-g])(#|b|s|♯|♭)?(-1|[0-8])(?=$|[\s_\-.\[\]()/\\])/g;
  let lastMidi: number | undefined;
  let match: RegExpExecArray | null;
  while ((match = noteRegex.exec(stem)) !== null) {
    const letter = match[1].toLowerCase();
    const acc = match[2] || '';
    const octave = parseInt(match[3], 10);
    // Avoid misreading common non-note tokens like "v3" (handled by letter range) or "As1" inside generic ids
    if ((acc === 's' || acc === 'S') && !['c', 'd', 'f', 'g', 'a'].includes(letter)) {
      continue;
    }
    let semitone = NOTE_TO_SEMITONE[letter];
    if (acc === '#' || acc === 's' || acc === '♯') semitone += 1;
    else if (acc === 'b' || acc === '♭') semitone -= 1;

    const midi = (octave + 1) * 12 + semitone;
    if (midi >= 12 && midi <= 108) {
      lastMidi = midi;
    }
  }
  if (lastMidi !== undefined) return lastMidi;

  // 2) Explicit MIDI note keyword (`midi60`, `note_064`, `key-57`)
  const kwMatch = stem.match(/(?:^|[\s_\-.])(?:midi|note|key|nn)[_\-\s]?(\d{2,3})(?=$|[\s_\-.])/i);
  if (kwMatch) {
    const num = parseInt(kwMatch[1], 10);
    if (num >= 21 && num <= 108) return num;
  }

  return undefined;
}

/**
 * Natural alphanumeric comparator so `Sample_2.wav` comes before `Sample_10.wav`.
 */
export function compareSampleNamesNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function decodeAsciiStrings(bytes: Uint8Array): string[] {
  const limit = Math.min(bytes.byteLength, MAX_SCAN_BYTES);
  const found: string[] = [];
  let start = -1;
  for (let i = 0; i < limit; i++) {
    const c = bytes[i];
    const printable = c >= 32 && c <= 126;
    if (printable) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      const len = i - start;
      if (len >= 5 && len <= 260) {
        let s = '';
        for (let j = start; j < i; j++) s += String.fromCharCode(bytes[j]);
        found.push(s);
      }
      start = -1;
    }
  }
  return found;
}

function decodeUtf16LeStrings(bytes: Uint8Array): string[] {
  const limit = Math.min(bytes.byteLength, MAX_SCAN_BYTES);
  const found: string[] = [];
  let current = '';
  for (let i = 0; i + 1 < limit; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    if (hi === 0 && lo >= 32 && lo <= 126) {
      current += String.fromCharCode(lo);
    } else {
      if (current.length >= 5 && current.length <= 260) {
        found.push(current);
      }
      current = '';
    }
  }
  if (current.length >= 5 && current.length <= 260) {
    found.push(current);
  }
  return found;
}

function extractXmlTextFromNki(buffer: ArrayBuffer): { xmlText: string | null; format: KontaktNkiPatch['format'] } {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 8) return { xmlText: null, format: 'binary' };

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const headAscii = String.fromCharCode(
    bytes[0],
    bytes[1],
    bytes[2],
    bytes[3],
    bytes[4],
    bytes[5]
  );

  // 1) Plain XML Kontakt instrument
  if (headAscii.startsWith('<?xml') || headAscii.startsWith('<K') || headAscii.startsWith('<Progr')) {
    return { xmlText: decoder.decode(bytes.subarray(0, MAX_DECOMPRESSED_BYTES)), format: 'xml' };
  }

  // 2) Gzip-compressed XML payload
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      const out = gunzipSync(bytes);
      const text = decoder.decode(out.subarray(0, MAX_DECOMPRESSED_BYTES));
      if (text.includes('<') && (text.includes('Zone') || text.includes('Sample') || text.includes('Program'))) {
        return { xmlText: text, format: 'zlib-xml' };
      }
    } catch {
      // fall through
    }
  }

  // 3) Zlib-compressed XML chunks inside Kontakt 2/3/4 binary containers
  const scanLimit = Math.min(bytes.byteLength - 8, MAX_SCAN_BYTES);
  let attempts = 0;
  for (let i = 0; i < scanLimit && attempts < 14; i++) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    if (b0 === 0x78 && (b1 === 0x9c || b1 === 0xda || b1 === 0x01)) {
      attempts++;
      try {
        const inflated = inflateSync(bytes.subarray(i, Math.min(bytes.byteLength, i + MAX_SCAN_BYTES)));
        if (inflated.byteLength >= 32) {
          const text = decoder.decode(inflated.subarray(0, MAX_DECOMPRESSED_BYTES));
          if (
            text.includes('<?xml') ||
            text.includes('<K4_Instrument') ||
            text.includes('<K2_Instrument') ||
            text.includes('<Program') ||
            (text.includes('<Zone') && text.includes('rootKey')) ||
            (text.includes('.wav') && text.includes('<'))
          ) {
            return { xmlText: text, format: 'zlib-xml' };
          }
        }
      } catch {
        // false-positive 0x78 0x9c byte sequence, continue scanning
      }
    }
  }

  return { xmlText: null, format: 'binary' };
}

function readXmlAttrOrTag(block: string, names: string[]): string | undefined {
  for (const name of names) {
    const attrRe = new RegExp(`\\b${name}\\s*=\\s*"([^"]+)"`, 'i');
    const a = block.match(attrRe);
    if (a && a[1]) return a[1].trim();

    const tagRe = new RegExp(`<${name}[^>]*>([^<]+)</${name}>`, 'i');
    const t = block.match(tagRe);
    if (t && t[1]) return t[1].trim();

    const valRe = new RegExp(`<Value\\s+name\\s*=\\s*"${name}"\\s+value\\s*=\\s*"([^"]+)"`, 'i');
    const v = block.match(valRe);
    if (v && v[1]) return v[1].trim();
  }
  return undefined;
}

function extractSampleRefsFromText(text: string): string[] {
  const refs = new Set<string>();
  const re = /[^\s"'<>|*?;\r\n\0]{1,180}\.(?:wav|ncw|nkx|aif|aiff)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0].replace(/^file:\/\//i, '').trim();
    const base = getBaseName(raw);
    if (base.length >= 5 && !base.startsWith('.')) {
      refs.add(base);
    }
  }
  return Array.from(refs);
}

/**
 * Parses a Kontakt `.nki` patch file to extract real patch name, keyzones, root keys,
 * loop points, referenced `.wav`/`.ncw`/`.nkx` sample filenames, and protection flags.
 */
export function parseNkiBuffer(buffer: ArrayBuffer, sourceFilePath: string): KontaktNkiPatch {
  const stem = stripExt(sourceFilePath);
  const { xmlText, format: detectedFormat } = extractXmlTextFromNki(buffer);
  const bytes = new Uint8Array(buffer);

  const zones: KontaktNkiZone[] = [];
  const referencedSet = new Set<string>();
  let patchName = stem;
  let format: KontaktNkiPatch['format'] = detectedFormat;

  if (xmlText) {
    // 1) Patch name from XML instrument header
    const xmlInstMatch = xmlText.match(
      /<(?:K4_Instrument|K2_Instrument|K1_Instrument|Program|Instrument)\b[^>]*\bname\s*=\s*"([^"]+)"/i
    );
    if (xmlInstMatch && xmlInstMatch[1]) {
      const candidate = xmlInstMatch[1].trim();
      if (candidate.length >= 2 && !/^(init|default|new\s+instrument)$/i.test(candidate)) {
        patchName = candidate;
      }
    }

    // 2) Extract XML Zone blocks
    const zoneRe = /<Zone\b[^>]*>[\s\S]*?<\/Zone>|<Zone\b[^>]*\/>/gi;
    let zm: RegExpExecArray | null;
    while ((zm = zoneRe.exec(xmlText)) !== null && zones.length < 512) {
      const block = zm[0];
      const fileAttr = readXmlAttrOrTag(block, ['file', 'filename', 'sample', 'SampleFile', 'path', 'fileName']);
      const matchedFile = fileAttr ? getBaseName(fileAttr) : extractSampleRefsFromText(block)[0];
      if (matchedFile) referencedSet.add(matchedFile);

      const rootRaw = readXmlAttrOrTag(block, ['rootKey', 'root_key', 'rootNote', 'unityNote']);
      const lowKeyRaw = readXmlAttrOrTag(block, ['lowKey', 'loKey', 'low_key', 'keyLow']);
      const highKeyRaw = readXmlAttrOrTag(block, ['highKey', 'hiKey', 'high_key', 'keyHigh']);
      const lowVelRaw = readXmlAttrOrTag(block, ['lowVel', 'loVel', 'low_vel']);
      const highVelRaw = readXmlAttrOrTag(block, ['highVel', 'hiVel', 'high_vel']);
      const loopStartRaw = readXmlAttrOrTag(block, ['loopStart', 'loop_start']);
      const loopEndRaw = readXmlAttrOrTag(block, ['loopEnd', 'loop_end']);
      const loopModeRaw = readXmlAttrOrTag(block, ['loopMode', 'loop_mode', 'loopEnabled']);

      if (!matchedFile && !rootRaw && !lowKeyRaw) continue;

      const parsedNote = matchedFile ? parseNoteFromFilename(matchedFile) : undefined;
      const rootKey = clampMidi(rootRaw !== undefined ? Number(rootRaw) : parsedNote ?? 60, 60);
      const lowKey = clampMidi(lowKeyRaw !== undefined ? Number(lowKeyRaw) : 0, 0);
      const highKey = clampMidi(highKeyRaw !== undefined ? Number(highKeyRaw) : 127, 127);
      const loopStart = Math.max(0, Number(loopStartRaw) || 0);
      const loopEnd = Math.max(0, Number(loopEndRaw) || 0);
      const loopEnabled = loopModeRaw
        ? !/^(off|0|false|none)$/i.test(loopModeRaw) && loopEnd > loopStart
        : loopEnd > loopStart;

      zones.push({
        name: matchedFile ? stripExt(matchedFile) : `Zone ${zones.length + 1}`,
        sampleFilename: matchedFile || '',
        lowKey: Math.min(lowKey, highKey),
        highKey: Math.max(lowKey, highKey),
        rootKey,
        lowVel: clampMidi(lowVelRaw !== undefined ? Number(lowVelRaw) : 0, 0),
        highVel: clampMidi(highVelRaw !== undefined ? Number(highVelRaw) : 127, 127),
        loopEnabled,
        loopStart,
        loopEnd,
      });
    }

    // 3) Collect all sample filenames mentioned anywhere in XML
    for (const ref of extractSampleRefsFromText(xmlText)) {
      referencedSet.add(ref);
    }
  }

  // 4) Always also scan binary ASCII + UTF-16LE strings for sample refs (modern binary .nki files)
  const asciiStrings = decodeAsciiStrings(bytes);
  const utf16Strings = decodeUtf16LeStrings(bytes);
  for (const s of [...asciiStrings, ...utf16Strings]) {
    if (/\.(wav|ncw|nkx|aif|aiff)/i.test(s)) {
      for (const ref of extractSampleRefsFromText(s)) {
        referencedSet.add(ref);
      }
    }
  }

  const referencedSamples = Array.from(referencedSet);
  const protectedFormatsSet = new Set<string>();
  for (const ref of referencedSamples) {
    const low = ref.toLowerCase();
    if (low.endsWith('.ncw')) protectedFormatsSet.add('.ncw');
    if (low.endsWith('.nkx')) protectedFormatsSet.add('.nkx');
  }

  // Check Kontakt monolith / encrypted binary magic markers if no playable wav refs found
  const hasWavRefs = referencedSamples.some((r) => r.toLowerCase().endsWith('.wav'));
  const headText = asciiStrings.slice(0, 6).join(' ');
  const looksEncryptedMonolith =
    !xmlText &&
    !hasWavRefs &&
    (protectedFormatsSet.size > 0 || /NKS|NKX|NI FC|hsin|KONTAKT/i.test(headText));

  if (looksEncryptedMonolith && protectedFormatsSet.size === 0) {
    format = 'encrypted';
  }

  return {
    id: `nki:${sourceFilePath}`,
    name: patchName,
    sourceFilePath,
    format,
    zones,
    referencedSamples,
    hasProtectedSamples: protectedFormatsSet.size > 0 || format === 'encrypted',
    protectedFormats: Array.from(protectedFormatsSet),
  };
}

/**
 * Finds all playable `.wav` entries across ALL subfolders matching a `.nki` patch.
 * Priority:
 * 1) Exact basename/stem matches referenced inside the `.nki`
 * 2) `.wav` files in the same folder or a `Samples/` subfolder sharing patch location/tokens
 * 3) If no specific match exists and the patch isn't strictly empty, fall back to `.wav` files
 *    in the archive whose folder/name correlates with the patch (or all `.wav`s if it's a single-patch pack).
 */
export function findMatchingWavEntriesForNki(
  patch: KontaktNkiPatch,
  allEntries: LazyArchiveEntry[],
  totalNkiCount: number
): LazyArchiveEntry[] {
  const wavEntries = allEntries.filter((e) => e.ext === '.wav');
  if (wavEntries.length === 0) return [];

  // 1) Exact / stem match against referenced sample names inside .nki
  if (patch.referencedSamples.length > 0) {
    const refNames = new Set(patch.referencedSamples.map((r) => r.toLowerCase()));
    const refStems = new Set(patch.referencedSamples.map((r) => stripExt(r).toLowerCase()));
    const exact = wavEntries.filter(
      (w) => refNames.has(w.name.toLowerCase()) || refStems.has(stripExt(w.name).toLowerCase())
    );
    if (exact.length > 0) return exact;
  }

  const patchDir = getDirPath(patch.sourceFilePath).toLowerCase();
  const patchStem = stripExt(patch.sourceFilePath).toLowerCase();
  const stopWords = new Set(['the', 'and', 'new', 'old', 'nki', 'wav', 'sample', 'samples', 'patch', 'kontakt']);
  const tokens = patchStem
    .split(/[\s_\-./()[\]]+/)
    .filter((tok) => tok.length >= 3 && !stopWords.has(tok));

  // 2) Same subfolder or sibling Samples/ folder
  const parentDir = patchDir.replace(/[^/]+\/$/, '');
  const sameScopeWavs = wavEntries.filter((w) => {
    const wNorm = w.path.replace(/\\/g, '/').toLowerCase();
    return (
      (patchDir && wNorm.startsWith(patchDir)) ||
      (parentDir && wNorm.startsWith(parentDir) && wNorm.includes('/samples/'))
    );
  });

  if (sameScopeWavs.length > 0) {
    // Narrow by patch name tokens when multiple patches share a Samples/ folder
    if (tokens.length > 0 && totalNkiCount > 1) {
      const tokenMatched = sameScopeWavs.filter((w) => {
        const wLow = w.path.toLowerCase();
        return tokens.some((tok) => wLow.includes(tok));
      });
      if (tokenMatched.length > 0) return tokenMatched;
    }
    return sameScopeWavs;
  }

  // 3) Global token match across all subfolders
  if (tokens.length > 0) {
    const tokenGlobal = wavEntries.filter((w) => {
      const wLow = w.path.toLowerCase();
      return tokens.some((tok) => wLow.includes(tok));
    });
    if (tokenGlobal.length > 0) return tokenGlobal;
  }

  // 4) Single-patch Kontakt pack fallback: use all available .wav files inside the archive/folder
  if (totalNkiCount <= 1) {
    return wavEntries;
  }

  return [];
}

/**
 * Inspects indexed entries + parsed `.nki` patches to detect protected `.ncw`/`.nkx` content.
 * Used strictly to display a clear warning banner ONLY when protected files exist.
 */
export function detectKontaktProtection(
  entries: LazyArchiveEntry[],
  nkiPatches: KontaktNkiPatch[]
): KontaktProtectionSummary {
  const ncwCount = entries.filter((e) => e.ext === '.ncw').length;
  const nkxCount = entries.filter((e) => e.ext === '.nkx').length;
  const playableWavCount = entries.filter((e) => e.ext === '.wav').length;
  const encryptedNkiCount = nkiPatches.filter((p) => p.hasProtectedSamples).length;
  return {
    hasProtected: ncwCount > 0 || nkxCount > 0 || encryptedNkiCount > 0,
    ncwCount,
    nkxCount,
    encryptedNkiCount,
    playableWavCount,
  };
}
