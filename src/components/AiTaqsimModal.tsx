import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  ChevronDown,
  ChevronUp,
  Cloud,
  Loader2,
  Mic,
  Pin,
  Play,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n/translations';
import { midiToNoteName } from '../engine/maqamat';
import { sliceAudioFileIntoTaqsimPack } from '../engine/taqsimAudioSlicer';
import {
  deleteTaqsimPack,
  saveTaqsimPack,
  type TaqsimAudioSlice,
  type TaqsimPackRecord,
} from '../engine/taqsimSliceDB';
import type { TaqsimSliceEngine, TaqsimSliceTelemetry } from '../engine/taqsimSliceEngine';
import type { SavedInstrument } from '../types/sampler';
import { formatKronosBankSlot } from './QuickKeypad';

interface AiTaqsimModalProps {
  open: boolean;
  onClose: () => void;
  engine: TaqsimSliceEngine;
  telemetry: TaqsimSliceTelemetry;
  packs: TaqsimPackRecord[];
  selectedPackId: string | null;
  onSelectPackId: (id: string | null) => void;
  onPacksChange: (next: TaqsimPackRecord[]) => void;
  instruments: SavedInstrument[];
  activeInstrumentId: string | null;
  onToast: (msg: string) => void;
}

const isIosDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
};

const formatDuration = (sec: number): string => {
  if (!Number.isFinite(sec) || sec <= 0) return '0.0s';
  return `${sec.toFixed(1)}s`;
};

export const AiTaqsimModal: React.FC<AiTaqsimModalProps> = ({
  open,
  onClose,
  engine,
  telemetry,
  packs,
  selectedPackId,
  onSelectPackId,
  onPacksChange,
  instruments,
  activeInstrumentId,
  onToast,
}) => {
  const { lang, isRtl } = useI18n();
  const isAr = lang !== 'en';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<'live' | 'upload'>('live');
  const [packName, setPackName] = useState('');
  const [slicing, setSlicing] = useState(false);
  const [slicePct, setSlicePct] = useState(0);
  const [sliceError, setSliceError] = useState<string | null>(null);
  const [expandedPackId, setExpandedPackId] = useState<string | null>(null);
  const [semitoneOffset, setSemitoneOffset] = useState<number>(0);
  const [centOffset, setCentOffset] = useState<number>(0);

  const selectedPack = useMemo(
    () => packs.find((p) => p.id === selectedPackId) ?? packs[0] ?? null,
    [packs, selectedPackId]
  );

  // Sync active pack to the audio engine safely inside useEffect (never inside setState!)
  useEffect(() => {
    engine.setPack(selectedPack);
  }, [engine, selectedPack]);

  useEffect(() => {
    if (open) {
      void engine.checkNeuralCloudStatus();
    }
  }, [engine, open]);

  // Default to upload tab when no packs exist yet
  useEffect(() => {
    if (open && packs.length === 0) {
      setTab('upload');
    }
  }, [open, packs.length]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSlicing(true);
    setSlicePct(5);
    setSliceError(null);
    try {
      const cleanName =
        packName.trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Taqsim Pack';
      const record = await sliceAudioFileIntoTaqsimPack(file, cleanName, (pct) => {
        setSlicePct(pct);
      });
      await saveTaqsimPack(record);
      const nextPacks = [record, ...packs.filter((p) => p.id !== record.id)];
      onPacksChange(nextPacks);
      onSelectPackId(record.id);
      setExpandedPackId(record.id);
      setPackName('');
      setSlicePct(100);
      onToast(
        isAr
          ? `تم حفظ العزفة الكاملة "${record.name}" (${formatDuration(record.totalDurationSec)})`
          : `Saved full continuous track "${record.name}" (${formatDuration(record.totalDurationSec)})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setSliceError(
        msg ||
          (isAr
            ? 'تعذر فك تشفير الملف الصوتي. جرّب ملف MP3 أو WAV أو MP4.'
            : 'Could not decode audio file. Try MP3, WAV, or MP4.')
      );
    } finally {
      setSlicing(false);
    }
  };

  const handleAssignPad = async (pack: TaqsimPackRecord, instId: string | null) => {
    const updated: TaqsimPackRecord = { ...pack, assignedInstrumentId: instId };
    await saveTaqsimPack(updated);

    const nextPacks: TaqsimPackRecord[] = [];
    for (const p of packs) {
      if (p.id === pack.id) {
        nextPacks.push(updated);
      } else if (instId && p.assignedInstrumentId === instId) {
        const cleared: TaqsimPackRecord = { ...p, assignedInstrumentId: null };
        void saveTaqsimPack(cleared);
        nextPacks.push(cleared);
      } else {
        nextPacks.push(p);
      }
    }
    onPacksChange(nextPacks);
    if (instId) {
      const inst = instruments.find((i) => i.id === instId);
      onToast(
        isAr
          ? `تم تثبيت "${pack.name}" على الـ Pad: ${inst?.name ?? ''}`
          : `Pinned "${pack.name}" to Pad: ${inst?.name ?? ''}`
      );
    } else {
      onToast(isAr ? 'تم فك ربط الـ Pad' : 'Unpinned from Pad');
    }
  };

  const handleDeletePack = async (id: string) => {
    await deleteTaqsimPack(id);
    if (telemetry.activePackId === id && telemetry.sessionActive) {
      engine.stopSession();
    }
    const next = packs.filter((p) => p.id !== id);
    onPacksChange(next);
    if (selectedPackId === id) {
      onSelectPackId(next[0]?.id ?? null);
    }
    if (expandedPackId === id) {
      setExpandedPackId(null);
    }
    onToast(isAr ? 'تم حذف حزمة التقسيمة' : 'Taqsim pack deleted');
  };

  const handlePreviewSlice = (pack: TaqsimPackRecord, slice: TaqsimAudioSlice) => {
    onSelectPackId(pack.id);
    engine.playSlicePreview(slice);
  };

  const handleToggleLive = () => {
    if (!selectedPack) {
      setTab('upload');
      return;
    }
    if (telemetry.sessionActive) {
      engine.stopSession();
      return;
    }
    const targetPadId = selectedPack.assignedInstrumentId ?? activeInstrumentId;
    engine.startSession(targetPadId, selectedPack);
  };

  const handleToggleSimulation = () => {
    if (!selectedPack) {
      setTab('upload');
      return;
    }
    if (telemetry.simulationActive) {
      engine.stopSession();
      return;
    }
    const targetPadId = selectedPack.assignedInstrumentId ?? activeInstrumentId;
    engine.startVirtualSimulation(targetPadId, selectedPack);
  };

  const rmsPct = Math.min(100, Math.round((telemetry.rms / 0.12) * 100));
  const thresholdPct = Math.min(100, Math.round((telemetry.silenceThreshold / 0.12) * 100));
  const outPct = Math.min(100, Math.round(telemetry.outputLevel * 100));
  const shiftFormatted = `${telemetry.lastPitchShiftSemitones >= 0 ? '+' : ''}${telemetry.lastPitchShiftSemitones.toFixed(1)} st`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isAr ? 'التقسيم الحي بالصوت الأصلي' : 'Live Original Audio Taqsim'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92dvh] rounded-xl border border-[#2B4B5F] bg-gradient-to-b from-[#0E161E] via-[#090F15] to-[#06090D] shadow-[0_24px_80px_rgba(0,0,0,0.92),0_0_40px_rgba(6,182,212,0.14)] flex flex-col overflow-hidden text-[#E2E8F0]"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#1E3545] bg-gradient-to-r from-[#0A1D29] via-[#0E1721] to-[#1A160B]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg border border-[#22D3EE]/60 bg-[#083344]/80 flex items-center justify-center shrink-0">
              <AudioWaveform className="w-4 h-4 text-[#67E8F9]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
                  {isAr ? 'التقسيم الحي بالصوت الأصلي' : 'AI Taqsim · Original Audio'}
                </h2>
                <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded bg-[#064E3B]/70 border border-[#34D399]/50 text-[#6EE7B7] text-[9px] font-bold whitespace-nowrap">
                  {isAr ? 'صوت العازف الحقيقي · بدون MIDI' : 'Real Audio · No MIDI'}
                </span>
              </div>
              <p className="text-[11px] text-[#94A3B8] truncate">
                {isAr
                  ? 'يستنسخ خامة صوت العازف كآلة حية ويعيد نوتات المغني ثم يرتجل عليها في نفس المقام'
                  : 'Clones the musician timbre into a live sampler to echo & improvise brand-new maqam melodies'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="w-8 h-8 rounded-lg border border-[#334155] bg-[#0F172A] hover:border-[#67E8F9] text-[#CBD5E1] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="shrink-0 grid grid-cols-2 gap-1.5 p-2 border-b border-[#1A2936] bg-[#070B10]">
          <button
            type="button"
            onClick={() => setTab('live')}
            className={`h-9 rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
              tab === 'live'
                ? 'bg-gradient-to-b from-[#0891B2] to-[#0E7490] border-[#67E8F9] text-white shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                : 'bg-[#0C1219] border-[#243442] text-[#94A3B8] hover:border-[#38BDF8]'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>{isAr ? 'الموال المباشر' : 'Live Session'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`h-9 rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
              tab === 'upload'
                ? 'bg-gradient-to-b from-[#D97706] to-[#92400E] border-[#FDE047] text-white shadow-[0_0_12px_rgba(245,158,11,0.35)]'
                : 'bg-[#0C1219] border-[#243442] text-[#94A3B8] hover:border-[#F59E0B]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {isAr ? `العزفات (${packs.length})` : `Tracks (${packs.length})`}
            </span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3">
          {tab === 'live' ? (
            <>
              {/* 3-Stage Flow Strip */}
              <div className="grid grid-cols-3 gap-1.5">
                <div
                  className={`rounded-lg border px-2 py-2 text-center transition-all ${
                    telemetry.stage === 'intro'
                      ? 'border-[#FDE047] bg-[#3B2506] text-[#FEF08A] shadow-[0_0_14px_rgba(250,204,21,0.35)]'
                      : 'border-[#1E2E3D] bg-[#0B1219] text-[#64748B]'
                  }`}
                >
                  <div className="text-[10px] font-mono opacity-80">01</div>
                  <div className="text-[11px] font-extrabold truncate">
                    {isAr ? 'المقدمة الأصلية' : 'Original Intro'}
                  </div>
                </div>
                <div
                  className={`rounded-lg border px-2 py-2 text-center transition-all ${
                    telemetry.stage === 'listening'
                      ? 'border-[#34D399] bg-[#063225] text-[#A7F3D0] shadow-[0_0_14px_rgba(52,211,153,0.35)] animate-pulse'
                      : 'border-[#1E2E3D] bg-[#0B1219] text-[#64748B]'
                  }`}
                >
                  <div className="text-[10px] font-mono opacity-80">02</div>
                  <div className="text-[11px] font-extrabold truncate">
                    {isAr ? 'يستمع للمغني' : 'Listening'}
                  </div>
                </div>
                <div
                  className={`rounded-lg border px-2 py-2 text-center transition-all ${
                    telemetry.stage === 'replying'
                      ? 'border-[#22D3EE] bg-[#062C3B] text-[#ECFEFF] shadow-[0_0_14px_rgba(34,211,238,0.35)]'
                      : 'border-[#1E2E3D] bg-[#0B1219] text-[#64748B]'
                  }`}
                >
                  <div className="text-[10px] font-mono opacity-80">03</div>
                  <div className="text-[11px] font-extrabold truncate">
                    {isAr ? 'محاكاة + ارتجال حي' : 'Echo & Improvise'}
                    {telemetry.turnCount > 0 ? ` (${telemetry.turnCount})` : ''}
                  </div>
                </div>
              </div>

              {/* Active Pack Selector + Main Start/Stop */}
              <div className="rounded-lg border border-[#1F3444] bg-[#0B131B] p-3 space-y-2.5">
                {packs.length === 0 ? (
                  <div className="text-center py-4 space-y-2">
                    <p className="text-xs text-[#94A3B8]">
                      {isAr
                        ? 'لا توجد حزم صوتية مقطعة بعد. ارفع ملف MP3 أو WAV أو MP4 للبدء.'
                        : 'No audio packs yet. Upload an MP3, WAV, or MP4 file to slice.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('upload')}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-[#FDE047] bg-[#452B07] text-[#FEF08A] text-xs font-extrabold cursor-pointer hover:bg-[#5C3A0B]"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isAr ? 'رفع عزفة كاملة' : 'Upload Full Track'}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <select
                        value={selectedPack?.id ?? ''}
                        onChange={(e) => onSelectPackId(e.target.value || null)}
                        className="flex-1 h-10 rounded-lg border border-[#2C4658] bg-[#060B10] px-2.5 text-xs font-bold text-white outline-none focus:border-[#22D3EE]"
                      >
                        {packs.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} —{' '}
                            {p.isFullTrack || p.sliceCount === 1
                              ? isAr
                                ? 'عزفة كاملة'
                                : 'Full Track'
                              : `${p.sliceCount} ${isAr ? 'مقاطع' : 'slices'}`}{' '}
                            ({formatDuration(p.totalDurationSec)})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={handleToggleLive}
                        className={`h-10 px-5 rounded-lg border text-xs font-extrabold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-all ${
                          telemetry.sessionActive
                            ? 'bg-gradient-to-b from-[#DC2626] to-[#991B1B] border-[#FCA5A5] text-white shadow-[0_0_14px_rgba(239,68,68,0.45)]'
                            : 'bg-gradient-to-b from-[#06B6D4] to-[#0E7490] border-[#A5F3FC] text-[#041319] shadow-[0_0_14px_rgba(34,211,238,0.4)] hover:brightness-110'
                        }`}
                      >
                        {telemetry.sessionActive ? (
                          <>
                            <Square className="w-3.5 h-3.5 fill-current" />
                            <span>{isAr ? 'إيقاف الجلسة' : 'Stop Session'}</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>{isAr ? 'تشغيل المقدمة والبدء' : 'Play Intro & Listen'}</span>
                          </>
                        )}
                      </button>
                      {telemetry.sessionActive &&
                        !telemetry.simulationActive &&
                        (telemetry.stage === 'intro' || telemetry.stage === 'replying') && (
                          <button
                            type="button"
                            onClick={() => engine.switchToListening()}
                            className="h-10 px-3.5 rounded-lg border border-[#34D399] bg-[#064E3B] text-[#A7F3D0] hover:bg-[#047857] text-xs font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <Mic className="w-3.5 h-3.5" />
                            <span>{isAr ? 'استماع' : 'Listen'}</span>
                          </button>
                        )}
                    </div>

                    {/* Hybrid Engine Mode Toggle: Zero-Latency Live vs Cloud Neural Studio */}
                    <div className="rounded-lg border border-[#1E3B4B] bg-[#060D14] p-2 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold text-[#A5F3FC]">
                          {isAr ? 'وضع المحرك الهجين (Hybrid AI Engine)' : 'Hybrid AI Engine Mode'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold border ${
                            telemetry.neuralCloudAvailable
                              ? 'bg-[#052E16] border-[#34D399]/60 text-[#6EE7B7]'
                              : 'bg-[#1E293B] border-[#475569] text-[#CBD5E1]'
                          }`}
                        >
                          <Cloud className="w-2.5 h-2.5" />
                          <span>
                            {telemetry.neuralCloudAvailable
                              ? isAr
                                ? `MusicGen متصل (${telemetry.neuralProvider})`
                                : `MusicGen Ready (${telemetry.neuralProvider})`
                              : isAr
                                ? 'احتياطي لحظي تلقائي (Live Fallback)'
                                : 'Auto Live Fallback'}
                          </span>
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => engine.setEngineMode('live')}
                          className={`h-8 px-2.5 rounded-md border text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                            telemetry.engineMode === 'live'
                              ? 'bg-gradient-to-b from-[#06B6D4] to-[#0E7490] border-[#A5F3FC] text-[#041319] shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                              : 'bg-[#0A151F] border-[#1F3A4A] text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          <Zap className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {isAr ? 'الوضع اللحظي المباشر (Live)' : 'Zero-Latency Live'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => engine.setEngineMode('neural')}
                          className={`h-8 px-2.5 rounded-md border text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                            telemetry.engineMode === 'neural'
                              ? 'bg-gradient-to-b from-[#A855F7] to-[#6B21A8] border-[#E9D5FF] text-white shadow-[0_0_10px_rgba(168,85,247,0.45)]'
                              : 'bg-[#0A151F] border-[#1F3A4A] text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          <Cloud className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {isAr ? 'الوضع العصبي الفائق (Neural Studio)' : 'Neural Studio (MusicGen)'}
                          </span>
                        </button>
                      </div>
                      <p className="text-[9px] text-[#94A3B8] leading-snug">
                        {telemetry.engineMode === 'neural'
                          ? isAr
                            ? 'يرسل آخر 4 ثوانٍ من صوت المغني عبر الخادم لتوليد رد عصبي بجودة استوديو (MusicGen)، ويعود تلقائياً للدمج اللحظي إذا لم يتوفر مفتاح سحابي أو انقطع الإنترنت.'
                            : 'Sends the last 4s of vocals to the server MusicGen proxy, and seamlessly falls back to Live Phrase Stitching if unconfigured or offline.'
                          : isAr
                            ? 'يدمج 2–3 عبارات حقيقية متصلة (2–4 ثوانٍ) بتداخل 150ms عميق واختيار Gemini Maestro الفوري دون أي تأخير في اللايف.'
                            : 'Stitches 2–3 real continuous phrases (2–4s) with a deep 150ms crossfade selected instantly by Gemini Maestro.'}
                      </p>
                      {(telemetry.lastUsedEngine !== 'none' || telemetry.phraseBankCount > 0 || telemetry.neuralBusy) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[9px] font-bold">
                          <span className="px-1.5 py-0.5 rounded bg-[#063225] border border-[#34D399]/50 text-[#6EE7B7]">
                            {isAr ? `تداخل ${telemetry.crossfadeMs}ms` : `${telemetry.crossfadeMs}ms Crossfade`}
                          </span>
                          {telemetry.phraseBankCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-[#0A1D29] border border-[#1E4B63] text-[#7DD3FC]">
                              {isAr ? `${telemetry.phraseBankCount} عبارة جاهزة` : `${telemetry.phraseBankCount} phrases`}
                            </span>
                          )}
                          {telemetry.neuralBusy && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#3B0764] border border-[#C084FC] text-[#F3E8FF] animate-pulse">
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              {isAr ? 'توليد عصبي...' : 'Generating...'}
                            </span>
                          )}
                          {!telemetry.neuralBusy && telemetry.lastUsedEngine !== 'none' && (
                            <span
                              className={`px-1.5 py-0.5 rounded border ${
                                telemetry.lastUsedEngine === 'neural-cloud'
                                  ? 'bg-[#3B0764] border-[#C084FC] text-[#F3E8FF]'
                                  : telemetry.lastUsedEngine === 'stitch-gemini'
                                    ? 'bg-[#0C4A6E] border-[#38BDF8] text-[#E0F2FE]'
                                    : 'bg-[#3B2506] border-[#FDE047]/60 text-[#FEF08A]'
                              }`}
                            >
                              {telemetry.lastUsedEngine === 'neural-cloud'
                                ? 'MusicGen Cloud'
                                : telemetry.lastUsedEngine === 'stitch-gemini'
                                  ? 'Gemini Maestro'
                                  : isAr
                                    ? 'دمج محلي فوري'
                                    : 'Local Stitch'}
                            </span>
                          )}
                        </div>
                      )}
                      {telemetry.maqamAnalysisAr && (
                        <p className="text-[10px] text-[#FEF08A] bg-[#1C160B] border border-[#4B3816] rounded px-2 py-1">
                          {telemetry.maqamAnalysisAr}
                        </p>
                      )}
                    </div>

                    {/* Manual Pitch & Virtual Test Bar */}
                    <div className="flex flex-wrap items-center gap-2 bg-[#09090C] border border-[#2D2513] rounded-lg p-2" dir="ltr">
                      <span className="text-[10px] font-bold text-[#FDE047] uppercase px-1">
                        {isAr ? 'ضبط الطبقة (Pitch)' : 'Pitch Controls'}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.max(-12, semitoneOffset - 1);
                            setSemitoneOffset(next);
                            engine.setManualPitch(next, centOffset);
                          }}
                          className="h-7 px-2 rounded bg-[#1C160B] hover:bg-[#2D2513] border border-[#4B3816] text-[#FEF08A] text-xs font-bold cursor-pointer"
                        >
                          -1 st
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.min(12, semitoneOffset + 1);
                            setSemitoneOffset(next);
                            engine.setManualPitch(next, centOffset);
                          }}
                          className="h-7 px-2 rounded bg-[#1C160B] hover:bg-[#2D2513] border border-[#4B3816] text-[#FEF08A] text-xs font-bold cursor-pointer"
                        >
                          +1 st
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = centOffset <= -50 ? -50 : -50;
                            setCentOffset(next);
                            engine.setManualPitch(semitoneOffset, next);
                          }}
                          className={`h-7 px-2 rounded border text-xs font-bold cursor-pointer ${
                            centOffset === -50
                              ? 'bg-[#0E7490] border-[#67E8F9] text-white'
                              : 'bg-[#1C160B] hover:bg-[#2D2513] border-[#4B3816] text-[#A5F3FC]'
                          }`}
                        >
                          -50¢
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = centOffset >= 50 ? 50 : 50;
                            setCentOffset(next);
                            engine.setManualPitch(semitoneOffset, next);
                          }}
                          className={`h-7 px-2 rounded border text-xs font-bold cursor-pointer ${
                            centOffset === 50
                              ? 'bg-[#0E7490] border-[#67E8F9] text-white'
                              : 'bg-[#1C160B] hover:bg-[#2D2513] border-[#4B3816] text-[#A5F3FC]'
                          }`}
                        >
                          +50¢
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSemitoneOffset(0);
                            setCentOffset(0);
                            engine.setManualPitch(0, 0);
                          }}
                          className="h-7 px-2.5 rounded bg-[#3A1010] hover:bg-[#5A1515] border border-[#FCA5A5] text-[#FECACA] text-xs font-extrabold cursor-pointer"
                        >
                          0 (تصفير)
                        </button>
                        <span className="font-mono text-xs font-bold text-[#34D399] px-2 bg-black/60 rounded border border-[#10B981]/40">
                          {(semitoneOffset + centOffset / 100) >= 0 ? '+' : ''}
                          {(semitoneOffset + centOffset / 100).toFixed(centOffset !== 0 ? 1 : 0)} st
                        </span>
                      </div>

                      {selectedPack && (
                        <button
                          type="button"
                          onClick={() => engine.startVirtualSimulation(activeInstrumentId, selectedPack)}
                          className="ml-auto h-7 px-3 rounded bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:brightness-110 border border-[#FDE047] text-[#0A0805] text-xs font-extrabold flex items-center gap-1 cursor-pointer shadow"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{isAr ? 'تجربة محاسبة افتراضية (اختبار مؤقت)' : 'Virtual Singer Test'}</span>
                        </button>
                      )}
                    </div>

                    {/* Full Continuous Track Progress Bar */}
                    {telemetry.totalDurationSec > 0 && (
                      <div>
                        <div className="flex items-center justify-between text-[10px] font-bold mb-1">
                          <span className="text-[#FDE047]">
                            {isAr ? 'موضع العزفة الكاملة المتصلة' : 'Full Track Progress'}
                          </span>
                          <span dir="ltr" className="font-mono text-[#CBD5E1]">
                            {formatDuration(telemetry.cursorSec)} /{' '}
                            {formatDuration(telemetry.totalDurationSec)}
                            {telemetry.introEndSec > 0 &&
                              telemetry.introEndSec < telemetry.totalDurationSec - 0.5 && (
                                <span className="text-[#94A3B8]">
                                  {' '}
                                  ({isAr ? 'مقدمة' : 'intro'} {formatDuration(telemetry.introEndSec)})
                                </span>
                              )}
                          </span>
                        </div>
                        <div className="relative h-2.5 rounded-full bg-black/70 border border-[#3F3317] overflow-hidden">
                          <div
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round(
                                  (telemetry.cursorSec / Math.max(0.1, telemetry.totalDurationSec)) * 100
                                )
                              )}%`,
                            }}
                            className="h-full bg-gradient-to-r from-[#F59E0B] via-[#FDE047] to-[#22D3EE] transition-all duration-100"
                          />
                          {telemetry.introEndSec > 0 &&
                            telemetry.introEndSec < telemetry.totalDurationSec - 0.5 && (
                              <div
                                style={{
                                  left: `${Math.min(
                                    100,
                                    Math.round(
                                      (telemetry.introEndSec /
                                        Math.max(0.1, telemetry.totalDurationSec)) *
                                        100
                                    )
                                  )}%`,
                                }}
                                title={isAr ? 'نهاية المقدمة وبداية الاستماع' : 'Intro handoff'}
                                className="absolute top-0 bottom-0 w-0.5 bg-white"
                              />
                            )}
                        </div>
                      </div>
                    )}

                    {/* Live Meters */}
                    <div className="space-y-2 pt-1">
                      <div>
                        <div className="flex items-center justify-between text-[10px] font-bold mb-1">
                          <span className="text-[#6EE7B7]">
                            {isAr ? 'مستوى صوت الميكروفون (المغني)' : 'Microphone Level (Singer)'}
                          </span>
                          <span dir="ltr" className="font-mono text-[#94A3B8]">
                            {telemetry.listening || telemetry.simulationActive
                              ? `${telemetry.silenceElapsedMs} / 500 ms`
                              : isAr
                                ? 'مغلق'
                                : 'standby'}
                          </span>
                        </div>
                        <div className="relative h-2.5 rounded-full bg-black/70 border border-[#1E3A32] overflow-hidden">
                          <div
                            style={{ width: `${rmsPct}%` }}
                            className="h-full bg-gradient-to-r from-[#10B981] via-[#34D399] to-[#FDE047] transition-all duration-75"
                          />
                          <div
                            style={{ left: `${thresholdPct}%` }}
                            title={isAr ? 'حد الصمت' : 'Silence threshold'}
                            className="absolute top-0 bottom-0 w-0.5 bg-white/90"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-[10px] font-bold mb-1 gap-2">
                          <span className="text-[#67E8F9] truncate">
                            {isAr ? 'بنك النغمات الحقيقي' : 'Real Multi-Pitch Bank'}
                            {telemetry.bankNoteCount > 0 && (
                              <span dir="ltr" className="text-[#94A3B8] font-mono font-normal">
                                {' '}
                                ({telemetry.bankNoteCount} {isAr ? 'نغمة' : 'notes'} · ±{telemetry.maxAppliedShiftSemitones.toFixed(1)}/1.5 st)
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {telemetry.activePlayingNoteName && (
                              <span
                                className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-extrabold ${
                                  telemetry.playingPart === 'improv'
                                    ? 'bg-[#3B2506] border border-[#FDE047] text-[#FEF08A]'
                                    : 'bg-[#083344] border border-[#22D3EE] text-[#A5F3FC]'
                                }`}
                              >
                                {telemetry.playingPart === 'improv'
                                  ? isAr
                                    ? 'ارتجال'
                                    : 'Improv'
                                  : isAr
                                    ? 'محاكاة'
                                    : 'Echo'}{' '}
                                · {telemetry.activePlayingNoteName}
                              </span>
                            )}
                            {selectedPack && !telemetry.sessionActive && (
                              <button
                                type="button"
                                onClick={() => engine.previewClonedInstrumentNote(selectedPack)}
                                className="h-5 px-2 rounded border border-[#22D3EE]/60 bg-[#083344] text-[#A5F3FC] hover:bg-[#0E7490] hover:text-white text-[9px] font-bold cursor-pointer whitespace-nowrap"
                              >
                                {isAr ? 'معاينة البنك' : 'Test Bank'}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="h-2.5 rounded-full bg-black/70 border border-[#164E63] overflow-hidden">
                          <div
                            style={{ width: `${outPct}%` }}
                            className="h-full bg-gradient-to-r from-[#06B6D4] via-[#67E8F9] to-[#FEF08A] transition-all duration-75"
                          />
                        </div>
                        {telemetry.bankNoteLabels.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 mt-1.5">
                            <span className="text-[9px] font-bold text-[#94A3B8]">
                              {isAr ? 'العينات الحقيقية:' : 'Real pitches:'}
                            </span>
                            {telemetry.bankNoteLabels.map((lbl, idx) => (
                              <span
                                key={`bk_${idx}`}
                                className="px-1.5 py-0.5 rounded bg-[#0A1D29] border border-[#1E4B63] text-[#7DD3FC] text-[9px] font-bold"
                              >
                                {lbl}
                              </span>
                            ))}
                            <span className="px-1.5 py-0.5 rounded bg-[#063225] border border-[#34D399]/50 text-[#6EE7B7] text-[9px] font-bold">
                              {isAr ? `Crossfade ${telemetry.crossfadeMs}ms` : `${telemetry.crossfadeMs}ms Crossfade`}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Live Note-by-Note Transcription -> Echo -> Improvise Strip */}
                      {(telemetry.transcribedNotes.length > 0 ||
                        telemetry.echoNotes.length > 0 ||
                        telemetry.improvNotes.length > 0) && (
                        <div className="rounded-lg border border-[#1D3546] bg-[#060C12] p-2 space-y-1.5 text-[10px]">
                          {telemetry.transcribedNotes.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="font-extrabold text-[#6EE7B7] shrink-0">
                                {isAr ? 'نوتات المغني:' : 'Singer:'}
                              </span>
                              {telemetry.transcribedNotes.map((n, i) => (
                                <span
                                  key={`tr_${i}`}
                                  className="px-1.5 py-0.5 rounded bg-[#063225] border border-[#34D399]/50 text-[#A7F3D0] font-bold"
                                >
                                  {n}
                                </span>
                              ))}
                            </div>
                          )}
                          {telemetry.echoNotes.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="font-extrabold text-[#67E8F9] shrink-0">
                                {isAr ? '١. المحاكاة:' : '1. Echo:'}
                              </span>
                              {telemetry.echoNotes.map((n, i) => (
                                <span
                                  key={`ec_${i}`}
                                  className="px-1.5 py-0.5 rounded bg-[#062B3A] border border-[#22D3EE]/60 text-[#CFFAFE] font-bold"
                                >
                                  {n}
                                </span>
                              ))}
                            </div>
                          )}
                          {telemetry.improvNotes.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="font-extrabold text-[#FDE047] shrink-0">
                                {isAr
                                  ? `٢. ارتجال (${telemetry.detectedMaqamAr}):`
                                  : `2. Improv (${telemetry.detectedMaqamEn}):`}
                              </span>
                              {telemetry.improvNotes.map((n, i) => (
                                <span
                                  key={`im_${i}`}
                                  className="px-1.5 py-0.5 rounded bg-[#362205] border border-[#F59E0B]/70 text-[#FEF08A] font-bold"
                                >
                                  {n}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 3 Pitch Readouts */}
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div className="rounded-lg border border-[#1D3242] bg-[#070C12] p-2 text-center">
                        <div className="text-[10px] text-[#94A3B8] font-bold">
                          {isAr ? 'نوتة المغني الآن' : 'Singer Live'}
                        </div>
                        <div
                          dir="ltr"
                          className="font-mono text-base font-extrabold text-[#6EE7B7] leading-tight mt-0.5"
                        >
                          {telemetry.detectedNoteName}
                        </div>
                        <div dir="ltr" className="font-mono text-[10px] text-[#64748B]">
                          {telemetry.detectedHz > 0 ? `${telemetry.detectedHz.toFixed(0)} Hz` : '--'}
                        </div>
                      </div>

                      <div className="rounded-lg border border-[#1D3242] bg-[#070C12] p-2 text-center">
                        <div className="text-[10px] text-[#94A3B8] font-bold">
                          {isAr ? 'قرار المغني (الركوز)' : 'Resting Note'}
                        </div>
                        <div
                          dir="ltr"
                          className="font-mono text-base font-extrabold text-[#FDE047] leading-tight mt-0.5"
                        >
                          {telemetry.singerRestingNoteName}
                        </div>
                        <div dir="ltr" className="font-mono text-[10px] text-[#64748B]">
                          {telemetry.singerRestingHz > 0
                            ? `${telemetry.singerRestingHz.toFixed(0)} Hz`
                            : '--'}
                        </div>
                      </div>

                      <div className="rounded-lg border border-[#1D3242] bg-[#070C12] p-2 text-center">
                        <div className="text-[10px] text-[#94A3B8] font-bold">
                          {isAr ? 'مطابقة الطبقة' : 'Pitch Shift'}
                        </div>
                        <div
                          dir="ltr"
                          className="font-mono text-base font-extrabold text-[#67E8F9] leading-tight mt-0.5"
                        >
                          {shiftFormatted}
                        </div>
                        <div dir="ltr" className="font-mono text-[10px] text-[#64748B]">
                          {telemetry.lastPlaybackRate.toFixed(2)}x
                        </div>
                      </div>
                    </div>

                    {/* Mic Sensitivity Slider */}
                    <div className="pt-1 border-t border-[#162733]">
                      <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                        <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                          <SlidersHorizontal className="w-3 h-3 text-[#67E8F9]" />
                          {isAr ? 'حساسية الميكروفون (حد الصمت)' : 'Mic Silence Threshold'}
                        </span>
                        <span dir="ltr" className="font-mono text-[#FDE047]">
                          {telemetry.silenceThreshold.toFixed(3)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.008}
                        max={0.09}
                        step={0.002}
                        value={telemetry.silenceThreshold}
                        onChange={(e) => engine.setSilenceThreshold(Number(e.target.value))}
                        className="w-full accent-[#22D3EE] cursor-pointer"
                      />
                    </div>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Upload & Slice Box */}
              <div className="rounded-lg border border-dashed border-[#D97706]/70 bg-[#141008]/90 p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    placeholder={
                      isAr
                        ? 'اسم التقسيمة (مثال: تقسيمة ناي بياتي)'
                        : 'Pack name (e.g. Bayati Nay Solo)'
                    }
                    className="flex-1 h-10 rounded-lg border border-[#4B3816] bg-[#0A0805] px-3 text-xs text-white placeholder-[#786544] outline-none focus:border-[#FDE047]"
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="*/*"
                    onChange={(e) => void handleFileChange(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={slicing}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-10 px-4 rounded-lg border border-[#FDE047] bg-gradient-to-b from-[#F59E0B] to-[#B45309] text-[#090704] text-xs font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    {slicing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{isAr ? `جاري التقطيع ${slicePct}%` : `Slicing ${slicePct}%`}</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isAr ? 'رفع ملف صوت أو فيديو' : 'Upload Audio / Video'}</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-[#D6C39B] leading-relaxed">
                  {isAr
                    ? 'يدعم MP3 / WAV / MP4 / MOV / WebM. يحتفظ بالعزفة الكاملة المتصلة للعازف دون تقطيع قصير (حتى دقيقتين)، يبدأ بالمقدمة، يستمع للمغني، ثم يكمل العزفة بسلاسة من حيث توقف مع مطابقة الطبقة الصوتية باستمرار.'
                    : 'Supports MP3 / WAV / MP4 / MOV / WebM. Stores the full continuous track (up to 2 min) without chopping into short snippets, plays the intro, listens to the singer, then seamlessly resumes right from where it paused with live pitch matching.'}
                </p>

                {slicing && (
                  <div className="h-2 rounded-full bg-black/70 overflow-hidden border border-[#FDE047]/40">
                    <div
                      style={{ width: `${slicePct}%` }}
                      className="h-full bg-gradient-to-r from-[#F59E0B] to-[#FEF08A] transition-all duration-150"
                    />
                  </div>
                )}

                {sliceError && (
                  <div className="rounded-md border border-[#F87171]/70 bg-[#2C0B0B] px-2.5 py-1.5 text-[11px] font-bold text-[#FECACA]">
                    {sliceError}
                  </div>
                )}
              </div>

              {/* Saved Audio Slice Packs */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-extrabold text-[#CBD5E1]">
                  <span>
                    {isAr ? `الحزم الصوتية المحفوظة (${packs.length})` : `Saved Audio Packs (${packs.length})`}
                  </span>
                </div>

                {packs.length === 0 ? (
                  <div className="rounded-lg border border-[#1E2E3D] bg-[#090F15] p-5 text-center text-xs text-[#64748B]">
                    {isAr
                      ? 'لا توجد تقاسيم مقطعة محفوظة في ذاكرة الجهاز بعد.'
                      : 'No sliced audio packs saved offline yet.'}
                  </div>
                ) : (
                  packs.map((pack) => {
                    const isSelected = selectedPack?.id === pack.id;
                    const isExpanded = expandedPackId === pack.id;
                    return (
                      <div
                        key={pack.id}
                        className={`rounded-lg border transition-all overflow-hidden ${
                          isSelected
                            ? 'border-[#22D3EE] bg-[#091821]'
                            : 'border-[#1E3140] bg-[#0A1118]'
                        }`}
                      >
                        <div className="p-2.5 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPackId((cur) => (cur === pack.id ? null : pack.id))
                              }
                              className="flex-1 min-w-0 text-start cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs sm:text-sm font-extrabold text-white truncate">
                                  {pack.name}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-[#67E8F9] shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                                )}
                              </div>
                              <div className="text-[10px] text-[#94A3B8] truncate mt-0.5">
                                {pack.isFullTrack || pack.sliceCount === 1
                                  ? `${isAr ? 'عزفة كاملة متصلة' : 'Full Continuous Track'}${
                                      pack.introEndSec
                                        ? ` · ${isAr ? 'مقدمة' : 'intro'} ${formatDuration(pack.introEndSec)}`
                                        : ''
                                    }`
                                  : `${pack.sliceCount} ${isAr ? 'مقاطع' : 'slices'}`}{' '}
                                · {formatDuration(pack.totalDurationSec)} · {pack.sourceFileName}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectPackId(pack.id);
                                  setTab('live');
                                }}
                                className={`h-7 px-2.5 rounded border text-[10px] font-extrabold cursor-pointer ${
                                  isSelected
                                    ? 'border-[#67E8F9] bg-[#0891B2] text-white'
                                    : 'border-[#2B4B5F] bg-[#0D1E2A] text-[#7DD3FC] hover:border-[#22D3EE]'
                                }`}
                              >
                                {isSelected
                                  ? isAr
                                    ? 'مفعّل'
                                    : 'Active'
                                  : isAr
                                    ? 'استخدام'
                                    : 'Use Live'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeletePack(pack.id)}
                                title={isAr ? 'حذف' : 'Delete'}
                                className="w-7 h-7 rounded border border-[#4B2323] bg-[#1F0D0D] text-[#FCA5A5] hover:border-[#F87171] flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Pin to Main-Screen Pad */}
                          <div className="flex items-center gap-2 pt-1 border-t border-[#182836]">
                            <Pin className="w-3 h-3 text-[#FDE047] shrink-0" />
                            <span className="text-[10px] font-bold text-[#CBD5E1] whitespace-nowrap">
                              {isAr ? 'تثبيت على Pad:' : 'Pin to Pad:'}
                            </span>
                            <select
                              value={pack.assignedInstrumentId ?? ''}
                              onChange={(e) =>
                                void handleAssignPad(pack, e.target.value || null)
                              }
                              className="flex-1 h-7 rounded border border-[#2B4052] bg-[#060B10] px-2 text-[10px] font-bold text-white outline-none focus:border-[#FDE047]"
                            >
                              <option value="">
                                {isAr ? '— غير مثبت —' : '— Not pinned —'}
                              </option>
                              {instruments.map((inst) => (
                                <option key={inst.id} value={inst.id}>
                                  {formatKronosBankSlot(inst.programNumber)} · {inst.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Individual Original Audio Slices List */}
                        {isExpanded && (
                          <div className="border-t border-[#1A2F3F] bg-[#060C11] p-2 space-y-1 max-h-56 overflow-y-auto">
                            {pack.slices.map((slice) => {
                              const isPlayingThis =
                                telemetry.activePackId === pack.id &&
                                telemetry.activeSliceIndex === slice.index;
                              return (
                                <div
                                  key={slice.id}
                                  className={`flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 ${
                                    isPlayingThis
                                      ? 'border-[#FDE047] bg-[#2D1F07]'
                                      : 'border-[#162735] bg-[#091219]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold whitespace-nowrap ${
                                        slice.index === 0
                                          ? 'bg-[#78350F] text-[#FEF08A] border border-[#F59E0B]/60'
                                          : 'bg-[#083344] text-[#A5F3FC] border border-[#22D3EE]/40'
                                      }`}
                                    >
                                      {pack.isFullTrack || pack.sliceCount === 1
                                        ? isAr
                                          ? 'العزفة الكاملة'
                                          : 'Full Track'
                                        : slice.index === 0
                                          ? isAr
                                            ? '#1 المقدمة'
                                            : '#1 Intro'
                                          : `#${slice.index + 1} ${isAr ? 'رد' : 'Reply'}`}
                                    </span>
                                    <span
                                      dir="ltr"
                                      className="font-mono text-[10px] font-bold text-[#E2E8F0] truncate"
                                    >
                                      {midiToNoteName(slice.dominantMidi)} ·{' '}
                                      {Math.round(slice.dominantHz)}Hz ·{' '}
                                      {formatDuration(slice.durationSec)}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handlePreviewSlice(pack, slice)}
                                    className="h-6 px-2 rounded border border-[#22D3EE]/60 bg-[#083344] text-[#A5F3FC] hover:bg-[#0E7490] hover:text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                                  >
                                    <Play className="w-2.5 h-2.5 fill-current" />
                                    <span>{isAr ? 'استماع' : 'Play'}</span>
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer Live Status Bar */}
        <div
          className={`shrink-0 px-3.5 py-2 border-t text-[11px] font-bold flex items-center gap-2 ${
            telemetry.error
              ? 'border-[#7F1D1D] bg-[#240909] text-[#FECACA]'
              : telemetry.stage === 'intro'
                ? 'border-[#78350F] bg-[#261A06] text-[#FEF08A]'
                : telemetry.stage === 'listening'
                  ? 'border-[#065F46] bg-[#05261C] text-[#A7F3D0]'
                  : telemetry.stage === 'replying'
                    ? 'border-[#0E7490] bg-[#05222E] text-[#CFFAFE]'
                    : 'border-[#1A2936] bg-[#060A0E] text-[#94A3B8]'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              telemetry.error
                ? 'bg-[#EF4444]'
                : telemetry.stage === 'listening'
                  ? 'bg-[#34D399] animate-pulse'
                  : telemetry.stage === 'intro'
                    ? 'bg-[#FDE047] animate-pulse'
                    : telemetry.stage === 'replying'
                      ? 'bg-[#22D3EE] animate-pulse'
                      : 'bg-[#475569]'
            }`}
          />
          <span className="truncate">{telemetry.statusText}</span>
        </div>
      </div>
    </div>
  );
};
