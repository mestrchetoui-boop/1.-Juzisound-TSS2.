import React, { useCallback, useRef } from 'react';

interface VerticalStageSliderProps {
  label: string;
  value: number; // 0..1
  accent: 'cyan' | 'gold';
  onChange: (next: number) => void;
  onReset?: () => void;
}

export const VerticalStageSlider: React.FC<VerticalStageSliderProps> = ({
  label,
  value,
  accent,
  onChange,
  onReset,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientY = useCallback(
    (clientY: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = 1 - (clientY - rect.top) / rect.height;
      onChange(Math.max(0, Math.min(1, ratio)));
    },
    [onChange]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    updateFromClientY(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientY(e.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const pct = Math.round(value * 100);
  const fillColor =
    accent === 'cyan'
      ? 'linear-gradient(to top, #0891B2, #22D3EE, #A5F3FC)'
      : 'linear-gradient(to top, #B45309, #F59E0B, #FEF08A)';
  const glowColor = accent === 'cyan' ? 'rgba(34,211,238,0.55)' : 'rgba(245,196,81,0.55)';
  const ringBorder = accent === 'cyan' ? 'border-[#22D3EE]/60' : 'border-[#F5C451]/60';
  const textAccent = accent === 'cyan' ? 'text-[#67E8F9]' : 'text-[#FDE68A]';

  return (
    <div className="flex flex-col items-center gap-2 select-none touch-none min-w-[56px] sm:min-w-[68px]">
      <span className={`font-mono text-[11px] font-bold tabular-nums ${textAccent}`} dir="ltr">
        {pct}%
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => onReset?.()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(Math.min(1, value + 0.04));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(Math.max(0, value - 0.04));
          }
        }}
        className="relative w-10 sm:w-11 h-44 sm:h-56 flex items-center justify-center cursor-ns-resize rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22D3EE]"
      >
        {/* Recessed metallic slot */}
        <div className="relative w-2.5 h-full rounded-full bg-[#07090D] border border-[#2B3442] shadow-[inset_0_2px_6px_rgba(0,0,0,0.95)] overflow-hidden">
          <div
            className="absolute bottom-0 inset-x-0 rounded-full transition-[height] duration-75"
            style={{
              height: `${pct}%`,
              background: fillColor,
              boxShadow: `0 0 12px ${glowColor}`,
            }}
          />
        </div>

        {/* Scale tick marks */}
        <div className="pointer-events-none absolute inset-y-2 right-0.5 flex flex-col justify-between">
          {[0, 1, 2, 3, 4].map((tick) => (
            <span key={tick} className="w-1.5 h-px bg-[#475569]/65" />
          ))}
        </div>

        {/* Brushed metallic fader cap */}
        <div
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 w-8 sm:w-9 h-4 rounded-[4px] bg-gradient-to-b from-[#475569] via-[#1E293B] to-[#0F172A] border ${ringBorder} flex items-center justify-center`}
          style={{
            bottom: `calc(${pct}% - 8px)`,
            boxShadow: `0 2px 10px rgba(0,0,0,0.85), 0 0 8px ${glowColor}`,
          }}
        >
          <span
            className="w-5 h-[2px] rounded-full"
            style={{ backgroundColor: accent === 'cyan' ? '#67E8F9' : '#FEF08A' }}
          />
        </div>
      </div>

      <span className="text-[10px] sm:text-[11px] font-bold text-[#CBD5E1] text-center leading-tight max-w-[74px] truncate">
        {label}
      </span>
    </div>
  );
};

interface FourWayJoystickProps {
  x: number; // -1..1
  y: number; // -1..1
  labelX: string;
  labelUp: string;
  labelDown: string;
  onChange: (x: number, y: number) => void;
}

export const FourWayJoystick: React.FC<FourWayJoystickProps> = ({
  x,
  y,
  labelX,
  labelUp,
  labelDown,
  onChange,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const el = padRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = Math.min(rect.width, rect.height) * 0.42;
      let dx = (clientX - cx) / maxR;
      let dy = (cy - clientY) / maxR; // up is positive Y
      const mag = Math.hypot(dx, dy);
      if (mag > 1) {
        dx /= mag;
        dy /= mag;
      }
      onChange(dx, dy);
    },
    [onChange]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const springBack = () => {
    draggingRef.current = false;
    onChange(0, 0);
  };

  const knobX = x * 34;
  const knobY = -y * 34;
  const active = Math.hypot(x, y) > 0.04;

  return (
    <div className="flex flex-col items-center gap-1 select-none touch-none">
      <span className="text-[9px] font-mono text-[#67E8F9]/85 tracking-wide whitespace-nowrap">
        {labelUp}
      </span>

      <div className="flex items-center gap-1.5">
        <span className="text-[9px] font-mono text-[#94A3B8] hidden sm:inline">-2ST</span>
        <div
          ref={padRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={springBack}
          onPointerCancel={springBack}
          role="application"
          aria-label={`4-Way Joystick ${labelX}`}
          className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-radial from-[#152230] via-[#0B1018] to-[#05070A] border border-[#2C3A4E] shadow-[inset_0_4px_14px_rgba(0,0,0,0.95),0_0_20px_rgba(34,211,238,0.12)] flex items-center justify-center cursor-grab active:cursor-grabbing"
        >
          {/* Crosshair reticles */}
          <div className="pointer-events-none absolute inset-x-3 h-px bg-[#22D3EE]/22" />
          <div className="pointer-events-none absolute inset-y-3 w-px bg-[#F5C451]/22" />
          <div className="pointer-events-none absolute inset-4 rounded-full border border-[#334155]/60" />

          {/* Glowing spring vector line */}
          {active && (
            <svg
              viewBox="-56 -56 112 112"
              className="pointer-events-none absolute inset-0 w-full h-full"
              aria-hidden="true"
            >
              <line
                x1="0"
                y1="0"
                x2={knobX}
                y2={knobY}
                stroke={Math.abs(y) > Math.abs(x) ? '#F5C451' : '#22D3EE'}
                strokeWidth="2.5"
                strokeLinecap="round"
                opacity="0.85"
              />
            </svg>
          )}

          {/* Tactile metallic joystick cap */}
          <div
            className="pointer-events-none relative w-9 h-9 rounded-full bg-gradient-to-b from-[#334155] via-[#111827] to-[#020617] border border-[#22D3EE]/80 flex items-center justify-center"
            style={{
              transform: `translate(${knobX}px, ${knobY}px)`,
              transition: draggingRef.current
                ? 'none'
                : 'transform 220ms cubic-bezier(0.22, 1.4, 0.36, 1)',
              boxShadow: active
                ? '0 0 18px rgba(34,211,238,0.72), inset 0 2px 4px rgba(255,255,255,0.22)'
                : '0 4px 12px rgba(0,0,0,0.9), inset 0 2px 4px rgba(255,255,255,0.16)',
            }}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-[#22D3EE] shadow-[0_0_8px_#22D3EE]" />
          </div>
        </div>
        <span className="text-[9px] font-mono text-[#94A3B8] hidden sm:inline">+2ST</span>
      </div>

      <span className="text-[9px] font-mono text-[#FDE68A]/85 tracking-wide whitespace-nowrap">
        {labelDown}
      </span>
    </div>
  );
};
