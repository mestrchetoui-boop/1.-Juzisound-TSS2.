import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AudioWaveform, ChevronLeft, ChevronRight, Mic, Palette, Pencil, Sparkles } from 'lucide-react';
import { useI18n } from '../i18n/translations';
import type { KronosSlotColor, SavedInstrument } from '../types/sampler';
import type { TaqsimPackRecord } from '../engine/taqsimSliceDB';
import type { TaqsimSliceTelemetry } from '../engine/taqsimSliceEngine';
import { TashreeqPanel } from './TashreeqPanel';

export const KRONOS_SLOTS_PER_BANK = 16; // 4x4 Landscape / 2x8 Portrait
const BASE_BANKS = 4; // U-A, U-B, U-C, U-D (expands automatically to U-E.. if >64 sounds)

export const getKronosBankCode = (bankIndex: number): string => {
  const letter = String.fromCharCode(65 + (bankIndex % 26));
  return bankIndex < 26 ? `U-${letter}` : `U-${letter}${Math.floor(bankIndex / 26)}`;
};

export const formatKronosBankSlot = (programNumber: number): string => {
  const zeroIdx = Math.max(0, programNumber - 1);
  const bankIdx = Math.floor(zeroIdx / KRONOS_SLOTS_PER_BANK);
  const slotIdx = zeroIdx % KRONOS_SLOTS_PER_BANK;
  return `${getKronosBankCode(bankIdx)} ${String(slotIdx).padStart(3, '0')}`;
};

interface ColorTheme {
  id: KronosSlotColor;
  swatch: string;
  tileBg: string;
  border: string;
  slotText: string;
  nameText: string;
}

const SLOT_COLORS: ColorTheme[] = [
  {
    id: 'red',
    swatch: '#ef2323',
    tileBg: 'linear-gradient(180deg, #f14235 0%, #c81e1e 54%, #7f1212 100%)',
    border: '#ff8a80',
    slotText: '#ffe4e6',
    nameText: '#ffffff',
  },
  {
    id: 'orange',
    swatch: '#f97316',
    tileBg: 'linear-gradient(180deg, #fb8c1f 0%, #d95a06 54%, #8a3102 100%)',
    border: '#fdba74',
    slotText: '#ffedd5',
    nameText: '#ffffff',
  },
  {
    id: 'yellow',
    swatch: '#eab308',
    tileBg: 'linear-gradient(180deg, #facc15 0%, #d49004 54%, #8a5602 100%)',
    border: '#fef08a',
    slotText: '#fef9c3',
    nameText: '#ffffff',
  },
  {
    id: 'green',
    swatch: '#22c55e',
    tileBg: 'linear-gradient(180deg, #4ade4f 0%, #1d8f2c 54%, #0f541a 100%)',
    border: '#86efac',
    slotText: '#dcfce7',
    nameText: '#ffffff',
  },
  {
    id: 'cyan',
    swatch: '#06b6d4',
    tileBg: 'linear-gradient(180deg, #22d3ee 0%, #0891b2 54%, #0a5266 100%)',
    border: '#a5f3fc',
    slotText: '#cffafe',
    nameText: '#ffffff',
  },
  {
    id: 'blue',
    swatch: '#2563eb',
    tileBg: 'linear-gradient(180deg, #3b82f6 0%, #1d4ed8 54%, #102a72 100%)',
    border: '#93c5fd',
    slotText: '#dbeafe',
    nameText: '#ffffff',
  },
  {
    id: 'purple',
    swatch: '#9333ea',
    tileBg: 'linear-gradient(180deg, #b255f7 0%, #7e22ce 54%, #451073 100%)',
    border: '#d8b4fe',
    slotText: '#f3e8ff',
    nameText: '#ffffff',
  },
  {
    id: 'gold',
    swatch: '#ca8a04',
    tileBg: 'linear-gradient(180deg, #e0aa22 0%, #a16f0b 54%, #5e3e03 100%)',
    border: '#fde68a',
    slotText: '#fef3c7',
    nameText: '#ffffff',
  },
  {
    id: 'charcoal',
    swatch: '#3a3b42',
    tileBg: 'linear-gradient(180deg, #3f414b 0%, #202128 54%, #101116 100%)',
    border: '#666978',
    slotText: '#f5d67a',
    nameText: '#ffffff',
  },
];

// Vibrant default hue sequence matching the 4x4 stage layout when a slot has no saved color yet
const DEFAULT_SLOT_CYCLE: KronosSlotColor[] = [
  'red', 'orange', 'yellow', 'green',
  'cyan', 'blue', 'purple', 'gold',
  'blue', 'purple', 'red', 'orange',
  'charcoal', 'gold', 'cyan', 'green',
];

const COLOR_MAP = new Map<KronosSlotColor, ColorTheme>(SLOT_COLORS.map((c) => [c.id, c]));

interface QuickKeypadProps {
  instruments: SavedInstrument[];
  activeInstrumentId: string | null;
  tashreeqCents: number[];
  showScale: boolean;
  expandedMode: boolean;
  hideBankBar?: boolean;
  onToggleTashreeq: (pc: number) => void;
  onResetTashreeq: () => void;
  onSelectInstrument: (id: string) => void;
  onSetSlotColor: (inst: SavedInstrument, color: KronosSlotColor) => void;
  onEditInstrument: (inst: SavedInstrument) => void;
  taqsimPacksByInstId?: Record<string, TaqsimPackRecord>;
  taqsimTelemetry?: TaqsimSliceTelemetry;
  onToggleTaqsimPad?: (inst: SavedInstrument, pack: TaqsimPackRecord) => void;
  /** Compact AI Taqsim live control bar placed right beside the U-A..U-D bank tabs */
  topControlSlot?: React.ReactNode;
}

/**
 * Korg Kronos Set List 16-Slot Vibrant 3D Color-Coded Matrix:
 * - Slim bank tabs strip (U-A..U-D + Bank - / +) + optional 1-octave Tashreeq.
 * - Center: 4x4 grid in Landscape / wide viewports, 2x8 grid in Portrait.
 * - Expands to fill ~85%+ of viewport when Scale & Keyboard are both hidden.
 */
export const QuickKeypad: React.FC<QuickKeypadProps> = ({
  instruments,
  activeInstrumentId,
  tashreeqCents,
  showScale,
  expandedMode,
  hideBankBar = false,
  onToggleTashreeq,
  onResetTashreeq,
  onSelectInstrument,
  onSetSlotColor,
  onEditInstrument,
  taqsimPacksByInstId,
  taqsimTelemetry,
  onToggleTaqsimPad,
  topControlSlot,
}) => {
  const { t, isRtl } = useI18n();
  const [bankIndex, setBankIndex] = useState(0);
  const [paletteSlot, setPaletteSlot] = useState<number | null>(null);
  const lastSyncedIdRef = useRef<string | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);

  const totalBanks = useMemo(() => {
    const maxProg = instruments.reduce((m, i) => Math.max(m, i.programNumber), 0);
    return Math.max(BASE_BANKS, Math.ceil(maxProg / KRONOS_SLOTS_PER_BANK));
  }, [instruments]);

  useEffect(() => {
    if (bankIndex >= totalBanks) setBankIndex(totalBanks - 1);
  }, [bankIndex, totalBanks]);

  // Sync bank view once when active instrument actually changes (never hijacking manual bank browsing)
  useEffect(() => {
    if (!activeInstrumentId || lastSyncedIdRef.current === activeInstrumentId) return;
    const found = instruments.find((i) => i.id === activeInstrumentId);
    if (!found) return;
    lastSyncedIdRef.current = activeInstrumentId;
    const zeroIdx = Math.max(0, found.programNumber - 1);
    setBankIndex(Math.floor(zeroIdx / KRONOS_SLOTS_PER_BANK));
  }, [activeInstrumentId, instruments]);

  // Close color popover when tapping outside
  useEffect(() => {
    if (paletteSlot === null) return;
    const onDocDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPaletteSlot(null);
      }
    };
    window.addEventListener('pointerdown', onDocDown);
    return () => window.removeEventListener('pointerdown', onDocDown);
  }, [paletteSlot]);

  const bySlot = useMemo(() => {
    const map = new Map<number, SavedInstrument>();
    for (const inst of instruments) {
      map.set(inst.programNumber, inst);
    }
    return map;
  }, [instruments]);

  const bankStartProg = bankIndex * KRONOS_SLOTS_PER_BANK + 1;

  const tiles = useMemo(() => {
    const arr: { localSlot: number; slotNumber: number; inst: SavedInstrument | null }[] = [];
    for (let i = 0; i < KRONOS_SLOTS_PER_BANK; i++) {
      const slotNumber = bankStartProg + i;
      arr.push({
        localSlot: i,
        slotNumber,
        inst: bySlot.get(slotNumber) || null,
      });
    }
    return arr;
  }, [bySlot, bankStartProg]);

  const bankHasItems = (bIdx: number) => {
    const start = bIdx * KRONOS_SLOTS_PER_BANK + 1;
    for (let i = 0; i < KRONOS_SLOTS_PER_BANK; i++) {
      if (bySlot.has(start + i)) return true;
    }
    return false;
  };

  const stepBank = (delta: -1 | 1) => {
    setPaletteSlot(null);
    setBankIndex((prev) => (prev + delta + totalBanks) % totalBanks);
  };

  const bankBtnHeight = showScale ? 'h-9 landscape:h-[38px]' : 'h-8';

  return (
    <section
      ref={containerRef}
      className="flex-1 min-h-0 flex flex-col gap-1.5"
      aria-label={t.gridAria}
    >
      {/* Bank Tabs Strip (U-A..U-D + Bank - / +) + Optional Compact 1-Octave Tashreeq */}
      {!hideBankBar && (
      <div
        className={`kronos-panel rounded-lg px-2 ${
          showScale ? 'py-1.5' : 'py-1'
        } flex flex-col landscape:flex-row lg:flex-row items-stretch landscape:items-center lg:items-center justify-between gap-1.5 sm:gap-2 shrink-0`}
      >
        <div className="flex items-center gap-1 min-w-0 flex-1" dir="ltr">
          <button
            type="button"
            onClick={() => stepBank(-1)}
            title={t.bankPrev}
            aria-label={t.bankPrev}
            className={`${bankBtnHeight} px-2 rounded border border-[#45433D] bg-gradient-to-b from-[#2A2B31] to-[#131418] hover:border-[#D4AF37] text-[#E6E0CF] flex items-center gap-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 cursor-pointer`}
          >
            <ChevronLeft className="w-3.5 h-3.5 text-[#F5D67A]" />
            <span className="hidden sm:inline">{t.bankMinusLabel}</span>
          </button>

          <div className="flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {Array.from({ length: totalBanks }).map((_, bIdx) => {
              const isActive = bIdx === bankIndex;
              const code = getKronosBankCode(bIdx);
              const populated = bankHasItems(bIdx);
              return (
                <button
                  key={bIdx}
                  type="button"
                  onClick={() => {
                    setPaletteSlot(null);
                    setBankIndex(bIdx);
                  }}
                  className={`flex-1 min-w-[46px] ${bankBtnHeight} px-2 rounded border font-mono text-xs sm:text-sm font-extrabold whitespace-nowrap transition-all cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-b from-[#FEF08A] via-[#E5A91A] to-[#9E6B09] border-[#FFFBEB] text-[#090704] shadow-[0_0_12px_rgba(245,196,67,0.45)]'
                      : populated
                        ? 'bg-gradient-to-b from-[#26252B] to-[#141418] border-[#665630] text-[#F5E0A0] hover:border-[#D4AF37]'
                        : 'bg-[#0C0C10] border-[#2C2C33] text-[#8E929E] hover:border-[#5C584D]'
                  }`}
                >
                  {code}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => stepBank(1)}
            title={t.bankNext}
            aria-label={t.bankNext}
            className={`${bankBtnHeight} px-2 rounded border border-[#45433D] bg-gradient-to-b from-[#2A2B31] to-[#131418] hover:border-[#D4AF37] text-[#E6E0CF] flex items-center gap-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 cursor-pointer`}
          >
            <span className="hidden sm:inline">{t.bankPlusLabel}</span>
            <ChevronRight className="w-3.5 h-3.5 text-[#F5D67A]" />
          </button>
        </div>

        {/* Integrated Compact AI Taqsim Live Control Strip right beside U-A..U-D bank tabs */}
        {topControlSlot && (
          <div className="shrink-0 min-w-0 max-w-full landscape:max-w-[46%] lg:max-w-[48%]">
            {topControlSlot}
          </div>
        )}

        {/* Integrated Compact 1-Octave Tashreeq (hidden visually when showScale is false; tuning stays active in engine!) */}
        {showScale && (
          <div className="landscape:w-[320px] xl:w-[360px] shrink-0">
            <TashreeqPanel
              compact
              tashreeqCents={tashreeqCents}
              onToggleNote={onToggleTashreeq}
              onResetAll={onResetTashreeq}
            />
          </div>
        )}
      </div>
      )}

      {/* Center Stage: 16 Vibrant Color-Coded 3D Slots (4x4 Landscape/Wide, 2x8 Portrait) */}
      <div
        className="kronos-panel rounded-lg p-1.5 sm:p-2 flex-1 min-h-0 overflow-hidden"
        dir={isRtl ? 'rtl' : 'ltr'}
      >
        <div className="grid grid-cols-2 grid-rows-8 landscape:grid-cols-4 landscape:grid-rows-4 md:grid-cols-4 md:grid-rows-4 gap-1.5 sm:gap-2 h-full min-h-0">
          {tiles.map(({ localSlot, slotNumber, inst }) => {
            const slotStr = String(localSlot).padStart(3, '0');
            const isSelected = !!inst && inst.id === activeInstrumentId;
            const resolvedColorId: KronosSlotColor =
              inst?.slotColor || DEFAULT_SLOT_CYCLE[localSlot % DEFAULT_SLOT_CYCLE.length];
            const theme = COLOR_MAP.get(resolvedColorId) || SLOT_COLORS[0];
            const isPaletteOpen = paletteSlot === localSlot && !!inst;

            if (!inst) {
              return (
                <div
                  key={slotNumber}
                  className="relative h-full min-h-[38px] rounded-md border border-[#232329] bg-gradient-to-b from-[#0E0F14] to-[#08090C] px-2.5 py-1 flex flex-col justify-between select-none"
                >
                  <span
                    className="font-mono text-[10px] font-semibold text-[#545763] leading-none"
                    dir="ltr"
                  >
                    {slotStr}
                  </span>
                  <span className="text-xs font-medium text-[#353740] text-center leading-none">
                    —
                  </span>
                  <span className="h-1" />
                </div>
              );
            }

            const pinnedPack = inst ? taqsimPacksByInstId?.[inst.id] : undefined;
            const isPadSessionActive =
              !!pinnedPack &&
              !!taqsimTelemetry?.sessionActive &&
              taqsimTelemetry.activePadInstrumentId === inst.id;
            const padStage = isPadSessionActive ? taqsimTelemetry?.stage : 'idle';
            const padRmsPct = isPadSessionActive
              ? Math.min(100, Math.round(((taqsimTelemetry?.rms ?? 0) / 0.12) * 100))
              : 0;
            const padOutPct = isPadSessionActive
              ? Math.min(100, Math.round((taqsimTelemetry?.outputLevel ?? 0) * 100))
              : 0;

            return (
              <div key={slotNumber} className="relative h-full min-h-[38px]">
                <button
                  type="button"
                  onClick={() => {
                    setPaletteSlot(null);
                    onSelectInstrument(inst.id);
                  }}
                  title={`${getKronosBankCode(bankIndex)} ${slotStr} — ${inst.name}`}
                  style={{
                    background: isPadSessionActive
                      ? padStage === 'listening'
                        ? 'linear-gradient(180deg, #065F46 0%, #047857 52%, #06281E 100%)'
                        : padStage === 'intro'
                          ? 'linear-gradient(180deg, #B45309 0%, #78350F 55%, #2D1605 100%)'
                          : 'linear-gradient(180deg, #0E7490 0%, #083344 55%, #04131A 100%)'
                      : theme.tileBg,
                    borderColor: isPadSessionActive
                      ? padStage === 'listening'
                        ? '#6EE7B7'
                        : padStage === 'intro'
                          ? '#FDE047'
                          : '#67E8F9'
                      : isSelected
                        ? '#ffffff'
                        : theme.border,
                  }}
                  className={`w-full h-full rounded-lg border-[1.5px] px-2.5 sm:px-3 py-1 flex flex-col items-center justify-center text-center cursor-pointer overflow-hidden transition-all ${
                    isPadSessionActive
                      ? 'z-10 shadow-[0_0_20px_rgba(52,211,153,0.55)] ring-2 ring-white/40'
                      : isSelected
                        ? 'kronos-slot-active z-10'
                        : 'kronos-slot-3d hover:brightness-110'
                  }`}
                >
                  {/* Top Corner Slot Number (000..015) */}
                  <span
                    dir="ltr"
                    style={{ color: isSelected || isPadSessionActive ? '#fef9c3' : theme.slotText }}
                    className="absolute top-1 left-2 font-mono text-[10px] sm:text-[11px] font-extrabold leading-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                  >
                    {slotStr}
                  </span>

                  {/* Bold Centered White Sound Name (scales up dramatically when Scale & Keys are hidden) */}
                  <span
                    style={{ color: theme.nameText }}
                    className={`font-extrabold leading-tight line-clamp-2 w-full px-1 mt-0.5 drop-shadow-[0_2px_3px_rgba(0,0,0,0.85)] ${
                      expandedMode
                        ? 'text-sm sm:text-lg md:text-xl lg:text-2xl'
                        : 'text-xs sm:text-sm md:text-base lg:text-lg'
                    }`}
                  >
                    {inst.name}
                  </span>

                  {/* Live 3-Stage Original-Audio AI Taqsim Badge & Meters */}
                  {pinnedPack && (
                    <div className="mt-1 flex flex-col items-center gap-0.5 w-full max-w-[92%]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onToggleTaqsimPad) {
                            onToggleTaqsimPad(inst, pinnedPack);
                          }
                        }}
                        title={isPadSessionActive ? t.aiTaqsimPadTapToStop : t.aiTaqsimPadTapToStart}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold border whitespace-nowrap max-w-full truncate cursor-pointer transition-transform hover:scale-105 ${
                          padStage === 'listening'
                            ? 'bg-[#022C22]/95 border-[#6EE7B7] text-[#A7F3D0] animate-pulse'
                            : padStage === 'intro'
                              ? 'bg-[#3B1F04]/95 border-[#FDE047] text-[#FEF08A]'
                              : padStage === 'replying'
                                ? 'bg-[#042F3E]/95 border-[#67E8F9] text-[#ECFEFF]'
                                : 'bg-black/70 border-[#22D3EE] text-[#A5F3FC]'
                        }`}
                      >
                        {padStage === 'listening' ? (
                          <Mic className="w-2.5 h-2.5 shrink-0" />
                        ) : padStage === 'intro' ? (
                          <AudioWaveform className="w-2.5 h-2.5 shrink-0" />
                        ) : (
                          <Sparkles className="w-2.5 h-2.5 shrink-0" />
                        )}
                        <span className="truncate">
                          {padStage === 'intro'
                            ? t.aiTaqsimStageIntro
                            : padStage === 'listening'
                              ? `${t.aiTaqsimStageListening}${
                                  taqsimTelemetry?.detectedNoteName &&
                                  taqsimTelemetry.detectedNoteName !== '--'
                                    ? ` · ${taqsimTelemetry.detectedNoteName}`
                                    : ''
                                }`
                              : padStage === 'replying'
                                ? t.aiTaqsimStageReplying
                                : `${t.aiTaqsimPadBadge} · ${pinnedPack.name}`}
                        </span>
                      </button>

                      {(padStage === 'intro' || padStage === 'replying') && (
                        <div className="w-full flex items-center gap-1.5 px-0.5">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 border transition-all duration-75 ${
                              padOutPct > 8
                                ? 'bg-[#FDE047] border-white shadow-[0_0_10px_#FDE047,0_0_16px_#F59E0B] scale-110'
                                : 'bg-[#1F2937] border-[#4B5563]'
                            }`}
                          />
                          <div className="flex-1 h-2 rounded-full bg-black/55 overflow-hidden border border-white/25">
                            <div
                              style={{ width: `${Math.max(4, padOutPct)}%` }}
                              className="h-full bg-gradient-to-r from-[#22C55E] via-[#FDE047] to-[#EF4444] transition-all duration-75"
                            />
                          </div>
                          {taqsimTelemetry?.singerRestingNoteName &&
                            taqsimTelemetry.singerRestingNoteName !== '--' &&
                            padStage === 'replying' && (
                              <span
                                dir="ltr"
                                className="font-mono text-[9px] font-extrabold text-[#FEF08A] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] shrink-0"
                              >
                                {taqsimTelemetry.singerRestingNoteName}
                              </span>
                            )}
                        </div>
                      )}

                      {padStage === 'listening' && (
                        <div className="w-full h-1.5 rounded-full bg-black/50 overflow-hidden border border-[#6EE7B7]/40">
                          <div
                            style={{ width: `${Math.max(8, padRmsPct)}%` }}
                            className="h-full bg-gradient-to-r from-[#34D399] via-[#A7F3D0] to-[#FDE047] transition-all duration-75"
                          />
                        </div>
                      )}

                      {(isPadSessionActive ||
                        (taqsimTelemetry?.error &&
                          taqsimTelemetry.activePadInstrumentId === inst.id)) && (
                        <div
                          className={`w-full truncate text-center text-[8px] sm:text-[9px] font-bold leading-tight px-1 rounded ${
                            taqsimTelemetry?.error
                              ? 'bg-[#450A0A]/85 text-[#FECACA]'
                              : 'bg-black/45 text-[#FEF9C3]'
                          }`}
                        >
                          {taqsimTelemetry?.statusText}
                        </div>
                      )}
                    </div>
                  )}
                </button>

                {/* Per-Slot Voice Inspector (Pencil) & Color Picker Triggers */}
                <div className="absolute top-1 right-1.5 z-20 flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={t.viInspectorBtnTitle}
                    title={t.viInspectorBtnTitle}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPaletteSlot(null);
                      onEditInstrument(inst);
                    }}
                    className="w-5 h-5 rounded flex items-center justify-center bg-black/45 hover:bg-[#D4AF37] hover:text-[#090704] border border-[#FDE047]/60 text-[#FEF08A] cursor-pointer transition-colors"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t.changeSlotColorAria(slotStr)}
                    title={t.changeSlotColorTitle}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPaletteSlot((cur) => (cur === localSlot ? null : localSlot));
                    }}
                    className="w-5 h-5 rounded flex items-center justify-center bg-black/35 hover:bg-black/70 border border-white/30 text-white/90 cursor-pointer transition-colors"
                  >
                    <Palette className="w-3 h-3" />
                  </button>
                </div>

                {/* 9-Color Floating Picker Popover */}
                {isPaletteOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute right-1 z-40 rounded-md border border-[#5C584D] bg-[#0B0B0F]/95 p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.92)] flex items-center gap-1 ${
                      localSlot >= 8 ? 'bottom-7' : 'top-7'
                    }`}
                    role="group"
                    aria-label={t.pickSlotColorAria}
                  >
                    {SLOT_COLORS.map((c) => {
                      const activeColor = resolvedColorId === c.id;
                      const label = t.colors[c.id];
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={label}
                          aria-label={label}
                          onClick={() => {
                            onSetSlotColor(inst, c.id);
                            setPaletteSlot(null);
                          }}
                          style={{ backgroundColor: c.swatch }}
                          className={`w-5 h-5 rounded-sm border cursor-pointer transition-transform hover:scale-110 ${
                            activeColor ? 'border-white ring-1 ring-[#FDE047] scale-110' : 'border-white/35'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
