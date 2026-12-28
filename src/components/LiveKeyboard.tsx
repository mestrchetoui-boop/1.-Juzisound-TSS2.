import React, { useMemo, useRef } from 'react';
import { NOTE_NAMES_LATIN } from '../engine/maqamat';
import { useI18n } from '../i18n/translations';

interface LiveKeyboardProps {
  baseMidi?: number;
  numKeys?: number;
  activeNotes: Set<number>;
  tashreeqCents: number[];
  disabled?: boolean;
  onNoteOn: (note: number, velocity?: number) => void;
  onNoteOff: (note: number) => void;
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

/**
 * Compact multi-touch & drag-Legato playable test keyboard
 * placed below the Tashreeq box so users can test loaded sounds directly on screen.
 */
export const LiveKeyboard: React.FC<LiveKeyboardProps> = ({
  baseMidi = 48, // C3
  numKeys = 25, // C3..C5 (2 full octaves)
  activeNotes,
  tashreeqCents,
  disabled = false,
  onNoteOn,
  onNoteOff,
}) => {
  const { t } = useI18n();
  const pointerNotesRef = useRef<Map<number, number>>(new Map());

  const { whiteKeys, blackKeys } = useMemo(() => {
    const whites: { midi: number; label: string; pc: number }[] = [];
    const blacks: { midi: number; label: string; pc: number; whiteIndexAfter: number }[] = [];
    for (let i = 0; i < numKeys; i++) {
      const midi = baseMidi + i;
      const pc = midi % 12;
      const label = `${NOTE_NAMES_LATIN[pc]}${pc === 0 ? Math.floor(midi / 12) - 1 : ''}`;
      if (BLACK_PCS.has(pc)) {
        blacks.push({ midi, label, pc, whiteIndexAfter: whites.length });
      } else {
        whites.push({ midi, label, pc });
      }
    }
    return { whiteKeys: whites, blackKeys: blacks };
  }, [baseMidi, numKeys]);

  const computeVelocityFromY = (clientY: number, rect: DOMRect) => {
    const ratio = Math.max(0.25, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return Math.round(58 + ratio * 69); // natural touch velocity 58..127
  };

  const pressPointer = (pointerId: number, midi: number, velocity: number) => {
    if (disabled) return;
    const prev = pointerNotesRef.current.get(pointerId);
    if (prev === midi) return;
    if (prev !== undefined) {
      onNoteOff(prev);
    }
    pointerNotesRef.current.set(pointerId, midi);
    onNoteOn(midi, velocity);
  };

  const releasePointer = (pointerId: number) => {
    const prev = pointerNotesRef.current.get(pointerId);
    if (prev !== undefined) {
      pointerNotesRef.current.delete(pointerId);
      onNoteOff(prev);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerNotesRef.current.has(e.pointerId) || disabled) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const midiAttr = el?.dataset?.midi;
    if (!midiAttr) return;
    const midi = Number(midiAttr);
    if (!Number.isFinite(midi)) return;
    const rect = el.getBoundingClientRect();
    pressPointer(e.pointerId, midi, computeVelocityFromY(e.clientY, rect));
  };

  const whiteCount = whiteKeys.length;
  const blackWidthPct = (100 / whiteCount) * 0.66;

  return (
    <section
      className="rounded-b-lg border-t border-[#32333B] bg-[#09090C] p-1 sm:p-1.5 shrink-0 select-none touch-none"
      aria-label={t.keyboardAria}
      dir="ltr"
    >
      <div
        className={`relative w-full h-[80px] sm:h-[94px] md:h-[104px] landscape:h-[58px] lg:landscape:h-[96px] ${
          disabled ? 'opacity-50' : ''
        }`}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => releasePointer(e.pointerId)}
        onPointerCancel={(e) => releasePointer(e.pointerId)}
        onPointerLeave={(e) => releasePointer(e.pointerId)}
      >
        {/* White Keys */}
        <div className="flex h-full w-full gap-[2px]">
          {whiteKeys.map(({ midi, label, pc }) => {
            const isPressed = activeNotes.has(midi);
            const isDetuned = (tashreeqCents[pc] || 0) !== 0;
            return (
              <div
                key={midi}
                data-midi={midi}
                role="button"
                aria-label={label}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  const rect = e.currentTarget.getBoundingClientRect();
                  pressPointer(e.pointerId, midi, computeVelocityFromY(e.clientY, rect));
                }}
                onPointerUp={(e) => releasePointer(e.pointerId)}
                onPointerCancel={(e) => releasePointer(e.pointerId)}
                className={`flex-1 h-full rounded-b-sm border flex flex-col items-center justify-end pb-1 transition-colors cursor-pointer ${
                  isPressed
                    ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FCD34D] text-[#0A0805]'
                    : 'bg-gradient-to-b from-[#F5F2EA] to-[#D4CBB8] border-[#4A4030] text-[#3B3326]'
                }`}
              >
                {isDetuned && !isPressed && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#D97706] mb-0.5 pointer-events-none" />
                )}
                <span className="font-mono text-[8px] sm:text-[9px] font-bold leading-none pointer-events-none">
                  {label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Black Keys Overlay */}
        {blackKeys.map(({ midi, pc, whiteIndexAfter }) => {
          const isPressed = activeNotes.has(midi);
          const isDetuned = (tashreeqCents[pc] || 0) !== 0;
          const leftPct = (whiteIndexAfter / whiteCount) * 100;
          return (
            <div
              key={midi}
              data-midi={midi}
              role="button"
              aria-label={`Black ${midi}`}
              style={{ left: `${leftPct}%`, width: `${blackWidthPct}%` }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                const rect = e.currentTarget.getBoundingClientRect();
                pressPointer(e.pointerId, midi, computeVelocityFromY(e.clientY, rect));
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                releasePointer(e.pointerId);
              }}
              onPointerCancel={(e) => releasePointer(e.pointerId)}
              className={`absolute top-0 -translate-x-1/2 h-[58%] z-10 rounded-b-sm border flex flex-col items-center justify-end pb-1 transition-colors cursor-pointer ${
                isPressed
                  ? 'bg-gradient-to-b from-[#F59E0B] via-[#D97706] to-[#78350F] border-[#FEF08A]'
                  : 'bg-gradient-to-b from-[#25232A] via-[#100F13] to-[#050507] border-[#403726]'
              }`}
            >
              {isDetuned && !isPressed && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] pointer-events-none" />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
