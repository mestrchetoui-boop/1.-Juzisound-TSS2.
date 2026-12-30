import React, { useRef, useState } from 'react';

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  size?: number;
  accentColor?: string;
  bipolar?: boolean;
  displayValue?: string;
  onChange: (next: number) => void;
}

const START_ANGLE = -135;
const END_ANGLE = 135;
const TOTAL_SWEEP = END_ANGLE - START_ANGLE;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const clampedStart = Math.min(startAngle, endAngle);
  const clampedEnd = Math.max(startAngle, endAngle);
  if (clampedEnd - clampedStart < 0.5) return '';
  const start = polarToCartesian(cx, cy, r, clampedEnd);
  const end = polarToCartesian(cx, cy, r, clampedStart);
  const largeArc = clampedEnd - clampedStart <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * Tactile Korg Pa-Series metallic black & gold rotary knob.
 * Supports smooth vertical touch/mouse drag, scroll wheel, and double-tap reset.
 */
export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  size = 64,
  accentColor = '#F5C443',
  bipolar = false,
  displayValue,
  onChange,
}) => {
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{ startY: number; startVal: number; pointerId: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const clampedVal = Math.max(min, Math.min(max, value));
  const norm = max === min ? 0 : (clampedVal - min) / (max - min);
  const angle = START_ANGLE + norm * TOTAL_SWEEP;

  const center = size / 2;
  const trackR = size * 0.41;
  const capR = size * 0.305;

  const zeroNorm = max === min ? 0.5 : Math.max(0, Math.min(1, (0 - min) / (max - min)));
  const zeroAngle = START_ANGLE + zeroNorm * TOTAL_SWEEP;

  const trackPath = describeArc(center, center, trackR, START_ANGLE, END_ANGLE);
  const valuePath = bipolar
    ? describeArc(center, center, trackR, zeroAngle, angle)
    : describeArc(center, center, trackR, START_ANGLE, angle);

  const tip = polarToCartesian(center, center, capR - 3, angle);
  const base = polarToCartesian(center, center, capR * 0.32, angle);

  const quantize = (raw: number) => {
    const stepped = Math.round(raw / step) * step;
    const fixed = Number(stepped.toFixed(step < 1 ? 2 : 0));
    return Math.max(min, Math.min(max, fixed));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const now = Date.now();
    if (defaultValue !== undefined && now - lastTapRef.current < 280) {
      onChange(quantize(defaultValue));
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = { startY: e.clientY, startVal: clampedVal, pointerId: e.pointerId };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    e.preventDefault();
    const dy = st.startY - e.clientY;
    const sensitivity = e.shiftKey ? 360 : 140;
    const delta = (dy / sensitivity) * (max - min);
    onChange(quantize(st.startVal + delta));
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const bump = step >= 1 ? step : Math.max(step, (max - min) / 60);
    onChange(quantize(clampedVal + dir * bump));
  };

  const readout = displayValue ?? (step < 1 ? clampedVal.toFixed(1) : String(Math.round(clampedVal)));

  return (
    <div className="flex flex-col items-center gap-0.5 select-none touch-none" dir="ltr">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedVal}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onWheel={handleWheel}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(quantize(clampedVal + step));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(quantize(clampedVal - step));
          } else if (e.key === 'Home' && defaultValue !== undefined) {
            e.preventDefault();
            onChange(quantize(defaultValue));
          }
        }}
        style={{ width: size, height: size }}
        className={`relative flex items-center justify-center rounded-full cursor-ns-resize transition-transform ${
          dragging ? 'scale-105' : ''
        }`}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
          <defs>
            <radialGradient id={`cap-${size}`} cx="38%" cy="30%" r="72%">
              <stop offset="0%" stopColor="#4A4B54" />
              <stop offset="48%" stopColor="#202127" />
              <stop offset="100%" stopColor="#0C0D11" />
            </radialGradient>
            <linearGradient id={`ring-${size}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D4AF37" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#2B2417" stopOpacity="0.95" />
            </linearGradient>
          </defs>

          {/* Outer Recessed Track */}
          <path
            d={trackPath}
            fill="none"
            stroke="#262421"
            strokeWidth={4.2}
            strokeLinecap="round"
          />

          {/* Active Gold/Accent Arc */}
          {valuePath && (
            <path
              d={valuePath}
              fill="none"
              stroke={dragging ? '#FEF08A' : accentColor}
              strokeWidth={4.2}
              strokeLinecap="round"
              style={{
                filter: dragging ? `drop-shadow(0 0 6px ${accentColor})` : `drop-shadow(0 0 2px ${accentColor}88)`,
              }}
            />
          )}

          {/* Subtle center detent tick for bipolar knobs */}
          {bipolar && (
            <line
              x1={center}
              y1={center - trackR - 4}
              x2={center}
              y2={center - trackR + 2}
              stroke="#D4AF37"
              strokeOpacity="0.7"
              strokeWidth="1.2"
            />
          )}

          {/* Metallic Bezel Ring */}
          <circle
            cx={center}
            cy={center}
            r={capR + 2.2}
            fill="#0A0A0D"
            stroke={`url(#ring-${size})`}
            strokeWidth="1.4"
          />

          {/* Brushed Dark Metallic Knob Cap */}
          <circle
            cx={center}
            cy={center}
            r={capR}
            fill={`url(#cap-${size})`}
            stroke={dragging ? '#FDE047' : '#57534E'}
            strokeWidth="0.9"
          />

          {/* Glowing Pointer Line */}
          <line
            x1={base.x}
            y1={base.y}
            x2={tip.x}
            y2={tip.y}
            stroke={dragging ? '#FFFFFF' : '#FEF08A'}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Crisp Numeric LCD Readout */}
      <span
        className={`font-mono text-[11px] font-extrabold leading-tight px-1.5 py-0.5 rounded bg-[#070709] border min-w-[44px] text-center ${
          dragging ? 'border-[#FEF08A] text-[#FEF08A]' : 'border-[#332B19] text-[#F5D67A]'
        }`}
      >
        {readout}
      </span>

      {/* Label */}
      <span className="text-[10px] font-bold text-[#CFC6A8] text-center leading-tight max-w-[82px] truncate">
        {label}
      </span>
    </div>
  );
};
