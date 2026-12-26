import React, { useEffect, useRef } from 'react';
import type { JuzisoundAudioEngine } from '../engine/audioEngine';

interface VUMeterCanvasProps {
  engine: JuzisoundAudioEngine;
}

/**
 * Real-time AnalyserNode VU Meter + Peak Hold + Waveform Oscilloscope
 * rendered on Canvas at 60fps in royal gold & obsidian.
 */
export const VUMeterCanvas: React.FC<VUMeterCanvasProps> = ({ engine }) => {
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLCanvasElement | null>(null);
  const dbTextRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const { rms, peak, peakHold, waveform } = engine.getMeterData();
      const db = peak > 0.0001 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
      const rmsNorm = Math.min(1, Math.sqrt(rms * 2.2));
      const peakNorm = Math.min(1, peakHold);

      if (dbTextRef.current) {
        dbTextRef.current.textContent = peak > 0.0001 ? `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB` : '-∞ dB';
      }

      // Draw Segmented Gold VU Meter
      const mCanvas = meterRef.current;
      if (mCanvas) {
        const mCtx = mCanvas.getContext('2d');
        if (mCtx) {
          const w = mCanvas.width;
          const h = mCanvas.height;
          mCtx.clearRect(0, 0, w, h);

          const segments = 28;
          const gap = 3;
          const segW = (w - gap * (segments - 1)) / segments;
          const litCount = Math.round(rmsNorm * segments);
          const holdIdx = Math.min(segments - 1, Math.floor(peakNorm * segments));

          for (let i = 0; i < segments; i++) {
            const x = i * (segW + gap);
            const isHot = i >= segments - 4;
            const isWarm = i >= segments - 9 && i < segments - 4;
            const isLit = i < litCount;
            const isHold = peakHold > 0.005 && i === holdIdx;

            if (isLit || isHold) {
              mCtx.fillStyle = isHot ? '#E0523E' : isWarm ? '#F5C443' : '#D4AF37';
            } else {
              mCtx.fillStyle = '#1B1813';
            }
            mCtx.fillRect(x, 2, segW, h - 4);
          }
        }
      }

      // Draw Live Waveform Oscilloscope
      const wCanvas = waveRef.current;
      if (wCanvas) {
        const wCtx = wCanvas.getContext('2d');
        if (wCtx) {
          const w = wCanvas.width;
          const h = wCanvas.height;
          wCtx.clearRect(0, 0, w, h);

          // Center reference line
          wCtx.strokeStyle = 'rgba(212, 175, 55, 0.16)';
          wCtx.lineWidth = 1;
          wCtx.beginPath();
          wCtx.moveTo(0, h / 2);
          wCtx.lineTo(w, h / 2);
          wCtx.stroke();

          // Live PCM waveform trace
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

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [engine]);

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
