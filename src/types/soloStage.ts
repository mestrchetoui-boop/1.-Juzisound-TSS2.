import soloViolinImg from '../assets/images/solo_violin_stage_1798737682436.jpg';
import soloCelloImg from '../assets/images/solo_cello_stage_1798737684547.jpg';
import soloNeyImg from '../assets/images/solo_ney_stage_1798737683445.jpg';
import soloMijwizImg from '../assets/images/solo_mijwiz_zurna_stage_1798737684925.jpg';
import soloOudImg from '../assets/images/solo_oud_stage_1798737684256.jpg';
import soloSaxImg from '../assets/images/solo_saxophone_stage_1798737685301.jpg';

export type SoloInstrumentId =
  | 'violin'
  | 'cello'
  | 'ney'
  | 'mijwiz'
  | 'oud-qanun'
  | 'saxophone';

export type SoloOverlayKind =
  | 'bowed-violin'
  | 'bowed-cello'
  | 'flute-ney'
  | 'double-pipe'
  | 'plucked-oud'
  | 'brass-sax';

export interface SoloFormantSpec {
  freq: number;
  q: number;
  gainDb: number;
}

export interface SoloPhysicsProfile {
  octaveShift: number; // e.g., -1 for Cello, 0 for Violin/Oud, +1 for Ney/Mijwiz if needed
  oscType: OscillatorType;
  subOscType: OscillatorType;
  subOscGain: number;
  subOscDetuneCents: number; // e.g., ±11 cents for Mijwiz double-pipe beating!
  subOscRatio: number; // 0.5 for octave-down, 1 for unison, 2 for harmonic
  thirdOscGain: number;
  thirdOscRatio: number;
  attackSec: number;
  decaySec: number;
  sustainLevel: number;
  releaseSec: number;
  filterBaseHz: number;
  filterMaxHz: number;
  filterQ: number;
  noiseLevel: number;
  noiseFreqHz: number;
  noiseQ: number;
  noiseTrackPitch: boolean;
  vibratoRateHz: number;
  vibratoDepthCents: number;
  defaultVibrato: number; // 0..1
  defaultGlide: number; // 0..1
  defaultExpression: number; // 0..1
  defaultReverb: number; // 0..1
  isPlucked: boolean;
  pluckDecaySec: number;
  driveAmount: number; // warm saturation / saxophone growl
  formants: SoloFormantSpec[];
  defaultKeyRange: [number, number];
}

export interface SoloInstrumentDef {
  id: SoloInstrumentId;
  image: string;
  overlayKind: SoloOverlayKind;
  nameEn: string;
  nameAr: string;
  familyEn: string;
  familyAr: string;
  expressionLabelEn: string;
  expressionLabelAr: string;
  tuningLabel: string;
  accent: 'cyan' | 'gold';
  physics: SoloPhysicsProfile;
}

export interface SoloStageParams {
  vibrato: number; // 0..1
  glide: number; // 0..1
  expression: number; // 0..1
  reverb: number; // 0..1
}

export interface SoloCustomSampleMeta {
  instrumentId: SoloInstrumentId;
  name: string;
  sourceType: 'wav' | 'mp3' | 'sf2';
  rootKey: number;
  sampleRate: number;
  sizeBytes: number;
  loopStart?: number;
  loopEnd?: number;
  loopEnabled?: boolean;
  savedAt: number;
}

export interface SoloLiveTelemetry {
  activeMidi: number | null;
  activeCount: number;
  energy: number; // 0..1
  bowPhase: number; // -1..1 sinusoidal bow stroke position
  joyX: number; // -1..1
  joyY: number; // -1..1
  isPlaying: boolean;
}

export const SOLO_INSTRUMENTS: SoloInstrumentDef[] = [
  {
    id: 'violin',
    image: soloViolinImg,
    overlayKind: 'bowed-violin',
    nameEn: 'Solo Violin',
    nameAr: 'كمان صولو',
    familyEn: 'Bowed String',
    familyAr: 'وتري بالقوس',
    expressionLabelEn: 'Bow Pressure',
    expressionLabelAr: 'ضغط القوس',
    tuningLabel: 'G3 · D4 · A4 · E5',
    accent: 'cyan',
    physics: {
      octaveShift: 0,
      oscType: 'sawtooth',
      subOscType: 'triangle',
      subOscGain: 0.28,
      subOscDetuneCents: 4,
      subOscRatio: 1,
      thirdOscGain: 0.14,
      thirdOscRatio: 2,
      attackSec: 0.085,
      decaySec: 0.2,
      sustainLevel: 0.92,
      releaseSec: 0.28,
      filterBaseHz: 950,
      filterMaxHz: 6200,
      filterQ: 2.1,
      noiseLevel: 0.14,
      noiseFreqHz: 2900,
      noiseQ: 1.4,
      noiseTrackPitch: false,
      vibratoRateHz: 5.7,
      vibratoDepthCents: 26,
      defaultVibrato: 0.48,
      defaultGlide: 0.34,
      defaultExpression: 0.78,
      defaultReverb: 0.42,
      isPlucked: false,
      pluckDecaySec: 0,
      driveAmount: 0.12,
      formants: [
        { freq: 280, q: 2.5, gainDb: 6 },
        { freq: 520, q: 2.8, gainDb: 5 },
        { freq: 2450, q: 3.1, gainDb: 7 },
        { freq: 4100, q: 2.2, gainDb: 3 },
      ],
      defaultKeyRange: [55, 79],
    },
  },
  {
    id: 'cello',
    image: soloCelloImg,
    overlayKind: 'bowed-cello',
    nameEn: 'Solo Cello',
    nameAr: 'تشيلو صولو',
    familyEn: 'Deep Bowed String',
    familyAr: 'وتري جهير',
    expressionLabelEn: 'Bow Weight',
    expressionLabelAr: 'ثقل القوس',
    tuningLabel: 'C2 · G2 · D3 · A3',
    accent: 'gold',
    physics: {
      octaveShift: -1,
      oscType: 'sawtooth',
      subOscType: 'sawtooth',
      subOscGain: 0.34,
      subOscDetuneCents: -3,
      subOscRatio: 1,
      thirdOscGain: 0.22,
      thirdOscRatio: 0.5,
      attackSec: 0.13,
      decaySec: 0.25,
      sustainLevel: 0.94,
      releaseSec: 0.38,
      filterBaseHz: 520,
      filterMaxHz: 3400,
      filterQ: 2.0,
      noiseLevel: 0.11,
      noiseFreqHz: 1400,
      noiseQ: 1.5,
      noiseTrackPitch: false,
      vibratoRateHz: 4.8,
      vibratoDepthCents: 22,
      defaultVibrato: 0.52,
      defaultGlide: 0.42,
      defaultExpression: 0.82,
      defaultReverb: 0.48,
      isPlucked: false,
      pluckDecaySec: 0,
      driveAmount: 0.16,
      formants: [
        { freq: 115, q: 2.4, gainDb: 7 },
        { freq: 240, q: 2.6, gainDb: 6 },
        { freq: 680, q: 2.8, gainDb: 5 },
        { freq: 1750, q: 2.4, gainDb: 3 },
      ],
      defaultKeyRange: [48, 72],
    },
  },
  {
    id: 'ney',
    image: soloNeyImg,
    overlayKind: 'flute-ney',
    nameEn: 'Oriental Ney',
    nameAr: 'ناي شرقي',
    familyEn: 'Breathy Reed Flute',
    familyAr: 'نفخ قصب شرقي',
    expressionLabelEn: 'Breath Flow',
    expressionLabelAr: 'تدفق النفس',
    tuningLabel: 'D4 · Rast · Bayati',
    accent: 'cyan',
    physics: {
      octaveShift: 0,
      oscType: 'sine',
      subOscType: 'triangle',
      subOscGain: 0.46,
      subOscDetuneCents: 2,
      subOscRatio: 1,
      thirdOscGain: 0.12,
      thirdOscRatio: 3,
      attackSec: 0.11,
      decaySec: 0.16,
      sustainLevel: 0.9,
      releaseSec: 0.24,
      filterBaseHz: 1200,
      filterMaxHz: 5200,
      filterQ: 1.8,
      noiseLevel: 0.34,
      noiseFreqHz: 1850,
      noiseQ: 3.4,
      noiseTrackPitch: true,
      vibratoRateHz: 5.2,
      vibratoDepthCents: 24,
      defaultVibrato: 0.42,
      defaultGlide: 0.38,
      defaultExpression: 0.8,
      defaultReverb: 0.56,
      isPlucked: false,
      pluckDecaySec: 0,
      driveAmount: 0.06,
      formants: [
        { freq: 580, q: 2.2, gainDb: 4 },
        { freq: 1350, q: 3.2, gainDb: 6 },
        { freq: 2950, q: 2.4, gainDb: 4 },
      ],
      defaultKeyRange: [60, 84],
    },
  },
  {
    id: 'mijwiz',
    image: soloMijwizImg,
    overlayKind: 'double-pipe',
    nameEn: 'Mijwiz / Zurna',
    nameAr: 'مجوز / زرنة',
    familyEn: 'Double-Reed Folk',
    familyAr: 'مزمار مزدوج شعبي',
    expressionLabelEn: 'Air Pressure',
    expressionLabelAr: 'ضغط الهواء',
    tuningLabel: 'Twin Pipe · ±12¢',
    accent: 'gold',
    physics: {
      octaveShift: 0,
      oscType: 'sawtooth',
      subOscType: 'square',
      subOscGain: 0.42,
      subOscDetuneCents: 12,
      subOscRatio: 1,
      thirdOscGain: 0.28,
      thirdOscRatio: 1,
      attackSec: 0.032,
      decaySec: 0.1,
      sustainLevel: 0.96,
      releaseSec: 0.16,
      filterBaseHz: 1350,
      filterMaxHz: 6800,
      filterQ: 3.6,
      noiseLevel: 0.19,
      noiseFreqHz: 2400,
      noiseQ: 2.1,
      noiseTrackPitch: true,
      vibratoRateHz: 6.4,
      vibratoDepthCents: 18,
      defaultVibrato: 0.3,
      defaultGlide: 0.24,
      defaultExpression: 0.86,
      defaultReverb: 0.38,
      isPlucked: false,
      pluckDecaySec: 0,
      driveAmount: 0.32,
      formants: [
        { freq: 920, q: 4.0, gainDb: 8 },
        { freq: 1680, q: 4.2, gainDb: 7 },
        { freq: 2920, q: 3.0, gainDb: 5 },
      ],
      defaultKeyRange: [60, 84],
    },
  },
  {
    id: 'oud-qanun',
    image: soloOudImg,
    overlayKind: 'plucked-oud',
    nameEn: 'Oud & Qanun',
    nameAr: 'عود وقانون',
    familyEn: 'Plucked / Tremolo',
    familyAr: 'ريشة شرقية ورشّ',
    expressionLabelEn: 'Pluck / Tremolo',
    expressionLabelAr: 'قوة الريشة والرش',
    tuningLabel: 'C · F · A · D · G · C',
    accent: 'gold',
    physics: {
      octaveShift: 0,
      oscType: 'triangle',
      subOscType: 'sawtooth',
      subOscGain: 0.36,
      subOscDetuneCents: 6,
      subOscRatio: 1,
      thirdOscGain: 0.18,
      thirdOscRatio: 2,
      attackSec: 0.008,
      decaySec: 0.68,
      sustainLevel: 0.16,
      releaseSec: 0.62,
      filterBaseHz: 780,
      filterMaxHz: 6400,
      filterQ: 1.9,
      noiseLevel: 0.26,
      noiseFreqHz: 3200,
      noiseQ: 1.1,
      noiseTrackPitch: false,
      vibratoRateHz: 5.0,
      vibratoDepthCents: 16,
      defaultVibrato: 0.24,
      defaultGlide: 0.16,
      defaultExpression: 0.84,
      defaultReverb: 0.45,
      isPlucked: true,
      pluckDecaySec: 1.85,
      driveAmount: 0.14,
      formants: [
        { freq: 210, q: 2.6, gainDb: 7 },
        { freq: 485, q: 2.4, gainDb: 5 },
        { freq: 1220, q: 2.8, gainDb: 6 },
        { freq: 3100, q: 2.0, gainDb: 4 },
      ],
      defaultKeyRange: [48, 72],
    },
  },
  {
    id: 'saxophone',
    image: soloSaxImg,
    overlayKind: 'brass-sax',
    nameEn: 'Solo Saxophone',
    nameAr: 'ساكسفون صولو',
    familyEn: 'Warm Brass Reed',
    familyAr: 'نفخ نحاسي دافئ',
    expressionLabelEn: 'Breath / Growl',
    expressionLabelAr: 'النفس والخشونة',
    tuningLabel: 'Bb Tenor · Jazz',
    accent: 'cyan',
    physics: {
      octaveShift: 0,
      oscType: 'sawtooth',
      subOscType: 'square',
      subOscGain: 0.22,
      subOscDetuneCents: -2,
      subOscRatio: 1,
      thirdOscGain: 0.16,
      thirdOscRatio: 0.5,
      attackSec: 0.052,
      decaySec: 0.18,
      sustainLevel: 0.92,
      releaseSec: 0.24,
      filterBaseHz: 680,
      filterMaxHz: 4600,
      filterQ: 2.6,
      noiseLevel: 0.18,
      noiseFreqHz: 1900,
      noiseQ: 2.0,
      noiseTrackPitch: true,
      vibratoRateHz: 5.4,
      vibratoDepthCents: 28,
      defaultVibrato: 0.44,
      defaultGlide: 0.28,
      defaultExpression: 0.82,
      defaultReverb: 0.44,
      isPlucked: false,
      pluckDecaySec: 0,
      driveAmount: 0.28,
      formants: [
        { freq: 360, q: 2.4, gainDb: 6 },
        { freq: 1050, q: 2.8, gainDb: 7 },
        { freq: 2450, q: 2.6, gainDb: 5 },
      ],
      defaultKeyRange: [48, 72],
    },
  },
];

export const SOLO_INSTRUMENT_MAP: Record<SoloInstrumentId, SoloInstrumentDef> =
  SOLO_INSTRUMENTS.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<SoloInstrumentId, SoloInstrumentDef>
  );

export const DEFAULT_SOLO_PARAMS_BY_ID: Record<SoloInstrumentId, SoloStageParams> =
  SOLO_INSTRUMENTS.reduce(
    (acc, item) => {
      acc[item.id] = {
        vibrato: item.physics.defaultVibrato,
        glide: item.physics.defaultGlide,
        expression: item.physics.defaultExpression,
        reverb: item.physics.defaultReverb,
      };
      return acc;
    },
    {} as Record<SoloInstrumentId, SoloStageParams>
  );
