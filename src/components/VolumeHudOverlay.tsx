import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, Music2 } from 'lucide-react';
import { useI18n } from '../i18n/translations';

export type VolumeHudChannel = 'upper' | 'lower';

interface VolumeHudOverlayProps {
  channel: VolumeHudChannel | null;
  upperVolume: number; // 0..1.2
  lowerVolume: number; // 0..1.2
  interactionTick: number;
  onChangeUpper: (vol: number) => void;
  onChangeLower: (vol: number) => void;
  onClose: () => void;
}

const AUTO_HIDE_MS = 1500;
const FADE_OUT_MS = 240;

/**
 * Smart Korg Pa4X/Pa5X-style Glassmorphism Floating Volume HUD.
 * Appears smoothly in the center of the stage when tapping the compact header
 * Solo (Upper) or Lower buttons, allows effortless one-finger volume adjustment,
 * and auto-hides smoothly 1.5s after lifting the finger.
 */
export const VolumeHudOverlay: React.FC<VolumeHudOverlayProps> = ({
  channel,
  upperVolume,
  lowerVolume,
  interactionTick,
  onChangeUpper,
  onChangeLower,
  onClose,
}) => {
  const { t } = useI18n();
  const [renderedChannel, setRenderedChannel] = useState<VolumeHudChannel | null>(channel);
  const [visible, setVisible] = useState(false);
  const isDraggingRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const unmountTimerRef = useRef<number | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const clearTimers = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
  };

  const scheduleAutoHide = () => {
    clearTimers();
    if (isDraggingRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      setVisible(false);
      unmountTimerRef.current = window.setTimeout(() => {
        setRenderedChannel(null);
        onClose();
      }, FADE_OUT_MS);
    }, AUTO_HIDE_MS);
  };

  useEffect(() => {
    if (!channel) {
      clearTimers();
      setVisible(false);
      const tId = window.setTimeout(() => setRenderedChannel(null), FADE_OUT_MS);
      return () => window.clearTimeout(tId);
    }
    setRenderedChannel(channel);
    clearTimers();
    // Trigger fade-in on next frame
    const raf = window.requestAnimationFrame(() => setVisible(true));
    scheduleAutoHide();
    return () => {
      window.cancelAnimationFrame(raf);
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, interactionTick]);

  useEffect(() => () => clearTimers(), []);

  if (!renderedChannel) return null;

  const isUpper = renderedChannel === 'upper';
  const currentVol = isUpper ? upperVolume : lowerVolume;
  const pct = Math.round(currentVol * 100);
  const fillPct = Math.max(0, Math.min(100, (currentVol / 1.2) * 100));

  const applyFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextVol = Math.round(ratio * 120) / 100; // 0..1.20 in 1% steps
    if (isUpper) onChangeUpper(nextVol);
    else onChangeLower(nextVol);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    isDraggingRef.current = true;
    clearTimers();
    setVisible(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    applyFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    e.preventDefault();
    applyFromClientX(e.clientX);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    e.stopPropagation();
    isDraggingRef.current = false;
    scheduleAutoHide();
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none transition-opacity duration-200 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      aria-live="polite"
    >
      <div
        role="dialog"
        aria-label={isUpper ? t.hudSoloTitle : t.hudLowerTitle}
        className={`pointer-events-auto w-full max-w-sm sm:max-w-md rounded-2xl border backdrop-blur-xl px-6 py-5 shadow-[0_24px_80px_rgba(0,0,0,0.88)] transition-all duration-200 select-none ${
          visible ? 'scale-100 translate-y-0' : 'scale-95 translate-y-2'
        } ${
          isUpper
            ? 'bg-[#12100A]/80 border-[#D4AF37]/80 shadow-[0_0_40px_rgba(245,158,11,0.22)]'
            : 'bg-[#07141B]/82 border-[#22D3EE]/80 shadow-[0_0_40px_rgba(34,211,238,0.22)]'
        }`}
        dir="ltr"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center border ${
                isUpper
                  ? 'bg-[#241C09] border-[#D4AF37] text-[#FDE047]'
                  : 'bg-[#082F49] border-[#22D3EE] text-[#67E8F9]'
              }`}
            >
              {isUpper ? <Keyboard className="w-4 h-4" /> : <Music2 className="w-4 h-4" />}
            </span>
            <span
              className={`text-sm sm:text-base font-extrabold ${
                isUpper ? 'text-[#FDE68A]' : 'text-[#A5F3FC]'
              }`}
            >
              {isUpper ? t.hudSoloTitle : t.hudLowerTitle}
            </span>
          </div>

          <span
            className={`font-mono text-4xl sm:text-5xl font-black tracking-tight leading-none ${
              isUpper ? 'text-[#FEF08A]' : 'text-[#67E8F9]'
            }`}
          >
            {pct}%
          </span>
        </div>

        {/* Large Smooth One-Finger Touch Track */}
        <div
          ref={trackRef}
          role="slider"
          aria-label={isUpper ? t.hudSoloTitle : t.hudLowerTitle}
          aria-valuemin={0}
          aria-valuemax={120}
          aria-valuenow={pct}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          className="relative w-full h-14 rounded-xl bg-black/55 border border-white/15 overflow-hidden cursor-pointer touch-none flex items-center"
        >
          {/* Filled Volume Bar */}
          <div
            style={{ width: `${fillPct}%` }}
            className={`absolute inset-y-0 left-0 transition-[width] duration-75 ${
              isUpper
                ? 'bg-gradient-to-r from-[#92400E] via-[#F59E0B] to-[#FEF08A] shadow-[0_0_24px_rgba(245,158,11,0.5)]'
                : 'bg-gradient-to-r from-[#164E63] via-[#06B6D4] to-[#A5F3FC] shadow-[0_0_24px_rgba(34,211,238,0.5)]'
            }`}
          />

          {/* Subtle Hardware Tick Lines */}
          <div className="relative z-10 w-full h-full flex items-center justify-between px-3 pointer-events-none">
            {[0, 25, 50, 75, 100].map((mark) => (
              <div key={mark} className="flex flex-col items-center justify-center h-full">
                <span className="w-[1px] h-5 bg-white/25 rounded-full" />
              </div>
            ))}
          </div>

          {/* Crisp Thumb Marker */}
          <div
            style={{ left: `calc(${fillPct}% - 10px)` }}
            className={`absolute z-20 w-5 h-11 rounded-lg border-2 shadow-lg pointer-events-none transition-[left] duration-75 ${
              isUpper
                ? 'bg-[#FFFBEB] border-[#92400E]'
                : 'bg-[#ECFEFF] border-[#0E7490]'
            }`}
          />
        </div>

        {/* Minimal Footer Scale Labels */}
        <div className="mt-2 flex items-center justify-between font-mono text-[10px] font-bold text-white/55 px-1">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
          <span>120%</span>
        </div>
      </div>
    </div>
  );
};
