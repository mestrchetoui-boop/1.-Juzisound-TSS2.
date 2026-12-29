import type {
  Endianness,
  InstrumentSettings,
  KorgKmpMultisample,
  KorgKscEntry,
  KorgParsedSample,
  KorgPcgProgram,
  LazyArchiveEntry,
  LoadedInstrument,
  LoadedSample,
  RawPcmImportOptions,
  SavedInstrument,
  Sf2PresetHeader,
  ZoneMetadata,
} from '../types/sampler';
import {
  ensureValidKeyZones,
  findMatchingSamplePath,
  parseKsfBuffer,
  parsePcmContainer,
} from './korgParser';
import { float32ToAudioBuffer } from './sampleDB';
import { extractSf2Preset, type Sf2LazyIndex } from './sf2Parser';
import { parseWavBuffer } from './wavParser';

export type SampleStreamPersistFn = (
  instrumentId: string,
  sampleId: string,
  smp: KorgParsedSample
) => Promise<number>;

interface SampleHeaderMeta {
  name: string;
  sampleRate: number;
  channels: 1 | 2;
  numFrames: number;
  loopEnabled: boolean;
  loopStart: number;
  loopEnd: number;
  endianness: Endianness;
  rootKey?: number;
}

export const DEFAULT_INSTRUMENT_SETTINGS: InstrumentSettings = {
  attackMs: 10,
  releaseMs: 280,
  reverbMix: 0.26,
  chorusMix: 0.22,
  filterBrightness: 0.78,
  warmEqEnabled: true,
  glideMs: 45,
  playMode: 'mono',
  transpose: 0,
  octaveShift: 0,
  pitchBendRange: 2,
  splitEnabled: false,
  splitPoint: 60,
  lowerInstrumentId: null,
  lowerVolume: 0.78,
  lowerOctave: 0,
  lowerHold: false,
};

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function buildLoadedInstrumentInMemory(
  ctx: AudioContext,
  instrument: SavedInstrument,
  parsedSamples: Map<string, KorgParsedSample>
): LoadedInstrument {
  const samples = new Map<string, LoadedSample>();
  for (const [id, smp] of parsedSamples.entries()) {
    const buffer = float32ToAudioBuffer(ctx, smp.pcmFloat32, smp.channels, smp.sampleRate);
    samples.set(id, {
      id,
      buffer,
      sampleRate: smp.sampleRate,
      channels: smp.channels,
      numFrames: smp.numFrames,
    });
  }
  return { instrument, samples };
}

/**
 * Extracts all referenced `.KSF` / `.WAV` samples for one OR multiple Korg `.KMP` multisamples
 * into a single unified playable instrument, preserving EVERY key zone and sample!
 */
export async function extractMultipleKmpsInstrument(
  kmpsToLoad: Array<{ kmp: KorgKmpMultisample; lowKeyClip?: number; highKeyClip?: number }>,
  entries: LazyArchiveEntry[],
  instrumentName: string,
  programNumber: number,
  options: RawPcmImportOptions,
  onProgress?: (msg: string) => void,
  onStreamSample?: SampleStreamPersistFn
): Promise<{ instrument: SavedInstrument; parsedSamples: Map<string, KorgParsedSample>; missingFiles: string[] }> {
  const instrumentId = uid('kmp');
  const entryMap = new Map<string, LazyArchiveEntry>();
  for (const e of entries) entryMap.set(e.path, e);

  const allMeta = entries.map((e) => ({ path: e.path, name: e.name, ext: e.ext }));
  const parsedSamples = new Map<string, KorgParsedSample>();
  const sampleMetaMap = new Map<string, SampleHeaderMeta>();
  const zones: ZoneMetadata[] = [];
  const missingFiles: string[] = [];
  const pathToSampleId = new Map<string, string>();
  let totalBytes = 0;

  let zoneCounter = 0;
  for (let m = 0; m < kmpsToLoad.length; m++) {
    const { kmp, lowKeyClip, highKeyClip } = kmpsToLoad[m];
    const kmpDir = kmp.sourceFilePath.includes('/')
      ? kmp.sourceFilePath.slice(0, kmp.sourceFilePath.lastIndexOf('/') + 1)
      : '';

    for (let i = 0; i < kmp.zones.length; i++) {
      const kz = kmp.zones[i];
      const finalLow = lowKeyClip !== undefined ? Math.max(kz.lowKey, lowKeyClip) : kz.lowKey;
      const finalHigh = highKeyClip !== undefined ? Math.min(kz.highKey, highKeyClip) : kz.highKey;
      if (finalLow > finalHigh) continue;

      onProgress?.(`استخراج ${kmp.name} (${i + 1}/${kmp.zones.length}): ${kz.ksfFilename}`);

      const matchedPath = findMatchingSamplePath(kz.ksfFilename, allMeta, kmpDir);
      if (!matchedPath) {
        missingFiles.push(kz.ksfFilename);
        continue;
      }

      let sampleId = pathToSampleId.get(matchedPath);
      if (!sampleId) {
        const entry = entryMap.get(matchedPath)!;
        let buf: ArrayBuffer | null = await entry.readBytes();
        let parsed: KorgParsedSample | null;

        try {
          if (entry.ext === '.wav') {
            parsed = parseWavBuffer(buf, entry.name);
          } else if (entry.ext === '.pcm') {
            const list = parsePcmContainer(buf, entry.name, options);
            parsed = list[0];
          } else {
            parsed = parseKsfBuffer(buf, entry.name, options.endianness);
          }
        } finally {
          // Immediately drop raw sliced bytes so GC can reclaim them
          buf = null;
        }

        sampleId = `${instrumentId}:s:${sampleMetaMap.size}`;
        const meta: SampleHeaderMeta = {
          name: parsed.name,
          sampleRate: parsed.sampleRate,
          channels: parsed.channels,
          numFrames: parsed.numFrames,
          loopEnabled: parsed.loopEnabled,
          loopStart: parsed.loopStart,
          loopEnd: parsed.loopEnd,
          endianness: parsed.endianness,
          rootKey: parsed.rootKey,
        };
        sampleMetaMap.set(sampleId, meta);
        pathToSampleId.set(matchedPath, sampleId);

        if (onStreamSample) {
          // Stream directly to IndexedDB and immediately free Float32Array RAM!
          const storedBytes = await onStreamSample(instrumentId, sampleId, parsed);
          totalBytes += storedBytes;
          parsed = null;
        } else {
          parsedSamples.set(sampleId, parsed);
          totalBytes += parsed.numFrames * parsed.channels * 2;
        }
      }

      const smpMeta = sampleMetaMap.get(sampleId)!;
      zones.push({
        id: `${instrumentId}:z:${zoneCounter++}`,
        sampleId,
        name: `${kmp.name}: ${kz.name || smpMeta.name}`,
        lowKey: finalLow,
        highKey: finalHigh,
        rootKey: kz.rootKey,
        lowVel: kz.lowVel ?? 0,
        highVel: kz.highVel ?? 127,
        coarseTune: 0,
        fineTune: kz.tuneCents,
        gainDb: kz.level > 0 ? Math.min(0, 20 * Math.log10(kz.level / 100)) : -18,
        pan: kz.pan,
        sampleRate: smpMeta.sampleRate,
        channels: smpMeta.channels,
        numFrames: smpMeta.numFrames,
        loopEnabled: smpMeta.loopEnabled,
        loopStart: smpMeta.loopStart,
        loopEnd: smpMeta.loopEnd,
        endianness: smpMeta.endianness,
        sourcePath: matchedPath,
      });
    }
  }

  if (zones.length === 0) {
    parsedSamples.clear();
    const missingHint = missingFiles.length > 0 ? ` (${missingFiles.slice(0, 4).join(', ')})` : '';
    throw new Error(`لم يتم العثور على عينات صوتية مرتبطة بـ ${instrumentName}${missingHint}`);
  }

  // Mandatory safety check: NEVER leave zones collapsed at Low=0 / High=0 / Root=0!
  const safeZones = ensureValidKeyZones(zones, 36, 96);

  const instrument: SavedInstrument = {
    id: instrumentId,
    programNumber,
    name: instrumentName,
    sourceType: 'korg-kmp',
    sourceName: kmpsToLoad[0]?.kmp.sourceFilePath.split(/[\\/]/).pop() || instrumentName,
    zones: safeZones,
    settings: { ...DEFAULT_INSTRUMENT_SETTINGS },
    totalBytes,
    createdAt: Date.now(),
  };

  return { instrument, parsedSamples, missingFiles };
}

export async function extractKmpInstrument(
  kmp: KorgKmpMultisample,
  entries: LazyArchiveEntry[],
  programNumber: number,
  options: RawPcmImportOptions,
  onProgress?: (msg: string) => void,
  onStreamSample?: SampleStreamPersistFn
): Promise<{ instrument: SavedInstrument; parsedSamples: Map<string, KorgParsedSample>; missingFiles: string[] }> {
  return extractMultipleKmpsInstrument(
    [{ kmp }],
    entries,
    kmp.name,
    programNumber,
    options,
    onProgress,
    onStreamSample
  );
}

/**
 * Matches a single PCG Program to ALL relevant KMP multisamples using:
 * 1) Exact / partial name match against parsed KMPs
 * 2) `.KSC` index script mapping (Kronos standard!)
 * 3) Direct KMP numeric index match
 * 4) Shared significant token matching (e.g. "Violin", "Qanun", "Ney", "Zorna")
 */
function findMatchingKmpsForProgram(
  prog: KorgPcgProgram,
  kmps: KorgKmpMultisample[],
  kscEntries: KorgKscEntry[]
): KorgKmpMultisample[] {
  const matched = new Map<string, KorgKmpMultisample>();
  const progNameLow = prog.name.toLowerCase().trim();
  const linkedNames = prog.linkedMultisampleNames.map((n) => n.toLowerCase().trim());

  // 1. Exact or contained name match
  for (const k of kmps) {
    const kLow = k.name.toLowerCase().trim();
    const kFileStem = (k.sourceFilePath.split(/[\\/]/).pop() || '').replace(/\.kmp$/i, '').toLowerCase();
    if (
      kLow === progNameLow ||
      kFileStem === progNameLow ||
      linkedNames.includes(kLow) ||
      (progNameLow.length >= 4 && (kLow.includes(progNameLow) || progNameLow.includes(kLow)))
    ) {
      matched.set(k.id, k);
    }
  }

  // 2. Match via `.KSC` multisample index table (Kronos User Bank script!)
  if (kscEntries.length > 0 && prog.linkedMultisampleIndices.length > 0) {
    for (const msIdx of prog.linkedMultisampleIndices) {
      const kscHit = kscEntries.find((e) => e.index === msIdx);
      if (kscHit) {
        const stem = kscHit.filename.replace(/\.kmp$/i, '').toLowerCase();
        const found = kmps.find(
          (k) =>
            k.name.toLowerCase() === stem ||
            (k.sourceFilePath.split(/[\\/]/).pop() || '').replace(/\.kmp$/i, '').toLowerCase() === stem
        );
        if (found) matched.set(found.id, found);
      }
    }
  }

  // 3. Direct numeric index match fallback if KSC not present
  if (matched.size === 0 && prog.linkedMultisampleIndices.length > 0) {
    for (const msIdx of prog.linkedMultisampleIndices) {
      if (msIdx >= 0 && msIdx < kmps.length) {
        matched.set(kmps[msIdx].id, kmps[msIdx]);
      }
    }
  }

  // 4. Token match (handles multi-layer names like "SOLO VIOLIN VIB" -> "VIOLIN_S1", "VIOLIN_S2")
  if (matched.size === 0) {
    const stopWords = new Set(['the', 'and', 'new', 'old', 'mix', 'pad', 'org', 'prg', 'usr', 'set', 'korg', 'hd1', 'exi']);
    const tokens = progNameLow
      .split(/[\s_\-./]+/)
      .filter((t) => t.length >= 3 && !stopWords.has(t));
    if (tokens.length > 0) {
      for (const k of kmps) {
        const kLow = k.name.toLowerCase();
        const kStem = (k.sourceFilePath.split(/[\\/]/).pop() || '').toLowerCase();
        if (tokens.some((t) => kLow.includes(t) || kStem.includes(t))) {
          matched.set(k.id, k);
        }
      }
    }
  }

  return Array.from(matched.values());
}

/**
 * Resolves a Korg Kronos / Pa `.PCG` **Program OR Combination (Combi) / Set List**
 * automatically collecting ALL linked Multisamples & Key Zones under its real name!
 */
export async function extractPcgProgramInstrument(
  prog: KorgPcgProgram,
  allPcgs: KorgPcgProgram[],
  kmps: KorgKmpMultisample[],
  kscEntries: KorgKscEntry[],
  entries: LazyArchiveEntry[],
  programNumber: number,
  options: RawPcmImportOptions,
  onProgress?: (msg: string) => void,
  onStreamSample?: SampleStreamPersistFn
): Promise<{ instrument: SavedInstrument; parsedSamples: Map<string, KorgParsedSample>; missingFiles: string[] }> {
  const kmpQueue: Array<{ kmp: KorgKmpMultisample; lowKeyClip?: number; highKeyClip?: number }> = [];
  const addedKmpIds = new Set<string>();

  if (prog.kind === 'combi' && prog.linkedTimbres.length > 0) {
    // Resolve every active Timbre's real Program -> gather ALL its KMP multisamples!
    for (const timbre of prog.linkedTimbres) {
      const targetProg = allPcgs.find(
        (p) =>
          p.kind === 'program' &&
          p.programIndex - 1 === timbre.programIndex &&
          (p.bankId === timbre.bankId || p.bankId % 7 === timbre.bankId % 7)
      );
      if (targetProg) {
        const progKmps = findMatchingKmpsForProgram(targetProg, kmps, kscEntries);
        for (const k of progKmps) {
          if (!addedKmpIds.has(k.id)) {
            addedKmpIds.add(k.id);
            kmpQueue.push({ kmp: k, lowKeyClip: timbre.lowKey, highKeyClip: timbre.highKey });
          }
        }
      }
    }
  }

  // Also resolve referenced Sounds inside Pa3X PERFORM (.PRF) or Pa4X/Pa5X KBDSET (.KST)
  if ((prog.kind === 'perform' || prog.kind === 'kbdset') && prog.linkedSoundNames && prog.linkedSoundNames.length > 0) {
    for (const sName of prog.linkedSoundNames) {
      const sLow = sName.toLowerCase();
      const targetSound = allPcgs.find(
        (p) => p.kind === 'program' && (p.name.toLowerCase() === sLow || p.name.toLowerCase().includes(sLow))
      );
      if (targetSound) {
        const sKmps = findMatchingKmpsForProgram(targetSound, kmps, kscEntries);
        for (const k of sKmps) {
          if (!addedKmpIds.has(k.id)) {
            addedKmpIds.add(k.id);
            kmpQueue.push({ kmp: k });
          }
        }
      }
      // Also match KMP directly against linked sound name
      for (const k of kmps) {
        if (!addedKmpIds.has(k.id) && k.name.toLowerCase().includes(sLow)) {
          addedKmpIds.add(k.id);
          kmpQueue.push({ kmp: k });
        }
      }
    }
  }

  // Always also match directly against the Program / Combi / SetList / Perform / KBDSET's own real name & indices
  const directKmps = findMatchingKmpsForProgram(prog, kmps, kscEntries);
  for (const k of directKmps) {
    if (!addedKmpIds.has(k.id)) {
      addedKmpIds.add(k.id);
      kmpQueue.push({ kmp: k });
    }
  }

  // Limit runaway fuzzy matches only if > 8 unrelated KMPs happened to match a very generic token
  const finalQueue = kmpQueue.slice(0, 12);

  if (finalQueue.length > 0) {
    const res = await extractMultipleKmpsInstrument(
      finalQueue,
      entries,
      prog.name,
      programNumber,
      options,
      onProgress,
      onStreamSample
    );
    res.instrument.sourceType = 'korg-pcg';
    res.instrument.bank = prog.bankName;
    res.instrument.programIndex = prog.programIndex;
    return res;
  }

  // If no KMP matched, search ALL matching audio sample files (.KSF / .WAV / .PCM) by name tokens
  const progNameLow = prog.name.toLowerCase().trim();
  const tokens = progNameLow.split(/[\s_\-./]+/).filter((t) => t.length >= 3);
  const matchingSamples = entries.filter((e) => {
    if (e.ext !== '.ksf' && e.ext !== '.wav' && e.ext !== '.pcm') return false;
    const stem = e.name.toLowerCase().replace(/\.(ksf|wav|pcm)$/i, '');
    return stem === progNameLow || (tokens.length > 0 && tokens.some((t) => stem.includes(t)));
  });

  if (matchingSamples.length > 0) {
    onProgress?.(`استخراج ${matchingSamples.length} عينة مطابقة لـ ${prog.name}`);
    const res = await extractEntriesAsInstrument(
      matchingSamples.slice(0, 24),
      prog.name,
      programNumber,
      options,
      onProgress,
      onStreamSample
    );

    // Borrow real Low/High/Root Key from any parsed KMP zone referencing the same sample filename!
    const kmpZoneByStem = new Map<string, { lowKey: number; highKey: number; rootKey: number }>();
    for (const kmp of kmps) {
      for (const kz of kmp.zones) {
        if (kz.highKey > 0 && kz.rootKey > 0) {
          const stem = kz.ksfFilename.toLowerCase().replace(/\.(ksf|wav|pcm)$/i, '');
          kmpZoneByStem.set(stem, { lowKey: kz.lowKey, highKey: kz.highKey, rootKey: kz.rootKey });
        }
      }
    }

    const enrichedZones = res.instrument.zones.map((z) => {
      const stem = (z.sourcePath?.split(/[\\/]/).pop() || z.name)
        .toLowerCase()
        .replace(/\.(ksf|wav|pcm)$/i, '');
      const hit = kmpZoneByStem.get(stem);
      return hit ? { ...z, lowKey: hit.lowKey, highKey: hit.highKey, rootKey: hit.rootKey } : z;
    });

    res.instrument.zones = ensureValidKeyZones(enrichedZones, 36, 96);
    res.instrument.sourceType = 'korg-pcg';
    res.instrument.bank = prog.bankName;
    res.instrument.programIndex = prog.programIndex;
    return { ...res, missingFiles: [] };
  }

  // If this PCG set has KMPs loaded but none matched by name/index, fall back cleanly with clear instructions
  throw new Error(
    `تمت قراءة «${prog.name}» من ملف PCG، لكن لم يُعثر على ملفات KMP/KSF مطابقة له داخل نفس السيت. تأكد من فتح مجلد السيت الكامل الذي يضم KSC/KMP/KSF أو اختر المالتي سامبل مباشرة من تبويب KMP.`
  );
}

/**
 * Extracts a single SoundFont 2 preset lazily by slicing ONLY its referenced PCM byte ranges.
 */
export async function extractSf2Instrument(
  sf2Index: Sf2LazyIndex,
  preset: Sf2PresetHeader,
  programNumber: number,
  onProgress?: (msg: string) => void
): Promise<{ instrument: SavedInstrument; parsedSamples: Map<string, KorgParsedSample> }> {
  const instrumentId = uid('sf2');
  onProgress?.(`استخراج عينات الصوت ${preset.name} من ملف SF2...`);
  const { zones, parsedSamples } = await extractSf2Preset(sf2Index, preset, instrumentId);
  if (zones.length === 0 || parsedSamples.size === 0) {
    throw new Error(`لا توجد عينات PCM صالحة داخل الصوت: ${preset.name}`);
  }

  let totalBytes = 0;
  for (const s of parsedSamples.values()) {
    totalBytes += s.numFrames * s.channels * 2;
  }

  const instrument: SavedInstrument = {
    id: instrumentId,
    programNumber,
    name: preset.name,
    sourceType: 'sf2',
    sourceName: sf2Index.file.name,
    bank: `B${String(preset.bank).padStart(3, '0')}`,
    programIndex: preset.program + 1,
    zones,
    settings: { ...DEFAULT_INSTRUMENT_SETTINGS },
    totalBytes,
    createdAt: Date.now(),
  };

  return { instrument, parsedSamples };
}

/**
 * Imports one or more standalone `.WAV`, `.KSF`, or `.PCM` entries into a single playable instrument.
 */
export async function extractEntriesAsInstrument(
  entries: LazyArchiveEntry[],
  instrumentName: string,
  programNumber: number,
  options: RawPcmImportOptions,
  onProgress?: (msg: string) => void,
  onStreamSample?: SampleStreamPersistFn
): Promise<{ instrument: SavedInstrument; parsedSamples: Map<string, KorgParsedSample> }> {
  const instrumentId = uid('inst');
  const parsedSamples = new Map<string, KorgParsedSample>();
  const collected: Array<{ sampleId: string; meta: SampleHeaderMeta; sourcePath: string }> = [];
  let totalBytes = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(`فك تشفير ${i + 1} من ${entries.length}: ${entry.name}`);
    let buf: ArrayBuffer | null = await entry.readBytes();

    const handleParsed = async (smp: KorgParsedSample) => {
      const id = `${instrumentId}:s:${collected.length}`;
      const meta: SampleHeaderMeta = {
        name: smp.name,
        sampleRate: smp.sampleRate,
        channels: smp.channels,
        numFrames: smp.numFrames,
        loopEnabled: smp.loopEnabled,
        loopStart: smp.loopStart,
        loopEnd: smp.loopEnd,
        endianness: smp.endianness as Endianness,
        rootKey: smp.rootKey,
      };
      if (onStreamSample) {
        totalBytes += await onStreamSample(instrumentId, id, smp);
      } else {
        parsedSamples.set(id, smp);
        totalBytes += smp.numFrames * smp.channels * 2;
      }
      collected.push({ sampleId: id, meta, sourcePath: entry.path });
    };

    try {
      if (entry.ext === '.wav') {
        let smp: KorgParsedSample | null = parseWavBuffer(buf, entry.name);
        await handleParsed(smp);
        smp = null;
      } else if (entry.ext === '.ksf') {
        let smp: KorgParsedSample | null = parseKsfBuffer(buf, entry.name, options.endianness);
        await handleParsed(smp);
        smp = null;
      } else if (entry.ext === '.pcm') {
        let list: KorgParsedSample[] | null = parsePcmContainer(buf, entry.name, options);
        for (let j = 0; j < list.length; j++) {
          await handleParsed(list[j]);
        }
        list = null;
      }
    } finally {
      buf = null;
    }
  }

  if (collected.length === 0) {
    parsedSamples.clear();
    throw new Error('لم يتم استخراج أي عينات صوتية صالحة من الملفات المحددة.');
  }

  const zones: ZoneMetadata[] = [];

  if (collected.length === 1) {
    const { sampleId, meta: smp, sourcePath } = collected[0];
    zones.push({
      id: `${instrumentId}:z:0`,
      sampleId,
      name: smp.name,
      lowKey: 0,
      highKey: 127,
      rootKey: smp.rootKey ?? options.rootKey,
      lowVel: 0,
      highVel: 127,
      coarseTune: 0,
      fineTune: 0,
      gainDb: 0,
      pan: 0,
      sampleRate: smp.sampleRate,
      channels: smp.channels,
      numFrames: smp.numFrames,
      loopEnabled: smp.loopEnabled || options.autoLoop,
      loopStart: smp.loopEnabled
        ? smp.loopStart
        : options.autoLoop
          ? Math.floor(smp.numFrames * 0.25)
          : 0,
      loopEnd: smp.loopEnabled
        ? smp.loopEnd
        : options.autoLoop
          ? Math.floor(smp.numFrames * 0.92)
          : Math.max(1, smp.numFrames - 1),
      endianness: smp.endianness,
      sourcePath,
    });
  } else {
    const allHaveRoot = collected.every((c) => typeof c.meta.rootKey === 'number');
    if (allHaveRoot) {
      collected.sort((a, b) => (a.meta.rootKey ?? 60) - (b.meta.rootKey ?? 60));
    }

    collected.forEach((item, idx) => {
      const { sampleId, meta: smp, sourcePath } = item;
      let lowKey = 0;
      let highKey = 127;
      let rootKey = smp.rootKey ?? options.rootKey;

      if (allHaveRoot) {
        const prevRoot = idx > 0 ? collected[idx - 1].meta.rootKey ?? 0 : 0;
        const nextRoot = idx < collected.length - 1 ? collected[idx + 1].meta.rootKey ?? 127 : 127;
        lowKey = idx === 0 ? 0 : Math.floor((prevRoot + rootKey) / 2) + 1;
        highKey = idx === collected.length - 1 ? 127 : Math.floor((rootKey + nextRoot) / 2);
      } else {
        // Distribute evenly across C2 (36) to C7 (96) with midpoint rootKey (never 0!)
        const rangeStart = 36;
        const rangeEnd = 96;
        const totalSpan = rangeEnd - rangeStart + 1;
        lowKey = rangeStart + Math.floor((idx * totalSpan) / collected.length);
        const nextLow =
          idx === collected.length - 1
            ? rangeEnd + 1
            : rangeStart + Math.floor(((idx + 1) * totalSpan) / collected.length);
        highKey = Math.max(lowKey, Math.min(127, nextLow - 1));
        rootKey = Math.floor((lowKey + highKey) / 2);
      }

      zones.push({
        id: `${instrumentId}:z:${idx}`,
        sampleId,
        name: smp.name,
        lowKey,
        highKey,
        rootKey,
        lowVel: 0,
        highVel: 127,
        coarseTune: 0,
        fineTune: 0,
        gainDb: 0,
        pan: 0,
        sampleRate: smp.sampleRate,
        channels: smp.channels,
        numFrames: smp.numFrames,
        loopEnabled: smp.loopEnabled || options.autoLoop,
        loopStart: smp.loopEnabled ? smp.loopStart : Math.floor(smp.numFrames * 0.25),
        loopEnd: smp.loopEnabled ? smp.loopEnd : Math.max(1, Math.floor(smp.numFrames * 0.92)),
        endianness: smp.endianness,
        sourcePath,
      });
    });
  }

  const firstExt = entries[0]?.ext;
  const sourceType =
    firstExt === '.wav' ? 'wav' : firstExt === '.pcm' ? 'korg-pcm' : 'korg-ksf';

  const safeZones = ensureValidKeyZones(zones, 36, 96);

  const instrument: SavedInstrument = {
    id: instrumentId,
    programNumber,
    name: instrumentName || collected[0].meta.name,
    sourceType,
    sourceName: entries.length === 1 ? entries[0].name : `${entries.length} ملفات صوتية`,
    zones: safeZones,
    settings: { ...DEFAULT_INSTRUMENT_SETTINGS },
    totalBytes,
    createdAt: Date.now(),
  };

  return { instrument, parsedSamples };
}
