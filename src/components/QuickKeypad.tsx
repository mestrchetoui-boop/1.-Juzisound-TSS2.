import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Palette } from 'lucide-react';
import type { KronosSlotColor, SavedInstrument } from '../types/sampler';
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
  label: string;
  swatch: string;
  tileBg: string;
  border: string;
  slotText: string;
}

const SLOT_COLORS: ColorTheme[] = [
  {
    id: 'charcoal',
    label: 'رمادي داكن',
    swatch: '#3a3b42',
    tileBg: 'linear-gradient(180deg, #32333b 0%, #1c1d22 52%, #111216 100%)',
    border: '#52535e',
    slotText: '#d4af37',
  },
  {
    id: 'red',
    label: 'أحمر',
    swatch: '#c82e2e',
    tileBg: 'linear-gradient(180deg, #c93737 0%, #8a1d1d 55%, #591010 100%)',
    border: '#e86a6a',
    slotText: '#ffd7d7',
  },
  {
    id: 'blue',
    label: 'أزرق',
    swatch: '#2364c8',
    tileBg: 'linear-gradient(180deg, #2d73d6 0%, #19488f 55%, #0e2c5c 100%)',
    border: '#6ea8f5',
    slotText: '#d8eaff',
  },
  {
    id: 'green',
    label: 'أخضر',
    swatch: '#1f8a52',
    tileBg: 'linear-gradient(180deg, #27995e 0%, #16623b 55%, #0b3c23 100%)',
    border: '#5ec98f',
    slotText: '#d3fce5',
  },
  {
    id: 'orange',
    label: 'برتقالي',
    swatch: '#d96f16',
    tileBg: 'linear-gradient(180deg, #e07b1f 0%, #a34d0b 55%, #692e04 100%)',
    border: '#f7a959',
    slotText: '#ffe9cf',
  },
  {
    id: 'purple',
    label: 'بنفسجي',
    swatch: '#7b3cc4',
    tileBg: 'linear-gradient(180deg, #8b47d6 0%, #582591 55%, #37135e 100%)',
    border: '#b88cf0',
    slotText: '#eeddff',
  },
  {
    id: 'gold',
    label: 'ذهبي',
    swatch: '#c9971c',
    tileBg: 'linear-gradient(180deg, #c4921d 0%, #865e0b 55%, #523804 100%)',
    border: '#f5d67a',
    slotText: '#fff3c4',
  },
];

const COLOR_MAP = new Map<KronosSlotColor, ColorTheme>(SLOT_COLORS.map((c) => [c.id, c]));

interface QuickKeypadProps {
  instruments: SavedInstrument[];
  activeInstrumentId: string | null;
  tashreeqCents: number[];
  onToggleTashreeq: (pc: number) => void;
  onResetTashreeq: () => void;
  onSelectInstrument: (id: string) => void;
  onSetSlotColor: (inst: SavedInstrument, color: KronosSlotColor) => void;
}

/**
 * Korg Kronos Set List 16-Slot 3D Color-Coded Matrix:
 * - Bank tabs strip (U-A, U-B, U-C, U-D...) + Bank - / + + compact 1-octave Tashreeq.
 * - Center: 4x4 grid in Landscape / wide viewports, 2x8 grid in Portrait.
 * - Each tile displays its slot index (000..015), bold white sound name, and per-slot 7-color selector.
 */
export const QuickKeypad: React.FC<QuickKeypadProps> = ({
  instruments,
  activeInstrumentId,
  tashreeqCents,
  onToggleTashreeq,
  onResetTashreeq,
  onSelectInstrument,
  onSetSlotColor,
}) => {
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

  return (
    <section
      ref={containerRef}
      className="flex-1 min-h-0 flex flex-col gap-1.5 sm:gap-2"
      aria-label="شبكة أصوات Korg Kronos Set List"
    >
      {/* Bank Tabs Strip (U-A..U-D + Bank - / +) + Compact 1-Octave Tashreeq */}
      <div className="kronos-panel rounded-lg px-2 py-1.5 flex flex-col landscape:flex-row lg:flex-row items-stretch landscape:items-center lg:items-center justify-between gap-1.5 sm:gap-2 shrink-0">
        <div className="flex items-center gap-1 min-w-0 flex-1" dir="ltr">
          <button
            type="button"
            onClick={() => stepBank(-1)}
            title="البنك السابق"
            aria-label="Bank -"
            className="h-9 landscape:h-[38px] px-2 rounded border border-[#45433D] bg-gradient-to-b from-[#2A2B31] to-[#131418] hover:border-[#D4AF37] text-[#E6E0CF] flex items-center gap-0.5 text-[10px] font-mono font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-[#F5D67A]" />
            <span className="hidden sm:inline">Bank-</span>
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
                  className={`flex-1 min-w-[46px] h-9 landscape:h-[38px] px-2 rounded border font-mono text-xs sm:text-sm font-extrabold whitespace-nowrap transition-all cursor-pointer ${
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
            title="البنك التالي"
            aria-label="Bank +"
            className="h-9 landscape:h-[38px] px-2 rounded border border-[#45433D] bg-gradient-to-b from-[#2A2B31] to-[#131418] hover:border-[#D4AF37] text-[#E6E0CF] flex items-center gap-0.5 text-[10px] font-mono font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="hidden sm:inline">Bank+</span>
            <ChevronRight className="w-3.5 h-3.5 text-[#F5D67A]" />
          </button>
        </div>

        {/* Integrated Compact 1-Octave Tashreeq (Reset + 12 keys) */}
        <div className="landscape:w-[320px] xl:w-[360px] shrink-0">
          <TashreeqPanel
            compact
            tashreeqCents={tashreeqCents}
            onToggleNote={onToggleTashreeq}
            onResetAll={onResetTashreeq}
          />
        </div>
      </div>

      {/* Center Stage: 16 Color-Coded 3D Kronos Set List Slots (4x4 Landscape/Wide, 2x8 Portrait) */}
      <div
        className="kronos-panel rounded-lg p-1.5 sm:p-2 flex-1 min-h-0 overflow-y-auto no-scrollbar"
        dir="ltr"
      >
        <div className="grid grid-cols-2 grid-rows-8 landscape:grid-cols-4 landscape:grid-rows-4 md:grid-cols-4 md:grid-rows-4 gap-1.5 sm:gap-2 h-full min-h-0">
          {tiles.map(({ localSlot, slotNumber, inst }) => {
            const slotStr = String(localSlot).padStart(3, '0');
            const isSelected = !!inst && inst.id === activeInstrumentId;
            const theme = COLOR_MAP.get(inst?.slotColor || 'charcoal') || SLOT_COLORS[0];
            const isPaletteOpen = paletteSlot === localSlot && !!inst;

            if (!inst) {
              return (
                <div
                  key={slotNumber}
                  className="relative h-full min-h-[42px] rounded-md border border-[#232329] bg-gradient-to-b from-[#0A0A0D] to-[#070709] px-2.5 py-1 flex flex-col justify-between select-none"
                >
                  <span className="font-mono text-[10px] font-semibold text-[#545763] leading-none">
                    {slotStr}
                  </span>
                  <span className="text-[11px] font-medium text-[#353740] text-center leading-none">
                    —
                  </span>
                  <span className="h-1" />
                </div>
              );
            }

            return (
              <div key={slotNumber} className="relative h-full min-h-[42px]">
                <button
                  type="button"
                  onClick={() => {
                    setPaletteSlot(null);
                    onSelectInstrument(inst.id);
                  }}
                  title={`${getKronosBankCode(bankIndex)} ${slotStr} — ${inst.name}`}
                  style={{
                    background: theme.tileBg,
                    borderColor: isSelected ? '#fef08a' : theme.border,
                  }}
                  className={`w-full h-full rounded-md border px-2 sm:px-2.5 py-1 flex flex-col items-center justify-center text-center cursor-pointer overflow-hidden ${
                    isSelected ? 'kronos-slot-active z-10' : 'kronos-slot-3d hover:brightness-110'
                  }`}
                >
                  {/* Top Corner Slot Number (000..015) */}
                  <span
                    style={{ color: isSelected ? '#fef9c3' : theme.slotText }}
                    className="absolute top-1 left-1.5 font-mono text-[10px] sm:text-[11px] font-bold leading-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)]"
                  >
                    {slotStr}
                  </span>

                  {/* Bold White Sound Name Centered */}
                  <span className="text-white text-xs sm:text-sm lg:text-base font-extrabold leading-tight line-clamp-2 w-full px-1 mt-1 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
                    {inst.name}
                  </span>
                </button>

                {/* Tiny Per-Slot Color Picker Trigger */}
                <button
                  type="button"
                  aria-label={`تغيير لون الخانة ${slotStr}`}
                  title="تغيير لون المربع"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPaletteSlot((cur) => (cur === localSlot ? null : localSlot));
                  }}
                  className="absolute top-1 right-1 z-20 w-5 h-5 rounded flex items-center justify-center bg-black/40 hover:bg-black/70 border border-white/25 text-white/85 cursor-pointer transition-colors"
                >
                  <Palette className="w-3 h-3" />
                </button>

                {/* 7-Color Floating Picker Popover */}
                {isPaletteOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute right-1 z-40 rounded-md border border-[#5C584D] bg-[#0B0B0F]/95 p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.9)] flex items-center gap-1 ${
                      localSlot >= 8 ? 'bottom-7' : 'top-7'
                    }`}
                    role="group"
                    aria-label="اختيار لون المربع"
                  >
                    {SLOT_COLORS.map((c) => {
                      const activeColor = (inst.slotColor || 'charcoal') === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={c.label}
                          aria-label={c.label}
                          onClick={() => {
                            onSetSlotColor(inst, c.id);
                            setPaletteSlot(null);
                          }}
                          style={{ backgroundColor: c.swatch }}
                          className={`w-5 h-5 rounded-sm border cursor-pointer transition-transform hover:scale-110 ${
                            activeColor ? 'border-white ring-1 ring-[#FDE047] scale-110' : 'border-white/30'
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
