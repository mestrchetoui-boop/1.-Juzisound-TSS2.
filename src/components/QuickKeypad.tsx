import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { SavedInstrument } from '../types/sampler';

interface QuickKeypadProps {
  instruments: SavedInstrument[];
  activeInstrumentId: string | null;
  onSelectInstrument: (id: string) => void;
  onStep: (delta: -1 | 1) => void;
}

const SLOTS_PER_PAGE = 8; // 2 columns x 4 rows
const PAGES_PER_BANK = 5; // P1..P5
const SLOTS_PER_BANK = SLOTS_PER_PAGE * PAGES_PER_BANK; // 40 sounds per User bank
const BASE_BANKS = 4; // User 1 .. User 4 (expands automatically if >160 sounds saved)

/**
 * Korg Pa5X Full-Stage Sound Bank Selector.
 * - Top tabs: User 1, User 2, User 3, User 4...
 * - Center: 2x4 grid (8 large, glowing gold/orange tactile tiles) filling the main stage.
 * - Bottom: P1, P2, P3, P4, P5 page buttons.
 */
export const QuickKeypad: React.FC<QuickKeypadProps> = ({
  instruments,
  activeInstrumentId,
  onSelectInstrument,
  onStep,
}) => {
  const [bankIndex, setBankIndex] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const lastSyncedIdRef = useRef<string | null>(null);

  const totalBanks = useMemo(() => {
    const maxProg = instruments.reduce((m, i) => Math.max(m, i.programNumber), 0);
    return Math.max(BASE_BANKS, Math.ceil(maxProg / SLOTS_PER_BANK));
  }, [instruments]);

  useEffect(() => {
    if (!activeInstrumentId || lastSyncedIdRef.current === activeInstrumentId) return;
    const found = instruments.find((i) => i.id === activeInstrumentId);
    if (!found) return;
    lastSyncedIdRef.current = activeInstrumentId;
    const zeroIdx = Math.max(0, found.programNumber - 1);
    setBankIndex(Math.floor(zeroIdx / SLOTS_PER_BANK));
    setPageIndex(Math.floor((zeroIdx % SLOTS_PER_BANK) / SLOTS_PER_PAGE));
  }, [activeInstrumentId, instruments]);

  const bySlot = useMemo(() => {
    const map = new Map<number, SavedInstrument>();
    for (const inst of instruments) {
      map.set(inst.programNumber, inst);
    }
    return map;
  }, [instruments]);

  const bankStartProg = bankIndex * SLOTS_PER_BANK + 1;
  const pageStartProg = bankStartProg + pageIndex * SLOTS_PER_PAGE;

  const tiles = useMemo(() => {
    const arr: { slotNumber: number; inst: SavedInstrument | null }[] = [];
    for (let i = 0; i < SLOTS_PER_PAGE; i++) {
      const slotNumber = pageStartProg + i;
      arr.push({
        slotNumber,
        inst: bySlot.get(slotNumber) || null,
      });
    }
    return arr;
  }, [bySlot, pageStartProg]);

  const pageHasItems = (pIdx: number) => {
    const start = bankStartProg + pIdx * SLOTS_PER_PAGE;
    for (let i = 0; i < SLOTS_PER_PAGE; i++) {
      if (bySlot.has(start + i)) return true;
    }
    return false;
  };

  return (
    <section
      className="chassis-surface rounded-lg border border-[#3E3219] p-2.5 sm:p-3 flex flex-col gap-2.5 h-full min-h-0"
      aria-label="شبكة اختيار الأصوات"
    >
      {/* Top Row: User 1..4 Tabs + Prev/Next */}
      <div className="flex items-center gap-1.5 shrink-0" dir="ltr">
        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {Array.from({ length: totalBanks }).map((_, bIdx) => {
            const isActive = bIdx === bankIndex;
            return (
              <button
                key={bIdx}
                type="button"
                onClick={() => setBankIndex(bIdx)}
                className={`flex-1 min-w-[66px] h-9 sm:h-10 px-2 rounded-md border text-xs sm:text-sm font-extrabold whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-b from-[#FBBF24] via-[#E5A00D] to-[#B45309] border-[#FEF08A] text-[#090704] shadow-[0_0_14px_rgba(245,158,11,0.45)]'
                    : 'bg-[#0C0C10] border-[#2C2518] text-[#B8AE94] hover:border-[#806526] hover:text-[#F5E6B8]'
                }`}
              >
                User {bIdx + 1}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onStep(-1)}
            disabled={instruments.length === 0}
            aria-label="الصوت السابق"
            className="h-9 sm:h-10 w-9 sm:w-10 rounded-md border border-[#3A301C] bg-[#121116] hover:border-[#D4AF37] disabled:opacity-40 text-[#E5C158] flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onStep(1)}
            disabled={instruments.length === 0}
            aria-label="الصوت التالي"
            className="h-9 sm:h-10 w-9 sm:w-10 rounded-md border border-[#3A301C] bg-[#121116] hover:border-[#D4AF37] disabled:opacity-40 text-[#E5C158] flex items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Center: 2 Columns x 4 Rows = 8 Large Pa5X Gold Sound Tiles filling remaining height */}
      <div className="grid grid-cols-2 grid-rows-4 gap-2 sm:gap-2.5 flex-1 min-h-0" dir="ltr">
        {tiles.map(({ slotNumber, inst }) => {
          const isSelected = !!inst && inst.id === activeInstrumentId;
          if (!inst) {
            return (
              <div
                key={slotNumber}
                className="h-full min-h-[54px] rounded-md border border-[#1E1A13] bg-[#070709]/80 px-3 sm:px-4 flex items-center justify-between text-[#484134] select-none"
              >
                <span className="font-mono text-xs sm:text-sm font-semibold">
                  {String(slotNumber).padStart(3, '0')}
                </span>
                <span className="text-xs">—</span>
              </div>
            );
          }

          return (
            <button
              key={slotNumber}
              type="button"
              onClick={() => onSelectInstrument(inst.id)}
              title={`${String(slotNumber).padStart(3, '0')} - ${inst.name}`}
              className={`h-full min-h-[54px] rounded-md border px-3 sm:px-4 flex flex-col items-start justify-center text-left transition-all cursor-pointer active:scale-[0.985] min-w-0 ${
                isSelected
                  ? 'bg-gradient-to-b from-[#FDE047] via-[#F59E0B] to-[#B45309] border-[#FEF9C3] text-[#090704] shadow-[0_0_22px_rgba(245,158,11,0.5)]'
                  : 'bg-gradient-to-b from-[#19171E] via-[#121116] to-[#0B0B0E] border-[#42351E] text-[#F5EFE2] hover:border-[#D4AF37] hover:from-[#231E12]'
              }`}
            >
              <span
                className={`font-mono text-[10px] sm:text-xs leading-none font-bold ${
                  isSelected ? 'text-[#2B1802]' : 'text-[#D4AF37]'
                }`}
              >
                {String(slotNumber).padStart(3, '0')}
              </span>
              <span className="text-sm sm:text-base lg:text-lg font-extrabold leading-tight truncate w-full mt-1">
                {inst.name}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bottom Row: P1 P2 P3 P4 P5 Quick Page Buttons */}
      <div className="grid grid-cols-5 gap-1.5 shrink-0" dir="ltr">
        {Array.from({ length: PAGES_PER_BANK }).map((_, pIdx) => {
          const isActive = pIdx === pageIndex;
          const hasData = pageHasItems(pIdx);
          return (
            <button
              key={pIdx}
              type="button"
              onClick={() => setPageIndex(pIdx)}
              className={`relative h-9 sm:h-10 rounded-md border font-mono text-xs sm:text-sm font-extrabold transition-all cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-b from-[#FBBF24] via-[#E5A00D] to-[#B45309] border-[#FEF08A] text-[#090704] shadow-[0_0_12px_rgba(245,158,11,0.4)]'
                  : hasData
                    ? 'bg-[#19150C] border-[#664F20] text-[#F5D67A] hover:border-[#D4AF37]'
                    : 'bg-[#0B0B0E] border-[#252016] text-[#7A715D] hover:border-[#5D491F]'
              }`}
            >
              P{pIdx + 1}
              {hasData && !isActive && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
};
