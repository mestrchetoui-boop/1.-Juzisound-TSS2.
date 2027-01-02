import React from 'react';
import type { SoloInstrumentDef, SoloLiveTelemetry } from '../types/soloStage';

interface SoloStageVisualsProps {
  instrument: SoloInstrumentDef;
  telemetry: SoloLiveTelemetry;
  vibrato: number;
  expression: number;
}

export const SoloStageVisuals: React.FC<SoloStageVisualsProps> = ({
  instrument,
  telemetry,
  vibrato,
  expression,
}) => {
  const isPlaying = telemetry.isPlaying;
  const energy = telemetry.energy;
  const accentHex = instrument.accent === 'cyan' ? '#22D3EE' : '#F5C451';
  const secondaryHex = instrument.accent === 'cyan' ? '#F5C451' : '#22D3EE';
  const glowOpacity = isPlaying ? Math.min(0.95, 0.35 + energy * 0.6) : 0.18;

  // Bow position in pixels for Violin / Cello
  const bowOffsetX = telemetry.bowPhase * 52;
  const bowTilt = telemetry.joyY * -5;
  const stringVibe = isPlaying ? Math.sin(telemetry.bowPhase * 19) * (1.2 + vibrato * 2.2) : 0;

  return (
    <div className="relative w-full h-full flex items-center justify-center overflow-hidden select-none">
      {/* Subtle radial stage halo matching instrument accent */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-200"
        style={{
          opacity: glowOpacity,
          background: `radial-gradient(ellipse 58% 64% at 50% 52%, ${accentHex}28 0%, ${secondaryHex}10 42%, transparent 72%)`,
        }}
      />

      {/* Instrument artwork container (cleanly blends #07090D black backdrop into chassis) */}
      <div className="relative h-full max-h-[340px] sm:max-h-[420px] aspect-[3/4] flex items-center justify-center">
        <img
          src={instrument.image}
          alt={instrument.nameEn}
          referrerPolicy="no-referrer"
          draggable={false}
          className="w-full h-full object-contain pointer-events-none transition-transform duration-150"
          style={{
            mixBlendMode: 'lighten',
            transform: `scale(${isPlaying ? 1.018 + energy * 0.015 : 1})`,
            filter: isPlaying
              ? `drop-shadow(0 0 ${12 + energy * 18}px ${accentHex}66)`
              : `drop-shadow(0 8px 24px rgba(0,0,0,0.85))`,
          }}
        />

        {/* Animated SVG Physical-Modeling Overlay per Instrument */}
        <svg
          viewBox="0 0 300 400"
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="swamBowStick" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#3B2314" />
              <stop offset="50%" stopColor="#A66A3A" />
              <stop offset="100%" stopColor="#D4AF37" />
            </linearGradient>
            <linearGradient id="swamCyanGlow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accentHex} stopOpacity="0.95" />
              <stop offset="55%" stopColor={secondaryHex} stopOpacity="0.65" />
              <stop offset="100%" stopColor={accentHex} stopOpacity="0.1" />
            </linearGradient>
            <filter id="swamSoftGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* 1 & 2: Bowed Violin & Cello — Animated Bow + Glowing Vibrating Strings */}
          {(instrument.overlayKind === 'bowed-violin' ||
            instrument.overlayKind === 'bowed-cello') && (
            <g>
              {[-6, -2, 2, 6].map((dx, idx) => {
                const isActiveString = isPlaying && idx === ((telemetry.activeMidi ?? 60) % 4);
                const xTop = 150 + dx * 0.72;
                const xBot = 150 + dx * (instrument.overlayKind === 'bowed-cello' ? 1.55 : 1.35);
                const ctrlX = (xTop + xBot) / 2 + (isActiveString ? stringVibe : 0);
                return (
                  <path
                    key={idx}
                    d={`M ${xTop} ${instrument.overlayKind === 'bowed-cello' ? 68 : 74} Q ${ctrlX} 215 ${xBot} ${instrument.overlayKind === 'bowed-cello' ? 318 : 312}`}
                    fill="none"
                    stroke={isActiveString ? accentHex : secondaryHex}
                    strokeWidth={isActiveString ? 1.9 + energy * 1.1 : 0.7}
                    strokeOpacity={isActiveString ? 0.92 : isPlaying ? 0.35 : 0.14}
                    filter={isActiveString ? 'url(#swamSoftGlow)' : undefined}
                  />
                );
              })}

              {/* Moving wooden bow + luminous rosin hair */}
              <g
                style={{
                  transform: `translate(${bowOffsetX}px, ${instrument.overlayKind === 'bowed-cello' ? 0 : -6}px) rotate(${bowTilt}deg)`,
                  transformOrigin: '150px 262px',
                  transition: isPlaying ? 'none' : 'transform 350ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              >
                {/* Bow hair contact line */}
                <line
                  x1="36"
                  y1="264"
                  x2="264"
                  y2="258"
                  stroke={isPlaying ? '#E0F2FE' : '#CFC7B4'}
                  strokeWidth={isPlaying ? 1.8 : 1.2}
                  strokeOpacity={isPlaying ? 0.9 : 0.55}
                />
                {/* Bow stick */}
                <path
                  d="M 34 260 Q 150 250 266 254"
                  fill="none"
                  stroke="url(#swamBowStick)"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
                {/* Frog handle */}
                <rect x="252" y="253" width="16" height="8" rx="1.5" fill="#1C1917" stroke="#D4AF37" strokeWidth="0.9" />
                {/* Tip ivory */}
                <rect x="30" y="259" width="7" height="5" rx="1" fill="#FDE68A" />
                {/* Contact rosin spark glow */}
                {isPlaying && (
                  <ellipse
                    cx={150 - bowOffsetX * 0.6}
                    cy="261"
                    rx={8 + energy * 10}
                    ry={2.8 + energy * 3.5}
                    fill={accentHex}
                    opacity={0.45 + energy * 0.45}
                    filter="url(#swamSoftGlow)"
                  />
                )}
              </g>
            </g>
          )}

          {/* 3: Oriental Ney — Breath Plume & Glowing Finger Holes */}
          {instrument.overlayKind === 'flute-ney' && (
            <g>
              {/* Breath vapor stream at mouthpiece (upper-right diagonal) */}
              {isPlaying && (
                <g filter="url(#swamSoftGlow)">
                  <ellipse
                    cx="248"
                    cy="34"
                    rx={12 + expression * 14}
                    ry={5 + energy * 5}
                    fill={accentHex}
                    opacity={0.22 + energy * 0.35}
                    transform="rotate(-28 248 34)"
                  />
                  <path
                    d={`M 258 22 Q ${242 + stringVibe * 2} 42 228 62`}
                    fill="none"
                    stroke={accentHex}
                    strokeWidth={1.6 + expression * 1.4}
                    strokeOpacity={0.55 + energy * 0.4}
                    strokeLinecap="round"
                  />
                </g>
              )}
              {/* Glowing finger-hole nodes aligned down the bamboo shaft */}
              {[
                { cx: 155, cy: 192 },
                { cx: 141, cy: 214 },
                { cx: 127, cy: 244 },
                { cx: 112, cy: 274 },
                { cx: 100, cy: 294 },
                { cx: 88, cy: 314 },
              ].map((hole, idx) => {
                const lit =
                  isPlaying &&
                  ((telemetry.activeMidi ?? 60) % 6 <= idx || idx === (telemetry.activeMidi ?? 0) % 6);
                return (
                  <circle
                    key={idx}
                    cx={hole.cx}
                    cy={hole.cy}
                    r={lit ? 5.2 + energy * 1.5 : 3.2}
                    fill={lit ? accentHex : 'transparent'}
                    fillOpacity={lit ? 0.52 : 0}
                    stroke={lit ? '#ECFEFF' : '#D4AF37'}
                    strokeWidth={lit ? 1.4 : 0.7}
                    strokeOpacity={lit ? 0.95 : 0.28}
                    filter={lit ? 'url(#swamSoftGlow)' : undefined}
                  />
                );
              })}
            </g>
          )}

          {/* 4: Mijwiz / Zurna — Twin Parallel Double-Pipe Energy Rings */}
          {instrument.overlayKind === 'double-pipe' && (
            <g>
              {/* Twin reed glow */}
              {isPlaying && (
                <>
                  <ellipse
                    cx="138"
                    cy="58"
                    rx={7 + energy * 5}
                    ry={4 + energy * 3}
                    fill="#F5C451"
                    opacity={0.45 + energy * 0.45}
                    filter="url(#swamSoftGlow)"
                  />
                  <ellipse
                    cx="162"
                    cy="58"
                    rx={7 + energy * 5}
                    ry={4 + energy * 3}
                    fill="#22D3EE"
                    opacity={0.45 + energy * 0.45}
                    filter="url(#swamSoftGlow)"
                  />
                </>
              )}
              {/* Pulsing resonance waves from bottom bells */}
              {[0, 1, 2].map((ring) => {
                const rScale = 1 + ((Math.abs(telemetry.bowPhase) + ring * 0.34) % 1) * 1.3;
                const op = isPlaying ? Math.max(0.08, (1 - (rScale - 1) / 1.3) * (0.35 + energy * 0.5)) : 0.1;
                return (
                  <g key={ring}>
                    <ellipse
                      cx="137"
                      cy="374"
                      rx={14 * rScale}
                      ry={4.5 * rScale}
                      fill="none"
                      stroke="#F5C451"
                      strokeWidth="1.4"
                      opacity={op}
                    />
                    <ellipse
                      cx="163"
                      cy="374"
                      rx={14 * rScale}
                      ry={4.5 * rScale}
                      fill="none"
                      stroke="#22D3EE"
                      strokeWidth="1.4"
                      opacity={op}
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* 5: Oriental Oud & Qanun — Rosette Ripples & Plucked Strings */}
          {instrument.overlayKind === 'plucked-oud' && (
            <g>
              {/* Sound-hole rosette radial resonance rings */}
              {[0, 1].map((idx) => {
                const phase = (Math.abs(telemetry.bowPhase) + idx * 0.5) % 1;
                const r = 24 + phase * 38;
                return (
                  <circle
                    key={idx}
                    cx="150"
                    cy="242"
                    r={isPlaying ? r : 26 + idx * 10}
                    fill="none"
                    stroke={idx === 0 ? '#F5C451' : '#22D3EE'}
                    strokeWidth={isPlaying ? 1.8 : 0.6}
                    opacity={isPlaying ? (1 - phase) * (0.45 + energy * 0.45) : 0.12}
                    filter={isPlaying ? 'url(#swamSoftGlow)' : undefined}
                  />
                );
              })}
              {/* Paired Oud courses shimmering across soundboard */}
              {[-10, -5, 0, 5, 10].map((dx, idx) => {
                const active = isPlaying && idx === (telemetry.activeMidi ?? 0) % 5;
                const bendX = 150 + dx * 1.15 + (active ? stringVibe * 1.4 : 0);
                return (
                  <path
                    key={idx}
                    d={`M ${150 + dx * 0.85} 72 Q ${bendX} 215 ${150 + dx * 1.35} 326`}
                    fill="none"
                    stroke={active ? '#FEF08A' : '#22D3EE'}
                    strokeWidth={active ? 1.7 + energy * 0.9 : 0.55}
                    opacity={active ? 0.9 : isPlaying ? 0.25 : 0.1}
                    filter={active ? 'url(#swamSoftGlow)' : undefined}
                  />
                );
              })}
            </g>
          )}

          {/* 6: Solo Saxophone — Brass Bell Flare & Warm Harmonic Arcs */}
          {instrument.overlayKind === 'brass-sax' && (
            <g>
              {isPlaying && (
                <ellipse
                  cx="206"
                  cy="228"
                  rx={26 + energy * 24}
                  ry={18 + energy * 18}
                  fill="url(#swamCyanGlow)"
                  opacity={0.35 + energy * 0.42}
                  filter="url(#swamSoftGlow)"
                  transform="rotate(-24 206 228)"
                />
              )}
              {[0, 1, 2].map((arc) => {
                const phase = (Math.abs(telemetry.bowPhase) + arc * 0.33) % 1;
                const offset = phase * 34;
                return (
                  <path
                    key={arc}
                    d={`M ${190 + offset * 0.4} ${194 - offset * 0.55} Q ${232 + offset} ${204 - offset * 0.25} ${240 + offset * 0.6} ${252 - offset * 0.15}`}
                    fill="none"
                    stroke={arc % 2 === 0 ? '#22D3EE' : '#F5C451'}
                    strokeWidth={isPlaying ? 1.8 : 0.7}
                    strokeLinecap="round"
                    opacity={isPlaying ? (1 - phase) * (0.4 + energy * 0.55) : 0.12}
                    filter={isPlaying ? 'url(#swamSoftGlow)' : undefined}
                  />
                );
              })}
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};
