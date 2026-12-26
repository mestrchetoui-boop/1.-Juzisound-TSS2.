import React from 'react';
import { RotateCcw } from 'lucide-react';

interface TashreeqPanelProps {
  tashreeqCents: number[];
  onToggleNote: (pitchClass: number) => void;
  onResetAll: () => void;
}

const WHITE_KEYS: { label: string; pc: number }[] = [
  { label: 'C', pc: 0 },
  { label: 'D', pc: 2 },
  { label: 'E', pc: 4 },
  { label: 'F', pc: 5 },
  { label: 'G', pc: 7 },
  { label: 'A', pc: 9 },
  { label: 'B', pc: 11 },
];

const BLACK_KEYS: { label: string; pc: number; leftPct: number }[] = [
  { label: 'C#', pc: 1, leftPct: (1 / 7) * 100 },
  { label: 'D#', pc: 3, leftPct: (2 / 7) * 100 },
  { label: 'F#', pc: 6, leftPct: (4 / 7) * 100 },
  { label: 'G#', pc: 8, leftPct: (5 / 7) * 100 },
  { label: 'A#', pc: 10, leftPct: (6 / 7) * 100 },
];

/**
 * Full-width anchored Korg Pa5X 1-Octave Scale Tuning Keyboard (Reset + 12 keys).
 * 7 white keys (C..B) + 5 black keys (C#, D#, F#, G#, A#).
 */
export const TashreeqPanel: React.FC<TashreeqPanelProps> = ({
  tashreeqCents,
  onToggleNote,
  onResetAll,
}) => {
  const activeCount = tashreeqCents.reduce((acc, v) => (v !== 0 ? acc + 1 : acc), 0);

  return (
    <section
      className="chassis-surface rounded-lg border border-[#3E3219] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2.5 shrink-0"
      aria-label="علبة التشريق"
    >
      {/* 1-Octave Mini Piano (7 white + 5 black) */}
      <div
        className="relative flex-1 h-[62px] sm:h-[78px] landscape:h-[68px] select-none touch-manipulation"
        dir="ltr"
      >
        <div className="grid grid-cols-7 gap-[3px] h-full w-full">
          {WHITE_KEYS.map(({ label, pc }) => {
            const isActive = (tashreeqCents[pc] || 0) !== 0;
            return (
              <button
                key={label}
                type="button"
                onClick={() => onToggleNote(pc)}
                aria-pressed={isActive}
                title={`${label}: ${isActive ? '-50¢' : '0¢'}`}
                className={`h-full rounded-b-md border flex flex-col items-center justify-end pb-1.5 transition-all cursor-pointer active:translate-y-[1px] ${
                  isActive
                    ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FBBF24] text-[#0A0805] shadow-[0_0_16px_rgba(245,158,11,0.55)]'
                    : 'bg-gradient-to-b from-[#F5F1E8] to-[#D4CBB8] border-[#4A4030] text-[#1E1912] hover:from-[#FFFDF5] hover:to-[#E5DCC6]'
                }`}
              >
                <span className="font-mono text-xs sm:text-sm font-extrabold leading-none">{label}</span>
                {isActive && (
                  <span className="font-mono text-[9px] font-bold leading-none mt-0.5 text-[#1A1002]">
                    -50
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {BLACK_KEYS.map(({ label, pc, leftPct }) => {
          const isActive = (tashreeqCents[pc] || 0) !== 0;
          return (
            <button
              key={label}
              type="button"
              onClick={() => onToggleNote(pc)}
              aria-pressed={isActive}
              title={`${label}: ${isActive ? '-50¢' : '0¢'}`}
              style={{ left: `${leftPct}%`, width: '10.4%' }}
              className={`absolute top-0 -translate-x-1/2 h-[58%] z-10 rounded-b-md border flex flex-col items-center justify-end pb-1 transition-all cursor-pointer active:translate-y-[1px] ${
                isActive
                  ? 'bg-gradient-to-b from-[#F59E0B] via-[#D97706] to-[#78350F] border-[#FCD34D] text-[#FFFBEB] shadow-[0_0_14px_rgba(245,158,11,0.65)]'
                  : 'bg-gradient-to-b from-[#28252D] via-[#121114] to-[#050507] border-[#463B28] text-[#C8BE9F] hover:from-[#34303B] hover:to-[#0C0B0E]'
              }`}
            >
              <span className="font-mono text-[10px] sm:text-xs font-bold leading-none">{label}</span>
            </button>
          );
        })}
      </div>

      {/* Single Reset Button */}
      <button
        type="button"
        onClick={onResetAll}
        disabled={activeCount === 0}
        title="تصفير التشريق"
        className={`shrink-0 h-[62px] sm:h-[78px] landscape:h-[68px] px-3.5 sm:px-4 rounded-md border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
          activeCount > 0
            ? 'border-[#F59E0B] bg-gradient-to-b from-[#332409] to-[#1D1506] text-[#FDE68A] hover:from-[#43300D]'
            : 'border-[#2B2417] bg-[#0C0C0F] text-[#6B624E] cursor-default'
        }`}
      >
        <RotateCcw className="w-4 h-4 sm:w-5 sm:h-5" />
        <span className="text-xs font-extrabold leading-none">Reset</span>
        {activeCount > 0 && (
          <span className="font-mono text-[10px] text-[#FBBF24] leading-none">-{activeCount}</span>
        )}
      </button>
    </section>
  );
};
