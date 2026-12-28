import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useI18n } from '../i18n/translations';

interface TashreeqPanelProps {
  tashreeqCents: number[];
  onToggleNote: (pitchClass: number) => void;
  onResetAll: () => void;
  compact?: boolean;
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
 * Compact 1-Octave Scale Tuning Keyboard (Reset + 12 keys: 7 white + 5 black)
 * integrated into the Korg Kronos bank & tuning header strip.
 */
export const TashreeqPanel: React.FC<TashreeqPanelProps> = ({
  tashreeqCents,
  onToggleNote,
  onResetAll,
  compact = false,
}) => {
  const { t } = useI18n();
  const activeCount = tashreeqCents.reduce((acc, v) => (v !== 0 ? acc + 1 : acc), 0);
  const heightCls = compact
    ? 'h-[38px] sm:h-[42px] landscape:h-[38px]'
    : 'h-[58px] sm:h-[72px] landscape:h-[58px]';

  return (
    <div
      className={`${
        compact ? 'px-1.5 py-1 bg-[#0A0A0E] border border-[#3B3831] rounded-md' : 'kronos-panel rounded-lg px-2 py-1.5'
      } flex items-center gap-1.5 shrink-0`}
      aria-label={t.tashreeqAria}
    >
      {/* 1-Octave Mini Piano (7 white + 5 black) */}
      <div className={`relative flex-1 min-w-[168px] ${heightCls} select-none touch-manipulation`} dir="ltr">
        <div className="grid grid-cols-7 gap-[2px] h-full w-full">
          {WHITE_KEYS.map(({ label, pc }) => {
            const isActive = (tashreeqCents[pc] || 0) !== 0;
            return (
              <button
                key={label}
                type="button"
                onClick={() => onToggleNote(pc)}
                aria-pressed={isActive}
                title={`${label}: ${isActive ? '-50¢' : '0¢'}`}
                className={`h-full rounded-b-[3px] border flex flex-col items-center justify-end ${
                  compact ? 'pb-0.5' : 'pb-1'
                } transition-all cursor-pointer active:translate-y-[1px] ${
                  isActive
                    ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FBBF24] text-[#0A0805] shadow-[0_0_10px_rgba(245,158,11,0.55)]'
                    : 'bg-gradient-to-b from-[#F4F2EC] to-[#CBC5B7] border-[#4F4B43] text-[#1D1B18] hover:from-[#FFFFFF] hover:to-[#DFD9CC]'
                }`}
              >
                <span className={`font-mono ${compact ? 'text-[9px]' : 'text-[11px] sm:text-xs'} font-extrabold leading-none`}>
                  {label}
                </span>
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
              style={{ left: `${leftPct}%`, width: '10.6%' }}
              className={`absolute top-0 -translate-x-1/2 h-[56%] z-10 rounded-b-[3px] border flex flex-col items-center justify-end pb-[2px] transition-all cursor-pointer active:translate-y-[1px] ${
                isActive
                  ? 'bg-gradient-to-b from-[#F59E0B] via-[#D97706] to-[#78350F] border-[#FCD34D] text-[#FFFBEB] shadow-[0_0_10px_rgba(245,158,11,0.65)]'
                  : 'bg-gradient-to-b from-[#2E2F36] via-[#121216] to-[#050507] border-[#4E4A40] text-[#D1CCC0] hover:from-[#3C3E47]'
              }`}
            >
              {!compact && <span className="font-mono text-[8px] font-bold leading-none">{label}</span>}
            </button>
          );
        })}
      </div>

      {/* Single Reset Button */}
      <button
        type="button"
        onClick={onResetAll}
        disabled={activeCount === 0}
        title={t.tashreeqResetTitle}
        className={`shrink-0 ${heightCls} ${
          compact ? 'px-2' : 'px-3'
        } rounded border flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
          activeCount > 0
            ? 'border-[#F59E0B] bg-gradient-to-b from-[#3A2909] to-[#1D1506] text-[#FDE68A] hover:from-[#4A340C]'
            : 'border-[#2E2D33] bg-[#0F1014] text-[#7A7E89] cursor-default'
        }`}
      >
        <RotateCcw className={compact ? 'w-3 h-3' : 'w-4 h-4'} />
        <span className={`${compact ? 'text-[9px]' : 'text-[10px]'} font-extrabold leading-none`}>
          {t.tashreeqReset}
        </span>
      </button>
    </div>
  );
};
