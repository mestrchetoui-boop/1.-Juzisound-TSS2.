import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderArchive,
  FolderPlus,
  Loader2,
  Music,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteSoloLibrary,
  getSoloLibraryRecord,
  listSoloLibrariesMeta,
  saveSoloLibrary,
  type SoloLibraryEntry,
  type SoloSavedLibraryMeta,
} from '../engine/soloStageDB';
import { extractSf2Preset, indexSf2Lazily } from '../engine/sf2Parser';
import { indexZipLazily } from '../engine/lazyZip';
import { parseKmpBuffer, parseKsfBuffer } from '../engine/korgParser';
import { parseWavBuffer } from '../engine/wavParser';
import { formatBytes } from '../engine/maqamat';
import type { LoadedSoloBuffer } from '../engine/soloStageEngine';
import type { SoloCustomSampleMeta, SoloInstrumentId } from '../types/soloStage';
import { useI18n } from '../i18n/translations';

const PLAYABLE_ZIP_EXTS = new Set(['.wav', '.mp3', '.ogg', '.pcm', '.ksf', '.kmp']);

function rawPcm16ToFloat32(buf: ArrayBuffer): Float32Array {
  const view = new DataView(buf);
  const count = Math.floor(buf.byteLength / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function getFileExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function makeUid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

interface SoloLibrariesModalProps {
  open: boolean;
  targetInstrumentId: SoloInstrumentId;
  activeSampleName: string | null;
  getAudioContext: () => AudioContext;
  onClose: () => void;
  onLibrariesChanged?: (count: number) => void;
  onSelectEntryLoaded: (
    loaded: LoadedSoloBuffer,
    meta: SoloCustomSampleMeta,
    rawArrayBuf: ArrayBuffer,
    isEncodedAudioFile: boolean
  ) => Promise<void>;
  onNotify?: (msg: string, kind?: 'ok' | 'err') => void;
}

export const SoloLibrariesModal: React.FC<SoloLibrariesModalProps> = ({
  open,
  targetInstrumentId,
  activeSampleName,
  getAudioContext,
  onClose,
  onLibrariesChanged,
  onSelectEntryLoaded,
  onNotify,
}) => {
  const { isRtl, t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [libraries, setLibraries] = useState<SoloSavedLibraryMeta[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = fileInputRef.current;
    if (el) {
      el.setAttribute('accept', '*/*');
    }
  }, [open]);

  const refreshLibraries = async (expandLibraryId?: string) => {
    try {
      const list = await listSoloLibrariesMeta();
      setLibraries(list);
      onLibrariesChanged?.(list.length);
      if (expandLibraryId) {
        setExpandedId(expandLibraryId);
      } else if (!expandedId && list.length > 0) {
        setExpandedId(list[0].id);
      }
    } catch {
      // ignore read errors
    }
  };

  useEffect(() => {
    if (open) {
      setError(null);
      void refreshLibraries();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    const ext = getFileExt(file.name);

    try {
      if (ext === '.sf2') {
        setBusyLabel(t.soloLibScanning(file.name));
        const idx = await indexSf2Lazily(file);
        const entries: SoloLibraryEntry[] = idx.presets.map((p, i) => ({
          id: `sf2e:${i}:${p.bank}:${p.program}`,
          name: p.name,
          ext: '.sf2',
          sizeBytes: 0,
          bank: p.bank,
          program: p.program,
          presetBagNdx: p.presetBagNdx,
        }));
        const libId = makeUid('lib_sf2');
        await saveSoloLibrary({
          id: libId,
          name: idx.soundFontName || file.name.replace(/\.sf2$/i, ''),
          kind: 'sf2',
          sizeBytes: file.size,
          presetCount: entries.length,
          createdAt: Date.now(),
          entries,
          rawBlob: file,
        });
        await refreshLibraries(libId);
        onNotify?.(t.soloLibImportedToast(file.name, entries.length));
        return;
      }

      if (ext === '.zip' || ext === '.set') {
        setBusyLabel(t.soloLibScanning(file.name));
        // Memory-safe Blob.slice streaming — works smoothly on iPhone & Android!
        const zipEntries = await indexZipLazily(file);
        const playable = zipEntries.filter((e) => PLAYABLE_ZIP_EXTS.has(e.ext));
        if (playable.length === 0) {
          throw new Error(t.soloLibNoPlayableInZip);
        }

        // Prefer PCM/SOUND entries and KMP multisamples cleanly near the top
        playable.sort((a, b) => {
          const rank = (p: string, e: string) => {
            let score = 0;
            if (/\/(pcm|sound)\//i.test(p.replace(/\\/g, '/'))) score -= 20;
            if (e === '.kmp') score -= 10;
            else if (e === '.wav' || e === '.mp3' || e === '.ogg') score -= 5;
            return score;
          };
          const d = rank(a.path, a.ext) - rank(b.path, b.ext);
          return d !== 0 ? d : a.name.localeCompare(b.name);
        });

        const entries: SoloLibraryEntry[] = playable.map((z, i) => ({
          id: `zipe:${i}:${z.path}`,
          name: z.name.replace(/\.[^.]+$/, ''),
          ext: z.ext,
          sizeBytes: z.size,
          path: z.path,
        }));
        const libId = makeUid('lib_set');
        await saveSoloLibrary({
          id: libId,
          name: file.name.replace(/\.(zip|set)$/i, ''),
          kind: 'zip-set',
          sizeBytes: file.size,
          presetCount: entries.length,
          createdAt: Date.now(),
          entries,
          rawBlob: file,
        });
        await refreshLibraries(libId);
        onNotify?.(t.soloLibImportedToast(file.name, entries.length));
        return;
      }

      if (PLAYABLE_ZIP_EXTS.has(ext) && ext !== '.kmp') {
        const libId = makeUid('lib_aud');
        const cleanName = file.name.replace(/\.[^.]+$/, '');
        const entry: SoloLibraryEntry = {
          id: `aud:${cleanName}`,
          name: cleanName,
          ext,
          sizeBytes: file.size,
          path: file.name,
        };
        await saveSoloLibrary({
          id: libId,
          name: cleanName,
          kind: 'audio',
          sizeBytes: file.size,
          presetCount: 1,
          createdAt: Date.now(),
          entries: [entry],
          rawBlob: file,
        });
        await refreshLibraries(libId);
        onNotify?.(t.soloLibImportedToast(cleanName, 1));
        return;
      }

      throw new Error(t.soloLibUnsupported);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.soloSampleLoadErr;
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  };

  const handleDeleteLibrary = async (id: string) => {
    try {
      await deleteSoloLibrary(id);
      if (expandedId === id) setExpandedId(null);
      await refreshLibraries();
      onNotify?.(t.soloLibDeletedToast);
    } catch {
      setError(t.soloSampleLoadErr);
    }
  };

  const handlePickPreset = async (libMeta: SoloSavedLibraryMeta, entry: SoloLibraryEntry) => {
    setError(null);
    setBusy(true);
    setBusyLabel(t.soloLibLoadingSound(entry.name));
    try {
      const record = await getSoloLibraryRecord(libMeta.id);
      if (!record || !record.rawBlob) {
        throw new Error(t.soloSampleLoadErr);
      }

      const fileObj =
        record.rawBlob instanceof File
          ? record.rawBlob
          : new File([record.rawBlob], `${record.name}${libMeta.kind === 'sf2' ? '.sf2' : libMeta.kind === 'zip-set' ? '.zip' : entry.ext}`, {
              type: record.rawBlob.type || 'application/octet-stream',
            });

      const ctx = getAudioContext();

      // 1) SF2 Library Preset
      if (libMeta.kind === 'sf2') {
        const idx = await indexSf2Lazily(fileObj);
        const presetHeader = {
          id: entry.id,
          name: entry.name,
          bank: entry.bank ?? 0,
          program: entry.program ?? 0,
          presetBagNdx: entry.presetBagNdx ?? 0,
        };
        const { zones, parsedSamples } = await extractSf2Preset(
          idx,
          presetHeader,
          `sololib_${targetInstrumentId}`
        );
        if (zones.length === 0 || parsedSamples.size === 0) {
          throw new Error(t.soloSampleLoadErr);
        }
        const sorted = [...zones].sort(
          (a, b) => Math.abs((a.lowKey + a.highKey) / 2 - 60) - Math.abs((b.lowKey + b.highKey) / 2 - 60)
        );
        const chosen = sorted[0];
        const smp = parsedSamples.get(chosen.sampleId);
        if (!smp || smp.pcmFloat32.length === 0) {
          throw new Error(t.soloSampleLoadErr);
        }
        const sr = smp.sampleRate || 44100;
        const audioBuf = ctx.createBuffer(1, smp.pcmFloat32.length, sr);
        audioBuf.getChannelData(0).set(smp.pcmFloat32);
        const rawCopy = new Float32Array(smp.pcmFloat32.length);
        rawCopy.set(smp.pcmFloat32);

        const meta: SoloCustomSampleMeta = {
          instrumentId: targetInstrumentId,
          name: entry.name,
          sourceType: 'sf2',
          rootKey: chosen.rootKey || smp.rootKey || 60,
          sampleRate: sr,
          sizeBytes: rawCopy.byteLength,
          loopEnabled: smp.loopEnabled,
          loopStart: smp.loopEnabled ? smp.loopStart / sr : undefined,
          loopEnd: smp.loopEnabled ? smp.loopEnd / sr : undefined,
          savedAt: Date.now(),
        };
        await onSelectEntryLoaded(
          {
            buffer: audioBuf,
            rootKey: meta.rootKey,
            loopEnabled: meta.loopEnabled,
            loopStart: meta.loopStart,
            loopEnd: meta.loopEnd,
          },
          meta,
          rawCopy.buffer,
          false
        );
        onClose();
        return;
      }

      // 2) Korg .SET.zip / .zip Archive Entry
      if (libMeta.kind === 'zip-set') {
        const zipEntries = await indexZipLazily(fileObj);
        const match = zipEntries.find((z) => z.path === entry.path);
        if (!match) {
          throw new Error(t.soloSampleLoadErr);
        }

        // Handle .kmp by reading its keymap and extracting its linked .ksf sample from the same archive
        if (match.ext === '.kmp') {
          const kmpBuf = await match.readBytes();
          const kmp = parseKmpBuffer(kmpBuf, match.path);
          const candidateZone =
            [...kmp.zones].sort((a, b) => Math.abs(a.rootKey - 60) - Math.abs(b.rootKey - 60))[0] ||
            kmp.zones[0];
          const ksfEntries = zipEntries.filter((z) => z.ext === '.ksf' || z.ext === '.wav');
          const refName = (candidateZone?.ksfFilename || '').toLowerCase();
          const linkedSample =
            ksfEntries.find((z) => z.name.toLowerCase() === refName) ||
            ksfEntries.find((z) =>
              z.name.toLowerCase().replace(/\.[^.]+$/, '') ===
              entry.name.toLowerCase().replace(/\.[^.]+$/, '')
            ) ||
            ksfEntries[0];
          if (!linkedSample) {
            throw new Error(t.soloSampleLoadErr);
          }
          const smpBytes = await linkedSample.readBytes();
          const parsed =
            linkedSample.ext === '.wav'
              ? parseWavBuffer(smpBytes, linkedSample.name)
              : parseKsfBuffer(smpBytes, linkedSample.name);
          const sr = parsed.sampleRate || 44100;
          const audioBuf = ctx.createBuffer(1, parsed.pcmFloat32.length, sr);
          audioBuf.getChannelData(0).set(parsed.pcmFloat32);
          const rawCopy = new Float32Array(parsed.pcmFloat32.length);
          rawCopy.set(parsed.pcmFloat32);
          const meta: SoloCustomSampleMeta = {
            instrumentId: targetInstrumentId,
            name: kmp.name || entry.name,
            sourceType: 'wav',
            rootKey: candidateZone?.rootKey || parsed.rootKey || 60,
            sampleRate: sr,
            sizeBytes: rawCopy.byteLength,
            loopEnabled: parsed.loopEnabled,
            loopStart: parsed.loopEnabled ? parsed.loopStart / sr : undefined,
            loopEnd: parsed.loopEnabled ? parsed.loopEnd / sr : undefined,
            savedAt: Date.now(),
          };
          await onSelectEntryLoaded(
            {
              buffer: audioBuf,
              rootKey: meta.rootKey,
              loopEnabled: meta.loopEnabled,
              loopStart: meta.loopStart,
              loopEnd: meta.loopEnd,
            },
            meta,
            rawCopy.buffer,
            false
          );
          onClose();
          return;
        }

        const rawBytes = await match.readBytes();
        await decodeAndCommitBytes(ctx, rawBytes, entry.name, match.ext, targetInstrumentId, onSelectEntryLoaded);
        onClose();
        return;
      }

      // 3) Single saved audio library (.wav / .mp3 / .ogg / .pcm / .ksf)
      const rawBytes = await new Response(record.rawBlob).arrayBuffer();
      await decodeAndCommitBytes(ctx, rawBytes, entry.name, entry.ext, targetInstrumentId, onSelectEntryLoaded);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.soloSampleLoadErr;
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  };

  async function decodeAndCommitBytes(
    ctx: AudioContext,
    rawBytes: ArrayBuffer,
    name: string,
    ext: string,
    instId: SoloInstrumentId,
    commit: SoloLibrariesModalProps['onSelectEntryLoaded']
  ) {
    if (ext === '.ksf' || ext === '.pcm') {
      const parsed =
        ext === '.ksf'
          ? parseKsfBuffer(rawBytes, name)
          : {
              sampleRate: 44100,
              pcmFloat32: rawPcm16ToFloat32(rawBytes),
              rootKey: 60,
              loopEnabled: true,
              loopStart: 0,
              loopEnd: Math.floor(rawBytes.byteLength / 2),
            };
      if (parsed.pcmFloat32.length === 0) {
        throw new Error(t.soloSampleLoadErr);
      }
      const sr = parsed.sampleRate || 44100;
      const audioBuf = ctx.createBuffer(1, parsed.pcmFloat32.length, sr);
      audioBuf.getChannelData(0).set(parsed.pcmFloat32);
      const copy = new Float32Array(parsed.pcmFloat32.length);
      copy.set(parsed.pcmFloat32);
      const meta: SoloCustomSampleMeta = {
        instrumentId: instId,
        name,
        sourceType: 'wav',
        rootKey: parsed.rootKey || 60,
        sampleRate: sr,
        sizeBytes: copy.byteLength,
        loopEnabled: parsed.loopEnabled,
        loopStart: parsed.loopEnabled ? parsed.loopStart / sr : undefined,
        loopEnd: parsed.loopEnabled ? parsed.loopEnd / sr : undefined,
        savedAt: Date.now(),
      };
      await commit(
        {
          buffer: audioBuf,
          rootKey: meta.rootKey,
          loopEnabled: meta.loopEnabled,
          loopStart: meta.loopStart,
          loopEnd: meta.loopEnd,
        },
        meta,
        copy.buffer,
        false
      );
      return;
    }

    // Standard .wav / .mp3 / .ogg (with parseWavBuffer fallback)
    let audioBuf: AudioBuffer;
    let isEncoded = true;
    let saveBuf = rawBytes;
    let rootKey = 60;
    let loopEnabled = false;
    let loopStart: number | undefined;
    let loopEnd: number | undefined;

    try {
      audioBuf = await ctx.decodeAudioData(rawBytes.slice(0));
    } catch {
      if (ext === '.wav') {
        const parsed = parseWavBuffer(rawBytes, name);
        const sr = parsed.sampleRate || 44100;
        audioBuf = ctx.createBuffer(1, parsed.pcmFloat32.length, sr);
        audioBuf.getChannelData(0).set(parsed.pcmFloat32);
        const copy = new Float32Array(parsed.pcmFloat32.length);
        copy.set(parsed.pcmFloat32);
        saveBuf = copy.buffer;
        isEncoded = false;
        rootKey = parsed.rootKey || 60;
        loopEnabled = parsed.loopEnabled;
        loopStart = parsed.loopEnabled ? parsed.loopStart / sr : undefined;
        loopEnd = parsed.loopEnabled ? parsed.loopEnd / sr : undefined;
      } else {
        throw new Error(t.soloSampleLoadErr);
      }
    }

    const meta: SoloCustomSampleMeta = {
      instrumentId: instId,
      name,
      sourceType: ext === '.mp3' ? 'mp3' : 'wav',
      rootKey,
      sampleRate: audioBuf.sampleRate,
      sizeBytes: saveBuf.byteLength,
      loopEnabled,
      loopStart,
      loopEnd,
      savedAt: Date.now(),
    };
    await commit(
      { buffer: audioBuf, rootKey, loopEnabled, loopStart, loopEnd },
      meta,
      saveBuf,
      isEncoded
    );
  }

  const q = search.trim().toLowerCase();

  const filteredLibraries = useMemo(() => {
    if (!q) return libraries;
    return libraries
      .map((lib) => {
        if (lib.name.toLowerCase().includes(q)) return lib;
        const matchedEntries = lib.entries.filter((e) => e.name.toLowerCase().includes(q));
        if (matchedEntries.length === 0) return null;
        return { ...lib, entries: matchedEntries };
      })
      .filter((x): x is SoloSavedLibraryMeta => x !== null);
  }, [libraries, q]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-3 sm:p-5"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[86vh] flex flex-col gap-3 rounded-xl border border-[#22D3EE]/80 bg-gradient-to-b from-[#121822] via-[#0B0F16] to-[#06080C] p-4 text-[#F8FAFC] shadow-[0_24px_70px_rgba(0,0,0,0.94)]"
        onClick={(e) => e.stopPropagation()}
        dir={isRtl ? 'rtl' : 'ltr'}
        role="dialog"
        aria-modal="true"
        aria-label={t.soloLibsModalTitle}
      >
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            void handleImportFile(f);
            e.target.value = '';
          }}
        />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#1E293B] pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <FolderArchive className="w-5 h-5 text-[#22D3EE] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-[#ECFEFF] truncate">
                {t.soloLibsModalTitle}
              </h2>
              <p className="text-[11px] text-[#94A3B8] truncate">{t.soloLibsModalSubtitle}</p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={t.closeBtn}
            className="h-8 w-8 flex items-center justify-center rounded border border-[#334155] text-[#CBD5E1] hover:border-[#22D3EE] hover:text-[#22D3EE] disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action Row: Add New Library + Search */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-[#F5C451] bg-gradient-to-b from-[#3B2E0D] to-[#1C1505] hover:brightness-115 disabled:opacity-50 text-[#FEF08A] text-xs font-extrabold whitespace-nowrap cursor-pointer shrink-0"
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FolderPlus className="w-4 h-4" />
            )}
            <span>{t.soloLibAddBtn}</span>
          </button>

          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full h-10 rounded-lg border border-[#2C3A4E] bg-[#070A0F] ps-9 pe-3 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none focus:border-[#22D3EE]"
            />
          </div>
        </div>

        {busyLabel && (
          <div className="flex items-center gap-2 rounded-lg border border-[#1E6078] bg-[#071923] px-3 py-2 text-xs text-[#67E8F9]">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="truncate">{busyLabel}</span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-[#7C3227] bg-[#1D0D0A] px-3 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        )}

        {/* Saved Libraries List (Never overwrites previous libraries!) */}
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2 pr-0.5">
          {filteredLibraries.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-[#94A3B8] leading-relaxed border border-dashed border-[#243040] rounded-lg">
              {t.soloLibsEmpty}
            </div>
          ) : (
            filteredLibraries.map((lib) => {
              const isOpen = expandedId === lib.id || Boolean(q);
              const kindBadge =
                lib.kind === 'sf2' ? 'SF2' : lib.kind === 'zip-set' ? 'KORG .SET' : 'AUDIO';
              return (
                <div
                  key={lib.id}
                  className="rounded-lg border border-[#243040] bg-[#090D14] overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-[#0E1520] transition-colors">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen && !q ? null : lib.id)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-start cursor-pointer"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-[#22D3EE] shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs sm:text-sm font-extrabold text-[#F1F5F9] truncate">
                          {lib.name}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[#94A3B8] font-mono tabular-nums">
                          <span className="text-[#FDE68A]">{kindBadge}</span>
                          <span aria-hidden="true">·</span>
                          <span>{t.soloLibCount(lib.presetCount)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(lib.sizeBytes)}</span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteLibrary(lib.id)}
                      title={t.deleteTitle}
                      className="h-8 w-8 flex items-center justify-center rounded border border-[#45211C] bg-[#170C0A] text-[#FCA5A5] hover:border-[#F87171] disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isOpen && (
                    <div className="max-h-56 overflow-y-auto divide-y divide-[#161F2D] border-t border-[#1E293B] bg-[#05080D]">
                      {lib.entries.map((entry) => {
                        const isActive = activeSampleName === entry.name;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            disabled={busy}
                            onClick={() => void handlePickPreset(lib, entry)}
                            className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-[#0C2E3B] text-[#ECFEFF]'
                                : 'text-[#CBD5E1] hover:bg-[#0D1622]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Music
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  isActive ? 'text-[#22D3EE]' : 'text-[#64748B]'
                                }`}
                              />
                              <span className="font-semibold truncate">{entry.name}</span>
                            </div>
                            <span
                              className="font-mono text-[10px] text-[#67E8F9] shrink-0"
                              dir="ltr"
                            >
                              {lib.kind === 'sf2'
                                ? `B${entry.bank ?? 0}:P${(entry.program ?? 0) + 1}`
                                : entry.ext.replace('.', '').toUpperCase()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
