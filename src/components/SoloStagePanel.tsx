import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FolderArchive,
  FolderOpen,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  SoloStageAudioEngine,
  type LoadedSoloBuffer,
  type SoloSoundMode,
} from '../engine/soloStageEngine';
import { extractSustainedCleanNoteSampler } from '../engine/taqsimAudioSlicer';
import {
  deleteSoloCustomSample,
  listSoloCustomSampleMetas,
  listSoloLibrariesMeta,
  loadSoloCustomSample,
  saveSoloCustomSample,
  saveSoloLibrary,
} from '../engine/soloStageDB';
import { extractSf2Preset, indexSf2Lazily, type Sf2LazyIndex } from '../engine/sf2Parser';
import {
  DEFAULT_SOLO_PARAMS_BY_ID,
  SOLO_INSTRUMENT_MAP,
  SOLO_INSTRUMENTS,
  type SoloCustomSampleMeta,
  type SoloInstrumentId,
  type SoloLiveTelemetry,
  type SoloStageParams,
} from '../types/soloStage';
import type { Sf2PresetHeader } from '../types/sampler';
import { useI18n } from '../i18n/translations';
import { FourWayJoystick, VerticalStageSlider } from './SoloStageControls';
import { SoloStageVisuals } from './SoloStageVisuals';
import { SoloLibrariesModal } from './SoloLibrariesModal';

const PARAMS_STORAGE_KEY = 'juzisound_solo_stage_params_v1';
const MODES_STORAGE_KEY = 'juzisound_solo_stage_modes_v1';

const WHITE_KEY_OFFSETS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_KEY_OFFSETS: Array<{ offset: number; afterWhiteIndex: number }> = [
  { offset: 1, afterWhiteIndex: 0 },
  { offset: 3, afterWhiteIndex: 1 },
  { offset: 6, afterWhiteIndex: 3 },
  { offset: 8, afterWhiteIndex: 4 },
  { offset: 10, afterWhiteIndex: 5 },
];
const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function loadSavedParamsMap(): Record<SoloInstrumentId, SoloStageParams> {
  try {
    const raw = window.localStorage.getItem(PARAMS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SOLO_PARAMS_BY_ID };
    const parsed = JSON.parse(raw) as Partial<Record<SoloInstrumentId, SoloStageParams>>;
    const out = { ...DEFAULT_SOLO_PARAMS_BY_ID };
    for (const inst of SOLO_INSTRUMENTS) {
      const p = parsed[inst.id];
      if (p) {
        out[inst.id] = {
          vibrato: typeof p.vibrato === 'number' ? p.vibrato : inst.physics.defaultVibrato,
          glide: typeof p.glide === 'number' ? p.glide : inst.physics.defaultGlide,
          expression: typeof p.expression === 'number' ? p.expression : inst.physics.defaultExpression,
          reverb: typeof p.reverb === 'number' ? p.reverb : inst.physics.defaultReverb,
        };
      }
    }
    return out;
  } catch {
    return { ...DEFAULT_SOLO_PARAMS_BY_ID };
  }
}

function saveParamsMap(map: Record<SoloInstrumentId, SoloStageParams>) {
  try {
    window.localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function makeDefaultModesMap(): Record<SoloInstrumentId, SoloSoundMode> {
  return {
    violin: 'builtin',
    cello: 'builtin',
    ney: 'builtin',
    mijwiz: 'builtin',
    'oud-qanun': 'builtin',
    saxophone: 'builtin',
  };
}

function loadSavedModesMap(): Record<SoloInstrumentId, SoloSoundMode> {
  const out = makeDefaultModesMap();
  try {
    const raw = window.localStorage.getItem(MODES_STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw) as Partial<Record<SoloInstrumentId, string>>;
    for (const inst of SOLO_INSTRUMENTS) {
      if (parsed[inst.id] === 'library' || parsed[inst.id] === 'builtin') {
        out[inst.id] = parsed[inst.id] as SoloSoundMode;
      }
    }
  } catch {
    // ignore storage errors
  }
  return out;
}

function saveModesMap(map: Record<SoloInstrumentId, SoloSoundMode>) {
  try {
    window.localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function float32ToArrayBuffer(f32: Float32Array): ArrayBuffer {
  const copy = new Float32Array(f32.length);
  copy.set(f32);
  return copy.buffer;
}

interface SoloStagePanelProps {
  soloEngine: SoloStageAudioEngine;
  getAudioContext: () => AudioContext;
  tashreeqCents: number[];
  onCloseToLive?: () => void;
  onNotify?: (msg: string, kind?: 'ok' | 'err') => void;
}

export const SoloStagePanel: React.FC<SoloStagePanelProps> = ({
  soloEngine,
  getAudioContext,
  tashreeqCents,
  onCloseToLive,
  onNotify,
}) => {
  const { lang, isRtl, t } = useI18n();
  const sampleInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedId, setSelectedId] = useState<SoloInstrumentId>('violin');
  const [paramsMap, setParamsMap] = useState<Record<SoloInstrumentId, SoloStageParams>>(loadSavedParamsMap);
  const [modesMap, setModesMap] = useState<Record<SoloInstrumentId, SoloSoundMode>>(loadSavedModesMap);
  const [sampleMetas, setSampleMetas] = useState<Partial<Record<SoloInstrumentId, SoloCustomSampleMeta>>>({});
  const [librariesModalOpen, setLibrariesModalOpen] = useState(false);
  const [savedLibrariesCount, setSavedLibrariesCount] = useState(0);
  const [baseOctave, setBaseOctave] = useState<number>(4);
  const [joyState, setJoyState] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [pressedMidis, setPressedMidis] = useState<Set<number>>(new Set());
  const [loadingSample, setLoadingSample] = useState(false);
  const [sf2Picker, setSf2Picker] = useState<{
    index: Sf2LazyIndex;
    targetInstrumentId: SoloInstrumentId;
    search: string;
  } | null>(null);

  const [telemetry, setTelemetry] = useState<SoloLiveTelemetry>({
    activeMidi: null,
    activeCount: 0,
    energy: 0,
    bowPhase: 0,
    joyX: 0,
    joyY: 0,
    isPlaying: false,
  });

  const activeDef = SOLO_INSTRUMENT_MAP[selectedId];
  const activeParams = paramsMap[selectedId];
  const activeMode = modesMap[selectedId];
  const activeSampleMeta = sampleMetas[selectedId] ?? null;

  // Ensure Android WebView accepts .wav, .mp3, and .sf2 cleanly
  useEffect(() => {
    const el = sampleInputRef.current;
    if (el) {
      el.setAttribute('accept', '*/*');
    }
  }, []);

  // Load saved custom sample metadata and saved libraries count once on mount
  useEffect(() => {
    let active = true;
    void listSoloCustomSampleMetas()
      .then((metas) => {
        if (active) setSampleMetas(metas);
      })
      .catch(() => {});
    void listSoloLibrariesMeta()
      .then((libs) => {
        if (active) setSavedLibrariesCount(libs.length);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Sync active instrument, exclusive sound mode & params with solo audio engine
  useEffect(() => {
    soloEngine.setInstrument(selectedId, activeParams, activeMode);
    // Lazily decode & attach saved custom sample for the selected instrument if not already cached
    let cancelled = false;
    if (!soloEngine.hasCustomSample(selectedId) && sampleMetas[selectedId]) {
      void loadSoloCustomSample(selectedId)
        .then(async (rec) => {
          if (cancelled || !rec) return;
          const ctx = getAudioContext();
          if (rec.isEncodedAudioFile) {
            const decoded = await ctx.decodeAudioData(rec.pcmData.slice(0));
            if (cancelled) return;
            soloEngine.setCustomSample(selectedId, {
              buffer: decoded,
              rootKey: rec.rootKey,
              loopEnabled: rec.loopEnabled,
              loopStart: rec.loopStart,
              loopEnd: rec.loopEnd,
            });
          } else {
            const f32 = new Float32Array(rec.pcmData);
            const buf = ctx.createBuffer(1, f32.length, rec.sampleRate || 44100);
            buf.getChannelData(0).set(f32);
            soloEngine.setCustomSample(selectedId, {
              buffer: buf,
              rootKey: rec.rootKey,
              loopEnabled: rec.loopEnabled,
              loopStart: rec.loopStart,
              loopEnd: rec.loopEnd,
            });
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, sampleMetas, activeMode]);

  useEffect(() => {
    soloEngine.setTashreeqCents(tashreeqCents);
  }, [soloEngine, tashreeqCents]);

  useEffect(() => {
    soloEngine.setTelemetryListener(setTelemetry);
    return () => {
      soloEngine.setTelemetryListener(null);
      soloEngine.allNotesOff();
    };
  }, [soloEngine]);

  const updateParam = useCallback(
    (key: keyof SoloStageParams, val: number) => {
      const clamped = Math.max(0, Math.min(1, val));
      setParamsMap((prev) => {
        const nextInst = { ...prev[selectedId], [key]: clamped };
        const nextMap = { ...prev, [selectedId]: nextInst };
        saveParamsMap(nextMap);
        soloEngine.setParams(nextInst);
        return nextMap;
      });
    },
    [selectedId, soloEngine]
  );

  const resetInstrumentPhysics = useCallback(() => {
    const def = SOLO_INSTRUMENT_MAP[selectedId];
    const defaults: SoloStageParams = {
      vibrato: def.physics.defaultVibrato,
      glide: def.physics.defaultGlide,
      expression: def.physics.defaultExpression,
      reverb: def.physics.defaultReverb,
    };
    setParamsMap((prev) => {
      const next = { ...prev, [selectedId]: defaults };
      saveParamsMap(next);
      soloEngine.setParams(defaults);
      return next;
    });
  }, [selectedId, soloEngine]);

  const setInstrumentSoundMode = useCallback(
    (id: SoloInstrumentId, mode: SoloSoundMode) => {
      soloEngine.hardKillAllVoices();
      setPressedMidis(new Set());
      setModesMap((prev) => {
        if (prev[id] === mode) return prev;
        const next = { ...prev, [id]: mode };
        saveModesMap(next);
        return next;
      });
      if (id === selectedId) {
        soloEngine.setSoundMode(mode);
      }
    },
    [selectedId, soloEngine]
  );

  const handleSelectInstrument = useCallback(
    (id: SoloInstrumentId) => {
      soloEngine.hardKillAllVoices();
      setSelectedId(id);
      setPressedMidis(new Set());
      setJoyState({ x: 0, y: 0 });
      soloEngine.setJoystick(0, 0);
      soloEngine.setInstrument(id, paramsMap[id], modesMap[id]);
    },
    [modesMap, paramsMap, soloEngine]
  );

  const cycleInstrument = useCallback(
    (delta: number) => {
      const idx = SOLO_INSTRUMENTS.findIndex((i) => i.id === selectedId);
      const nextIdx = (idx + delta + SOLO_INSTRUMENTS.length) % SOLO_INSTRUMENTS.length;
      handleSelectInstrument(SOLO_INSTRUMENTS[nextIdx].id);
    },
    [handleSelectInstrument, selectedId]
  );

  const handleJoystickChange = useCallback(
    (x: number, y: number) => {
      setJoyState({ x, y });
      soloEngine.setJoystick(x, y);
    },
    [soloEngine]
  );

  const handleKeyDown = useCallback(
    (midi: number) => {
      setPressedMidis((prev) => {
        const next = new Set(prev);
        next.add(midi);
        return next;
      });
      soloEngine.noteOn(midi, 112);
    },
    [soloEngine]
  );

  const handleKeyUp = useCallback(
    (midi: number) => {
      setPressedMidis((prev) => {
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
      soloEngine.noteOff(midi);
    },
    [soloEngine]
  );

  const handlePanic = useCallback(() => {
    setPressedMidis(new Set());
    setJoyState({ x: 0, y: 0 });
    soloEngine.setJoystick(0, 0);
    soloEngine.allNotesOff();
  }, [soloEngine]);

  const handleLibraryEntryLoaded = useCallback(
    async (
      loaded: LoadedSoloBuffer,
      meta: SoloCustomSampleMeta,
      rawArrayBuf: ArrayBuffer,
      isEncodedAudioFile: boolean
    ) => {
      soloEngine.hardKillAllVoices();
      setPressedMidis(new Set());
      await saveSoloCustomSample(meta, rawArrayBuf, loaded.buffer.numberOfChannels, isEncodedAudioFile);
      soloEngine.setCustomSample(meta.instrumentId, loaded);
      setSampleMetas((prev) => ({ ...prev, [meta.instrumentId]: meta }));
      setInstrumentSoundMode(meta.instrumentId, 'library');
      onNotify?.(t.soloSampleLoadedToast(meta.name));
    },
    [onNotify, setInstrumentSoundMode, soloEngine, t]
  );

  const handleCustomFileChange = async (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const targetId = selectedId;

    if (lower.endsWith('.sf2')) {
      setLoadingSample(true);
      try {
        const idx = await indexSf2Lazily(file);
        // Append to persistent Saved Libraries without overwriting previous libraries
        try {
          await saveSoloLibrary({
            id: `lib_sf2_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: idx.soundFontName || file.name.replace(/\.sf2$/i, ''),
            kind: 'sf2',
            sizeBytes: file.size,
            presetCount: idx.presets.length,
            createdAt: Date.now(),
            entries: idx.presets.map((p, i) => ({
              id: `sf2e:${i}:${p.bank}:${p.program}`,
              name: p.name,
              ext: '.sf2',
              sizeBytes: 0,
              bank: p.bank,
              program: p.program,
              presetBagNdx: p.presetBagNdx,
            })),
            rawBlob: file,
          });
          const libs = await listSoloLibrariesMeta();
          setSavedLibrariesCount(libs.length);
        } catch {
          // still open preset picker even if quota prevents saving rawBlob
        }
        setSf2Picker({ index: idx, targetInstrumentId: targetId, search: '' });
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : t.sf2Error, 'err');
      } finally {
        setLoadingSample(false);
      }
      return;
    }

    if (!/\.(wav|mp3|ogg|m4a|flac)$/i.test(lower)) {
      onNotify?.(t.soloUnsupportedFile, 'err');
      return;
    }

    setLoadingSample(true);
    try {
      const arrayBuf = await new Response(file).arrayBuffer();
      const ctx = getAudioContext();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const rootKey = 60;
      const isPlucked = SOLO_INSTRUMENT_MAP[targetId].physics.isPlucked;
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const extMatch = lower.match(/\.[^.]+$/);
      const ext = extMatch ? extMatch[0] : '.wav';
      const meta: SoloCustomSampleMeta = {
        instrumentId: targetId,
        name: cleanName,
        sourceType: lower.endsWith('.mp3') ? 'mp3' : 'wav',
        rootKey,
        sampleRate: decoded.sampleRate,
        sizeBytes: file.size,
        loopEnabled: !isPlucked,
        loopStart: decoded.duration > 0.6 ? 0.12 : 0,
        loopEnd: decoded.duration > 0.6 ? Math.max(0.25, decoded.duration - 0.12) : decoded.duration,
        savedAt: Date.now(),
      };

      // Append to persistent Saved Libraries so previous imports are never overwritten
      try {
        await saveSoloLibrary({
          id: `lib_aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: cleanName,
          kind: 'audio',
          sizeBytes: file.size,
          presetCount: 1,
          createdAt: Date.now(),
          entries: [
            {
              id: `aud:${cleanName}`,
              name: cleanName,
              ext,
              sizeBytes: file.size,
              path: file.name,
            },
          ],
          rawBlob: file,
        });
        const libs = await listSoloLibrariesMeta();
        setSavedLibrariesCount(libs.length);
      } catch {
        // ignore quota errors for library list backup
      }

      soloEngine.hardKillAllVoices();
      await saveSoloCustomSample(meta, arrayBuf, decoded.numberOfChannels, true);
      soloEngine.setCustomSample(targetId, {
        buffer: decoded,
        rootKey,
        loopEnabled: meta.loopEnabled,
        loopStart: meta.loopStart,
        loopEnd: meta.loopEnd,
      });
      setSampleMetas((prev) => ({ ...prev, [targetId]: meta }));
      setInstrumentSoundMode(targetId, 'library');
      onNotify?.(t.soloSampleLoadedToast(meta.name));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t.soloSampleLoadErr, 'err');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleSelectSf2Preset = async (preset: Sf2PresetHeader) => {
    if (!sf2Picker) return;
    const { index, targetInstrumentId } = sf2Picker;
    setLoadingSample(true);
    try {
      const { zones, parsedSamples } = await extractSf2Preset(index, preset, `solo_${targetInstrumentId}`);
      if (zones.length === 0 || parsedSamples.size === 0) {
        throw new Error(t.soloSampleLoadErr);
      }
      // Pick the zone closest to C4 (MIDI 60) as expressive solo sample
      const sortedZones = [...zones].sort(
        (a, b) => Math.abs((a.lowKey + a.highKey) / 2 - 60) - Math.abs((b.lowKey + b.highKey) / 2 - 60)
      );
      const chosenZone = sortedZones[0];
      const smp = parsedSamples.get(chosenZone.sampleId);
      if (!smp || smp.pcmFloat32.length === 0) {
        throw new Error(t.soloSampleLoadErr);
      }

      const ctx = getAudioContext();
      const buf = ctx.createBuffer(1, smp.pcmFloat32.length, smp.sampleRate || 44100);
      buf.getChannelData(0).set(smp.pcmFloat32);

      const loopStartSec = smp.loopEnabled ? smp.loopStart / (smp.sampleRate || 44100) : undefined;
      const loopEndSec = smp.loopEnabled ? smp.loopEnd / (smp.sampleRate || 44100) : undefined;
      const meta: SoloCustomSampleMeta = {
        instrumentId: targetInstrumentId,
        name: preset.name,
        sourceType: 'sf2',
        rootKey: chosenZone.rootKey || smp.rootKey || 60,
        sampleRate: smp.sampleRate || 44100,
        sizeBytes: smp.pcmFloat32.byteLength,
        loopEnabled: smp.loopEnabled,
        loopStart: loopStartSec,
        loopEnd: loopEndSec,
        savedAt: Date.now(),
      };

      soloEngine.hardKillAllVoices();
      await saveSoloCustomSample(meta, float32ToArrayBuffer(smp.pcmFloat32), 1, false);
      soloEngine.setCustomSample(targetInstrumentId, {
        buffer: buf,
        rootKey: meta.rootKey,
        loopEnabled: meta.loopEnabled,
        loopStart: meta.loopStart,
        loopEnd: meta.loopEnd,
      });
      setSampleMetas((prev) => ({ ...prev, [targetInstrumentId]: meta }));
      setInstrumentSoundMode(targetInstrumentId, 'library');
      setSf2Picker(null);
      onNotify?.(t.soloSampleLoadedToast(meta.name));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t.soloSampleLoadErr, 'err');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleClearCustomSample = async () => {
    soloEngine.hardKillAllVoices();
    try {
      await deleteSoloCustomSample(selectedId);
    } catch {
      // ignore
    }
    soloEngine.setCustomSample(selectedId, null);
    setSampleMetas((prev) => {
      const next = { ...prev };
      delete next[selectedId];
      return next;
    });
    setInstrumentSoundMode(selectedId, 'builtin');
    onNotify?.(t.soloSampleClearedToast);
  };

  const filteredSf2Presets = useMemo(() => {
    if (!sf2Picker) return [];
    const q = sf2Picker.search.trim().toLowerCase();
    return q
      ? sf2Picker.index.presets.filter((p) => p.name.toLowerCase().includes(q))
      : sf2Picker.index.presets;
  }, [sf2Picker]);

  const octaves = [baseOctave, baseOctave + 1];
  const whiteKeys = useMemo(() => {
    const out: number[] = [];
    for (const oct of octaves) {
      for (const off of WHITE_KEY_OFFSETS) {
        out.push((oct + 1) * 12 + off);
      }
    }
    out.push((baseOctave + 3) * 12); // top C
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseOctave]);

  const accentCyan = activeDef.accent === 'cyan';

  return (
    <div className="flex flex-col gap-2.5 w-full rounded-xl border border-[#283344] bg-gradient-to-b from-[#12161E] via-[#0B0E14] to-[#06080C] p-2.5 sm:p-4 shadow-[0_20px_50px_rgba(0,0,0,0.85)] overflow-hidden">
      <input
        ref={sampleInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          void handleCustomFileChange(f);
          e.target.value = '';
        }}
      />

      {/* TOP BAR: SWAM-style Header + Horizontal 6-Instrument Selector Pill Bar */}
      <div className="flex flex-col gap-2 border-b border-[#1E293B] pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-sm sm:text-base font-extrabold tracking-widest text-[#22D3EE] whitespace-nowrap">
              {t.soloStageTitle}
            </span>
            <span className="text-[#475569] hidden sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-[#FDE68A] font-semibold truncate hidden sm:inline">
              {lang === 'ar' ? activeDef.familyAr : activeDef.familyEn}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {/* Exclusive Sound Mode Segmented Toggle: Built-in vs Library Sample */}
            <div
              className="flex items-center rounded-lg border border-[#2C3A4E] bg-[#080C12] p-0.5"
              role="radiogroup"
              aria-label="Sound Source Mode"
            >
              <button
                type="button"
                role="radio"
                aria-checked={activeMode === 'builtin'}
                onClick={() => setInstrumentSoundMode(selectedId, 'builtin')}
                className={`h-7 px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${
                  activeMode === 'builtin'
                    ? 'bg-gradient-to-b from-[#0E3647] to-[#081F29] text-[#ECFEFF] border border-[#22D3EE]/80 shadow-[0_0_10px_rgba(34,211,238,0.28)]'
                    : 'text-[#94A3B8] border border-transparent hover:text-[#E2E8F0]'
                }`}
              >
                {t.soloModeBuiltin}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={activeMode === 'library'}
                onClick={() => setInstrumentSoundMode(selectedId, 'library')}
                className={`h-7 px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${
                  activeMode === 'library'
                    ? 'bg-gradient-to-b from-[#40300C] to-[#1F1605] text-[#FEF9C3] border border-[#F5C451]/85 shadow-[0_0_10px_rgba(245,196,81,0.28)]'
                    : 'text-[#94A3B8] border border-transparent hover:text-[#E2E8F0]'
                }`}
              >
                {t.soloModeLibrary}
              </button>
            </div>

            {/* Sound Libraries Modal Trigger */}
            <button
              type="button"
              onClick={() => setLibrariesModalOpen(true)}
              className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#22D3EE]/70 bg-gradient-to-b from-[#0C2F3E] to-[#071B24] hover:border-[#67E8F9] text-[#ECFEFF] text-[11px] font-extrabold whitespace-nowrap cursor-pointer shadow-[0_0_12px_rgba(34,211,238,0.18)]"
            >
              <FolderArchive className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
              <span>{t.soloLibsBtn(savedLibrariesCount)}</span>
            </button>

            <div className="flex items-center gap-1" dir="ltr">
              <button
                type="button"
                onClick={() => cycleInstrument(-1)}
                aria-label="Previous Instrument"
                className="h-8 w-8 flex items-center justify-center rounded border border-[#2C3A4E] bg-[#0F151E] text-[#CBD5E1] hover:border-[#22D3EE] hover:text-[#22D3EE] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-mono text-[#94A3B8] px-1 hidden lg:inline whitespace-nowrap">
                {activeDef.tuningLabel}
              </span>
              <button
                type="button"
                onClick={() => cycleInstrument(1)}
                aria-label="Next Instrument"
                className="h-8 w-8 flex items-center justify-center rounded border border-[#2C3A4E] bg-[#0F151E] text-[#CBD5E1] hover:border-[#22D3EE] hover:text-[#22D3EE] cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {onCloseToLive && (
              <button
                type="button"
                onClick={onCloseToLive}
                className="h-8 px-2.5 rounded border border-[#5D491F] bg-[#18140B] text-[#FDE68A] text-[11px] font-bold hover:border-[#F5C451] cursor-pointer whitespace-nowrap"
              >
                {t.backToLive}
              </button>
            )}
          </div>
        </div>

        {/* Sleek Horizontal 6-Instrument Selector Pill Bar */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="tablist"
          aria-label={t.soloStageTitle}
        >
          {SOLO_INSTRUMENTS.map((inst) => {
            const selected = inst.id === selectedId;
            const hasSample = Boolean(sampleMetas[inst.id]);
            const selectedStyle =
              inst.accent === 'cyan'
                ? 'bg-gradient-to-b from-[#0C2F3E] to-[#081C26] border-[#22D3EE] text-[#ECFEFF] shadow-[0_0_16px_rgba(34,211,238,0.35)]'
                : 'bg-gradient-to-b from-[#3B2E0D] to-[#1E1606] border-[#F5C451] text-[#FEF9C3] shadow-[0_0_16px_rgba(245,196,81,0.3)]';
            return (
              <button
                key={inst.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleSelectInstrument(inst.id)}
                className={`flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  selected
                    ? selectedStyle
                    : 'bg-[#0C1017] border-[#243040] text-[#94A3B8] hover:border-[#475569] hover:text-[#E2E8F0]'
                }`}
              >
                <span>{lang === 'ar' ? inst.nameAr : inst.nameEn}</span>
                {hasSample && (
                  <span
                    className={`text-[10px] font-mono ${
                      modesMap[inst.id] === 'library' ? 'text-[#FDE68A]' : 'text-[#22D3EE]'
                    }`}
                    title={sampleMetas[inst.id]?.name}
                  >
                    {modesMap[inst.id] === 'library' ? 'LIB' : 'WAV'}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* MAIN SWAM-STYLE STAGE: Left Sliders | Center 8K Animated Instrument | Right Sliders */}
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 sm:gap-4 min-h-[270px] sm:min-h-[360px] rounded-xl border border-[#1E293B] bg-gradient-to-b from-[#080B10] via-[#05070A] to-[#090C12] px-2 sm:px-5 py-3 relative overflow-hidden">
        {/* Subtle brushed horizontal metallic horizon sheen */}
        <div
          className="pointer-events-none absolute inset-x-0 top-1/2 h-px"
          style={{
            background: accentCyan
              ? 'linear-gradient(90deg, transparent, rgba(34,211,238,0.22), transparent)'
              : 'linear-gradient(90deg, transparent, rgba(245,196,81,0.22), transparent)',
          }}
        />

        {/* LEFT VERTICAL SLIDERS: Vibrato + Portamento/Glide */}
        <div className="flex items-center gap-1.5 sm:gap-4 z-10">
          <VerticalStageSlider
            label={t.soloVibrato}
            value={activeParams.vibrato}
            accent="cyan"
            onChange={(v) => updateParam('vibrato', v)}
            onReset={() => updateParam('vibrato', activeDef.physics.defaultVibrato)}
          />
          <VerticalStageSlider
            label={t.soloGlide}
            value={activeParams.glide}
            accent="gold"
            onChange={(v) => updateParam('glide', v)}
            onReset={() => updateParam('glide', activeDef.physics.defaultGlide)}
          />
        </div>

        {/* CENTER: Dynamic 8K Photorealistic Instrument + Live Physics SVG Overlay */}
        <div className="relative h-full min-h-[240px] sm:min-h-[340px] flex flex-col items-center justify-center">
          <div className="absolute top-0 inset-x-0 flex items-center justify-center pointer-events-none z-10">
            <div className="text-center">
              <div className="text-sm sm:text-lg font-extrabold tracking-wide text-[#F8FAFC]">
                {lang === 'ar' ? activeDef.nameAr : activeDef.nameEn}
              </div>
              <div
                className={`text-[11px] ${
                  activeMode === 'library' && !activeSampleMeta
                    ? 'text-[#FDE68A]'
                    : activeMode === 'library'
                      ? 'text-[#67E8F9]'
                      : 'text-[#94A3B8]'
                }`}
              >
                {activeMode === 'library'
                  ? activeSampleMeta
                    ? `${activeSampleMeta.name} · ${activeSampleMeta.sourceType.toUpperCase()}`
                    : t.soloLibEmptyHint
                  : lang === 'ar'
                    ? activeDef.familyAr
                    : activeDef.familyEn}
              </div>
            </div>
          </div>

          <SoloStageVisuals
            instrument={activeDef}
            telemetry={telemetry}
            vibrato={activeParams.vibrato}
            expression={activeParams.expression}
          />
        </div>

        {/* RIGHT VERTICAL SLIDERS: Expression/Breath/Bow + Concert Reverb */}
        <div className="flex items-center gap-1.5 sm:gap-4 z-10">
          <VerticalStageSlider
            label={lang === 'ar' ? activeDef.expressionLabelAr : activeDef.expressionLabelEn}
            value={activeParams.expression}
            accent="cyan"
            onChange={(v) => updateParam('expression', v)}
            onReset={() => updateParam('expression', activeDef.physics.defaultExpression)}
          />
          <VerticalStageSlider
            label={t.soloReverb}
            value={activeParams.reverb}
            accent="gold"
            onChange={(v) => updateParam('reverb', v)}
            onReset={() => updateParam('reverb', activeDef.physics.defaultReverb)}
          />
        </div>
      </div>

      {/* LOWER PERFORMANCE DECK: Load Custom Sample | 4-Way Spring-Back Joystick | Octave & Panic */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-lg border border-[#1E293B] bg-[#0A0E14] px-3 py-2.5">
        {/* Left: Load Custom Sample (.wav/.mp3/.sf2) per Instrument */}
        <div className="flex flex-wrap items-center gap-2 justify-center md:justify-start">
          <button
            type="button"
            disabled={loadingSample}
            onClick={() => sampleInputRef.current?.click()}
            className="flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-[#22D3EE]/70 bg-gradient-to-b from-[#0E3140] to-[#081A24] hover:border-[#67E8F9] disabled:opacity-50 text-[#ECFEFF] text-xs font-bold whitespace-nowrap cursor-pointer transition-all"
          >
            {loadingSample ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#22D3EE]" />
            ) : (
              <FolderOpen className="w-4 h-4 text-[#22D3EE]" />
            )}
            <span>{t.soloLoadSampleBtn}</span>
          </button>

          {activeSampleMeta && (
            <button
              type="button"
              onClick={() => void handleClearCustomSample()}
              title={t.soloClearSampleBtn}
              className="flex items-center gap-1 h-10 px-3 rounded-lg border border-[#7C3227] bg-[#1D0E0B] hover:border-[#F4A599] text-[#FDE68A] text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 text-[#F4A599]" />
              <span className="max-w-[130px] truncate">{activeSampleMeta.name}</span>
            </button>
          )}
        </div>

        {/* Center: 4-Way Spring-Back Joystick */}
        <div className="flex justify-center">
          <FourWayJoystick
            x={joyState.x}
            y={joyState.y}
            labelX={t.soloJoyPitch}
            labelUp={t.soloJoyUp}
            labelDown={t.soloJoyDown}
            onChange={handleJoystickChange}
          />
        </div>

        {/* Right: Octave, Reset & Panic */}
        <div className="flex flex-wrap items-center gap-2 justify-center md:justify-end" dir="ltr">
          <div className="flex items-center rounded-lg border border-[#2C3A4E] bg-[#0D131C] overflow-hidden">
            <button
              type="button"
              onClick={() => setBaseOctave((o) => Math.max(1, o - 1))}
              aria-label={t.octaveMinusAria}
              className="h-9 w-9 flex items-center justify-center text-[#CBD5E1] hover:bg-[#1E293B] cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-xs font-bold text-[#FDE68A] px-2 tabular-nums">
              C{baseOctave}
            </span>
            <button
              type="button"
              onClick={() => setBaseOctave((o) => Math.min(6, o + 1))}
              aria-label={t.octavePlusAria}
              className="h-9 w-9 flex items-center justify-center text-[#CBD5E1] hover:bg-[#1E293B] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={resetInstrumentPhysics}
            title={t.soloResetPhysics}
            className="h-9 px-2.5 flex items-center gap-1 rounded-lg border border-[#334155] bg-[#111827] text-[#CBD5E1] hover:border-[#F5C451] hover:text-[#FEF08A] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t.tashreeqReset}</span>
          </button>

          <button
            type="button"
            onClick={handlePanic}
            title={t.panicBtn}
            className="h-9 px-2.5 flex items-center gap-1 rounded-lg border border-[#7C3227] bg-[#1C0D0A] text-[#FCA5A5] hover:bg-[#2C1410] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>{t.stopBtn}</span>
          </button>
        </div>
      </div>

      {/* BOTTOM 2-OCTAVE EXPRESSIVE TOUCH KEYBOARD */}
      <div
        className="relative w-full h-24 sm:h-28 rounded-lg border border-[#283344] bg-[#05070B] overflow-hidden select-none touch-none"
        dir="ltr"
        role="group"
        aria-label={t.keyboardAria}
      >
        <div className="flex w-full h-full">
          {whiteKeys.map((midi) => {
            const isPressed = pressedMidis.has(midi);
            const pc = midi % 12;
            const label = pc === 0 ? `C${Math.floor(midi / 12) - 1}` : '';
            const hasQuarter = (tashreeqCents[pc] || 0) !== 0;
            return (
              <button
                key={midi}
                type="button"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  handleKeyDown(midi);
                }}
                onPointerUp={() => handleKeyUp(midi)}
                onPointerCancel={() => handleKeyUp(midi)}
                className={`relative flex-1 h-full border-r border-[#1E293B] last:border-r-0 flex flex-col justify-end items-center pb-1.5 transition-colors cursor-pointer ${
                  isPressed
                    ? 'bg-gradient-to-b from-[#67E8F9] to-[#0891B2] text-[#020617]'
                    : hasQuarter
                      ? 'bg-gradient-to-b from-[#FEF3C7] to-[#D4AF37] text-[#1C1917]'
                      : 'bg-gradient-to-b from-[#F8FAFC] via-[#E2E8F0] to-[#CBD5E1] text-[#334155] hover:from-[#FFFFFF] hover:to-[#E2E8F0]'
                }`}
              >
                {label && (
                  <span className="text-[9px] font-mono font-bold pointer-events-none">
                    {label}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Black keys positioned proportionally */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[58%]">
          {octaves.map((oct, octIdx) =>
            BLACK_KEY_OFFSETS.map(({ offset, afterWhiteIndex }) => {
              const midi = (oct + 1) * 12 + offset;
              const isPressed = pressedMidis.has(midi);
              const whiteIdx = octIdx * 7 + afterWhiteIndex;
              const leftPct = ((whiteIdx + 0.68) / whiteKeys.length) * 100;
              const widthPct = (0.64 / whiteKeys.length) * 100;
              return (
                <button
                  key={midi}
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    handleKeyDown(midi);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    handleKeyUp(midi);
                  }}
                  onPointerCancel={(e) => {
                    e.stopPropagation();
                    handleKeyUp(midi);
                  }}
                  aria-label={NOTE_LABELS[offset]}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  className={`pointer-events-auto absolute top-0 h-full rounded-b border border-[#020617] cursor-pointer transition-colors ${
                    isPressed
                      ? 'bg-gradient-to-b from-[#FDE68A] to-[#D97706] shadow-[0_0_12px_rgba(245,196,81,0.75)]'
                      : 'bg-gradient-to-b from-[#1E293B] via-[#0F172A] to-[#020617] hover:from-[#334155]'
                  }`}
                />
              );
            })
          )}
        </div>
      </div>

      {/* Inline SF2 Preset Picker Modal (for loading any preset from large SF2s right into Solo Stage) */}
      {sf2Picker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setSf2Picker(null)}
        >
          <div
            className="w-full max-w-md max-h-[80vh] flex flex-col gap-3 rounded-xl border border-[#22D3EE] bg-gradient-to-b from-[#111824] to-[#070A0F] p-4 text-[#F8FAFC] shadow-[0_20px_60px_rgba(0,0,0,0.92)]"
            onClick={(e) => e.stopPropagation()}
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-2">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-[#67E8F9] truncate">
                  {t.soloSf2PickerTitle}
                </h3>
                <p className="text-[11px] text-[#94A3B8] truncate">
                  {sf2Picker.index.soundFontName} · {sf2Picker.index.presets.length}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSf2Picker(null)}
                className="p-1 text-[#94A3B8] hover:text-[#67E8F9] cursor-pointer"
                aria-label={t.closeBtn}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={sf2Picker.search}
              onChange={(e) =>
                setSf2Picker((prev) => (prev ? { ...prev, search: e.target.value } : null))
              }
              placeholder={t.searchPlaceholder}
              className="w-full rounded-lg border border-[#334155] bg-[#06080C] px-3 py-2 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none focus:border-[#22D3EE]"
            />

            <div className="overflow-y-auto divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#05070B]">
              {filteredSf2Presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={loadingSample}
                  onClick={() => void handleSelectSf2Preset(preset)}
                  className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[#0F1A26] cursor-pointer"
                >
                  <span className="font-bold text-[#F1F5F9] truncate">{preset.name}</span>
                  <span className="font-mono text-[10px] text-[#67E8F9] shrink-0" dir="ltr">
                    B{preset.bank}:P{preset.program + 1}
                  </span>
                </button>
              ))}
              {filteredSf2Presets.length === 0 && (
                <div className="py-6 text-center text-xs text-[#64748B]">
                  {t.noSearchResults}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Persistent Multi-Library Modal (SF2 / Korg .SET.zip / Audio) */}
      <SoloLibrariesModal
        open={librariesModalOpen}
        targetInstrumentId={selectedId}
        activeSampleName={activeSampleMeta?.name ?? null}
        getAudioContext={getAudioContext}
        onClose={() => setLibrariesModalOpen(false)}
        onLibrariesChanged={setSavedLibrariesCount}
        onSelectEntryLoaded={handleLibraryEntryLoaded}
        onNotify={onNotify}
      />
    </div>
  );
};
