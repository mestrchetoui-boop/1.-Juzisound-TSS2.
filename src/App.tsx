import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  FolderOpen,
  Library,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Square,
  Usb,
} from 'lucide-react';
import { JuzisoundAudioEngine } from './engine/audioEngine';
import {
  buildLoadedInstrumentInMemory,
  DEFAULT_INSTRUMENT_SETTINGS,
  extractEntriesAsInstrument,
  extractKmpInstrument,
  extractPcgProgramInstrument,
  extractSf2Instrument,
} from './engine/importer';
import { MidiManager } from './engine/midiManager';
import {
  deleteInstrument,
  getNextProgramNumber,
  getStorageUsage,
  listInstruments,
  loadInstrumentForPlayback,
  requestPersistentStorage,
  saveInstrumentWithSamples,
  swapSampleEndiannessInDB,
  updateInstrumentMetadata,
} from './engine/sampleDB';
import type { Sf2LazyIndex } from './engine/sf2Parser';
import type {
  InstrumentSettings,
  KorgKmpMultisample,
  KorgKscEntry,
  KorgParsedSample,
  KorgPcgProgram,
  LazyArchiveEntry,
  LoadedInstrument,
  MidiState,
  RawPcmImportOptions,
  SavedInstrument,
  Sf2PresetHeader,
  VoiceTelemetry,
  ZoneMetadata,
} from './types/sampler';
import { LibraryInspectorPanel } from './components/LibraryInspectorPanel';
import { LiveKeyboard } from './components/LiveKeyboard';
import { OfflineBadge, PWAInstallButton } from './components/PWAInstallButton';
import { QuickKeypad } from './components/QuickKeypad';
import { SetBrowserPanel } from './components/SetBrowserPanel';
import { TashreeqPanel } from './components/TashreeqPanel';
import { VUMeterCanvas } from './components/VUMeterCanvas';

type WorkspaceView = 'live' | 'fx' | 'browser' | 'library';

const COMPUTER_KEY_TO_MIDI: Record<string, number> = {
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72, o: 73, l: 74,
};

export default function App() {
  const engineRef = useRef<JuzisoundAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new JuzisoundAudioEngine();
  }
  const engine = engineRef.current;

  const midiRef = useRef<MidiManager | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  const [view, setView] = useState<WorkspaceView>('live');
  const [instruments, setInstruments] = useState<SavedInstrument[]>([]);
  const [activeInstrumentId, setActiveInstrumentId] = useState<string | null>(null);
  const [loadedInstrument, setLoadedInstrument] = useState<LoadedInstrument | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [storageUsage, setStorageUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [auditioningId, setAuditioningId] = useState<string | null>(null);

  const [masterVolume, setMasterVolume] = useState(0.85);
  const [settings, setSettings] = useState<InstrumentSettings>({ ...DEFAULT_INSTRUMENT_SETTINGS });
  const [tashreeqCents, setTashreeqCents] = useState<number[]>(() => new Array(12).fill(0));
  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const [superArtEnabled, setSuperArtEnabled] = useState(false);
  const [modWheelActive, setModWheelActive] = useState(false);

  const [telemetry, setTelemetry] = useState<VoiceTelemetry>(() => engine.getTelemetry());
  const [midiState, setMidiState] = useState<MidiState>({
    supported: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
    connected: false,
    inputs: [],
    selectedInputId: 'all',
    lastMessage: 'MIDI غير متصل',
    lastNote: null,
    lastVelocity: 0,
    pitchBend: 0,
    modulation: 0,
    sustain: false,
    error: null,
  });

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [rawOptions, setRawOptions] = useState<RawPcmImportOptions>({
    endianness: 'be',
    sampleRate: 48000,
    channels: 1,
    rootKey: 60,
    autoLoop: false,
  });

  const instrumentsRef = useRef<SavedInstrument[]>([]);
  useEffect(() => {
    instrumentsRef.current = instruments;
  }, [instruments]);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3000);
  }, []);

  const refreshLibrary = useCallback(async () => {
    const list = await listInstruments();
    setInstruments(list);
    const est = await getStorageUsage();
    setStorageUsage(est);
    return list;
  }, []);

  const selectSavedInstrument = useCallback(
    async (id: string, switchToLive = false) => {
      try {
        const ctx = engine.getAudioContext();
        const loaded = await loadInstrumentForPlayback(id, ctx);
        engine.setLoadedInstrument(loaded);
        setLoadedInstrument(loaded);
        setActiveInstrumentId(id);
        setIsPreviewMode(false);
        const restoredVol = loaded.instrument.settings?.volume ?? 0.85;
        setMasterVolume(restoredVol);
        engine.setMasterVolume(restoredVol);
        setSettings({
          ...DEFAULT_INSTRUMENT_SETTINGS,
          ...loaded.instrument.settings,
          volume: restoredVol,
          chorusMix: loaded.instrument.settings?.chorusMix ?? DEFAULT_INSTRUMENT_SETTINGS.chorusMix,
          filterBrightness:
            loaded.instrument.settings?.filterBrightness ?? DEFAULT_INSTRUMENT_SETTINGS.filterBrightness,
          warmEqEnabled:
            loaded.instrument.settings?.warmEqEnabled ?? DEFAULT_INSTRUMENT_SETTINGS.warmEqEnabled,
        });
        if (switchToLive) setView('live');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'تعذر تحميل الصوت من IndexedDB.', 'err');
      }
    },
    [engine, showToast]
  );

  const handleNoteOn = useCallback(
    (note: number, velocity = 108) => {
      engine.noteOn(note, velocity);
      setActiveNotes((prev) => {
        const next = new Set(prev);
        next.add(note);
        return next;
      });
    },
    [engine]
  );

  const handleNoteOff = useCallback(
    (note: number) => {
      engine.noteOff(note);
      setActiveNotes((prev) => {
        if (!prev.has(note)) return prev;
        const next = new Set(prev);
        next.delete(note);
        return next;
      });
    },
    [engine]
  );

  const handleToggleSuperArt = () => {
    setSuperArtEnabled((prev) => {
      const next = !prev;
      engine.setSuperArticulation(next);
      return next;
    });
  };

  useEffect(() => {
    engine.setTelemetryCallback(setTelemetry);

    void (async () => {
      await requestPersistentStorage();
      const list = await refreshLibrary();
      if (list.length > 0) {
        setActiveInstrumentId(list[0].id);
        try {
          const ctx = engine.getAudioContext();
          const loaded = await loadInstrumentForPlayback(list[0].id, ctx);
          engine.setLoadedInstrument(loaded);
          setLoadedInstrument(loaded);
          const restoredVol = loaded.instrument.settings?.volume ?? 0.85;
          setMasterVolume(restoredVol);
          engine.setMasterVolume(restoredVol);
          setSettings({
            ...DEFAULT_INSTRUMENT_SETTINGS,
            ...loaded.instrument.settings,
            volume: restoredVol,
            chorusMix: loaded.instrument.settings?.chorusMix ?? DEFAULT_INSTRUMENT_SETTINGS.chorusMix,
            filterBrightness:
              loaded.instrument.settings?.filterBrightness ?? DEFAULT_INSTRUMENT_SETTINGS.filterBrightness,
            warmEqEnabled:
              loaded.instrument.settings?.warmEqEnabled ?? DEFAULT_INSTRUMENT_SETTINGS.warmEqEnabled,
          });
        } catch {
          // resumed on user gesture
        }
      }
    })();

    const midi = new MidiManager({
      onNoteOn: (note, vel) => handleNoteOn(note, vel),
      onNoteOff: (note) => handleNoteOff(note),
      onPitchBend: (norm) => engine.setPitchBend(norm),
      onModulation: (norm) => {
        engine.setModulation(norm);
        setModWheelActive(norm >= 0.45);
      },
      onVolume: (norm) => {
        setMasterVolume(norm);
        engine.setMasterVolume(norm);
      },
      onSustain: (down) => engine.setSustainPedal(down),
      onProgramChange: (progNum) => {
        const found = instrumentsRef.current.find((i) => i.programNumber === progNum);
        if (found) void selectSavedInstrument(found.id);
      },
      onAllNotesOff: () => {
        engine.panic();
        setActiveNotes(new Set());
      },
      onStateChange: setMidiState,
    });
    midiRef.current = midi;
    void midi.connect();

    return () => {
      midi.dispose();
    };
  }, [engine, handleNoteOn, handleNoteOff, refreshLibrary, selectSavedInstrument]);

  useEffect(() => {
    const downSet = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const midi = COMPUTER_KEY_TO_MIDI[e.key.toLowerCase()];
      if (midi !== undefined && !downSet.has(e.key.toLowerCase())) {
        downSet.add(e.key.toLowerCase());
        handleNoteOn(midi, 108);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const midi = COMPUTER_KEY_TO_MIDI[k];
      if (midi !== undefined && downSet.has(k)) {
        downSet.delete(k);
        handleNoteOff(midi);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleNoteOn, handleNoteOff]);

  const schedulePersistSettings = useCallback(
    (nextSettings: InstrumentSettings) => {
      if (!loadedInstrument || isPreviewMode) return;
      const targetInst = loadedInstrument.instrument;
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = window.setTimeout(() => {
        const updated: SavedInstrument = {
          ...targetInst,
          settings: { ...nextSettings },
        };
        void updateInstrumentMetadata(updated).then(() => {
          setInstruments((prev) =>
            prev.map((i) => (i.id === updated.id ? updated : i))
          );
          setLoadedInstrument((cur) =>
            cur && cur.instrument.id === updated.id ? { ...cur, instrument: updated } : cur
          );
        });
      }, 300);
    },
    [loadedInstrument, isPreviewMode]
  );

  const updateEngineSetting = <K extends keyof InstrumentSettings>(key: K, value: InstrumentSettings[K]) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      engine.updateSettings({ [key]: value });
      schedulePersistSettings(next);
      return next;
    });
  };

  const handleSaveCurrentSettings = async () => {
    if (!loadedInstrument || isPreviewMode) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const updated: SavedInstrument = {
      ...loadedInstrument.instrument,
      settings: { ...settings, volume: masterVolume },
    };
    await updateInstrumentMetadata(updated);
    setLoadedInstrument({ ...loadedInstrument, instrument: updated });
    await refreshLibrary();
    showToast(`تم حفظ إعدادات «${updated.name}»`);
  };

  const handleStepProgram = (delta: -1 | 1) => {
    if (instruments.length === 0) return;
    const currentIdx = instruments.findIndex((i) => i.id === activeInstrumentId);
    const nextIdx =
      currentIdx < 0
        ? 0
        : (currentIdx + delta + instruments.length) % instruments.length;
    void selectSavedInstrument(instruments[nextIdx].id);
  };

  const handleToggleTashreeq = (pc: number) => {
    setTashreeqCents((prev) => {
      const next = [...prev];
      next[pc] = next[pc] === 0 ? -50 : 0;
      engine.setTashreeqCents(next);
      return next;
    });
  };

  const handleResetTashreeq = () => {
    const zeros = new Array(12).fill(0);
    setTashreeqCents(zeros);
    engine.setTashreeqCents(zeros);
  };

  const finishAudition = (
    auditionKey: string,
    instrument: SavedInstrument,
    parsedSamples: Map<string, KorgParsedSample>
  ) => {
    const ctx = engine.getAudioContext();
    const preview = buildLoadedInstrumentInMemory(ctx, instrument, parsedSamples);
    setAuditioningId(auditionKey);
    engine.auditionInstrumentQuick(preview, () => {
      setAuditioningId((cur) => (cur === auditionKey ? null : cur));
    });
  };

  const handleStopAudition = () => {
    engine.stopAudition();
    setAuditioningId(null);
  };

  const finishPreview = (
    instrument: SavedInstrument,
    parsedSamples: Map<string, KorgParsedSample>
  ) => {
    handleStopAudition();
    const ctx = engine.getAudioContext();
    const loaded = buildLoadedInstrumentInMemory(ctx, instrument, parsedSamples);
    engine.setLoadedInstrument(loaded);
    setLoadedInstrument(loaded);
    setActiveInstrumentId(null);
    setIsPreviewMode(true);
    setSettings({
      ...DEFAULT_INSTRUMENT_SETTINGS,
      ...instrument.settings,
      chorusMix: instrument.settings?.chorusMix ?? DEFAULT_INSTRUMENT_SETTINGS.chorusMix,
      filterBrightness:
        instrument.settings?.filterBrightness ?? DEFAULT_INSTRUMENT_SETTINGS.filterBrightness,
      warmEqEnabled:
        instrument.settings?.warmEqEnabled ?? DEFAULT_INSTRUMENT_SETTINGS.warmEqEnabled,
    });
    setView('live');
    showToast(`جاهز للعزف: «${instrument.name}» (${instrument.zones.length} عينة)`);
  };

  const finishSave = async (
    instrument: SavedInstrument,
    parsedSamples: Map<string, KorgParsedSample>
  ) => {
    handleStopAudition();
    setBusyMessage(`حفظ دائم داخل IndexedDB: ${instrument.name}...`);
    await requestPersistentStorage();
    await saveInstrumentWithSamples(
      {
        ...instrument,
        settings: { ...instrument.settings, volume: instrument.settings.volume ?? masterVolume },
      },
      parsedSamples
    );
    await refreshLibrary();
    await selectSavedInstrument(instrument.id, false);
    showToast(
      `تم حفظ «${instrument.name}» نهائياً برقم ${String(instrument.programNumber).padStart(3, '0')}`
    );
  };

  const runImport = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      setAuditioningId(null);
      showToast(err instanceof Error ? err.message : 'فشل استخراج الصوت.', 'err');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleAuditionPcg = (prog: KorgPcgProgram, allPcgs: KorgPcgProgram[], kmps: KorgKmpMultisample[], kscs: KorgKscEntry[], entries: LazyArchiveEntry[]) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractPcgProgramInstrument(prog, allPcgs, kmps, kscs, entries, 0, rawOptions, setBusyMessage);
      finishAudition(prog.id, instrument, parsedSamples);
    });

  const handleLoadLivePcg = (prog: KorgPcgProgram, allPcgs: KorgPcgProgram[], kmps: KorgKmpMultisample[], kscs: KorgKscEntry[], entries: LazyArchiveEntry[]) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractPcgProgramInstrument(prog, allPcgs, kmps, kscs, entries, 0, rawOptions, setBusyMessage);
      finishPreview(instrument, parsedSamples);
    });

  const handleSavePcg = (prog: KorgPcgProgram, allPcgs: KorgPcgProgram[], kmps: KorgKmpMultisample[], kscs: KorgKscEntry[], entries: LazyArchiveEntry[]) =>
    runImport(async () => {
      const progNum = await getNextProgramNumber();
      const { instrument, parsedSamples } = await extractPcgProgramInstrument(prog, allPcgs, kmps, kscs, entries, progNum, rawOptions, setBusyMessage);
      await finishSave(instrument, parsedSamples);
    });

  const handleAuditionKmp = (kmp: KorgKmpMultisample, entries: LazyArchiveEntry[]) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractKmpInstrument(kmp, entries, 0, rawOptions, setBusyMessage);
      finishAudition(kmp.id, instrument, parsedSamples);
    });

  const handleLoadLiveKmp = (kmp: KorgKmpMultisample, entries: LazyArchiveEntry[]) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractKmpInstrument(kmp, entries, 0, rawOptions, setBusyMessage);
      finishPreview(instrument, parsedSamples);
    });

  const handleSaveKmp = (kmp: KorgKmpMultisample, entries: LazyArchiveEntry[]) =>
    runImport(async () => {
      const progNum = await getNextProgramNumber();
      const { instrument, parsedSamples } = await extractKmpInstrument(kmp, entries, progNum, rawOptions, setBusyMessage);
      await finishSave(instrument, parsedSamples);
    });

  const handleAuditionSf2 = (sf2: Sf2LazyIndex, preset: Sf2PresetHeader) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractSf2Instrument(sf2, preset, 0, setBusyMessage);
      finishAudition(preset.id, instrument, parsedSamples);
    });

  const handleLoadLiveSf2 = (sf2: Sf2LazyIndex, preset: Sf2PresetHeader) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractSf2Instrument(sf2, preset, 0, setBusyMessage);
      finishPreview(instrument, parsedSamples);
    });

  const handleSaveSf2 = (sf2: Sf2LazyIndex, preset: Sf2PresetHeader) =>
    runImport(async () => {
      const progNum = await getNextProgramNumber();
      const { instrument, parsedSamples } = await extractSf2Instrument(sf2, preset, progNum, setBusyMessage);
      await finishSave(instrument, parsedSamples);
    });

  const handleAuditionSamples = (entries: LazyArchiveEntry[], name: string, auditionKey: string) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractEntriesAsInstrument(entries, name, 0, rawOptions, setBusyMessage);
      finishAudition(auditionKey, instrument, parsedSamples);
    });

  const handleLoadLiveSamples = (entries: LazyArchiveEntry[], name: string) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractEntriesAsInstrument(entries, name, 0, rawOptions, setBusyMessage);
      finishPreview(instrument, parsedSamples);
    });

  const handleSaveSamples = (entries: LazyArchiveEntry[], name: string) =>
    runImport(async () => {
      const progNum = await getNextProgramNumber();
      const { instrument, parsedSamples } = await extractEntriesAsInstrument(entries, name, progNum, rawOptions, setBusyMessage);
      await finishSave(instrument, parsedSamples);
    });

  const handleDeleteInstrument = async (id: string) => {
    await deleteInstrument(id);
    const list = await refreshLibrary();
    if (activeInstrumentId === id) {
      if (list.length > 0) {
        await selectSavedInstrument(list[0].id);
      } else {
        engine.setLoadedInstrument(null);
        setLoadedInstrument(null);
        setActiveInstrumentId(null);
      }
    }
    showToast('تم حذف الصوت من المكتبة.');
  };

  const handleUpdateInstrument = async (updated: SavedInstrument) => {
    await updateInstrumentMetadata(updated);
    setInstruments((prev) =>
      prev.map((i) => (i.id === updated.id ? updated : i)).sort((a, b) => a.programNumber - b.programNumber)
    );
    if (loadedInstrument && loadedInstrument.instrument.id === updated.id) {
      const nextLoaded: LoadedInstrument = { ...loadedInstrument, instrument: updated };
      setLoadedInstrument(nextLoaded);
      engine.setLoadedInstrument(nextLoaded);
    }
  };

  const handleSwapZoneEndianness = async (inst: SavedInstrument, zone: ZoneMetadata) => {
    try {
      const updated = await swapSampleEndiannessInDB(inst, zone);
      await refreshLibrary();
      await selectSavedInstrument(updated.id, false);
      showToast('تم عكس بايتات العينة (BE ↔ LE).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر عكس بايتات العينة.', 'err');
    }
  };

  const activeInst = loadedInstrument?.instrument || null;
  const isLive = view === 'live';

  return (
    <div
      className={`bg-[#08080A] text-[#F2EFE7] flex flex-col ${
        isLive ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh]'
      }`}
    >
      {/* Top Hardware Bar (Portrait & Compact Landscape) */}
      <header className="shrink-0 z-30 border-b border-[#3A2E17] bg-gradient-to-b from-[#121015] to-[#0A090C]">
        <div className="max-w-[1440px] mx-auto px-2 sm:px-4 h-14 landscape:h-12 flex items-center justify-between gap-1.5 sm:gap-3">
          {/* Active Sound Name Display */}
          <button
            type="button"
            onClick={() => setView('live')}
            className="flex items-center gap-2 min-w-0 text-right cursor-pointer"
          >
            <div className="oled-screen rounded-md px-2 sm:px-2.5 py-1.5 landscape:py-1 flex items-center gap-1.5 sm:gap-2 min-w-0 border border-[#5D491F]/60">
              <span className="font-mono text-[10px] sm:text-xs font-extrabold text-[#FBBF24] shrink-0" dir="ltr">
                {activeInst
                  ? isPreviewMode
                    ? 'PRV'
                    : String(activeInst.programNumber).padStart(3, '0')
                  : '---'}
              </span>
              <span className="text-xs sm:text-base font-extrabold leading-none text-transparent bg-clip-text bg-gradient-to-l from-[#FEF08A] via-[#E5B84B] to-[#C8941E] truncate max-w-[100px] sm:max-w-[260px] md:max-w-[380px]">
                {activeInst ? activeInst.name : 'Juzisound TSS-2'}
              </span>
            </div>
          </button>

          {/* Right Action Controls: Super Articulation + MIDI + FX + Sets + Library */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* ✨ Yamaha Genos Super Articulation Button (linked with Mod Wheel CC1!) */}
            <button
              type="button"
              onClick={handleToggleSuperArt}
              aria-pressed={superArtEnabled || modWheelActive}
              title="لمسة حية (Super Articulation) — مرتبطة أيضاً بعجلة Modulation"
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded-md border text-[11px] sm:text-xs font-extrabold whitespace-nowrap cursor-pointer transition-all ${
                superArtEnabled || modWheelActive
                  ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FEF9C3] text-[#090704] shadow-[0_0_14px_rgba(245,158,11,0.65)]'
                  : 'bg-[#17130A] border-[#664F20] text-[#F5D67A] hover:border-[#F59E0B]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">لمسة حية</span>
            </button>

            {/* MIDI Status & Quick Reconnect */}
            <button
              type="button"
              onClick={() => midiRef.current?.reconnect()}
              title={midiState.lastMessage}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded-md border text-[10px] sm:text-[11px] font-mono font-bold whitespace-nowrap cursor-pointer transition-colors ${
                midiState.connected
                  ? 'border-[#D4AF37] bg-[#241B09] text-[#FDE68A]'
                  : 'border-[#2E271A] bg-[#0D0D11] text-[#8E846C] hover:border-[#6B5420]'
              }`}
              dir="ltr"
            >
              <Usb className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{midiState.connected ? 'MIDI' : 'NO MIDI'}</span>
            </button>

            {/* FX Button */}
            <button
              type="button"
              onClick={() => setView(view === 'fx' ? 'live' : 'fx')}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-3 rounded-md border text-[11px] sm:text-xs font-extrabold whitespace-nowrap cursor-pointer transition-all ${
                view === 'fx'
                  ? 'bg-gradient-to-b from-[#FBBF24] to-[#B45309] border-[#FEF08A] text-[#090704] shadow-[0_0_12px_rgba(245,158,11,0.45)]'
                  : 'bg-gradient-to-b from-[#231D11] to-[#13100A] border-[#8A6B22] text-[#F8E29B] hover:border-[#F59E0B]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">المؤثرات FX</span>
              <span className="sm:hidden">FX</span>
            </button>

            {/* Sets / Browser */}
            <button
              type="button"
              onClick={() => setView(view === 'browser' ? 'live' : 'browser')}
              title="السيتات والملفات"
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded-md border text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                view === 'browser'
                  ? 'bg-[#D4AF37] border-[#F8E29B] text-[#09090B]'
                  : 'bg-[#0F0E12] border-[#332B1B] text-[#CFC6A8] hover:border-[#806526]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">السيتات</span>
            </button>

            {/* Saved Library */}
            <button
              type="button"
              onClick={() => setView(view === 'library' ? 'live' : 'library')}
              title="المكتبة المحفوظة"
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded-md border text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                view === 'library'
                  ? 'bg-[#D4AF37] border-[#F8E29B] text-[#09090B]'
                  : 'bg-[#0F0E12] border-[#332B1B] text-[#CFC6A8] hover:border-[#806526]'
              }`}
            >
              <Library className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">المكتبة ({instruments.length})</span>
            </button>

            <div className="hidden xl:flex">
              <PWAInstallButton />
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        className={`max-w-[1440px] w-full mx-auto px-2.5 sm:px-4 py-2 sm:py-2.5 flex-1 flex flex-col gap-2 sm:gap-2.5 ${
          isLive ? 'min-h-0 overflow-hidden' : ''
        }`}
      >
        {toast && (
          <div
            className={`shrink-0 rounded border px-3 py-1.5 text-xs font-semibold ${
              toast.type === 'err'
                ? 'border-[#7C3227] bg-[#1B0D0B] text-[#F4A599]'
                : 'border-[#7D6324] bg-[#17130A] text-[#F5D67A]'
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* ===== VIEW 1: RESPONSIVE PORTRAIT & LANDSCAPE KORG Pa5X LIVE STAGE ===== */}
        {view === 'live' && (
          <div className="flex-1 min-h-0 flex flex-col landscape:grid landscape:grid-cols-12 gap-2 overflow-hidden">
            {/* Large 2x4 Pa5X Sound Bank Grid (Full height in Portrait & half-width wide console in Landscape) */}
            <div className="flex-1 min-h-0 landscape:col-span-6">
              <QuickKeypad
                instruments={instruments}
                activeInstrumentId={activeInstrumentId}
                onSelectInstrument={(id) => void selectSavedInstrument(id)}
                onStep={handleStepProgram}
              />
            </div>

            {/* Bottom Dock in Portrait / Side Performance Console in Landscape: Tashreeq + Test Keyboard */}
            <div className="shrink-0 landscape:col-span-6 flex flex-col justify-end landscape:justify-between gap-1.5 sm:gap-2 min-h-0">
              <div className="landscape:flex-1 flex flex-col justify-end">
                <TashreeqPanel
                  tashreeqCents={tashreeqCents}
                  onToggleNote={handleToggleTashreeq}
                  onResetAll={handleResetTashreeq}
                />
              </div>

              <LiveKeyboard
                baseMidi={48}
                numKeys={25}
                activeNotes={activeNotes}
                tashreeqCents={tashreeqCents}
                disabled={!activeInst}
                onNoteOn={handleNoteOn}
                onNoteOff={handleNoteOff}
              />
            </div>
          </div>
        )}

        {/* ===== VIEW 2: INDEPENDENT FX & ENGINE CONTROL PAGE ===== */}
        {view === 'fx' && (
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-[#F5D67A] flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#F59E0B]" />
                <span>المؤثرات والتحكم بالصوت (FX)</span>
              </h1>
              <button
                type="button"
                onClick={() => setView('live')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#5D491F] bg-[#19140A] text-[#F5D67A] hover:border-[#F59E0B] text-xs font-bold cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>العودة للعزف الحي</span>
              </button>
            </div>

            {/* OLED Telemetry + VU Meter */}
            <div className="oled-screen rounded-lg border border-[#3E3219] p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-6 flex flex-col gap-1 min-w-0">
                <div className="text-[11px] font-mono text-[#D4AF37]">
                  {activeInst
                    ? `${isPreviewMode ? 'PREVIEW' : `PROG ${String(activeInst.programNumber).padStart(3, '0')}`} · ${activeInst.zones.length} ZONES`
                    : 'NO SAMPLE LOADED'}
                </div>
                <div className="text-xl sm:text-2xl font-extrabold text-[#FBE59E] truncate">
                  {activeInst ? activeInst.name : 'لا يوجد صوت محمّل'}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#C8BE9F]" dir="ltr">
                  <span>NOTE <strong className="text-[#F8E29B]">{telemetry.activeNoteName}</strong></span>
                  <span>
                    FREQ{' '}
                    <strong className="text-[#F8E29B]">
                      {telemetry.frequencyHz > 0 ? `${telemetry.frequencyHz.toFixed(1)}Hz` : '--'}
                    </strong>
                  </span>
                  <span>VEL <strong className="text-[#F8E29B]">{telemetry.velocity}</strong></span>
                  <span className={telemetry.tashreeqCents !== 0 ? 'text-[#F5C443]' : 'text-[#8E846C]'}>
                    {telemetry.tashreeqCents !== 0 ? `${telemetry.tashreeqCents}¢` : '0¢'}
                  </span>
                  {telemetry.activeZoneLoop && <span className="text-[#D4AF37]">LOOP</span>}
                </div>
              </div>
              <div className="md:col-span-6 md:border-r border-[#211C13] md:pr-4">
                <VUMeterCanvas engine={engine} />
              </div>
            </div>

            {/* All Engine Sliders */}
            <div className="chassis-surface rounded-lg border border-[#3E3219] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Volume</span>
                  <span className="font-mono text-[#F5D67A]">{Math.round(masterVolume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.01}
                  value={masterVolume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setMasterVolume(v);
                    engine.setMasterVolume(v);
                    setSettings((prev) => {
                      const next = { ...prev, volume: v };
                      schedulePersistSettings(next);
                      return next;
                    });
                  }}
                  className="juzi-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Filter (Velocity)</span>
                  <span className="font-mono text-[#F5D67A]">{Math.round(settings.filterBrightness * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.01}
                  value={settings.filterBrightness}
                  onChange={(e) => updateEngineSetting('filterBrightness', Number(e.target.value))}
                  className="juzi-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Reverb</span>
                  <span className="font-mono text-[#F5D67A]">{Math.round(settings.reverbMix * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={settings.reverbMix}
                  onChange={(e) => updateEngineSetting('reverbMix', Number(e.target.value))}
                  className="juzi-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Chorus</span>
                  <span className="font-mono text-[#F5D67A]">{Math.round(settings.chorusMix * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={settings.chorusMix}
                  onChange={(e) => updateEngineSetting('chorusMix', Number(e.target.value))}
                  className="juzi-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Attack</span>
                  <span className="font-mono text-[#F5D67A]">{settings.attackMs}ms</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={800}
                  step={1}
                  value={settings.attackMs}
                  onChange={(e) => updateEngineSetting('attackMs', Number(e.target.value))}
                  className="juzi-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Release</span>
                  <span className="font-mono text-[#F5D67A]">{settings.releaseMs}ms</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={2500}
                  step={5}
                  value={settings.releaseMs}
                  onChange={(e) => updateEngineSetting('releaseMs', Number(e.target.value))}
                  className="juzi-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">Glide (Portamento)</span>
                  <span className="font-mono text-[#F5D67A]">{settings.glideMs}ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={400}
                  step={2}
                  value={settings.glideMs}
                  onChange={(e) => updateEngineSetting('glideMs', Number(e.target.value))}
                  className="juzi-slider w-full"
                />
              </label>
            </div>

            {/* Play Mode, EQ, Octave, Pitch Bend, Save & Panic */}
            <div className="chassis-surface rounded-lg border border-[#3E3219] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-md border border-[#342C1B] bg-[#09090C] p-0.5">
                  <button
                    type="button"
                    onClick={() => updateEngineSetting('playMode', 'mono')}
                    className={`px-3 py-1.5 text-xs font-bold rounded cursor-pointer whitespace-nowrap ${
                      settings.playMode === 'mono' ? 'bg-[#D4AF37] text-[#09090B]' : 'text-[#A89E84]'
                    }`}
                  >
                    Mono/Legato
                  </button>
                  <button
                    type="button"
                    onClick={() => updateEngineSetting('playMode', 'poly')}
                    className={`px-3 py-1.5 text-xs font-bold rounded cursor-pointer whitespace-nowrap ${
                      settings.playMode === 'poly' ? 'bg-[#D4AF37] text-[#09090B]' : 'text-[#A89E84]'
                    }`}
                  >
                    Poly
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => updateEngineSetting('warmEqEnabled', !settings.warmEqEnabled)}
                  aria-pressed={settings.warmEqEnabled}
                  className={`px-3 py-1.5 text-xs font-mono font-bold rounded-md border cursor-pointer whitespace-nowrap ${
                    settings.warmEqEnabled
                      ? 'bg-[#2C230D] border-[#D4AF37] text-[#F5D67A]'
                      : 'bg-[#09090C] border-[#342C1B] text-[#7D745F]'
                  }`}
                >
                  Warm EQ {settings.warmEqEnabled ? 'ON' : 'OFF'}
                </button>

                <div className="flex items-center gap-1 rounded-md border border-[#342C1B] bg-[#09090C] p-0.5" dir="ltr">
                  <span className="text-[11px] text-[#8C8269] px-1.5 font-mono">OCT</span>
                  {([-1, 0, 1] as const).map((oct) => (
                    <button
                      key={oct}
                      type="button"
                      onClick={() => updateEngineSetting('octaveShift', oct)}
                      className={`px-2.5 py-1.5 text-xs font-mono font-bold rounded cursor-pointer ${
                        settings.octaveShift === oct ? 'bg-[#D4AF37] text-[#09090B]' : 'text-[#C8BE9F]'
                      }`}
                    >
                      {oct > 0 ? `+${oct}` : oct}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="مدى البند"
                  value={settings.pitchBendRange}
                  onChange={(e) =>
                    updateEngineSetting('pitchBendRange', Number(e.target.value) as 2 | 5 | 7 | 12)
                  }
                  className="bg-[#09090C] border border-[#342C1B] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F3D37A]"
                >
                  <option value={2}>PB ±2</option>
                  <option value={5}>PB ±5</option>
                  <option value={7}>PB ±7</option>
                  <option value={12}>PB ±12</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                {activeInst && !isPreviewMode && (
                  <button
                    type="button"
                    onClick={() => void handleSaveCurrentSettings()}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md bg-gradient-to-b from-[#DFBD56] to-[#9E7A1B] border border-[#F8E29B] text-[#09090B] cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>حفظ</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => engine.panic()}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md border border-[#5E2820] text-[#F09A8E] hover:bg-[#23100E] cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Panic</span>
                </button>
              </div>
            </div>

            {/* MIDI Input Connection Card */}
            <div className="chassis-surface rounded-lg border border-[#2B2417] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Usb className={`w-4 h-4 ${midiState.connected ? 'text-[#F59E0B]' : 'text-[#6A6250]'}`} />
                <div>
                  <div className="font-bold text-[#F2EFE7]">{midiState.lastMessage}</div>
                  {midiState.error && <div className="text-[11px] text-[#F4A599]">{midiState.error}</div>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {midiState.inputs.length > 0 && (
                  <select
                    value={midiState.selectedInputId}
                    onChange={(e) => midiRef.current?.setSelectedInput(e.target.value)}
                    className="bg-[#09090C] border border-[#342C1B] rounded-md px-2 py-1 text-xs text-[#F3D37A]"
                  >
                    <option value="all">كل الأجهزة ({midiState.inputs.length})</option>
                    {midiState.inputs.map((inp) => (
                      <option key={inp.id} value={inp.id}>
                        {inp.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => midiRef.current?.reconnect()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#5D491F] bg-[#161209] text-[#F3D37A] hover:border-[#D4AF37] text-xs font-bold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة اتصال MIDI</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* ===== VIEW 3: SET BROWSER (KEPT ALWAYS MOUNTED SO OPENED SETS NEVER DISAPPEAR) ===== */}
        <div className={view === 'browser' ? 'block' : 'hidden'}>
          <SetBrowserPanel
            rawOptions={rawOptions}
            onChangeRawOptions={setRawOptions}
            auditioningId={auditioningId}
            onStopAudition={handleStopAudition}
            onAuditionPcg={handleAuditionPcg}
            onLoadLivePcg={handleLoadLivePcg}
            onSavePcg={handleSavePcg}
            onAuditionKmp={handleAuditionKmp}
            onLoadLiveKmp={handleLoadLiveKmp}
            onSaveKmp={handleSaveKmp}
            onAuditionSf2={handleAuditionSf2}
            onLoadLiveSf2={handleLoadLiveSf2}
            onSaveSf2={handleSaveSf2}
            onAuditionSamples={handleAuditionSamples}
            onLoadLiveSamples={handleLoadLiveSamples}
            onSaveSamples={handleSaveSamples}
            busyMessage={busyMessage}
          />
        </div>

        {/* ===== VIEW 4: SAVED LIBRARY ===== */}
        {view === 'library' && (
          <LibraryInspectorPanel
            instruments={instruments}
            activeInstrumentId={activeInstrumentId}
            loadedInstrument={loadedInstrument}
            storageUsage={storageUsage}
            engine={engine}
            onSelectInstrument={(id, goLive) => void selectSavedInstrument(id, goLive)}
            onDeleteInstrument={handleDeleteInstrument}
            onUpdateInstrument={handleUpdateInstrument}
            onSwapZoneEndianness={handleSwapZoneEndianness}
          />
        )}
      </main>

      <OfflineBadge />
    </div>
  );
}
