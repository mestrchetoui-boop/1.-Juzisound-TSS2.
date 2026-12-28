import React, { useEffect, useRef } from 'react';
import type { JuzisoundAudioEngine } from '../engine/audioEngine';

interface VUMeterCanvasProps {
  engine: JuzisoundAudioEngine;
  compact?: boolean;
}

/**
 * Real-time AnalyserNode VU Meter + Peak Hold + Waveform Oscilloscope
 * rendered on Canvas at 15fps in royal gold & obsidian to save CPU.
 */
export const VUMeterCanvas: React.FC<VUMeterCanvasProps> = ({ engine, compact = false }) => {
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLCanvasElement | null>(null);
  const dbTextRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const FRAME_INTERVAL_MS = 1000 / 15;
    let rafId = 0;
    let lastFrameTime = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (now - lastFrameTime < FRAME_INTERVAL_MS) return;
      lastFrameTime = now - ((now - lastFrameTime) % FRAME_INTERVAL_MS);

      const { rms, peak, peakHold, waveform } = engine.getMeterData();
      const db = peak > 0.0001 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
      const rmsNorm = Math.min(1, Math.sqrt(rms * 2.2));
      const peakNorm = Math.min(1, peakHold);

      if (dbTextRef.current) {
        dbTextRef.current.textContent = peak > 0.0001 ? `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB` : '-∞';
      }

      // Draw Segmented Gold VU Meter
      const mCanvas = meterRef.current;
      if (mCanvas) {
        const mCtx = mCanvas.getContext('2d');
        if (mCtx) {
          const w = mCanvas.width;
          const h = mCanvas.height;
          mCtx.clearRect(0, 0, w, h);

          const segments = compact ? 16 : 28;
          const gap = compact ? 2 : 3;
          const segW = (w - gap * (segments - 1)) / segments;
          const litCount = Math.round(rmsNorm * segments);
          const holdIdx = Math.min(segments - 1, Math.floor(peakNorm * segments));

          for (let i = 0; i < segments; i++) {
            const x = i * (segW + gap);
            const isHot = i >= segments - (compact ? 2 : 4);
            const isWarm = i >= segments - (compact ? 5 : 9) && i < segments - (compact ? 2 : 4);
            const isLit = i < litCount;
            const isHold = peakHold > 0.005 && i === holdIdx;

            if (isLit || isHold) {
              mCtx.fillStyle = isHot ? '#EF4444' : isWarm ? '#F5C443' : '#34D399';
            } else {
              mCtx.fillStyle = '#1B1C22';
            }
            mCtx.fillRect(x, 1, segW, h - 2);
          }
        }
      }

      if (!compact) {
        // Draw Live Waveform Oscilloscope
        const wCanvas = waveRef.current;
        if (wCanvas) {
          const wCtx = wCanvas.getContext('2d');
          if (wCtx) {
            const w = wCanvas.width;
            const h = wCanvas.height;
            wCtx.clearRect(0, 0, w, h);

            wCtx.strokeStyle = 'rgba(212, 175, 55, 0.16)';
            wCtx.lineWidth = 1;
            wCtx.beginPath();
            wCtx.moveTo(0, h / 2);
            wCtx.lineTo(w, h / 2);
            wCtx.stroke();

            wCtx.strokeStyle = '#E8C55A';
            wCtx.lineWidth = 2;
            wCtx.beginPath();
            const step = Math.max(1, Math.floor(waveform.length / w));
            for (let x = 0; x < w; x++) {
              const sample = waveform[Math.min(waveform.length - 1, x * step)] || 0;
              const y = h / 2 - sample * (h * 0.44);
              if (x === 0) wCtx.moveTo(x, y);
              else wCtx.lineTo(x, y);
            }
            wCtx.stroke();
          }
        }
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [engine, compact]);

  if (compact) {
    return (
      <div className="flex flex-col gap-0.5 w-[76px] sm:w-[116px] shrink-0" dir="ltr">
        <div className="flex items-center justify-between text-[8px] font-mono leading-none text-[#9FA4AF]">
          <span>VU</span>
          <span ref={dbTextRef} className="text-[#F5D67A]">-∞</span>
        </div>
        <canvas
          ref={meterRef}
          width={116}
          height={8}
          className="w-full h-2 rounded-[2px] bg-[#060608] border border-[#2C2D35]"
          aria-label="Live Audio VU Meter"
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[10px] text-[#9E947A]">
        <span>VU</span>
        <span ref={dbTextRef} className="font-mono text-[#E8C55A]">
          -∞ dB
        </span>
      </div>
      <canvas
        ref={meterRef}
        width={420}
        height={12}
        className="w-full h-3 rounded-sm bg-[#060608]"
        aria-label="Live Audio VU Meter"
      />
      <canvas
        ref={waveRef}
        width={420}
        height={38}
        className="w-full h-9 sm:h-11 rounded-sm bg-[#050507] border border-[#241E14]"
        aria-label="Live Audio Oscilloscope"
      />
    </div>
  );
};
