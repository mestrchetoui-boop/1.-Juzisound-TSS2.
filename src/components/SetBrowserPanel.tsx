import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  FolderOpen,
  HardDriveDownload,
  Layers,
  Loader2,
  Play,
  Search,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  KorgKmpMultisample,
  KorgKscEntry,
  KorgPcgProgram,
  LazyArchiveEntry,
  RawPcmImportOptions,
  Sf2PresetHeader,
} from '../types/sampler';
import { indexFileListLazily, indexZipLazily } from '../engine/lazyZip';
import {
  isNativeAndroidPlatform,
  pickNativeDirectoryEntries,
  pickNativeMultiFiles,
} from '../engine/nativeFileImport';
import {
  detectKorgSetFamily,
  parsePaContainerEntries,
  parsePaMultiKmpBuffer,
  type KorgSetFamily,
} from '../engine/korgPaParser';
import { parseKmpBuffer, parseKscBuffer, parsePcgBuffer } from '../engine/korgParser';
import { formatBytes, NOTE_NAMES_LATIN } from '../engine/maqamat';
import { indexSf2Lazily, type Sf2LazyIndex } from '../engine/sf2Parser';
import {
  detectKontaktProtection,
  findMatchingWavEntriesForNki,
  parseNkiBuffer,
  type KontaktNkiPatch,
  type KontaktProtectionSummary,
} from '../engine/kontaktParser';
import {
  indexInstrumentLazily,
  type InstrumentLazyIndex,
  type InstrumentPresetItem,
} from '../engine/instrumentParser';
import { useI18n } from '../i18n/translations';

interface SetBrowserPanelProps {
  rawOptions: RawPcmImportOptions;
  onChangeRawOptions: (next: RawPcmImportOptions) => void;
  auditioningId: string | null;
  onStopAudition: () => void;
  onAuditionPcg: (prog: KorgPcgProgram, allPcgs: KorgPcgProgram[], kmps: KorgKmpMultisample[], kscs: KorgKscEntry[], entries: LazyArchiveEntry[]) => Promise<void>;
  onLoadLivePcg: (prog: KorgPcgProgram, allPcgs: KorgPcgProgram[], kmps: KorgKmpMultisample[], kscs: KorgKscEntry[], entries: LazyArchiveEntry[]) => Promise<void>;
  onSavePcg: (prog: KorgPcgProgram, allPcgs: KorgPcgProgram[], kmps: KorgKmpMultisample[], kscs: KorgKscEntry[], entries: LazyArchiveEntry[]) => Promise<void>;
  onAuditionKmp: (kmp: KorgKmpMultisample, entries: LazyArchiveEntry[]) => Promise<void>;
  onLoadLiveKmp: (kmp: KorgKmpMultisample, entries: LazyArchiveEntry[]) => Promise<void>;
  onSaveKmp: (kmp: KorgKmpMultisample, entries: LazyArchiveEntry[]) => Promise<void>;
  onAuditionSf2: (sf2: Sf2LazyIndex, preset: Sf2PresetHeader) => Promise<void>;
  onLoadLiveSf2: (sf2: Sf2LazyIndex, preset: Sf2PresetHeader) => Promise<void>;
  onSaveSf2: (sf2: Sf2LazyIndex, preset: Sf2PresetHeader) => Promise<void>;
  onAuditionInstrumentFile?: (instIndex: InstrumentLazyIndex, preset: InstrumentPresetItem) => Promise<void>;
  onLoadLiveInstrumentFile?: (instIndex: InstrumentLazyIndex, preset: InstrumentPresetItem) => Promise<void>;
  onSaveInstrumentFile?: (instIndex: InstrumentLazyIndex, preset: InstrumentPresetItem) => Promise<void>;
  onAuditionNki?: (patch: KontaktNkiPatch, entries: LazyArchiveEntry[], totalNkiCount: number) => Promise<void>;
  onLoadLiveNki?: (patch: KontaktNkiPatch, entries: LazyArchiveEntry[], totalNkiCount: number) => Promise<void>;
  onSaveNki?: (patch: KontaktNkiPatch, entries: LazyArchiveEntry[], totalNkiCount: number) => Promise<void>;
  onAuditionSamples: (entries: LazyArchiveEntry[], name: string, auditionKey: string) => Promise<void>;
  onLoadLiveSamples: (entries: LazyArchiveEntry[], name: string) => Promise<void>;
  onSaveSamples: (entries: LazyArchiveEntry[], name: string) => Promise<void>;
  busyMessage: string | null;
  pendingFiles?: { id: number; files: File[] } | null;
}

type BrowserTab = 'programs' | 'combis' | 'perform' | 'kbdset' | 'setlists' | 'kmp' | 'nki' | 'sf2' | 'instrument' | 'samples';

export const SetBrowserPanel: React.FC<SetBrowserPanelProps> = ({
  rawOptions,
  onChangeRawOptions,
  auditioningId,
  onStopAudition,
  onAuditionPcg,
  onLoadLivePcg,
  onSavePcg,
  onAuditionKmp,
  onLoadLiveKmp,
  onSaveKmp,
  onAuditionSf2,
  onLoadLiveSf2,
  onSaveSf2,
  onAuditionInstrumentFile,
  onLoadLiveInstrumentFile,
  onSaveInstrumentFile,
  onAuditionNki,
  onLoadLiveNki,
  onSaveNki,
  onAuditionSamples,
  onLoadLiveSamples,
  onSaveSamples,
  busyMessage,
  pendingFiles = null,
}) => {
  const { t, isRtl } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const lastPendingIdRef = useRef<number | null>(null);

  useEffect(() => {
    const isIos =
      typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    const fileEl = fileInputRef.current;
    if (fileEl) {
      fileEl.setAttribute('multiple', '');
      // On iOS Safari/WKWebView, removing `accept` guarantees custom extensions
      // (.Instrument, .sf2, .kmp, .pcg, .ksc, .zip) are NEVER greyed out in Files app!
      if (isIos) {
        fileEl.removeAttribute('accept');
      } else {
        fileEl.setAttribute('accept', '*/*');
      }
    }
    const folderEl = folderInputRef.current;
    if (folderEl) {
      folderEl.setAttribute('multiple', '');
      folderEl.setAttribute('webkitdirectory', '');
      folderEl.setAttribute('directory', '');
      if (isIos) {
        folderEl.removeAttribute('accept');
      } else {
        folderEl.setAttribute('accept', '*/*');
      }
    }
  }, []);

  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [sourceSize, setSourceSize] = useState<number>(0);
  const [entries, setEntries] = useState<LazyArchiveEntry[]>([]);
  const [allPcgItems, setAllPcgItems] = useState<KorgPcgProgram[]>([]);
  const [kmpList, setKmpList] = useState<KorgKmpMultisample[]>([]);
  const [nkiList, setNkiList] = useState<KontaktNkiPatch[]>([]);
  const [instrumentIndexes, setInstrumentIndexes] = useState<InstrumentLazyIndex[]>([]);
  const [kontaktProtection, setKontaktProtection] = useState<KontaktProtectionSummary>({
    hasProtected: false,
    ncwCount: 0,
    nkxCount: 0,
    encryptedNkiCount: 0,
    playableWavCount: 0,
  });
  const [kscEntries, setKscEntries] = useState<KorgKscEntry[]>([]);
  const [sf2Index, setSf2Index] = useState<Sf2LazyIndex | null>(null);
  const [selectedSampleIds, setSelectedSampleIds] = useState<Set<string>>(new Set());
  const [batchName, setBatchName] = useState('');

  const [tab, setTab] = useState<BrowserTab>('programs');
  const [setFamily, setSetFamily] = useState<KorgSetFamily>('generic');
  const [search, setSearch] = useState('');
  const [indexing, setIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const programs = useMemo(
    () => allPcgItems.filter((p) => p.kind === 'program'),
    [allPcgItems]
  );
  const combis = useMemo(
    () => allPcgItems.filter((p) => p.kind === 'combi'),
    [allPcgItems]
  );
  const performs = useMemo(
    () => allPcgItems.filter((p) => p.kind === 'perform'),
    [allPcgItems]
  );
  const kbdsets = useMemo(
    () => allPcgItems.filter((p) => p.kind === 'kbdset'),
    [allPcgItems]
  );
  const setlistsAndMs = useMemo(
    () => allPcgItems.filter((p) => p.kind === 'setlist' || p.kind === 'multisample'),
    [allPcgItems]
  );
  const sampleEntries = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.ext === '.wav' ||
          e.ext === '.ksf' ||
          e.ext === '.pcm' ||
          e.ext === '.mp3' ||
          e.ext === '.sty'
      ),
    [entries]
  );

  const ingestEntries = async (label: string, size: number, indexed: LazyArchiveEntry[]) => {
    setError(null);
    setIndexing(true);
    setSourceLabel(label);
    setSourceSize(size);
    setEntries(indexed);
    setSelectedSampleIds(new Set());
    setSearch('');
    setAllPcgItems([]);
    setKmpList([]);
    setNkiList([]);
    setInstrumentIndexes([]);
    setKontaktProtection({
      hasProtected: false,
      ncwCount: 0,
      nkxCount: 0,
      encryptedNkiCount: 0,
      playableWavCount: 0,
    });
    setKscEntries([]);
    setSf2Index(null);

    const family = detectKorgSetFamily(indexed);
    setSetFamily(family);

    const parsedPcgs: KorgPcgProgram[] = [];
    const parsedKmps: KorgKmpMultisample[] = [];
    const parsedNkis: KontaktNkiPatch[] = [];
    const parsedInstFiles: InstrumentLazyIndex[] = [];
    const parsedKscs: KorgKscEntry[] = [];

    const MAX_META_BYTES = 24 * 1024 * 1024;
    const yieldToUi = async (i: number) => {
      if (i > 0 && i % 16 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    };

    try {
      // Lazy index ONLY metadata files (.KSC, .PCG, .PRF, .KST, .KMP, .NKI, .Instrument) — ZERO PCM audio loaded!
      const kscFiles = indexed.filter((e) => e.ext === '.ksc' && e.size <= MAX_META_BYTES);
      const pcgFiles = indexed.filter((e) => e.ext === '.pcg' && e.size <= MAX_META_BYTES);
      const prfFiles = indexed.filter((e) => e.ext === '.prf' && e.size <= MAX_META_BYTES);
      const kstFiles = indexed.filter((e) => (e.ext === '.kst' || e.ext === '.kbd') && e.size <= MAX_META_BYTES);
      const kmpFiles = indexed.filter((e) => e.ext === '.kmp' && e.size <= MAX_META_BYTES);
      const nkiFiles = indexed.filter((e) => e.ext === '.nki' && e.size <= MAX_META_BYTES);
      const instFiles = indexed.filter((e) => e.ext === '.instrument');
      const playableSamplesCount = indexed.filter(
        (e) =>
          e.ext === '.wav' ||
          e.ext === '.ksf' ||
          e.ext === '.pcm' ||
          e.ext === '.mp3' ||
          e.ext === '.sty'
      ).length;

      for (let i = 0; i < kscFiles.length; i++) {
        setIndexStatus(t.indexingKsc(i + 1, kscFiles.length, kscFiles[i].name));
        await yieldToUi(i);
        let buf: ArrayBuffer | null = null;
        try {
          buf = await kscFiles[i].readBytes();
          parsedKscs.push(...parseKscBuffer(buf, kscFiles[i].path));
        } catch {
          // skip unreadable script
        } finally {
          buf = null;
        }
      }

      for (let i = 0; i < pcgFiles.length; i++) {
        const pf = pcgFiles[i];
        setIndexStatus(t.indexingPcg(i + 1, pcgFiles.length, pf.name));
        await yieldToUi(i);
        let buf: ArrayBuffer | null = null;
        try {
          buf = await pf.readBytes();
          const inPaSound = /\/sound\//i.test(pf.path.replace(/\\/g, '/'));
          if (inPaSound) {
            const paItems = parsePaContainerEntries(buf, pf.path, 'program');
            parsedPcgs.push(...(paItems.length > 0 ? paItems : parsePcgBuffer(buf, pf.path)));
          } else {
            const kronosItems = parsePcgBuffer(buf, pf.path);
            if (kronosItems.length <= 1 && (family === 'pa3x' || family === 'pa4x-5x' || family === 'pa-mixed')) {
              const paItems = parsePaContainerEntries(buf, pf.path, 'program');
              parsedPcgs.push(...(paItems.length > 0 ? paItems : kronosItems));
            } else {
              parsedPcgs.push(...kronosItems);
            }
          }
        } catch {
          // continue indexing
        } finally {
          buf = null;
        }
      }

      // Pa3X PERFORM/*.PRF
      for (let i = 0; i < prfFiles.length; i++) {
        setIndexStatus(t.indexingPrf(i + 1, prfFiles.length, prfFiles[i].name));
        let buf: ArrayBuffer | null = null;
        try {
          buf = await prfFiles[i].readBytes();
          parsedPcgs.push(...parsePaContainerEntries(buf, prfFiles[i].path, 'perform'));
        } catch {
          // continue indexing
        } finally {
          buf = null;
        }
      }

      // Pa4X / Pa5X / Pa1000 / Pa700 KBDSET/*.KST
      for (let i = 0; i < kstFiles.length; i++) {
        setIndexStatus(t.indexingKst(i + 1, kstFiles.length, kstFiles[i].name));
        let buf: ArrayBuffer | null = null;
        try {
          buf = await kstFiles[i].readBytes();
          parsedPcgs.push(...parsePaContainerEntries(buf, kstFiles[i].path, 'kbdset'));
        } catch {
          // continue indexing
        } finally {
          buf = null;
        }
      }

      // Korg Kronos KMP + Korg Pa MULTISMP/RAM.KMP multi-bank files
      for (let i = 0; i < kmpFiles.length; i++) {
        setIndexStatus(t.indexingKmp(i + 1, kmpFiles.length, kmpFiles[i].name));
        await yieldToUi(i);
        let buf: ArrayBuffer | null = null;
        try {
          buf = await kmpFiles[i].readBytes();
          const multi = parsePaMultiKmpBuffer(buf, kmpFiles[i].path);
          if (multi.length > 1) {
            parsedKmps.push(...multi);
          } else {
            parsedKmps.push(parseKmpBuffer(buf, kmpFiles[i].path));
          }
        } catch {
          // continue indexing
        } finally {
          buf = null;
        }
      }

      // Kontakt .NKI patch indexing (reads keyzones/root keys/sample refs lazily from all subfolders)
      for (let i = 0; i < nkiFiles.length; i++) {
        const nf = nkiFiles[i];
        setIndexStatus(t.indexingNki(i + 1, nkiFiles.length, nf.name));
        let buf: ArrayBuffer | null = null;
        try {
          buf = await nf.readBytes();
          const parsed = parseNkiBuffer(buf, nf.path);
          const matchedWavs = findMatchingWavEntriesForNki(parsed, indexed, nkiFiles.length);
          parsed.matchedWavCount = matchedWavs.length;
          parsedNkis.push(parsed);
        } catch {
          // fallback entry keeps real patch name visible even if binary header is unusual
          parsedNkis.push({
            id: `nki:${nf.path}`,
            name: nf.name.replace(/\.nki$/i, ''),
            sourceFilePath: nf.path,
            format: 'binary',
            zones: [],
            referencedSamples: [],
            hasProtectedSamples: false,
            protectedFormats: [],
            matchedWavCount: findMatchingWavEntriesForNki(
              {
                id: `nki:${nf.path}`,
                name: nf.name.replace(/\.nki$/i, ''),
                sourceFilePath: nf.path,
                format: 'binary',
                zones: [],
                referencedSamples: [],
                hasProtectedSamples: false,
                protectedFormats: [],
              },
              indexed,
              nkiFiles.length
            ).length,
          });
        } finally {
          buf = null;
        }
      }

      // .Instrument files found inside folders or archives (cap to 24 files safely for mobile RAM)
      for (let i = 0; i < Math.min(instFiles.length, 24); i++) {
        const inf = instFiles[i];
        if (inf.size > 40 * 1024 * 1024) continue;
        setIndexStatus(t.indexingInstrument(inf.name));
        await yieldToUi(i);
        try {
          const buf = await inf.readBytes();
          const asFile = new File([buf], inf.name, { type: 'application/octet-stream' });
          const parsedInst = await indexInstrumentLazily(asFile);
          parsedInstFiles.push(parsedInst);
        } catch {
          // continue indexing remaining items
        }
      }

      const protection = detectKontaktProtection(indexed, parsedNkis);

      setKscEntries(parsedKscs);
      setAllPcgItems(parsedPcgs);
      setKmpList(parsedKmps);
      setNkiList(parsedNkis);
      setInstrumentIndexes(parsedInstFiles);
      setKontaktProtection(protection);

      const progCount = parsedPcgs.filter((p) => p.kind === 'program').length;
      const combiCount = parsedPcgs.filter((p) => p.kind === 'combi').length;
      const kstCount = parsedPcgs.filter((p) => p.kind === 'kbdset').length;
      const prfCount = parsedPcgs.filter((p) => p.kind === 'perform').length;
      const hasPlayableNki = parsedNkis.some((n) => (n.matchedWavCount ?? 0) > 0);
      if (progCount > 0) setTab('programs');
      else if (kstCount > 0) setTab('kbdset');
      else if (prfCount > 0) setTab('perform');
      else if (combiCount > 0) setTab('combis');
      else if (parsedKmps.length > 0) setTab('kmp');
      else if (parsedInstFiles.length > 0) setTab('instrument');
      else if (hasPlayableNki) setTab('nki');
      else if (playableSamplesCount > 0) setTab('samples');
      else if (parsedNkis.length > 0) setTab('nki');
      else setTab('samples');

      setIndexStatus(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.indexError);
      setIndexStatus(null);
    } finally {
      setIndexing(false);
    }
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setError(null);

    if (files.length === 1 && /\.(zip|set)$/i.test(files[0].name)) {
      const zipFile = files[0];
      setIndexing(true);
      setIndexStatus(t.indexingZip(zipFile.name));
      try {
        // Pure Blob.slice streaming — NEVER loads the full ZIP/SET into RAM!
        const indexed = await indexZipLazily(zipFile);
        await ingestEntries(zipFile.name, zipFile.size, indexed);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.zipError);
        setIndexing(false);
        setIndexStatus(null);
      }
      return;
    }

    if (files.length === 1 && /\.instrument$/i.test(files[0].name)) {
      const instFile = files[0];
      setIndexing(true);
      setIndexStatus(t.indexingInstrument(instFile.name));
      try {
        const idx = await indexInstrumentLazily(instFile);
        setSourceLabel(instFile.name);
        setSourceSize(instFile.size);
        setEntries([]);
        setSearch('');
        setAllPcgItems([]);
        setKmpList([]);
        setNkiList([]);
        setKontaktProtection({
          hasProtected: false,
          ncwCount: 0,
          nkxCount: 0,
          encryptedNkiCount: 0,
          playableWavCount: 0,
        });
        setKscEntries([]);
        setSf2Index(null);
        setInstrumentIndexes([idx]);
        setTab('instrument');
      } catch (err) {
        setError(err instanceof Error ? err.message : t.instrumentError);
      } finally {
        setIndexing(false);
        setIndexStatus(null);
      }
      return;
    }

    if (files.length === 1 && /\.sf2$/i.test(files[0].name)) {
      const sf2File = files[0];
      setIndexing(true);
      setIndexStatus(t.indexingSf2(sf2File.name));
      try {
        const idx = await indexSf2Lazily(sf2File);
        setSourceLabel(sf2File.name);
        setSourceSize(sf2File.size);
        setEntries([]);
        setSearch('');
        setAllPcgItems([]);
        setKmpList([]);
        setNkiList([]);
        setInstrumentIndexes([]);
        setKontaktProtection({
          hasProtected: false,
          ncwCount: 0,
          nkxCount: 0,
          encryptedNkiCount: 0,
          playableWavCount: 0,
        });
        setKscEntries([]);
        setSf2Index(idx);
        setTab('sf2');
      } catch (err) {
        setError(err instanceof Error ? err.message : t.sf2Error);
      } finally {
        setIndexing(false);
        setIndexStatus(null);
      }
      return;
    }

    const totalSize = files.reduce((acc, f) => acc + f.size, 0);
    const indexed = indexFileListLazily(files);
    const label =
      (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/')[0] ||
      (files.length === 1 ? files[0].name : t.filesCountLabel(files.length));
    await ingestEntries(label, totalSize, indexed);
  };

  // Ingest files/folders dispatched directly from the Library screen
  useEffect(() => {
    if (!pendingFiles || pendingFiles.files.length === 0) return;
    if (lastPendingIdRef.current === pendingFiles.id) return;
    lastPendingIdRef.current = pendingFiles.id;
    void handleFiles(pendingFiles.files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFiles]);

  const handleOpenFolderClick = async () => {
    setError(null);
    if (isNativeAndroidPlatform()) {
      setIndexing(true);
      setIndexStatus(t.openingFolderStatus);
      try {
        const res = await pickNativeDirectoryEntries();
        if (res.cancelled) {
          setIndexing(false);
          setIndexStatus(null);
          return;
        }
        if (res.entries.length === 0) {
          setError(t.folderEmptyErr);
          setIndexing(false);
          setIndexStatus(null);
          return;
        }
        await ingestEntries(res.label, res.totalSize, res.entries);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.indexError);
        setIndexing(false);
        setIndexStatus(null);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleOpenFilesOrZipClick = async () => {
    setError(null);
    if (isNativeAndroidPlatform()) {
      setIndexing(true);
      setIndexStatus(t.openingFilesStatus);
      try {
        const res = await pickNativeMultiFiles();
        if (res.cancelled) {
          setIndexing(false);
          setIndexStatus(null);
          return;
        }
        if (res.randomAccessArchive) {
          const arc = res.randomAccessArchive;
          if (/\.instrument$/i.test(arc.name)) {
            setIndexStatus(t.indexingInstrument(arc.name));
            const idx = await indexInstrumentLazily(arc);
            setSourceLabel(arc.name);
            setSourceSize(arc.size);
            setEntries([]);
            setSearch('');
            setAllPcgItems([]);
            setKmpList([]);
            setNkiList([]);
            setKontaktProtection({
              hasProtected: false,
              ncwCount: 0,
              nkxCount: 0,
              encryptedNkiCount: 0,
              playableWavCount: 0,
            });
            setKscEntries([]);
            setSf2Index(null);
            setInstrumentIndexes([idx]);
            setTab('instrument');
            setIndexing(false);
            setIndexStatus(null);
            return;
          }
          if (/\.sf2$/i.test(arc.name)) {
            setIndexStatus(t.indexingSf2(arc.name));
            const idx = await indexSf2Lazily(arc);
            setSourceLabel(arc.name);
            setSourceSize(arc.size);
            setEntries([]);
            setSearch('');
            setAllPcgItems([]);
            setKmpList([]);
            setNkiList([]);
            setInstrumentIndexes([]);
            setKontaktProtection({
              hasProtected: false,
              ncwCount: 0,
              nkxCount: 0,
              encryptedNkiCount: 0,
              playableWavCount: 0,
            });
            setKscEntries([]);
            setSf2Index(idx);
            setTab('sf2');
            setIndexing(false);
            setIndexStatus(null);
            return;
          }
          setIndexStatus(t.indexingZip(arc.name));
          const indexed = await indexZipLazily(arc);
          await ingestEntries(arc.name, arc.size, indexed);
          return;
        }
        if (res.files.length > 0) {
          await handleFiles(res.files);
          return;
        }
        await ingestEntries(res.label, res.totalSize, res.lazyEntries);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.zipError);
        setIndexing(false);
        setIndexStatus(null);
      }
      return;
    }
    // On iOS WKWebView and Desktop browsers, <input type="file"> returns real disk-backed File objects
    // enabling true zero-RAM file.slice() streaming directly from flash storage.
    fileInputRef.current?.click();
  };

  const toggleSampleSelect = (id: string) => {
    setSelectedSampleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const q = search.trim().toLowerCase();
  const filteredPrograms = useMemo(
    () => (q ? programs.filter((p) => p.name.toLowerCase().includes(q) || p.bankName.toLowerCase().includes(q)) : programs),
    [programs, q]
  );
  const filteredCombis = useMemo(
    () => (q ? combis.filter((p) => p.name.toLowerCase().includes(q) || p.bankName.toLowerCase().includes(q)) : combis),
    [combis, q]
  );
  const filteredPerforms = useMemo(
    () => (q ? performs.filter((p) => p.name.toLowerCase().includes(q) || p.bankName.toLowerCase().includes(q)) : performs),
    [performs, q]
  );
  const filteredKbdsets = useMemo(
    () => (q ? kbdsets.filter((p) => p.name.toLowerCase().includes(q) || p.bankName.toLowerCase().includes(q)) : kbdsets),
    [kbdsets, q]
  );
  const filteredSetlists = useMemo(
    () => (q ? setlistsAndMs.filter((p) => p.name.toLowerCase().includes(q) || p.bankName.toLowerCase().includes(q)) : setlistsAndMs),
    [setlistsAndMs, q]
  );
  const filteredKmp = useMemo(
    () => (q ? kmpList.filter((k) => k.name.toLowerCase().includes(q)) : kmpList),
    [kmpList, q]
  );
  const filteredNki = useMemo(
    () =>
      q
        ? nkiList.filter(
            (n) =>
              n.name.toLowerCase().includes(q) || n.sourceFilePath.toLowerCase().includes(q)
          )
        : nkiList,
    [nkiList, q]
  );
  const filteredSf2 = useMemo(
    () => (!sf2Index ? [] : q ? sf2Index.presets.filter((p) => p.name.toLowerCase().includes(q)) : sf2Index.presets),
    [sf2Index, q]
  );
  const allInstrumentPresets = useMemo(
    () =>
      instrumentIndexes.flatMap((idx) =>
        idx.presets.map((preset) => ({ idx, preset }))
      ),
    [instrumentIndexes]
  );
  const filteredInstrumentPresets = useMemo(
    () =>
      q
        ? allInstrumentPresets.filter(
            ({ idx, preset }) =>
              preset.name.toLowerCase().includes(q) || idx.fileName.toLowerCase().includes(q)
          )
        : allInstrumentPresets,
    [allInstrumentPresets, q]
  );
  const filteredSamples = useMemo(
    () => (q ? sampleEntries.filter((e) => e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q)) : sampleEntries),
    [sampleEntries, q]
  );
  const wavOnlyEntries = useMemo(
    () => sampleEntries.filter((e) => e.ext === '.wav'),
    [sampleEntries]
  );

  const selectedEntries = useMemo(
    () => sampleEntries.filter((e) => selectedSampleIds.has(e.id)),
    [sampleEntries, selectedSampleIds]
  );

  const isBusy = indexing || !!busyMessage;

  const renderAuditionButton = (itemId: string, onClick: () => void) => {
    const isPlaying = auditioningId === itemId;
    return (
      <button
        type="button"
        disabled={isBusy && !isPlaying}
        onClick={isPlaying ? onStopAudition : onClick}
        className={`flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded border transition-colors cursor-pointer whitespace-nowrap ${
          isPlaying
            ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
            : 'bg-[#17130A] border-[#6E5620] text-[#F5D67A] hover:border-[#D4AF37]'
        }`}
        title={t.auditionTitle}
      >
        {isPlaying ? <Square className="w-3 h-3" /> : <Volume2 className="w-3.5 h-3.5" />}
        <span>{isPlaying ? t.stopBtn : t.auditionBtn}</span>
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="*/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        accept="*/*"
        webkitdirectory=""
        {...({ directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Compact Upload & PCM Decoder Header */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files) void handleFiles(e.dataTransfer.files);
        }}
        className={`chassis-surface rounded-md border border-dashed p-3.5 transition-colors ${
          isDragging ? 'border-[#F3D37A] bg-[#1C180E]' : 'border-[#4D3F1F]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[#F3D37A]">
              {t.browserTitle}
            </h2>
            <p className="text-[11px] text-[#A89E84]">
              {t.browserSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleOpenFolderClick()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-gradient-to-b from-[#DFBD56] to-[#A6811E] text-[#09090B] text-xs font-bold border border-[#F8E29B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{t.openFolderBtn}</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleOpenFilesOrZipClick()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#4D3F1F] bg-[#121116] text-[#E5C158] hover:border-[#D4AF37] text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.openFilesBtn}</span>
            </button>
          </div>
        </div>

        <div className="mt-2.5 pt-2.5 border-t border-[#241E14] flex flex-wrap items-center gap-2.5 text-[11px] text-[#B7AC90]">
          <select
            value={rawOptions.endianness}
            onChange={(e) => onChangeRawOptions({ ...rawOptions, endianness: e.target.value as 'be' | 'le' })}
            className="bg-[#09090C] border border-[#382F1C] rounded px-1.5 py-0.5 text-[#F2E9CF] font-mono"
          >
            <option value="be">16-bit BE (Korg)</option>
            <option value="le">16-bit LE (PC)</option>
          </select>
          <select
            value={rawOptions.sampleRate}
            onChange={(e) => onChangeRawOptions({ ...rawOptions, sampleRate: Number(e.target.value) as 22050 | 32000 | 44100 | 48000 })}
            className="bg-[#09090C] border border-[#382F1C] rounded px-1.5 py-0.5 text-[#F2E9CF] font-mono"
          >
            <option value={48000}>48000 Hz</option>
            <option value={44100}>44100 Hz</option>
            <option value={32000}>32000 Hz</option>
            <option value={22050}>22050 Hz</option>
          </select>
          <select
            value={rawOptions.channels}
            onChange={(e) => onChangeRawOptions({ ...rawOptions, channels: Number(e.target.value) as 1 | 2 })}
            className="bg-[#09090C] border border-[#382F1C] rounded px-1.5 py-0.5 text-[#F2E9CF]"
          >
            <option value={1}>Mono</option>
            <option value={2}>Stereo</option>
          </select>
          <select
            value={rawOptions.rootKey}
            onChange={(e) => onChangeRawOptions({ ...rawOptions, rootKey: Number(e.target.value) })}
            className="bg-[#09090C] border border-[#382F1C] rounded px-1.5 py-0.5 text-[#F2E9CF] font-mono"
          >
            {[36, 48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72].map((m) => (
              <option key={m} value={m}>
                Root {NOTE_NAMES_LATIN[m % 12]}{Math.floor(m / 12) - 1}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={rawOptions.autoLoop}
              onChange={(e) => onChangeRawOptions({ ...rawOptions, autoLoop: e.target.checked })}
              className="accent-[#D4AF37]"
            />
            <span>{t.autoLoop}</span>
          </label>
        </div>
      </div>

      {(indexStatus || busyMessage) && (
        <div className="rounded border border-[#6E5620] bg-[#161209] px-3 py-2 flex items-center gap-2 text-xs text-[#F3D37A]">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="truncate">{busyMessage || indexStatus}</span>
        </div>
      )}

      {error && (
        <div className="rounded border border-[#7C3227] bg-[#1B0D0B] px-3 py-2 text-xs text-[#F4A599]">
          {error}
        </div>
      )}

      {sourceLabel && (
        <section className="chassis-surface rounded-md border border-[#2B2417] p-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-[#F3D37A] font-bold min-w-0">
              <Archive className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono truncate" dir="ltr">{sourceLabel}</span>
              <span className="text-[#D4AF37] shrink-0">· {t.setFamilyLabel[setFamily]}</span>
              <span className="text-[#9E947A] font-mono shrink-0">({formatBytes(sourceSize)})</span>
              {kscEntries.length > 0 && (
                <span className="text-[#D4AF37] font-mono shrink-0">· KSC:{kscEntries.length}</span>
              )}
            </div>

            <div className="relative w-full sm:w-56">
              <Search
                className={`w-3.5 h-3.5 text-[#8C8269] ${
                  isRtl ? 'right-2.5' : 'left-2.5'
                } absolute top-1/2 -translate-y-1/2 pointer-events-none`}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
                className={`w-full bg-[#09090C] border border-[#342C1B] rounded ${
                  isRtl ? 'pr-8 pl-2.5' : 'pl-8 pr-2.5'
                } py-1 text-xs text-[#F2EFE7] placeholder-[#6E6652] focus:outline-none focus:border-[#D4AF37]`}
              />
            </div>
          </div>

          {/* Protected Kontakt .NCW / .NKX Notice (ONLY displayed when detected!) */}
          {kontaktProtection.hasProtected && (
            <div className="rounded-md border border-[#9A6F22] bg-[#1C1408] px-3 py-2.5 flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 text-[#F5C451] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#FDE68A]">
                    {t.kontaktProtectedTitle}
                  </div>
                  <p className="text-[11px] text-[#E6D5A9] leading-relaxed mt-0.5">
                    {t.kontaktProtectedDesc(
                      kontaktProtection.ncwCount,
                      kontaktProtection.nkxCount,
                      kontaktProtection.playableWavCount
                    )}
                  </p>
                </div>
              </div>
              {kontaktProtection.playableWavCount > 0 && tab !== 'samples' && (
                <button
                  type="button"
                  onClick={() => setTab('samples')}
                  className="px-2.5 py-1 rounded bg-[#D4AF37] text-[#09090B] text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
                >
                  {t.kontaktShowWavBtn(kontaktProtection.playableWavCount)}
                </button>
              )}
            </div>
          )}

          {/* Complete Kronos/Pa/Kontakt Browser Tabs */}
          <div className="flex flex-wrap items-center gap-1">
            {programs.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('programs')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'programs'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                Programs ({programs.length})
              </button>
            )}
            {combis.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('combis')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'combis'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                Combi ({combis.length})
              </button>
            )}
            {performs.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('perform')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'perform'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                Perform Pa3X ({performs.length})
              </button>
            )}
            {kbdsets.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('kbdset')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'kbdset'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                KBDSET ({kbdsets.length})
              </button>
            )}
            {setlistsAndMs.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('setlists')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'setlists'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                SetList/MS ({setlistsAndMs.length})
              </button>
            )}
            {kmpList.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('kmp')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'kmp'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                KMP ({kmpList.length})
              </button>
            )}
            {nkiList.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('nki')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'nki'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                Kontakt NKI ({nkiList.length})
              </button>
            )}
            {sf2Index && (
              <button
                type="button"
                onClick={() => setTab('sf2')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'sf2'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                SF2 ({sf2Index.presets.length})
              </button>
            )}
            {allInstrumentPresets.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('instrument')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'instrument'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                Instrument ({allInstrumentPresets.length})
              </button>
            )}
            {sampleEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('samples')}
                className={`px-2.5 py-1 text-xs font-bold rounded border cursor-pointer ${
                  tab === 'samples'
                    ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                    : 'bg-[#0C0C10] text-[#C9C0A3] border-[#2C2518] hover:border-[#7B6123]'
                }`}
              >
                WAV/KSF/MP3/PCM ({sampleEntries.length})
              </button>
            )}
          </div>

          {tab === 'samples' && selectedEntries.length === 0 && wavOnlyEntries.length >= 2 && (
            <div className="rounded border border-[#4D3F1F] bg-[#12100B] p-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-[#F3D37A]">
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>{t.kontaktPlayAllWavBtn(Math.min(wavOnlyEntries.length, 64))}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {renderAuditionButton('all-wav', () =>
                  void onAuditionSamples(
                    wavOnlyEntries.slice(0, 64),
                    (sourceLabel || 'Kontakt WAV').replace(/\.(zip|set)$/i, ''),
                    'all-wav'
                  )
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    void onLoadLiveSamples(
                      wavOnlyEntries.slice(0, 64),
                      (sourceLabel || 'Kontakt WAV').replace(/\.(zip|set)$/i, '')
                    )
                  }
                  className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  <span>{t.playBtn}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    void onSaveSamples(
                      wavOnlyEntries.slice(0, 64),
                      (sourceLabel || 'Kontakt WAV').replace(/\.(zip|set)$/i, '')
                    )
                  }
                  className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#D4AF37] text-[#09090B] cursor-pointer"
                >
                  <HardDriveDownload className="w-3 h-3" />
                  <span>{t.addToLibraryBtn}</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'samples' && selectedEntries.length > 0 && (
            <div className="rounded border border-[#6E5620] bg-[#15120A] p-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#F3D37A]">
                <Layers className="w-3.5 h-3.5" />
                <span>{t.mergeSamples(selectedEntries.length)}</span>
                <input
                  type="text"
                  value={batchName}
                  onChange={(e) => setBatchName(e.target.value)}
                  placeholder={t.batchNamePlaceholder}
                  className="bg-[#09090C] border border-[#4D3F1F] rounded px-2 py-0.5 text-xs text-[#F2EFE7] w-36"
                />
              </div>
              <div className="flex items-center gap-1.5">
                {renderAuditionButton('batch', () =>
                  void onAuditionSamples(
                    selectedEntries,
                    batchName.trim() || selectedEntries[0].name.replace(/\.[^.]+$/, ''),
                    'batch'
                  )
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    void onSaveSamples(
                      selectedEntries,
                      batchName.trim() || selectedEntries[0].name.replace(/\.[^.]+$/, '')
                    )
                  }
                  className="px-2.5 py-1 text-xs font-bold rounded bg-[#D4AF37] text-[#09090B] cursor-pointer"
                >
                  {t.saveBtn}
                </button>
              </div>
            </div>
          )}

          <div className="max-h-[460px] overflow-y-auto divide-y divide-[#252016] border border-[#252016] rounded-md bg-[#0A0A0D]">
            {(tab === 'programs' || tab === 'combis' || tab === 'perform' || tab === 'kbdset' || tab === 'setlists') &&
              (tab === 'programs'
                ? filteredPrograms
                : tab === 'combis'
                  ? filteredCombis
                  : tab === 'perform'
                    ? filteredPerforms
                    : tab === 'kbdset'
                      ? filteredKbdsets
                      : filteredSetlists).map((prog) => (
                <div
                  key={prog.id}
                  className="px-3 py-2.5 flex flex-col gap-2 hover:bg-[#13110D]"
                >
                  {/* Top Line: FULL sound name with zero ellipsis */}
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                    <span className="font-mono text-[11px] font-bold text-[#D4AF37] shrink-0" dir="ltr">
                      {prog.bankName}:{String(prog.programIndex).padStart(3, '0')}
                    </span>
                    <span className="font-bold text-sm sm:text-[15px] text-[#F5EFE2] break-words leading-snug">
                      {prog.name}
                    </span>
                    {prog.kind === 'combi' && prog.linkedTimbres.length > 0 && (
                      <span className="font-mono text-[10px] text-[#9E947A] shrink-0">
                        ({prog.linkedTimbres.length}T)
                      </span>
                    )}
                  </div>
                  {/* Bottom Line: Preview / Play / Save actions */}
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {renderAuditionButton(prog.id, () =>
                      void onAuditionPcg(prog, allPcgItems, kmpList, kscEntries, entries)
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onLoadLivePcg(prog, allPcgItems, kmpList, kscEntries, entries)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                      title={t.playTitle}
                    >
                      <Play className="w-3 h-3" />
                      <span>{t.playBtn}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onSavePcg(prog, allPcgItems, kmpList, kscEntries, entries)}
                      className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#272010] border border-[#8E7025] text-[#F3D37A] hover:bg-[#D4AF37] hover:text-[#09090B] transition-colors cursor-pointer"
                    >
                      <HardDriveDownload className="w-3 h-3" />
                      <span>{t.addToLibraryBtn}</span>
                    </button>
                  </div>
                </div>
              ))}

            {tab === 'kmp' &&
              filteredKmp.map((kmp) => (
                <div
                  key={kmp.id}
                  className="px-3 py-2.5 flex flex-col gap-2 hover:bg-[#13110D]"
                >
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                    <span className="font-bold text-sm sm:text-[15px] text-[#F5EFE2] break-words leading-snug">
                      {kmp.name}
                    </span>
                    <span className="text-[11px] text-[#9E947A] font-mono shrink-0">
                      ({kmp.zones.length} Zones)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {renderAuditionButton(kmp.id, () => void onAuditionKmp(kmp, entries))}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onLoadLiveKmp(kmp, entries)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>{t.playBtn}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onSaveKmp(kmp, entries)}
                      className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#272010] border border-[#8E7025] text-[#F3D37A] hover:bg-[#D4AF37] hover:text-[#09090B] transition-colors cursor-pointer"
                    >
                      <HardDriveDownload className="w-3 h-3" />
                      <span>{t.addToLibraryBtn}</span>
                    </button>
                  </div>
                </div>
              ))}

            {tab === 'nki' &&
              filteredNki.map((patch) => {
                const wavCount = patch.matchedWavCount ?? 0;
                const canPlay = wavCount > 0 && Boolean(onAuditionNki && onLoadLiveNki && onSaveNki);
                return (
                  <div
                    key={patch.id}
                    className="px-3 py-2.5 flex flex-col gap-2 hover:bg-[#13110D]"
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                      <span className="font-mono text-[10px] font-bold text-[#22D3EE] shrink-0" dir="ltr">
                        NKI
                      </span>
                      <span className="font-bold text-sm sm:text-[15px] text-[#F5EFE2] break-words leading-snug">
                        {patch.name}
                      </span>
                      {patch.zones.length > 0 && (
                        <span className="text-[11px] text-[#9E947A] font-mono shrink-0">
                          ({patch.zones.length} Zones)
                        </span>
                      )}
                      {wavCount > 0 ? (
                        <span className="text-[11px] text-[#F3D37A] font-mono shrink-0">
                          · {t.kontaktMatchedWavs(wavCount)}
                        </span>
                      ) : patch.hasProtectedSamples ? (
                        <span className="text-[11px] text-[#F4A599] font-bold shrink-0">
                          · {t.kontaktProtectedBadge}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#9E947A] shrink-0">
                          · {t.kontaktNoWavBadge}
                        </span>
                      )}
                    </div>
                    {patch.sourceFilePath.includes('/') && (
                      <div className="text-[10px] font-mono text-[#7D745F] truncate" dir="ltr">
                        {patch.sourceFilePath}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {canPlay && (
                        <>
                          {renderAuditionButton(patch.id, () =>
                            void onAuditionNki?.(patch, entries, nkiList.length)
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void onLoadLiveNki?.(patch, entries, nkiList.length)}
                            className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                            title={t.playTitle}
                          >
                            <Play className="w-3 h-3" />
                            <span>{t.playBtn}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void onSaveNki?.(patch, entries, nkiList.length)}
                            className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#272010] border border-[#8E7025] text-[#F3D37A] hover:bg-[#D4AF37] hover:text-[#09090B] transition-colors cursor-pointer"
                          >
                            <HardDriveDownload className="w-3 h-3" />
                            <span>{t.addToLibraryBtn}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

            {tab === 'sf2' &&
              sf2Index &&
              filteredSf2.map((preset) => (
                <div
                  key={preset.id}
                  className="px-3 py-2.5 flex flex-col gap-2 hover:bg-[#13110D]"
                >
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                    <span className="font-mono text-[11px] font-bold text-[#D4AF37] shrink-0" dir="ltr">
                      B{preset.bank}:P{preset.program + 1}
                    </span>
                    <span className="font-bold text-sm sm:text-[15px] text-[#F5EFE2] break-words leading-snug">
                      {preset.name}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {renderAuditionButton(preset.id, () => void onAuditionSf2(sf2Index, preset))}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onLoadLiveSf2(sf2Index, preset)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>{t.playBtn}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onSaveSf2(sf2Index, preset)}
                      className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#272010] border border-[#8E7025] text-[#F3D37A] hover:bg-[#D4AF37] hover:text-[#09090B] transition-colors cursor-pointer"
                    >
                      <HardDriveDownload className="w-3 h-3" />
                      <span>{t.addToLibraryBtn}</span>
                    </button>
                  </div>
                </div>
              ))}

            {tab === 'instrument' &&
              filteredInstrumentPresets.map(({ idx, preset }) => (
                <div
                  key={`${idx.id}:${preset.id}`}
                  className="px-3 py-2.5 flex flex-col gap-2 hover:bg-[#13110D]"
                >
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                    <span className="font-mono text-[10px] font-bold text-[#67E8F9] shrink-0" dir="ltr">
                      {preset.formatLabel}
                    </span>
                    <span className="font-bold text-sm sm:text-[15px] text-[#F5EFE2] break-words leading-snug">
                      {preset.name}
                    </span>
                    <span className="text-[11px] text-[#9E947A] font-mono shrink-0">
                      ({preset.zoneCount} Zones)
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-[#7D745F] truncate" dir="ltr">
                    {idx.fileName} · {preset.bankLabel}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {onAuditionInstrumentFile &&
                      renderAuditionButton(preset.id, () =>
                        void onAuditionInstrumentFile(idx, preset)
                      )}
                    {onLoadLiveInstrumentFile && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onLoadLiveInstrumentFile(idx, preset)}
                        className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                        title={t.playTitle}
                      >
                        <Play className="w-3 h-3" />
                        <span>{t.playBtn}</span>
                      </button>
                    )}
                    {onSaveInstrumentFile && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onSaveInstrumentFile(idx, preset)}
                        className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#272010] border border-[#8E7025] text-[#F3D37A] hover:bg-[#D4AF37] hover:text-[#09090B] transition-colors cursor-pointer"
                      >
                        <HardDriveDownload className="w-3 h-3" />
                        <span>{t.addToLibraryBtn}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}

            {tab === 'samples' &&
              filteredSamples.slice(0, 500).map((entry) => {
                const checked = selectedSampleIds.has(entry.id);
                const cleanName = entry.name.replace(/\.[^.]+$/, '');
                return (
                  <div
                    key={entry.id}
                    className={`px-3 py-2.5 flex flex-col gap-2 hover:bg-[#13110D] ${
                      checked ? 'bg-[#19150C]' : ''
                    }`}
                  >
                    <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSampleSelect(entry.id)}
                        className="accent-[#D4AF37] shrink-0 mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-mono text-xs sm:text-sm font-bold text-[#E5C158] break-all leading-snug" dir="ltr">
                            {entry.name}
                          </span>
                          <span className="text-[10px] text-[#7D745F] font-mono shrink-0">
                            {formatBytes(entry.size)}
                          </span>
                        </div>
                        {entry.path !== entry.name && (
                          <div className="text-[10px] font-mono text-[#7D745F] truncate" dir="ltr">
                            {entry.path}
                          </div>
                        )}
                      </div>
                    </label>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {renderAuditionButton(entry.id, () =>
                        void onAuditionSamples([entry], cleanName, entry.id)
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onLoadLiveSamples([entry], cleanName)}
                        className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        <span>{t.playBtn}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onSaveSamples([entry], cleanName)}
                        className="flex items-center gap-1 px-3 py-1 text-xs font-bold rounded bg-[#272010] border border-[#8E7025] text-[#F3D37A] hover:bg-[#D4AF37] hover:text-[#09090B] transition-colors cursor-pointer"
                      >
                        <HardDriveDownload className="w-3 h-3" />
                        <span>{t.addToLibraryBtn}</span>
                      </button>
                    </div>
                  </div>
                );
              })}

            {((tab === 'programs' && filteredPrograms.length === 0) ||
              (tab === 'combis' && filteredCombis.length === 0) ||
              (tab === 'perform' && filteredPerforms.length === 0) ||
              (tab === 'kbdset' && filteredKbdsets.length === 0) ||
              (tab === 'setlists' && filteredSetlists.length === 0) ||
              (tab === 'kmp' && filteredKmp.length === 0) ||
              (tab === 'nki' && filteredNki.length === 0) ||
              (tab === 'sf2' && filteredSf2.length === 0) ||
              (tab === 'instrument' && filteredInstrumentPresets.length === 0) ||
              (tab === 'samples' && filteredSamples.length === 0)) && (
              <div className="px-4 py-6 text-xs text-[#9E947A] text-center">
                {q ? t.noSearchResults : t.kontaktNoResultsHint}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
