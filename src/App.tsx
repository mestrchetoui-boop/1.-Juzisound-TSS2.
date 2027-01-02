import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AudioWaveform,
  Bluetooth,
  ChevronDown,
  ChevronUp,
  Columns2,
  Crosshair,
  Download,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Library,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Music2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Unlock,
  Usb,
  X,
  Zap,
} from 'lucide-react';
import { JuzisoundAudioEngine } from './engine/audioEngine';
import { SoloStageAudioEngine } from './engine/soloStageEngine';
import {
  buildLoadedInstrumentInMemory,
  DEFAULT_INSTRUMENT_SETTINGS,
  extractEntriesAsInstrument,
  extractKmpInstrument,
  extractKontaktNkiInstrument,
  extractPcgProgramInstrument,
  extractSf2Instrument,
} from './engine/importer';
import type { KontaktNkiPatch } from './engine/kontaktParser';
import {
  extractInstrumentFilePreset,
  type InstrumentLazyIndex,
  type InstrumentPresetItem,
} from './engine/instrumentParser';
import { MidiManager } from './engine/midiManager';
import {
  BleMidiManager,
  isIosNativeBleMidiAvailable,
  isNativeCapacitorBleAvailable,
  isWebBluetoothSupported,
  type BleMidiState,
} from './engine/bleMidi';
import { midiToNoteName } from './engine/maqamat';
import {
  deleteInstrument,
  exportSoundPackBlob,
  getNextProgramNumber,
  getStorageUsage,
  importSoundPackFromFile,
  listInstruments,
  loadInstrumentForPlayback,
  putInstrumentRecordOnly,
  putSingleSampleToDB,
  requestPersistentStorage,
  saveInstrumentWithSamples,
  swapSampleEndiannessInDB,
  updateInstrumentMetadata,
} from './engine/sampleDB';
import type { Sf2LazyIndex } from './engine/sf2Parser';
import {
  APK_DOWNLOAD_URL,
  clearWebCachesAndReload,
  fetchRemoteVersionInfo,
  getEffectiveAppVersion,
  isNativeAndroidApp,
  isUpdateAvailableForCheck,
  purgeStaleCachesOnAppUpgrade,
  setDismissedVersion,
  triggerAndroidApkDownload,
  type OtaSyncProgress,
  type RemoteVersionInfo,
} from './engine/liveOta';
import type {
  InstrumentSettings,
  KorgKmpMultisample,
  KorgKscEntry,
  KorgParsedSample,
  KorgPcgProgram,
  KronosSlotColor,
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
import { TashreeqPanel } from './components/TashreeqPanel';
import { OfflineBadge, PWAInstallButton } from './components/PWAInstallButton';
import { formatKronosBankSlot, QuickKeypad } from './components/QuickKeypad';
import { SetBrowserPanel } from './components/SetBrowserPanel';
import { SoloStagePanel } from './components/SoloStagePanel';
import { AiTaqsimModal } from './components/AiTaqsimModal';
import { BleMidiModal } from './components/BleMidiModal';
import { TaqsimSliceEngine, type TaqsimSliceTelemetry } from './engine/taqsimSliceEngine';
import { listTaqsimPacks, type TaqsimPackRecord } from './engine/taqsimSliceDB';
import { VolumeHudOverlay, type VolumeHudChannel } from './components/VolumeHudOverlay';
import { VoiceInspectorModal } from './components/VoiceInspectorModal';
import { VUMeterCanvas } from './components/VUMeterCanvas';
import {
  getDefaultMasterFx,
  getDefaultSlotDsp,
  loadAllSlotDsp,
  loadMasterFx,
  makeSlotDspKey,
  saveAllSlotDsp,
  saveMasterFx,
  type MasterFxSettings,
  type SlotDspSettings,
  type VoiceRole,
} from './types/voiceDsp';
import { useI18n } from './i18n/translations';

type WorkspaceView = 'live' | 'solo-stage' | 'fx' | 'browser' | 'library';

const APP_VERSION = '1.0.13';

const PREF_SHOW_SCALE_KEY = 'juzisound_show_scale';
const PREF_SHOW_KEYS_KEY = 'juzisound_show_keys';
const PREF_APP_ICON_KEY = 'juzisound_app_icon';
const PREF_LOW_LATENCY_KEY = 'juzisound_low_latency_mode';

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

const COMPUTER_KEY_TO_MIDI: Record<string, number> = {
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72, o: 73, l: 74,
};

export default function App() {
  const { t, lang, isRtl, toggleLang } = useI18n();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const engineRef = useRef<JuzisoundAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new JuzisoundAudioEngine();
  }
  const engine = engineRef.current;

  const soloEngineRef = useRef<SoloStageAudioEngine | null>(null);
  if (!soloEngineRef.current) {
    soloEngineRef.current = new SoloStageAudioEngine(() => engine.getAudioContext());
  }
  const soloEngine = soloEngineRef.current;

  const midiRef = useRef<MidiManager | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  const [view, setView] = useState<WorkspaceView>('live');
  const viewRef = useRef<WorkspaceView>('live');
  useEffect(() => {
    viewRef.current = view;
    if (view !== 'solo-stage') {
      soloEngine.allNotesOff();
    }
  }, [soloEngine, view]);
  const [hideAllBars, setHideAllBars] = useState<boolean>(false);
  const [bleModalOpen, setBleModalOpen] = useState<boolean>(false);
  const [aiTaqsimOpen, setAiTaqsimOpen] = useState<boolean>(false);
  const bleMidiRef = useRef<BleMidiManager | null>(null);
  const tashreeqCentsRef = useRef<number[]>(new Array(12).fill(0));
  const taqsimSliceEngineRef = useRef<TaqsimSliceEngine | null>(null);
  const [taqsimPacks, setTaqsimPacks] = useState<TaqsimPackRecord[]>([]);
  const [selectedTaqsimPackId, setSelectedTaqsimPackId] = useState<string | null>(null);
  const [taqsimTelemetry, setTaqsimTelemetry] = useState<TaqsimSliceTelemetry>({
    stage: 'idle',
    sessionActive: false,
    simulationActive: false,
    simStepLabel: '',
    activePadInstrumentId: null,
    activePackId: null,
    activePackName: '',
    activeSliceIndex: null,
    bankNoteCount: 0,
    bankNoteLabels: [],
    samplerBaseHz: 0,
    samplerBaseNoteName: '--',
    samplerQualityPct: 0,
    maxAppliedShiftSemitones: 0,
    detectedMaqamAr: 'بياتي',
    detectedMaqamEn: 'Bayati',
    transcribedNotes: [],
    echoNotes: [],
    improvNotes: [],
    activePlayingNoteName: '',
    playingPart: 'none',
    cursorSec: 0,
    totalDurationSec: 0,
    introEndSec: 0,
    turnCount: 0,
    listening: false,
    rms: 0,
    outputLevel: 0,
    silenceThreshold: 0.022,
    silenceElapsedMs: 0,
    detectedHz: 0,
    detectedNoteName: '--',
    singerRestingHz: 0,
    singerRestingNoteName: '--',
    lastPitchShiftSemitones: 0,
    lastPlaybackRate: 1,
    statusText: 'جاهز — اضغط تشغيل المقدمة أو تجربة المحاكاة',
    error: null,
    engineMode: 'live',
    lastUsedEngine: 'none',
    phraseBankCount: 0,
    selectedPhraseSummary: '',
    manualSemitoneOffset: 0,
    manualCentOffset: 0,
    neuralCloudAvailable: false,
    neuralProvider: null,
    neuralBusy: false,
    maqamAnalysisAr: '',
    crossfadeMs: 150,
  });

  // Load saved original-audio Taqsim packs immediately so pinned main-screen Pads work at launch
  useEffect(() => {
    let active = true;
    void listTaqsimPacks().then((rows) => {
      if (!active) return;
      setTaqsimPacks(rows);
      if (rows.length > 0) {
        setSelectedTaqsimPackId((prev) =>
          prev && rows.some((r) => r.id === prev) ? prev : rows[0].id
        );
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const taqsimPacksByInstId = useMemo(() => {
    const map: Record<string, TaqsimPackRecord> = {};
    for (const pack of taqsimPacks) {
      if (pack.assignedInstrumentId) {
        map[pack.assignedInstrumentId] = pack;
      }
    }
    return map;
  }, [taqsimPacks]);

  const handleToggleTaqsimPad = useCallback(
    (inst: SavedInstrument, pack: TaqsimPackRecord) => {
      const sliceEngine = taqsimSliceEngineRef.current;
      if (!sliceEngine) return;
      setSelectedTaqsimPackId(pack.id);
      sliceEngine.toggleSession(inst.id, pack);
    },
    []
  );
  const [bleState, setBleState] = useState<BleMidiState>(() => ({
    supported: isNativeCapacitorBleAvailable() || isWebBluetoothSupported() || isIosNativeBleMidiAvailable(),
    isNativeBle: isNativeCapacitorBleAvailable(),
    isIosNative: isIosNativeBleMidiAvailable(),
    scanning: false,
    connected: false,
    deviceName: null,
    lastMessage: '',
    error: null,
  }));
  const [lowLatencyMode, setLowLatencyMode] = useState<boolean>(() =>
    readBoolPref(PREF_LOW_LATENCY_KEY, true)
  );
  useEffect(() => {
    engine.setLowLatencyMode(lowLatencyMode);
    try {
      window.localStorage.setItem(PREF_LOW_LATENCY_KEY, lowLatencyMode ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [engine, lowLatencyMode]);
  const [showScale, setShowScale] = useState<boolean>(() => readBoolPref(PREF_SHOW_SCALE_KEY, true));
  const [showKeys, setShowKeys] = useState<boolean>(() => readBoolPref(PREF_SHOW_KEYS_KEY, true));
  const [instruments, setInstruments] = useState<SavedInstrument[]>([]);
  const [activeInstrumentId, setActiveInstrumentId] = useState<string | null>(null);
  const [loadedInstrument, setLoadedInstrument] = useState<LoadedInstrument | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [storageUsage, setStorageUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [auditioningId, setAuditioningId] = useState<string | null>(null);

  const [masterVolume, setMasterVolume] = useState(0.85);
  const [settings, setSettings] = useState<InstrumentSettings>({ ...DEFAULT_INSTRUMENT_SETTINGS });
  const [tashreeqCents, setTashreeqCents] = useState<number[]>(() => new Array(12).fill(0));
  useEffect(() => {
    tashreeqCentsRef.current = tashreeqCents;
  }, [tashreeqCents]);
  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const [superArtEnabled, setSuperArtEnabled] = useState(false);
  const [modWheelActive, setModWheelActive] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateModal, setUpdateModal] = useState<RemoteVersionInfo | null>(null);
  const [otaSyncing, setOtaSyncing] = useState(false);
  const [otaProgress, setOtaProgress] = useState<OtaSyncProgress | null>(null);
  const [otaError, setOtaError] = useState<string | null>(null);
  const [otaDone, setOtaDone] = useState(false);
  const [pendingBrowserImport, setPendingBrowserImport] = useState<{
    id: number;
    files: File[];
  } | null>(null);
  const pendingImportSeqRef = useRef(0);
  const effectiveVersion = getEffectiveAppVersion(APP_VERSION);
  const [renameTarget, setRenameTarget] = useState<SavedInstrument | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  // Per-slot Voice Inspector & DSP Editor state (auto-saved per slot in localStorage)
  const [slotDspMap, setSlotDspMap] = useState<Record<string, SlotDspSettings>>(() => loadAllSlotDsp());
  const [masterFx, setMasterFx] = useState<MasterFxSettings>(() => loadMasterFx());
  const [inspectorTarget, setInspectorTarget] = useState<{
    role: VoiceRole;
    instrument: SavedInstrument;
  } | null>(null);

  const [telemetry, setTelemetry] = useState<VoiceTelemetry>(() => engine.getTelemetry());
  const [midiState, setMidiState] = useState<MidiState>({
    supported: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
    connected: false,
    inputs: [],
    selectedInputId: 'all',
    lastMessage: '',
    lastNote: null,
    lastVelocity: 0,
    pitchBend: 0,
    modulation: 0,
    sustain: false,
    error: null,
  });

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [customAppIcon, setCustomAppIcon] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(PREF_APP_ICON_KEY);
    } catch {
      return null;
    }
  });
  const [customAppIconFull, setCustomAppIconFull] = useState<string | null>(null);
  const appIconInputRef = useRef<HTMLInputElement | null>(null);
  const [pickingSplitPoint, setPickingSplitPoint] = useState<boolean>(false);
  const [showSplitSettings, setShowSplitSettings] = useState<boolean>(false);
  const [lowerLocked, setLowerLocked] = useState<boolean>(false);
  const lowerLockedRef = useRef<boolean>(false);
  useEffect(() => {
    lowerLockedRef.current = lowerLocked;
  }, [lowerLocked]);
  const [volumeHudChannel, setVolumeHudChannel] = useState<VolumeHudChannel | null>(null);
  const [volumeHudTick, setVolumeHudTick] = useState<number>(0);
  const openVolumeHud = useCallback((ch: VolumeHudChannel) => {
    setVolumeHudChannel(ch);
    setVolumeHudTick((n) => n + 1);
  }, []);
  const pickingSplitPointRef = useRef<boolean>(false);
  useEffect(() => {
    pickingSplitPointRef.current = pickingSplitPoint;
  }, [pickingSplitPoint]);

  const enterImmersiveFullscreen = useCallback(async () => {
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
      };
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: (options?: FullscreenOptions) => Promise<void> | void;
      };
      if (doc.fullscreenElement || doc.webkitFullscreenElement) return;
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
      }
    } catch {
      // Ignore silently on browsers / WebViews that handle fullscreen natively (e.g. iOS/APK)
    }
  }, []);

  const toggleImmersiveFullscreen = useCallback(async () => {
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } else {
        await enterImmersiveFullscreen();
      }
    } catch {
      // Ignore silently if unsupported
    }
  }, [enterImmersiveFullscreen]);

  useEffect(() => {
    const syncFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    syncFs();

    // Auto-enter fullscreen on first touch/click ONLY on mobile web browsers (never inside native Capacitor)
    const isNativeCapacitor = Boolean(
      (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
    const onFirstGesture = () => {
      void enterImmersiveFullscreen();
      window.removeEventListener('pointerdown', onFirstGesture);
    };
    const isStandalone =
      window.matchMedia?.('(display-mode: fullscreen)').matches ||
      window.matchMedia?.('(display-mode: standalone)').matches;
    if (!isStandalone && !isNativeCapacitor) {
      window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    }

    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      window.removeEventListener('pointerdown', onFirstGesture);
    };
  }, [enterImmersiveFullscreen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREF_SHOW_SCALE_KEY, showScale ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [showScale]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREF_SHOW_KEYS_KEY, showKeys ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [showKeys]);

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

  const loadedInstrumentRef = useRef<LoadedInstrument | null>(null);
  useEffect(() => {
    loadedInstrumentRef.current = loadedInstrument;
  }, [loadedInstrument]);

  const masterVolumeRef = useRef<number>(masterVolume);
  useEffect(() => {
    masterVolumeRef.current = masterVolume;
  }, [masterVolume]);

  const settingsRef = useRef<InstrumentSettings>(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const isPreviewModeRef = useRef<boolean>(isPreviewMode);
  useEffect(() => {
    isPreviewModeRef.current = isPreviewMode;
  }, [isPreviewMode]);

  const instrumentCacheRef = useRef<Map<string, LoadedInstrument>>(new Map());
  const switchSeqRef = useRef<number>(0);

  const cacheInstrument = useCallback((loaded: LoadedInstrument) => {
    const cache = instrumentCacheRef.current;
    cache.delete(loaded.instrument.id);
    cache.set(loaded.instrument.id, loaded);
    // Keep STRICTLY max 2 decoded instruments in live AudioBuffer RAM on Android & iOS
    // to prevent Out-Of-Memory crashes on weak phones, evicting the oldest automatically.
    while (cache.size > 2) {
      const oldestKey = cache.keys().next().value;
      if (!oldestKey) break;
      const evicted = cache.get(oldestKey);
      cache.delete(oldestKey);
      const keepLowerId = settingsRef.current.lowerInstrumentId;
      const keepLayerId = settingsRef.current.layerInstrumentId;
      if (
        evicted &&
        oldestKey !== loadedInstrumentRef.current?.instrument.id &&
        oldestKey !== keepLowerId &&
        oldestKey !== keepLayerId
      ) {
        evicted.samples.clear();
      }
    }
  }, []);

  const normalizeSettingsFromInst = useCallback((instSettings?: Partial<InstrumentSettings>): InstrumentSettings => {
    const restoredVol = instSettings?.volume ?? 0.85;
    const restoredOct = Math.max(-2, Math.min(2, instSettings?.octaveShift ?? 0)) as -2 | -1 | 0 | 1 | 2;
    const restoredLowerOct = Math.max(-2, Math.min(2, instSettings?.lowerOctave ?? 0)) as -2 | -1 | 0 | 1 | 2;
    return {
      ...DEFAULT_INSTRUMENT_SETTINGS,
      ...instSettings,
      volume: restoredVol,
      transpose: instSettings?.transpose ?? 0,
      octaveShift: restoredOct,
      chorusMix: instSettings?.chorusMix ?? DEFAULT_INSTRUMENT_SETTINGS.chorusMix,
      filterBrightness: instSettings?.filterBrightness ?? DEFAULT_INSTRUMENT_SETTINGS.filterBrightness,
      warmEqEnabled: instSettings?.warmEqEnabled ?? DEFAULT_INSTRUMENT_SETTINGS.warmEqEnabled,
      layerInstrumentId: instSettings?.layerInstrumentId ?? null,
      layerVolume: instSettings?.layerVolume ?? 0.65,
      splitEnabled: instSettings?.splitEnabled ?? false,
      splitPoint: instSettings?.splitPoint ?? 60,
      lowerInstrumentId: instSettings?.lowerInstrumentId ?? null,
      lowerVolume: instSettings?.lowerVolume ?? 0.78,
      lowerOctave: restoredLowerOct,
      lowerHold: Boolean(instSettings?.lowerHold),
    };
  }, []);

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
      const seq = ++switchSeqRef.current;

      // 1. SYNCHRONOUS INSTANT SWITCH in React memory (0ms UI latency, never blocks touch!)
      setActiveInstrumentId(id);
      setIsPreviewMode(false);
      setPickingSplitPoint(false);
      setShowSplitSettings(false);
      if (switchToLive) setView('live');

      const metaInst = instrumentsRef.current.find((i) => i.id === id);
      const cached = instrumentCacheRef.current.get(id);
      const rawInstant = normalizeSettingsFromInst(
        (metaInst || cached?.instrument)?.settings
      );
      const prevLowerState = settingsRef.current;
      const keepLower = lowerLockedRef.current;
      const instantSettings: InstrumentSettings = keepLower
        ? {
            ...rawInstant,
            splitEnabled: prevLowerState.splitEnabled,
            splitPoint: prevLowerState.splitPoint,
            lowerInstrumentId: prevLowerState.lowerInstrumentId,
            lowerVolume: prevLowerState.lowerVolume,
            lowerOctave: prevLowerState.lowerOctave,
            lowerHold: prevLowerState.lowerHold,
          }
        : rawInstant;
      const instantVol = instantSettings.volume ?? 0.85;
      setMasterVolume(instantVol);
      engine.setMasterVolume(instantVol);
      setSettings(instantSettings);
      engine.updateSettings(instantSettings);

      if (cached) {
        const syncedLoaded: LoadedInstrument = metaInst
          ? { ...cached, instrument: metaInst }
          : cached;
        engine.setLoadedInstrument(syncedLoaded);
        setLoadedInstrument(syncedLoaded);
        loadedInstrumentRef.current = syncedLoaded;
      }

      // 2. Load PCM audio from IndexedDB in background ONLY if not already cached
      try {
        const ctx = engine.getAudioContext();
        let activeLoaded = cached
          ? metaInst
            ? { ...cached, instrument: metaInst }
            : cached
          : null;

        if (!activeLoaded) {
          const fresh = await loadInstrumentForPlayback(id, ctx);
          if (switchSeqRef.current !== seq) return; // superseded by newer pad tap
          cacheInstrument(fresh);
          activeLoaded = fresh;
          engine.setLoadedInstrument(fresh);
          setLoadedInstrument(fresh);
          loadedInstrumentRef.current = fresh;
          const rawFresh = normalizeSettingsFromInst(fresh.instrument.settings);
          const mergedFresh: InstrumentSettings = lowerLockedRef.current
            ? {
                ...rawFresh,
                splitEnabled: settingsRef.current.splitEnabled,
                splitPoint: settingsRef.current.splitPoint,
                lowerInstrumentId: settingsRef.current.lowerInstrumentId,
                lowerVolume: settingsRef.current.lowerVolume,
                lowerOctave: settingsRef.current.lowerOctave,
                lowerHold: settingsRef.current.lowerHold,
              }
            : rawFresh;
          setMasterVolume(mergedFresh.volume ?? 0.85);
          engine.setMasterVolume(mergedFresh.volume ?? 0.85);
          setSettings(mergedFresh);
        }

        // 3. Load secondary Dual Layer & Split Lower instruments in background (never blocks pad tap!)
        const targetSettings = normalizeSettingsFromInst(activeLoaded.instrument.settings);
        const restoredLayerId = targetSettings.layerInstrumentId ?? null;
        const restoredLayerVol = targetSettings.layerVolume ?? 0.65;
        const restoredLowerId = targetSettings.lowerInstrumentId ?? null;
        const restoredLowerVol = targetSettings.lowerVolume ?? 0.78;

        if (restoredLayerId && restoredLayerId !== id) {
          const cachedLayer = instrumentCacheRef.current.get(restoredLayerId);
          if (cachedLayer) {
            engine.setLayerInstrument(cachedLayer);
            engine.setLayerVolume(restoredLayerVol);
          } else {
            void loadInstrumentForPlayback(restoredLayerId, ctx)
              .then((layerLoaded) => {
                cacheInstrument(layerLoaded);
                if (switchSeqRef.current !== seq) return;
                engine.setLayerInstrument(layerLoaded);
                engine.setLayerVolume(restoredLayerVol);
              })
              .catch(() => {
                if (switchSeqRef.current === seq) engine.setLayerInstrument(null);
              });
          }
        } else {
          engine.setLayerInstrument(null);
        }

        // When Lower Lock is active, NEVER interrupt or swap the left-hand Lower instrument!
        if (!lowerLockedRef.current) {
          if (restoredLowerId && restoredLowerId !== id) {
            const cachedLower = instrumentCacheRef.current.get(restoredLowerId);
            if (cachedLower) {
              engine.setLowerInstrument(cachedLower);
              engine.setLowerVolume(restoredLowerVol);
            } else {
              void loadInstrumentForPlayback(restoredLowerId, ctx)
                .then((lowerLoaded) => {
                  cacheInstrument(lowerLoaded);
                  if (switchSeqRef.current !== seq || lowerLockedRef.current) return;
                  engine.setLowerInstrument(lowerLoaded);
                  engine.setLowerVolume(restoredLowerVol);
                })
                .catch(() => {
                  if (switchSeqRef.current === seq && !lowerLockedRef.current) {
                    engine.setLowerInstrument(null);
                  }
                });
            }
          } else {
            engine.setLowerInstrument(null);
          }
        }
      } catch (err) {
        if (switchSeqRef.current === seq) {
          showToast(err instanceof Error ? err.message : tRef.current.toastLoadFailed, 'err');
        }
      }
    },
    [cacheInstrument, engine, normalizeSettingsFromInst, showToast]
  );

  const handleNoteOn = useCallback(
    (note: number, velocity = 108) => {
      if (pickingSplitPointRef.current) {
        const clamped = Math.max(24, Math.min(96, note));
        setPickingSplitPoint(false);
        pickingSplitPointRef.current = false;
        setSettings((prev) => {
          const next = { ...prev, splitEnabled: true, splitPoint: clamped };
          engine.updateSettings({ splitEnabled: true, splitPoint: clamped });
          const currentLoaded = loadedInstrumentRef.current;
          if (currentLoaded && !isPreviewModeRef.current) {
            const updated: SavedInstrument = {
              ...currentLoaded.instrument,
              settings: { ...next, volume: masterVolumeRef.current },
            };
            const nextLoaded: LoadedInstrument = { ...currentLoaded, instrument: updated };
            loadedInstrumentRef.current = nextLoaded;
            cacheInstrument(nextLoaded);
            engine.updateLoadedInstrumentMeta(updated);
            setLoadedInstrument(nextLoaded);
            setInstruments((list) => list.map((i) => (i.id === updated.id ? updated : i)));
            void updateInstrumentMetadata(updated);
          }
          return next;
        });
        showToast(tRef.current.toastSplitPointSet(midiToNoteName(clamped)));
        return;
      }
      if (viewRef.current === 'solo-stage') {
        soloEngine.noteOn(note, velocity);
        return;
      }
      engine.noteOn(note, velocity);
      setActiveNotes((prev) => {
        const next = new Set(prev);
        next.add(note);
        return next;
      });
    },
    [cacheInstrument, engine, showToast, soloEngine]
  );

  const handleNoteOff = useCallback(
    (note: number) => {
      if (viewRef.current === 'solo-stage') {
        soloEngine.noteOff(note);
        return;
      }
      engine.noteOff(note);
      setActiveNotes((prev) => {
        if (!prev.has(note)) return prev;
        const next = new Set(prev);
        next.delete(note);
        return next;
      });
    },
    [engine, soloEngine]
  );

  const handleNoteOnRef = useRef(handleNoteOn);
  useEffect(() => {
    handleNoteOnRef.current = handleNoteOn;
  }, [handleNoteOn]);

  const handleNoteOffRef = useRef(handleNoteOff);
  useEffect(() => {
    handleNoteOffRef.current = handleNoteOff;
  }, [handleNoteOff]);

  const selectSavedInstrumentRef = useRef(selectSavedInstrument);
  useEffect(() => {
    selectSavedInstrumentRef.current = selectSavedInstrument;
  }, [selectSavedInstrument]);

  const handleToggleSuperArt = () => {
    setSuperArtEnabled((prev) => {
      const next = !prev;
      engine.setSuperArticulation(next);
      return next;
    });
  };

  // Run library boot & MIDI connection EXACTLY ONCE on mount (never re-run on pad/volume changes!)
  useEffect(() => {
    engine.setTelemetryCallback(setTelemetry);

    void (async () => {
      await requestPersistentStorage();
      const list = await refreshLibrary();
      if (list.length > 0 && switchSeqRef.current === 0) {
        await selectSavedInstrumentRef.current(list[0].id, false);
      }
    })();

    const midi = new MidiManager({
      onNoteOn: (note, vel) => handleNoteOnRef.current(note, vel),
      onNoteOff: (note) => handleNoteOffRef.current(note),
      onPitchBend: (norm) => {
        if (viewRef.current === 'solo-stage') {
          soloEngine.setExternalPitchBend(norm);
        } else {
          engine.setPitchBend(norm);
        }
      },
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
        if (found) void selectSavedInstrumentRef.current(found.id);
      },
      onAllNotesOff: () => {
        engine.panic();
        setActiveNotes(new Set());
      },
      onStateChange: setMidiState,
    });
    midiRef.current = midi;
    void midi.connect();

    const bleMidi = new BleMidiManager(
      (bytes, deviceName) => {
        midi.handleRawBytes(bytes);
        setMidiState((prev) => {
          if (prev.connected && prev.inputs.some((i) => i.name === deviceName)) {
            return prev;
          }
          return {
            ...prev,
            supported: true,
            connected: true,
            error: null,
            inputs: prev.inputs.some((i) => i.name === deviceName)
              ? prev.inputs
              : [{ id: `ble-${deviceName}`, name: deviceName, manufacturer: 'BLE-MIDI' }, ...prev.inputs],
          };
        });
      },
      (nextBle) => setBleState(nextBle)
    );
    bleMidiRef.current = bleMidi;

    const taqsim = new TaqsimSliceEngine(
      () => engine.getAudioContext(),
      (next) => setTaqsimTelemetry(next)
    );
    taqsimSliceEngineRef.current = taqsim;

    return () => {
      taqsim.dispose();
      taqsimSliceEngineRef.current = null;
      bleMidi.dispose();
      midi.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push persisted Master FX Rack settings live to the audio engine
  useEffect(() => {
    engine.setMasterFx(masterFx);
    saveMasterFx(masterFx);
  }, [engine, masterFx]);

  // Push per-slot DSP configs live whenever Upper / Layer / Lower instrument or DSP map changes
  useEffect(() => {
    const getCfg = (role: VoiceRole, id?: string | null): SlotDspSettings => {
      if (!id) return getDefaultSlotDsp(role);
      const key = makeSlotDspKey(role, id);
      return slotDspMap[key] ?? getDefaultSlotDsp(role);
    };
    engine.setSlotDsp('upper', getCfg('upper', activeInstrumentId ?? loadedInstrument?.instrument.id));
    engine.setSlotDsp('layer', getCfg('layer', settings.layerInstrumentId));
    engine.setSlotDsp('lower', getCfg('lower', settings.lowerInstrumentId));
  }, [
    activeInstrumentId,
    engine,
    loadedInstrument?.instrument.id,
    settings.layerInstrumentId,
    settings.lowerInstrumentId,
    slotDspMap,
  ]);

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
      if (isPreviewModeRef.current) return;
      const currentLoaded = loadedInstrumentRef.current;
      if (!currentLoaded) return;
      const targetId = currentLoaded.instrument.id;

      // Update in-memory copy synchronously so rapid pad switching keeps the edited settings immediately!
      const syncUpdated: SavedInstrument = {
        ...currentLoaded.instrument,
        zones: currentLoaded.instrument.zones, // preserve all loop & key zone metadata verbatim
        settings: { ...nextSettings, volume: nextSettings.volume ?? masterVolumeRef.current },
      };
      const syncLoaded: LoadedInstrument = { ...currentLoaded, instrument: syncUpdated };
      loadedInstrumentRef.current = syncLoaded;
      cacheInstrument(syncLoaded);
      engine.updateLoadedInstrumentMeta(syncUpdated);
      setInstruments((prev) => prev.map((i) => (i.id === targetId ? syncUpdated : i)));

      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = window.setTimeout(() => {
        autoSaveTimerRef.current = null;
        void updateInstrumentMetadata(syncUpdated);
      }, 250);
    },
    [cacheInstrument, engine]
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
    showToast(t.toastSettingsSaved(updated.name));
  };

  const handleSetSlotColor = async (inst: SavedInstrument, color: KronosSlotColor) => {
    const updated: SavedInstrument = { ...inst, slotColor: color };
    await handleUpdateInstrument(updated);
  };

  const handleSelectLayerInstrument = async (layerId: string | null) => {
    const cleanId = layerId && layerId !== activeInstrumentId ? layerId : null;
    if (!cleanId) {
      engine.setLayerInstrument(null);
      updateEngineSetting('layerInstrumentId', null);
      return;
    }
    try {
      const ctx = engine.getAudioContext();
      const loadedLayer = await loadInstrumentForPlayback(cleanId, ctx);
      engine.setLayerInstrument(loadedLayer);
      const vol = settings.layerVolume ?? 0.65;
      engine.setLayerVolume(vol);
      updateEngineSetting('layerInstrumentId', cleanId);
      showToast(t.toastLayerEnabled(loadedLayer.instrument.name));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.toastLayerFailed, 'err');
    }
  };

  const handleToggleLowerLock = useCallback(() => {
    setLowerLocked((prev) => {
      const next = !prev;
      engine.setLowerLocked(next);
      return next;
    });
  }, [engine]);

  const handleChangeUpperVolume = useCallback(
    (vol: number) => {
      const clamped = Math.max(0, Math.min(1.2, vol));
      setMasterVolume(clamped);
      engine.setMasterVolume(clamped);
      setSettings((prev) => {
        const next = { ...prev, volume: clamped };
        schedulePersistSettings(next);
        return next;
      });
    },
    [engine, schedulePersistSettings]
  );

  const handleChangeLowerVolume = useCallback(
    (vol: number) => {
      const clamped = Math.max(0, Math.min(1.2, vol));
      engine.setLowerVolume(clamped);
      setSettings((prev) => {
        const next = { ...prev, lowerVolume: clamped };
        engine.updateSettings({ lowerVolume: clamped });
        schedulePersistSettings(next);
        return next;
      });
    },
    [engine, schedulePersistSettings]
  );

  const handleSelectLowerInstrument = async (lowerId: string | null) => {
    const cleanId = lowerId && lowerId !== activeInstrumentId ? lowerId : null;
    if (!cleanId) {
      engine.setLowerInstrument(null);
      updateEngineSetting('lowerInstrumentId', null);
      return;
    }
    try {
      const ctx = engine.getAudioContext();
      const loadedLower = await loadInstrumentForPlayback(cleanId, ctx);
      engine.setLowerInstrument(loadedLower);
      const vol = settings.lowerVolume ?? 0.78;
      engine.setLowerVolume(vol);
      updateEngineSetting('lowerInstrumentId', cleanId);
      showToast(t.toastLowerEnabled(loadedLower.instrument.name));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.toastLowerFailed, 'err');
    }
  };

  const handleExportSoundPack = async () => {
    setPackBusy(true);
    try {
      const { blob, instrumentCount, sampleCount } = await exportSoundPackBlob();
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `Juzisound-Set-${dateStr}.jzpack`;
      const packFile = new File([blob], filename, { type: 'application/octet-stream' });

      // Prefer native iOS / Android Share Sheet (WhatsApp, Telegram, AirDrop, Save to Files)
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [packFile] })
      ) {
        try {
          await navigator.share({
            files: [packFile],
            title: t.exportSetShareTitle,
            text: t.exportSetShareText(instrumentCount),
          });
          showToast(t.toastPackShared(instrumentCount, sampleCount));
          return;
        } catch (shareErr) {
          // User cancelled share sheet — stay silent without error
          if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
            return;
          }
          // Otherwise fall through to direct file download
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(t.toastPackExported(instrumentCount, sampleCount));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.toastPackExportFailed, 'err');
    } finally {
      setPackBusy(false);
    }
  };

  const openRenameModal = useCallback((inst: SavedInstrument) => {
    setRenameTarget(inst);
    setRenameDraft(inst.name);
    setRenameError(null);
  }, []);

  const openVoiceInspector = useCallback((inst: SavedInstrument, role: VoiceRole = 'upper') => {
    setInspectorTarget({ role, instrument: inst });
  }, []);

  const handleChangeInspectorSlotDsp = useCallback(
    (partial: Partial<SlotDspSettings>) => {
      if (!inspectorTarget) return;
      const { role, instrument } = inspectorTarget;
      const key = makeSlotDspKey(role, instrument.id);
      setSlotDspMap((prev) => {
        const current = prev[key] ?? getDefaultSlotDsp(role);
        const updated = { ...current, ...partial };
        const nextMap = { ...prev, [key]: updated };
        saveAllSlotDsp(nextMap);
        // Apply immediately if this slot is currently active in the engine
        const isCurrentRole =
          (role === 'upper' && (activeInstrumentId === instrument.id || loadedInstrumentRef.current?.instrument.id === instrument.id)) ||
          (role === 'layer' && settingsRef.current.layerInstrumentId === instrument.id) ||
          (role === 'lower' && settingsRef.current.lowerInstrumentId === instrument.id);
        if (isCurrentRole) {
          engine.setSlotDsp(role, updated);
        }
        return nextMap;
      });
    },
    [activeInstrumentId, engine, inspectorTarget]
  );

  const handleChangeMasterFx = useCallback(
    (partial: Partial<MasterFxSettings>) => {
      setMasterFx((prev) => {
        const next = { ...prev, ...partial };
        engine.setMasterFx(next);
        saveMasterFx(next);
        return next;
      });
    },
    [engine]
  );

  const handleResetInspectorTrack = useCallback(() => {
    if (!inspectorTarget) return;
    const { role, instrument } = inspectorTarget;
    const key = makeSlotDspKey(role, instrument.id);
    const fresh = getDefaultSlotDsp(role);
    setSlotDspMap((prev) => {
      const nextMap = { ...prev, [key]: fresh };
      saveAllSlotDsp(nextMap);
      return nextMap;
    });
    const isCurrentRole =
      (role === 'upper' && (activeInstrumentId === instrument.id || loadedInstrumentRef.current?.instrument.id === instrument.id)) ||
      (role === 'layer' && settingsRef.current.layerInstrumentId === instrument.id) ||
      (role === 'lower' && settingsRef.current.lowerInstrumentId === instrument.id);
    if (isCurrentRole) engine.setSlotDsp(role, fresh);
    showToast(t.viTrackResetToast(instrument.name));
  }, [activeInstrumentId, engine, inspectorTarget, showToast, t]);

  const handleResetAllTracks = useCallback(() => {
    setSlotDspMap({});
    saveAllSlotDsp({});
    engine.setSlotDsp('upper', getDefaultSlotDsp('upper'));
    engine.setSlotDsp('layer', getDefaultSlotDsp('layer'));
    engine.setSlotDsp('lower', getDefaultSlotDsp('lower'));
    const defaultMfx = getDefaultMasterFx();
    setMasterFx(defaultMfx);
    engine.setMasterFx(defaultMfx);
    saveMasterFx(defaultMfx);
    showToast(t.viAllTracksResetToast);
  }, [engine, showToast, t]);

  const handleInlineRenameInstrument = useCallback(
    async (inst: SavedInstrument, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const updated: SavedInstrument = { ...inst, name: trimmed };
      if (isPreviewMode && loadedInstrument?.instrument.id === inst.id) {
        const nextLoaded: LoadedInstrument = { ...loadedInstrument, instrument: updated };
        setLoadedInstrument(nextLoaded);
        engine.setLoadedInstrument(nextLoaded);
      } else {
        await handleUpdateInstrument(updated);
      }
      setInspectorTarget((prev) =>
        prev && prev.instrument.id === inst.id ? { ...prev, instrument: updated } : prev
      );
      showToast(t.renameSoundSavedToast(trimmed));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, isPreviewMode, loadedInstrument, showToast, t]
  );

  const handleSaveRename = async () => {
    if (!renameTarget) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError(t.renameSoundEmptyErr);
      return;
    }
    const updated: SavedInstrument = { ...renameTarget, name: trimmed };
    if (isPreviewMode && loadedInstrument?.instrument.id === renameTarget.id) {
      const nextLoaded: LoadedInstrument = { ...loadedInstrument, instrument: updated };
      setLoadedInstrument(nextLoaded);
      engine.setLoadedInstrument(nextLoaded);
    } else {
      await handleUpdateInstrument(updated);
    }
    setRenameTarget(null);
    setRenameError(null);
    showToast(t.renameSoundSavedToast(trimmed));
  };

  const handleImportSoundPack = async (file: File) => {
    setPackBusy(true);
    try {
      await requestPersistentStorage();
      const { instrumentCount, sampleCount } = await importSoundPackFromFile(file);
      const list = await refreshLibrary();
      if (!activeInstrumentId && list.length > 0) {
        await selectSavedInstrument(list[0].id);
      }
      showToast(t.toastPackImported(instrumentCount, sampleCount));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.toastPackImportFailed, 'err');
    } finally {
      setPackBusy(false);
    }
  };

  const handleImportFilesToBrowser = useCallback((files: File[]) => {
    if (files.length === 0) return;
    pendingImportSeqRef.current += 1;
    setPendingBrowserImport({ id: pendingImportSeqRef.current, files });
    setView('browser');
  }, []);

  const handleCheckForUpdates = useCallback(async (silent = false) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (!silent) showToast(t.updateOfflineMsg, 'err');
      return;
    }
    if (!silent) setUpdateBusy(true);
    try {
      const data = await fetchRemoteVersionInfo(!silent);
      if (!data || !data.version) {
        if (!silent) showToast(t.updateCheckErr, 'err');
        return;
      }

      if (isUpdateAvailableForCheck(data.version, effectiveVersion, silent)) {
        setOtaError(null);
        setOtaProgress(null);
        setOtaDone(false);
        setUpdateModal(data);
      } else if (!silent) {
        showToast(t.updateLatestToast);
      }
    } catch (err) {
      if (!silent) {
        showToast(err instanceof Error ? err.message : t.updateCheckErr, 'err');
      }
    } finally {
      if (!silent) setUpdateBusy(false);
    }
  }, [effectiveVersion, showToast, t]);

  const handleDismissUpdateModal = useCallback(() => {
    if (otaSyncing) return;
    if (updateModal?.version) {
      setDismissedVersion(updateModal.version);
    }
    setUpdateModal(null);
  }, [otaSyncing, updateModal]);

  const handleStartInAppUpdate = useCallback(async () => {
    if (!updateModal || otaSyncing) return;
    setOtaError(null);
    setOtaDone(false);
    // Persist this version immediately so the popup won't repeat on next launch
    setDismissedVersion(updateModal.version);

    if (isNativeAndroidApp()) {
      try {
        setOtaProgress({ percent: 100, completed: 1, total: 1, currentFile: 'Korg-Yamaha-Pro-Latest.apk' });
        triggerAndroidApkDownload(updateModal.apkDownloadUrl || APK_DOWNLOAD_URL);
        setOtaDone(true);
        showToast(t.apkDownloadStartedMsg);
      } catch {
        setOtaError(t.otaUpdateFailed);
      }
      return;
    }

    setOtaSyncing(true);
    setOtaProgress({ percent: 45, completed: 1, total: 2, currentFile: 'cache' });
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      setOtaProgress({ percent: 100, completed: 2, total: 2, currentFile: 'reload' });
      setOtaDone(true);
      await clearWebCachesAndReload(updateModal.version);
    } catch (err) {
      setOtaSyncing(false);
      const code = err instanceof Error ? err.message : '';
      if (code === 'OFFLINE') {
        setOtaError(t.updateOfflineMsg);
      } else if (code === 'CACHE_API_UNAVAILABLE') {
        setOtaError(t.otaCacheUnavailable);
      } else {
        setOtaError(t.otaUpdateFailed);
      }
    }
  }, [otaSyncing, showToast, t, updateModal]);

  // Force stale cache cleanup on APK upgrade & run silent OTA check once on mount
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    void purgeStaleCachesOnAppUpgrade(APP_VERSION).then((reloading) => {
      if (cancelled || reloading) return;
      timer = window.setTimeout(() => {
        void handleCheckForUpdates(true);
      }, 1500);
    });
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
    // Run once on mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAppIconFileChange = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) {
        showToast(t.toastIconFailed, 'err');
        return;
      }
      const img = new Image();
      img.onload = () => {
        const renderSquare = (size: number): string => {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx2d = canvas.getContext('2d');
          if (!ctx2d) return dataUrl;
          ctx2d.fillStyle = '#08080A';
          ctx2d.fillRect(0, 0, size, size);
          const scale = Math.max(size / img.width, size / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          ctx2d.drawImage(img, (size - drawW) / 2, (size - drawH) / 2, drawW, drawH);
          return canvas.toDataURL('image/png');
        };
        try {
          const full1024 = renderSquare(1024);
          const thumb256 = renderSquare(256);
          window.localStorage.setItem(PREF_APP_ICON_KEY, thumb256);
          setCustomAppIcon(thumb256);
          setCustomAppIconFull(full1024);
          showToast(t.toastIconSaved);
        } catch {
          showToast(t.toastIconFailed, 'err');
        }
      };
      img.onerror = () => showToast(t.toastIconFailed, 'err');
      img.src = dataUrl;
    };
    reader.onerror = () => showToast(t.toastIconFailed, 'err');
    reader.readAsDataURL(file);
  };

  const handleDownloadAppIcon = () => {
    const triggerDownload = (href: string) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = 'app-icon.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast(t.toastIconDownloaded);
    };

    if (customAppIconFull) {
      triggerDownload(customAppIconFull);
      return;
    }

    const src = customAppIcon || './app-icon.png';
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) {
        triggerDownload(src);
        return;
      }
      ctx2d.fillStyle = '#08080A';
      ctx2d.fillRect(0, 0, 1024, 1024);
      const scale = Math.max(1024 / img.width, 1024 / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      ctx2d.drawImage(img, (1024 - drawW) / 2, (1024 - drawH) / 2, drawW, drawH);
      triggerDownload(canvas.toDataURL('image/png'));
    };
    img.onerror = () => triggerDownload('./app-icon.png');
    img.src = src;
  };

  const handleResetAppIcon = () => {
    try {
      window.localStorage.removeItem(PREF_APP_ICON_KEY);
    } catch {
      // ignore storage errors
    }
    setCustomAppIcon(null);
    setCustomAppIconFull(null);
    showToast(t.toastIconReset);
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
    // Immediately free raw Float32Array PCM buffers now that AudioBuffers are built
    parsedSamples.clear();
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
    // Immediately free raw Float32Array PCM buffers from RAM
    parsedSamples.clear();
    engine.setLoadedInstrument(loaded);
    engine.setLayerInstrument(null);
    engine.setLowerInstrument(null);
    setPickingSplitPoint(false);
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
    showToast(t.toastReadyToPlay(instrument.name, instrument.zones.length));
  };

  const finishSave = async (
    instrument: SavedInstrument,
    parsedSamples: Map<string, KorgParsedSample>
  ) => {
    handleStopAudition();
    setBusyMessage(t.toastSavingPermanent(instrument.name));
    await requestPersistentStorage();
    const finalMeta: SavedInstrument = {
      ...instrument,
      settings: { ...instrument.settings, volume: instrument.settings.volume ?? masterVolume },
    };
    if (parsedSamples.size > 0) {
      await saveInstrumentWithSamples(finalMeta, parsedSamples);
      // Immediately clear temporary Float32Arrays from RAM after IndexedDB commit
      parsedSamples.clear();
    } else {
      // Samples were already streamed directly to IndexedDB one by one!
      await putInstrumentRecordOnly(finalMeta);
    }
    await refreshLibrary();
    await selectSavedInstrument(instrument.id, false);
    showToast(t.toastSavedPermanent(instrument.name, String(instrument.programNumber).padStart(3, '0')));
  };

  // Creates a zero-RAM streaming callback that flushes each sample straight to IndexedDB
  // and rolls back cleanly if extraction fails midway.
  const createStreamingSampleSaver = () => {
    let trackedInstId: string | null = null;
    const streamFn = async (
      instId: string,
      sampleId: string,
      smp: KorgParsedSample
    ): Promise<number> => {
      trackedInstId = instId;
      return await putSingleSampleToDB(instId, sampleId, smp);
    };
    const rollback = async () => {
      if (trackedInstId) {
        try {
          await deleteInstrument(trackedInstId);
        } catch {
          // ignore cleanup failure
        }
        trackedInstId = null;
      }
    };
    return { streamFn, rollback };
  };

  const runImport = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      setAuditioningId(null);
      showToast(err instanceof Error ? err.message : t.toastExtractFailed, 'err');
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
      await requestPersistentStorage();
      const progNum = await getNextProgramNumber();
      const saver = createStreamingSampleSaver();
      try {
        const { instrument, parsedSamples } = await extractPcgProgramInstrument(
          prog, allPcgs, kmps, kscs, entries, progNum, rawOptions, setBusyMessage, saver.streamFn
        );
        await finishSave(instrument, parsedSamples);
      } catch (err) {
        await saver.rollback();
        throw err;
      }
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
      await requestPersistentStorage();
      const progNum = await getNextProgramNumber();
      const saver = createStreamingSampleSaver();
      try {
        const { instrument, parsedSamples } = await extractKmpInstrument(
          kmp, entries, progNum, rawOptions, setBusyMessage, saver.streamFn
        );
        await finishSave(instrument, parsedSamples);
      } catch (err) {
        await saver.rollback();
        throw err;
      }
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
      await requestPersistentStorage();
      const progNum = await getNextProgramNumber();
      const saver = createStreamingSampleSaver();
      try {
        const { instrument, parsedSamples } = await extractEntriesAsInstrument(
          entries, name, progNum, rawOptions, setBusyMessage, saver.streamFn
        );
        await finishSave(instrument, parsedSamples);
      } catch (err) {
        await saver.rollback();
        throw err;
      }
    });

  const handleAuditionNki = (patch: KontaktNkiPatch, entries: LazyArchiveEntry[], totalNkiCount: number) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractKontaktNkiInstrument(
        patch, entries, totalNkiCount, 0, rawOptions, setBusyMessage
      );
      finishAudition(patch.id, instrument, parsedSamples);
    });

  const handleLoadLiveNki = (patch: KontaktNkiPatch, entries: LazyArchiveEntry[], totalNkiCount: number) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractKontaktNkiInstrument(
        patch, entries, totalNkiCount, 0, rawOptions, setBusyMessage
      );
      finishPreview(instrument, parsedSamples);
    });

  const handleSaveNki = (patch: KontaktNkiPatch, entries: LazyArchiveEntry[], totalNkiCount: number) =>
    runImport(async () => {
      await requestPersistentStorage();
      const progNum = await getNextProgramNumber();
      const saver = createStreamingSampleSaver();
      try {
        const { instrument, parsedSamples } = await extractKontaktNkiInstrument(
          patch, entries, totalNkiCount, progNum, rawOptions, setBusyMessage, saver.streamFn
        );
        await finishSave(instrument, parsedSamples);
      } catch (err) {
        await saver.rollback();
        throw err;
      }
    });

  const handleAuditionInstrumentFile = (instIndex: InstrumentLazyIndex, preset: InstrumentPresetItem) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractInstrumentFilePreset(
        instIndex, preset, 0, rawOptions, setBusyMessage
      );
      finishAudition(preset.id, instrument, parsedSamples);
    });

  const handleLoadLiveInstrumentFile = (instIndex: InstrumentLazyIndex, preset: InstrumentPresetItem) =>
    runImport(async () => {
      const { instrument, parsedSamples } = await extractInstrumentFilePreset(
        instIndex, preset, 0, rawOptions, setBusyMessage
      );
      finishPreview(instrument, parsedSamples);
    });

  const handleSaveInstrumentFile = (instIndex: InstrumentLazyIndex, preset: InstrumentPresetItem) =>
    runImport(async () => {
      await requestPersistentStorage();
      const progNum = await getNextProgramNumber();
      const saver = createStreamingSampleSaver();
      try {
        const { instrument, parsedSamples } = await extractInstrumentFilePreset(
          instIndex, preset, progNum, rawOptions, setBusyMessage, saver.streamFn
        );
        await finishSave(instrument, parsedSamples);
      } catch (err) {
        await saver.rollback();
        throw err;
      }
    });

  const handleDeleteInstrument = async (id: string) => {
    instrumentCacheRef.current.delete(id);
    await deleteInstrument(id);
    if (settings.layerInstrumentId === id) {
      engine.setLayerInstrument(null);
      updateEngineSetting('layerInstrumentId', null);
    }
    if (settings.lowerInstrumentId === id) {
      engine.setLowerInstrument(null);
      updateEngineSetting('lowerInstrumentId', null);
    }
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
    showToast(t.toastDeleted);
  };

  const handleUpdateInstrument = async (updated: SavedInstrument) => {
    // Update React memory & cache synchronously without killing held notes!
    setInstruments((prev) =>
      prev.map((i) => (i.id === updated.id ? updated : i)).sort((a, b) => a.programNumber - b.programNumber)
    );
    const cached = instrumentCacheRef.current.get(updated.id);
    if (cached) {
      cacheInstrument({ ...cached, instrument: updated });
    }
    if (loadedInstrumentRef.current && loadedInstrumentRef.current.instrument.id === updated.id) {
      const nextLoaded: LoadedInstrument = { ...loadedInstrumentRef.current, instrument: updated };
      loadedInstrumentRef.current = nextLoaded;
      setLoadedInstrument(nextLoaded);
      engine.updateLoadedInstrumentMeta(updated);
    }
    await updateInstrumentMetadata(updated);
  };

  const handleSwapZoneEndianness = async (inst: SavedInstrument, zone: ZoneMetadata) => {
    try {
      const updated = await swapSampleEndiannessInDB(inst, zone);
      instrumentCacheRef.current.delete(updated.id);
      await refreshLibrary();
      await selectSavedInstrument(updated.id, false);
      showToast(t.toastEndianSwapped);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.toastEndianFailed, 'err');
    }
  };

  const activeInst =
    (activeInstrumentId ? instruments.find((i) => i.id === activeInstrumentId) : null) ||
    loadedInstrument?.instrument ||
    null;
  const isLive = view === 'live';
  const expandedMode = isLive && !showScale && !showKeys;
  const localizedMidiStatus = !midiState.supported
    ? t.midiUnsupported
    : midiState.connected
      ? t.midiConnected(midiState.inputs.map((i) => i.name).join(', '))
      : midiState.inputs.length === 0
        ? t.midiNoDevices
        : t.midiDisconnected;

  return (
    <div
      className={`w-screen bg-[#08080A] text-[#F2EFE7] flex flex-col ${
        isLive ? 'h-screen h-[100dvh] overflow-hidden' : 'min-h-screen min-h-[100dvh]'
      }`}
    >
      {/* Floating Restore Arrow Button (▼) when all bars are hidden in Live mode */}
      {hideAllBars && isLive && (
        <button
          type="button"
          onClick={() => setHideAllBars(false)}
          title={t.showBarsTitle}
          aria-label={t.showBarsTitle}
          className={`fixed top-2 ${isRtl ? 'left-2' : 'right-2'} z-40 w-9 h-9 rounded-full border border-[#F5D67A]/90 bg-[#0D0D12]/85 hover:bg-[#1E180B] text-[#FDE68A] shadow-[0_4px_18px_rgba(0,0,0,0.85)] backdrop-blur-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95`}
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      )}

      {/* Korg Kronos Top Header & LCD Display — Single Horizontal Scrollable Row */}
      {!(hideAllBars && isLive) && (
      <header className="shrink-0 z-30 kronos-header w-full">
        <div
          className="w-full px-2 sm:px-3 py-1 flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Hide All Bars Toggle Arrow (▲) */}
          <button
            type="button"
            onClick={() => {
              setView('live');
              setHideAllBars(true);
            }}
            title={t.hideBarsTitle}
            aria-label={t.hideBarsTitle}
            className="flex items-center justify-center h-9 landscape:h-8 w-8 rounded border border-[#5D491F] bg-[#17130A] hover:border-[#F5D67A] text-[#FDE68A] shrink-0 whitespace-nowrap cursor-pointer transition-colors"
          >
            <ChevronUp className="w-4 h-4" />
          </button>

          {/* Kronos LCD Readout: Bank/Slot + Large Sound Name + Live VU Meter */}
          <div className="kronos-lcd rounded-md px-2 sm:px-3 py-1 flex items-center justify-between gap-2 min-w-[210px] sm:min-w-[280px] shrink-0 flex-1 max-w-[460px]">
            <button
              type="button"
              onClick={() => setView('live')}
              className={`flex items-center gap-2 min-w-0 flex-1 ${
                isRtl ? 'text-right' : 'text-left'
              } cursor-pointer`}
            >
              <img
                src={customAppIcon || './app-icon.png'}
                alt="Juzisound"
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-md border border-[#6E5620] object-cover shrink-0 bg-[#08080A]"
              />
              <span
                className="font-mono text-[11px] sm:text-xs font-extrabold text-[#FBBF24] bg-[#1E180B] border border-[#6E5620] rounded px-1.5 py-0.5 shrink-0 leading-none"
                dir="ltr"
              >
                {activeInst
                  ? isPreviewMode
                    ? t.previewTag
                    : formatKronosBankSlot(activeInst.programNumber)
                  : 'U-A ---'}
              </span>
              <span className="text-sm sm:text-base landscape:text-base font-extrabold leading-tight text-white truncate">
                {activeInst ? activeInst.name : t.appBrandEmpty}
              </span>
            </button>

            {activeInst && (
              <button
                type="button"
                onClick={() => openVoiceInspector(activeInst, 'upper')}
                title={t.viInspectorBtnTitle}
                aria-label={t.viInspectorBtnTitle}
                className="w-6 h-6 rounded flex items-center justify-center border border-[#7D6324] bg-[#1A1508] hover:border-[#FDE047] hover:bg-[#D4AF37] hover:text-[#090704] text-[#FEF08A] shrink-0 cursor-pointer transition-colors"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}

            <div className="hidden sm:block shrink-0">
              <VUMeterCanvas engine={engine} compact />
            </div>
          </div>

          {/* Right Kronos Function Buttons: Single Non-Wrapping Row (scrollable) */}
          <div className="flex flex-nowrap items-center gap-2 shrink-0">
            {/* Compact Solo (Upper) Volume Trigger */}
            <button
              type="button"
              onClick={() => openVolumeHud('upper')}
              title={t.hudSoloTitle}
              aria-label={t.soloVolShort(Math.round(masterVolume * 100))}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[10px] sm:text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all shrink-0 ${
                volumeHudChannel === 'upper'
                  ? 'border-[#FEF08A] bg-gradient-to-b from-[#F59E0B] to-[#92400E] text-[#090704] shadow-[0_0_10px_rgba(245,158,11,0.5)]'
                  : 'border-[#6E5620] bg-[#18140A] text-[#FDE68A] hover:border-[#F59E0B]'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono">{t.soloVolShort(Math.round(masterVolume * 100))}</span>
            </button>

            {/* Compact Lower Volume Trigger */}
            <button
              type="button"
              onClick={() => openVolumeHud('lower')}
              title={t.hudLowerTitle}
              aria-label={t.lowerVolShort(Math.round((settings.lowerVolume ?? 0.78) * 100))}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[10px] sm:text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all shrink-0 ${
                volumeHudChannel === 'lower'
                  ? 'border-[#CFFAFE] bg-gradient-to-b from-[#06B6D4] to-[#155E75] text-[#041319] shadow-[0_0_10px_rgba(34,211,238,0.5)]'
                  : 'border-[#1E6078] bg-[#07141B] text-[#67E8F9] hover:border-[#22D3EE]'
              }`}
            >
              <Music2 className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono">{t.lowerVolShort(Math.round((settings.lowerVolume ?? 0.78) * 100))}</span>
            </button>

            {/* Independent Scale (Tashreeq) Show/Hide Toggle */}
            <button
              type="button"
              onClick={() => {
                setView('live');
                setShowScale((prev) => !prev);
              }}
              aria-pressed={showScale}
              title={t.scaleToggleTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all ${
                showScale
                  ? 'border-[#D4AF37] bg-[#241C09] text-[#FDE68A]'
                  : 'border-[#3F404A] bg-[#121217] text-[#9CA3AF] hover:border-[#7B7D8A]'
              }`}
            >
              <Music2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{t.scaleToggle}</span>
            </button>

            {/* Independent Bottom Touch Keyboard Show/Hide Toggle */}
            <button
              type="button"
              onClick={() => {
                setView('live');
                setShowKeys((prev) => !prev);
              }}
              aria-pressed={showKeys}
              title={t.keysToggleTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                showKeys
                  ? 'border-[#D4AF37] bg-[#241C09] text-[#FDE68A]'
                  : 'border-[#3F404A] bg-[#121217] text-[#9CA3AF] hover:border-[#7B7D8A]'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{t.keysToggle}</span>
            </button>

            {/* Language Toggle AR / EN */}
            <button
              type="button"
              onClick={toggleLang}
              title={t.langBtnTitle}
              className="flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border border-[#5D491F] bg-[#17130A] hover:border-[#F5D67A] text-[#F5D67A] text-[10px] sm:text-[11px] font-mono font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              dir="ltr"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>{t.langBtnLabel}</span>
            </button>

            {/* USB MIDI Status & Quick Reconnect */}
            <button
              type="button"
              onClick={() => midiRef.current?.reconnect()}
              title={localizedMidiStatus}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[10px] sm:text-[11px] font-mono font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                midiState.connected
                  ? 'border-[#34D399]/70 bg-[#0B2219] text-[#A7F3D0]'
                  : 'border-[#3F404A] bg-[#121217] text-[#9CA3AF] hover:border-[#7B7D8A]'
              }`}
              dir="ltr"
            >
              <Usb className="w-3.5 h-3.5 shrink-0" />
              <span>
                {midiState.connected ? t.midiConnectedShort : t.midiDisconnectedShort}
              </span>
            </button>

            {/* Wireless Bluetooth MIDI (BLE-MIDI) Button */}
            <button
              type="button"
              onClick={() => setBleModalOpen(true)}
              title={t.bleMidiBtnTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2.5 rounded border text-[10px] sm:text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                bleState.connected
                  ? 'border-[#34D399] bg-[#0B2A20] text-[#A7F3D0] shadow-[0_0_10px_rgba(52,211,153,0.45)]'
                  : 'border-[#1E6078] bg-[#07161E] text-[#67E8F9] hover:border-[#22D3EE]'
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5 shrink-0" />
              <span>{t.bleMidiBtn}</span>
            </button>

            {/* Super Articulation (linked with Mod Wheel CC1) */}
            <button
              type="button"
              onClick={handleToggleSuperArt}
              aria-pressed={superArtEnabled || modWheelActive}
              title={t.superArtTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                superArtEnabled || modWheelActive
                  ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FFFBEB] text-[#090704] shadow-[0_0_14px_rgba(245,158,11,0.65)]'
                  : 'bg-gradient-to-b from-[#242016] to-[#13110C] border-[#786026] text-[#F5D67A] hover:border-[#F59E0B]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">{t.superArt}</span>
            </button>

            {/* SOLO STAGE Button (SWAM-Style Expressive Solo Stage) */}
            <button
              type="button"
              onClick={() => setView(view === 'solo-stage' ? 'live' : 'solo-stage')}
              title={t.soloStageTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2.5 rounded border text-[11px] font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                view === 'solo-stage'
                  ? 'bg-gradient-to-b from-[#0E7490] to-[#083344] border-[#67E8F9] text-[#ECFEFF] shadow-[0_0_14px_rgba(34,211,238,0.65)]'
                  : 'bg-gradient-to-b from-[#0B1D26] to-[#071117] border-[#1E6078] text-[#67E8F9] hover:border-[#22D3EE]'
              }`}
            >
              <Music2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t.soloStageBtn}</span>
            </button>

            {/* AI Live Taqsim & Style Companion Button */}
            <button
              type="button"
              onClick={() => setAiTaqsimOpen(true)}
              title={t.aiTaqsimTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2.5 rounded border text-[11px] font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                taqsimTelemetry.stage === 'intro'
                  ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FFFBEB] text-[#090704] shadow-[0_0_14px_rgba(245,158,11,0.75)]'
                  : taqsimTelemetry.stage === 'replying'
                    ? 'bg-gradient-to-b from-[#06B6D4] to-[#0E7490] border-[#A5F3FC] text-[#041319] shadow-[0_0_14px_rgba(34,211,238,0.65)]'
                    : taqsimTelemetry.stage === 'listening'
                      ? 'bg-gradient-to-b from-[#065F46] to-[#064E3B] border-[#34D399] text-[#A7F3D0] shadow-[0_0_12px_rgba(52,211,153,0.6)]'
                      : aiTaqsimOpen
                        ? 'bg-gradient-to-b from-[#0E7490] to-[#083344] border-[#67E8F9] text-[#ECFEFF] shadow-[0_0_12px_rgba(34,211,238,0.55)]'
                        : 'bg-gradient-to-b from-[#171B22] to-[#0C0F14] border-[#3B5970] text-[#7DD3FC] hover:border-[#22D3EE]'
              }`}
            >
              <AudioWaveform className="w-3.5 h-3.5 shrink-0" />
              <span>{t.aiTaqsimBtn}</span>
              {taqsimTelemetry.stage !== 'idle' && (
                <span
                  className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                    taqsimTelemetry.stage === 'intro'
                      ? 'bg-[#090704]'
                      : taqsimTelemetry.stage === 'listening'
                        ? 'bg-[#34D399]'
                        : 'bg-[#ECFEFF]'
                  }`}
                />
              )}
            </button>

            {/* FX Button */}
            <button
              type="button"
              onClick={() => setView(view === 'fx' ? 'live' : 'fx')}
              title={t.fxBtn}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded border text-[11px] font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                view === 'fx'
                  ? 'bg-gradient-to-b from-[#FBBF24] to-[#B45309] border-[#FEF08A] text-[#090704] shadow-[0_0_12px_rgba(245,158,11,0.45)]'
                  : 'bg-gradient-to-b from-[#27272E] to-[#141418] border-[#66604E] text-[#F5EFE0] hover:border-[#F59E0B]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-[#F5D67A]" />
              <span className="hidden xl:inline">{t.fxBtn}</span>
              <span className="xl:hidden">{t.fxBtnShort}</span>
            </button>

            {/* Sets / Browser */}
            <button
              type="button"
              onClick={() => setView(view === 'browser' ? 'live' : 'browser')}
              title={t.setsBtn}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                view === 'browser'
                  ? 'bg-[#D4AF37] border-[#F8E29B] text-[#09090B]'
                  : 'bg-[#121217] border-[#3F404A] text-[#D1D5DB] hover:border-[#D4AF37]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">{t.setsBtn}</span>
            </button>

            {/* Saved Library */}
            <button
              type="button"
              onClick={() => setView(view === 'library' ? 'live' : 'library')}
              title={t.libraryBtn(instruments.length)}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                view === 'library'
                  ? 'bg-[#D4AF37] border-[#F8E29B] text-[#09090B]'
                  : 'bg-[#121217] border-[#3F404A] text-[#D1D5DB] hover:border-[#D4AF37]'
              }`}
            >
              <Library className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">{t.libraryBtn(instruments.length)}</span>
            </button>

            {/* Prominent Export / Share Full Set Button */}
            <button
              type="button"
              disabled={packBusy || instruments.length === 0}
              onClick={() => void handleExportSoundPack()}
              title={t.exportSetTopTitle}
              aria-label={t.exportSetTopTitle}
              className="flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded border border-[#D4AF37] bg-gradient-to-b from-[#2E240E] to-[#171207] hover:brightness-115 disabled:opacity-40 text-[#FEF08A] text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-all shrink-0"
            >
              <Package className="w-3.5 h-3.5 shrink-0 text-[#FBBF24]" />
              <span className="hidden sm:inline">{t.exportSetTopBtn}</span>
            </button>

            {/* Prominent Check Updates Button in Scrollable Top Bar */}
            <button
              type="button"
              disabled={updateBusy}
              onClick={() => void handleCheckForUpdates(false)}
              title={t.checkUpdates}
              aria-label={t.checkUpdates}
              className="flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded border border-[#786026] bg-[#18140A] hover:border-[#F5D67A] disabled:opacity-50 text-[#FDE68A] text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 text-[#FBBF24] ${updateBusy ? 'animate-spin' : ''}`} />
              <span>{updateBusy ? t.checkingUpdates : t.checkUpdatesTopShort}</span>
            </button>

            <div className="hidden 2xl:flex shrink-0">
              <PWAInstallButton />
            </div>

            {/* Web Fullscreen Toggle Button */}
            <button
              type="button"
              onClick={() => void toggleImmersiveFullscreen()}
              title={isFullscreen ? t.fullscreenExitTitle : t.fullscreenEnterTitle}
              aria-label={isFullscreen ? t.fullscreenExitTitle : t.fullscreenEnterTitle}
              className="flex items-center justify-center h-9 landscape:h-8 w-8 rounded border border-[#3F404A] bg-[#121217] hover:border-[#D4AF37] text-[#F5D67A] cursor-pointer transition-colors shrink-0"
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </header>
      )}

      {/* Main Content Area (edge-to-edge on live stage) */}
      <main
        className={`w-full mx-auto ${
          isLive ? 'px-1.5 sm:px-2 py-1 flex-1 min-h-0 overflow-hidden' : 'max-w-[1440px] px-2 sm:px-3.5 py-1.5 sm:py-2 flex-1'
        } flex flex-col gap-1.5`}
      >
        {toast && (
          <div
            className={`shrink-0 rounded border px-3 py-1 text-xs font-semibold ${
              toast.type === 'err'
                ? 'border-[#7C3227] bg-[#1B0D0B] text-[#F4A599]'
                : 'border-[#7D6324] bg-[#17130A] text-[#F5D67A]'
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* ===== VIEW 1: KORG KRONOS SET LIST LIVE STAGE ===== */}
        {view === 'live' && (() => {
          const showTaqsimBar =
            taqsimTelemetry.sessionActive ||
            Boolean(taqsimTelemetry.error) ||
            taqsimPacks.length > 0;

          const formatSec = (s: number) => {
            const total = Math.max(0, Math.floor(s || 0));
            return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
          };

          const taqsimTopControl = showTaqsimBar ? (
            <div
              className={`h-9 landscape:h-[38px] rounded-md border px-2 flex items-center justify-between gap-2 text-[11px] font-bold transition-colors min-w-0 ${
                taqsimTelemetry.error
                  ? 'border-[#F87171] bg-[#240B0B] text-[#FCA5A5]'
                  : taqsimTelemetry.stage === 'intro'
                    ? 'border-[#FDE047] bg-[#2D1D06] text-[#FEF08A]'
                    : taqsimTelemetry.stage === 'listening'
                      ? 'border-[#34D399] bg-[#062B20] text-[#A7F3D0]'
                      : taqsimTelemetry.stage === 'replying'
                        ? 'border-[#22D3EE] bg-[#062636] text-[#ECFEFF]'
                        : 'border-[#2A3D4D] bg-[#0A1118] text-[#94A3B8]'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 border transition-all duration-75 ${
                    taqsimTelemetry.outputLevel > 0.08
                      ? 'bg-[#FDE047] border-white shadow-[0_0_8px_#FDE047]'
                      : taqsimTelemetry.listening
                        ? 'bg-[#34D399] border-[#A7F3D0] animate-pulse'
                        : 'bg-[#1F2937] border-[#4B5563]'
                  }`}
                />
                <span className="truncate text-[10px] sm:text-[11px]">
                  {taqsimTelemetry.statusText}
                </span>
                {taqsimTelemetry.totalDurationSec > 0 && (
                  <span
                    dir="ltr"
                    className="font-mono text-[9px] sm:text-[10px] text-[#94A3B8] shrink-0 hidden sm:inline"
                  >
                    {formatSec(taqsimTelemetry.cursorSec)}/{formatSec(taqsimTelemetry.totalDurationSec)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {taqsimTelemetry.sessionActive &&
                  !taqsimTelemetry.simulationActive &&
                  (taqsimTelemetry.stage === 'intro' || taqsimTelemetry.stage === 'replying') && (
                    <button
                      type="button"
                      onClick={() => taqsimSliceEngineRef.current?.switchToListening()}
                      className="h-6 px-2 rounded border border-[#34D399] bg-[#064E3B] text-[#A7F3D0] hover:bg-[#047857] text-[10px] font-extrabold cursor-pointer whitespace-nowrap"
                    >
                      {lang === 'en' ? 'Listen' : 'استماع'}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => {
                    const sliceEngine = taqsimSliceEngineRef.current;
                    if (!sliceEngine) return;
                    if (taqsimTelemetry.sessionActive) {
                      sliceEngine.stopSession();
                      return;
                    }
                    const pack =
                      taqsimPacks.find((p) => p.id === selectedTaqsimPackId) ??
                      taqsimPacks[0] ??
                      null;
                    sliceEngine.toggleSession(
                      pack?.assignedInstrumentId ?? activeInstrumentId,
                      pack
                    );
                  }}
                  className={`h-6 px-2.5 rounded border text-[10px] font-extrabold cursor-pointer whitespace-nowrap ${
                    taqsimTelemetry.sessionActive
                      ? 'border-[#F87171] bg-[#7F1D1D] text-white'
                      : 'border-[#22D3EE] bg-[#083344] text-[#A5F3FC] hover:bg-[#0E7490] hover:text-white'
                  }`}
                >
                  {taqsimTelemetry.sessionActive
                    ? t.aiTaqsimStopMawwalBtn
                    : lang === 'en'
                      ? 'Play Intro'
                      : 'تشغيل المقدمة'}
                </button>
              </div>
            </div>
          ) : undefined;

          return (
          <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
            {/* Floating fallback bar when all bars are hidden so active Taqsim stays controllable */}
            {hideAllBars && taqsimTopControl}

            {/* Bank Tabs (with integrated AI Taqsim control beside U-A..U-D) + Optional Tashreeq + 16 Vibrant Slots */}
            <QuickKeypad
              instruments={instruments}
              activeInstrumentId={activeInstrumentId}
              tashreeqCents={tashreeqCents}
              showScale={showScale}
              expandedMode={expandedMode || hideAllBars}
              hideBankBar={hideAllBars}
              onToggleTashreeq={handleToggleTashreeq}
              onResetTashreeq={handleResetTashreeq}
              onSelectInstrument={(id) => void selectSavedInstrument(id)}
              onSetSlotColor={(inst, color) => void handleSetSlotColor(inst, color)}
              onEditInstrument={(inst) => openVoiceInspector(inst, 'upper')}
              taqsimPacksByInstId={taqsimPacksByInstId}
              taqsimTelemetry={taqsimTelemetry}
              onToggleTaqsimPad={handleToggleTaqsimPad}
              topControlSlot={taqsimTopControl}
            />

            {/* Bottom Keyboard Dock (hidden when showKeys is false or all bars are hidden so 4x4 grid fills 100% height!) */}
            {showKeys && !hideAllBars && (
              <div className="kronos-panel rounded-lg shrink-0 overflow-hidden">
                <div
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 px-2 py-1 bg-gradient-to-b from-[#1E1F25] to-[#121216] border-b border-[#34343C]"
                  dir="ltr"
                >
                  <div className="flex items-center gap-1.5">
                    {/* Mono / Legato Toggle */}
                    <button
                      type="button"
                      onClick={() =>
                        updateEngineSetting('playMode', settings.playMode === 'mono' ? 'poly' : 'mono')
                      }
                      aria-pressed={settings.playMode === 'mono'}
                      className={`h-7 px-2.5 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all ${
                        settings.playMode === 'mono'
                          ? 'bg-gradient-to-b from-[#FDE047] via-[#E5A91A] to-[#9E6B09] border-[#FEF9C3] text-[#090704] shadow-[0_0_8px_rgba(245,196,67,0.45)]'
                          : 'bg-[#0E0E12] border-[#3F404A] text-[#C8CBD3] hover:border-[#D4AF37]'
                      }`}
                    >
                      {settings.playMode === 'mono' ? t.monoLegato : t.poly}
                    </button>

                    {/* Portamento Quick Toggle + Live Glide Slider */}
                    <div className="flex items-center gap-1.5 bg-[#0C0C10] border border-[#34353E] rounded px-2 h-7">
                      <button
                        type="button"
                        onClick={() => updateEngineSetting('glideMs', settings.glideMs > 0 ? 0 : 65)}
                        className={`text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                          settings.glideMs > 0 ? 'text-[#F5D67A]' : 'text-[#9CA3AF]'
                        }`}
                      >
                        {t.portamento}
                      </button>
                      <input
                        type="range"
                        aria-label={t.portamento}
                        min={0}
                        max={300}
                        step={5}
                        value={Math.min(300, settings.glideMs)}
                        onChange={(e) => updateEngineSetting('glideMs', Number(e.target.value))}
                        className="juzi-slider w-16 sm:w-24"
                      />
                      <span className="font-mono text-[10px] text-[#E5C158] w-9 text-right">
                        {settings.glideMs}ms
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Transpose (- / 0 / +) Semitones (-12..+12) */}
                    <div className="flex items-center gap-0.5 bg-[#0C0C10] border border-[#34353E] rounded px-1 h-7 shrink-0">
                      <span className="text-[10px] font-bold text-[#9CA3AF] px-1">{t.transposeShort}</span>
                      <button
                        type="button"
                        aria-label={t.transposeMinusAria}
                        disabled={(settings.transpose ?? 0) <= -12}
                        onClick={() =>
                          updateEngineSetting('transpose', Math.max(-12, (settings.transpose ?? 0) - 1))
                        }
                        className="h-5 w-5 rounded border border-[#45464F] bg-gradient-to-b from-[#2A2B32] to-[#131418] hover:border-[#D4AF37] disabled:opacity-35 text-[#F5EFE0] flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title={t.transposeResetTitle}
                        onClick={() => updateEngineSetting('transpose', 0)}
                        className={`font-mono text-[11px] font-extrabold min-w-[26px] text-center rounded px-0.5 cursor-pointer transition-colors ${
                          (settings.transpose ?? 0) !== 0
                            ? 'text-[#09090B] bg-[#F5C443]'
                            : 'text-[#F5D67A] hover:bg-[#1E1A0F]'
                        }`}
                      >
                        {(settings.transpose ?? 0) > 0
                          ? `+${settings.transpose}`
                          : settings.transpose ?? 0}
                      </button>
                      <button
                        type="button"
                        aria-label={t.transposePlusAria}
                        disabled={(settings.transpose ?? 0) >= 12}
                        onClick={() =>
                          updateEngineSetting('transpose', Math.min(12, (settings.transpose ?? 0) + 1))
                        }
                        className="h-5 w-5 rounded border border-[#45464F] bg-gradient-to-b from-[#2A2B32] to-[#131418] hover:border-[#D4AF37] disabled:opacity-35 text-[#F5EFE0] flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Octave (- / 0 / +) Full Octaves (-2..+2) */}
                    <div className="flex items-center gap-0.5 bg-[#0C0C10] border border-[#34353E] rounded px-1 h-7 shrink-0">
                      <span className="text-[10px] font-bold text-[#9CA3AF] px-1">{t.octaveShort}</span>
                      <button
                        type="button"
                        aria-label={t.octaveMinusAria}
                        disabled={settings.octaveShift <= -2}
                        onClick={() =>
                          updateEngineSetting(
                            'octaveShift',
                            Math.max(-2, settings.octaveShift - 1) as -2 | -1 | 0 | 1 | 2
                          )
                        }
                        className="h-5 w-5 rounded border border-[#45464F] bg-gradient-to-b from-[#2A2B32] to-[#131418] hover:border-[#D4AF37] disabled:opacity-35 text-[#F5EFE0] flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title={t.octaveResetTitle}
                        onClick={() => updateEngineSetting('octaveShift', 0)}
                        className={`font-mono text-[11px] font-extrabold min-w-[22px] text-center rounded px-0.5 cursor-pointer transition-colors ${
                          settings.octaveShift !== 0
                            ? 'text-[#09090B] bg-[#F5C443]'
                            : 'text-[#F5D67A] hover:bg-[#1E1A0F]'
                        }`}
                      >
                        {settings.octaveShift > 0 ? `+${settings.octaveShift}` : settings.octaveShift}
                      </button>
                      <button
                        type="button"
                        aria-label={t.octavePlusAria}
                        disabled={settings.octaveShift >= 2}
                        onClick={() =>
                          updateEngineSetting(
                            'octaveShift',
                            Math.min(2, settings.octaveShift + 1) as -2 | -1 | 0 | 1 | 2
                          )
                        }
                        className="h-5 w-5 rounded border border-[#45464F] bg-gradient-to-b from-[#2A2B32] to-[#131418] hover:border-[#D4AF37] disabled:opacity-35 text-[#F5EFE0] flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Keyboard Split (Upper / Lower) Toggle */}
                    <button
                      type="button"
                      onClick={() => {
                        const next = !settings.splitEnabled;
                        updateEngineSetting('splitEnabled', next);
                        if (!next) {
                          setPickingSplitPoint(false);
                          setShowSplitSettings(false);
                        }
                      }}
                      aria-pressed={Boolean(settings.splitEnabled)}
                      title={t.splitTitle}
                      className={`flex items-center gap-1 h-7 px-2.5 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all ${
                        settings.splitEnabled
                          ? 'bg-gradient-to-b from-[#22D3EE] via-[#0891B2] to-[#155E75] border-[#CFFAFE] text-[#041319] shadow-[0_0_8px_rgba(34,211,238,0.45)]'
                          : 'bg-[#0E0E12] border-[#3F404A] text-[#C8CBD3] hover:border-[#22D3EE]'
                      }`}
                    >
                      <Columns2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{t.splitBtn}</span>
                    </button>

                    {/* Lower Hold + Lower Lock + Stop Lower + Compact Split Settings Toggle */}
                    {(settings.splitEnabled || lowerLocked) && (
                      <>
                        <button
                          type="button"
                          onClick={() => updateEngineSetting('lowerHold', !settings.lowerHold)}
                          aria-pressed={Boolean(settings.lowerHold)}
                          title={t.lowerHoldTitle}
                          className={`flex items-center gap-1 h-7 px-2.5 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all ${
                            settings.lowerHold
                              ? 'bg-gradient-to-b from-[#FDE047] via-[#F59E0B] to-[#B45309] border-[#FEF9C3] text-[#090704] shadow-[0_0_8px_rgba(245,158,11,0.5)]'
                              : 'bg-[#071117] border-[#1E6078] text-[#A5F3FC] hover:border-[#F59E0B]'
                          }`}
                        >
                          {settings.lowerHold ? (
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{t.lowerHoldBtn}</span>
                        </button>

                        {/* Independent Lower Channel Lock (survives Upper pad changes!) */}
                        <button
                          type="button"
                          onClick={handleToggleLowerLock}
                          aria-pressed={lowerLocked}
                          title={t.lowerLockTitle}
                          className={`flex items-center gap-1 h-7 px-2.5 rounded border text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-all ${
                            lowerLocked
                              ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FFFBEB] text-[#090704] shadow-[0_0_12px_rgba(245,158,11,0.75)]'
                              : 'bg-[#17130A] border-[#6E5620] text-[#F5D67A] hover:border-[#FBBF24]'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>{t.lowerLockBtn}</span>
                        </button>

                        {/* Prominent Stop Lower button (20ms fade-out, keeps Upper untouched) */}
                        <button
                          type="button"
                          onClick={() => engine.stopLower()}
                          title={t.stopLowerTitle}
                          className={`flex items-center gap-1 h-7 px-2.5 rounded border text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-all ${
                            (telemetry.lowerPlayingCount ?? 0) > 0
                              ? 'bg-gradient-to-b from-[#FB7185] via-[#E11D48] to-[#9F1239] border-[#FFE4E6] text-white shadow-[0_0_10px_rgba(244,63,94,0.55)]'
                              : 'bg-[#1F0C10] border-[#7F1D1D] text-[#FDA4AF] hover:bg-[#3B111A] hover:border-[#FB7185]'
                          }`}
                        >
                          <Square className="w-3 h-3 shrink-0 fill-current" />
                          <span>{t.stopLowerBtn}</span>
                        </button>

                        {/* Compact Toggle for Large Split Settings Strip */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowSplitSettings((open) => {
                              if (open) setPickingSplitPoint(false);
                              return !open;
                            });
                          }}
                          aria-pressed={showSplitSettings}
                          title={t.splitSettingsTitle}
                          className={`flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all ${
                            showSplitSettings
                              ? 'bg-[#155E75] border-[#67E8F9] text-white'
                              : 'bg-[#071117] border-[#1E6078] text-[#67E8F9] hover:border-[#22D3EE]'
                          }`}
                        >
                          <Settings className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">{t.splitSettingsBtn}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Large Split Settings Strip (collapsed by default so stage stays spacious!) */}
                {settings.splitEnabled && showSplitSettings && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 bg-[#081A22] border-b border-[#164E63] text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-bold text-[#67E8F9] shrink-0">{t.lowerLabel}:</span>
                      <select
                        aria-label={t.lowerSoundLabel}
                        value={settings.lowerInstrumentId || ''}
                        onChange={(e) => void handleSelectLowerInstrument(e.target.value || null)}
                        className="bg-[#071117] border border-[#1E6078] rounded px-2 py-0.5 text-[11px] font-bold text-[#ECFEFF] max-w-[165px] focus:outline-none focus:border-[#22D3EE]"
                      >
                        <option value="">{t.lowerSoundNone}</option>
                        {instruments
                          .filter((i) => i.id !== activeInstrumentId)
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {formatKronosBankSlot(i.programNumber)} {i.name}
                            </option>
                          ))}
                      </select>
                      {settings.lowerInstrumentId && (() => {
                        const lowerInst = instruments.find((i) => i.id === settings.lowerInstrumentId);
                        return lowerInst ? (
                          <button
                            type="button"
                            onClick={() => openVoiceInspector(lowerInst, 'lower')}
                            title={t.viEditLowerBtnTitle}
                            aria-label={t.viEditLowerBtnTitle}
                            className="h-6 w-6 rounded border border-[#22D3EE]/70 bg-[#0A2933] hover:bg-[#06B6D4] hover:text-[#041319] text-[#67E8F9] flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        ) : null;
                      })()}

                      <div className="flex items-center gap-1 bg-[#071117] border border-[#1E6078] rounded px-1.5 py-0.5" dir="ltr">
                        <span className="text-[10px] text-[#67E8F9] font-bold">{t.splitPointLabel}</span>
                        <select
                          aria-label={t.splitPointLabel}
                          value={settings.splitPoint ?? 60}
                          onChange={(e) => updateEngineSetting('splitPoint', Number(e.target.value))}
                          className="bg-transparent text-[#ECFEFF] font-mono text-[11px] font-bold focus:outline-none"
                        >
                          {[36, 41, 43, 45, 48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 72].map((m) => (
                            <option key={m} value={m} className="bg-[#09090C] text-[#ECFEFF]">
                              {midiToNoteName(m)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setPickingSplitPoint((p) => !p)}
                          title={t.splitPickKeyHint}
                          className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                            pickingSplitPoint
                              ? 'bg-[#22D3EE] text-[#041319]'
                              : 'bg-[#0E3140] text-[#67E8F9] hover:bg-[#155E75]'
                          }`}
                        >
                          <Crosshair className="w-3 h-3" />
                          <span>{pickingSplitPoint ? t.splitPickKeyHint : t.splitPickKeyBtn}</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0" dir="ltr">
                      <label className="flex items-center gap-1.5 text-[10px] text-[#A5F3FC]">
                        <span className="font-bold">{t.lowerVolumeLabel}</span>
                        <input
                          type="range"
                          min={0}
                          max={1.2}
                          step={0.01}
                          value={settings.lowerVolume ?? 0.78}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            engine.setLowerVolume(v);
                            updateEngineSetting('lowerVolume', v);
                          }}
                          className="juzi-slider w-16 sm:w-20"
                        />
                        <span className="font-mono text-[#67E8F9] w-8 text-right">
                          {Math.round((settings.lowerVolume ?? 0.78) * 100)}%
                        </span>
                      </label>

                      <div className="flex items-center gap-0.5 bg-[#071117] border border-[#1E6078] rounded px-1 h-6">
                        <span className="text-[10px] text-[#67E8F9] font-bold px-0.5">{t.lowerOctaveLabel}</span>
                        <button
                          type="button"
                          disabled={(settings.lowerOctave ?? 0) <= -2}
                          onClick={() =>
                            updateEngineSetting(
                              'lowerOctave',
                              Math.max(-2, (settings.lowerOctave ?? 0) - 1) as -2 | -1 | 0 | 1 | 2
                            )
                          }
                          className="h-4 w-4 rounded bg-[#0E3140] hover:bg-[#155E75] disabled:opacity-35 text-[#ECFEFF] flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateEngineSetting('lowerOctave', 0)}
                          className="font-mono text-[10px] font-bold text-[#67E8F9] min-w-[20px] text-center cursor-pointer"
                        >
                          {(settings.lowerOctave ?? 0) > 0
                            ? `+${settings.lowerOctave}`
                            : settings.lowerOctave ?? 0}
                        </button>
                        <button
                          type="button"
                          disabled={(settings.lowerOctave ?? 0) >= 2}
                          onClick={() =>
                            updateEngineSetting(
                              'lowerOctave',
                              Math.min(2, (settings.lowerOctave ?? 0) + 1) as -2 | -1 | 0 | 1 | 2
                            )
                          }
                          className="h-4 w-4 rounded bg-[#0E3140] hover:bg-[#155E75] disabled:opacity-35 text-[#ECFEFF] flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="px-1.5 pt-1 pb-0.5 bg-[#0A0A0E] border-t border-[#32333B]">
                  <TashreeqPanel
                    compact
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
                  splitEnabled={Boolean(settings.splitEnabled)}
                  splitPoint={settings.splitPoint ?? 60}
                  pickingSplitPoint={pickingSplitPoint}
                  onNoteOn={handleNoteOn}
                  onNoteOff={handleNoteOff}
                />
              </div>
            )}
          </div>
          );
        })()}

        {/* ===== VIEW 2: INDEPENDENT FX & ENGINE CONTROL PAGE ===== */}
        {view === 'fx' && (
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-[#F5D67A] flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#F59E0B]" />
                <span>{t.fxTitle}</span>
              </h1>
              <button
                type="button"
                onClick={() => setView('live')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#5D491F] bg-[#19140A] text-[#F5D67A] hover:border-[#F59E0B] text-xs font-bold cursor-pointer"
              >
                {isRtl ? <ArrowRight className="w-3.5 h-3.5" /> : <ArrowLeft className="w-3.5 h-3.5" />}
                <span>{t.backToLive}</span>
              </button>
            </div>

            {/* OLED Telemetry + VU Meter */}
            <div className="oled-screen rounded-lg border border-[#3E3219] p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-6 flex flex-col gap-1 min-w-0">
                <div className="text-[11px] font-mono text-[#D4AF37]">
                  {activeInst
                    ? `${isPreviewMode ? t.previewTag : t.progTag(String(activeInst.programNumber).padStart(3, '0'))} · ${t.zonesUpper(activeInst.zones.length)}`
                    : t.noSampleLoaded}
                </div>
                <div className="text-xl sm:text-2xl font-extrabold text-[#FBE59E] truncate">
                  {activeInst ? activeInst.name : t.noSoundLoadedTitle}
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
              <div
                className={`md:col-span-6 border-[#211C13] ${
                  isRtl ? 'md:border-r md:pr-4' : 'md:border-l md:pl-4'
                }`}
              >
                <VUMeterCanvas engine={engine} />
              </div>
            </div>

            {/* All Engine Sliders */}
            <div className="chassis-surface rounded-lg border border-[#3E3219] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#CFC6A8] font-bold">{t.volume}</span>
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
                  <span className="text-[#CFC6A8] font-bold">{t.filterVelocity}</span>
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
                  <span className="text-[#CFC6A8] font-bold">{t.reverb}</span>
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
                  <span className="text-[#CFC6A8] font-bold">{t.chorus}</span>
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
                  <span className="text-[#CFC6A8] font-bold">{t.attack}</span>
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
                  <span className="text-[#CFC6A8] font-bold">{t.release}</span>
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
                  <span className="text-[#CFC6A8] font-bold">{t.glidePortamento}</span>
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
                    {t.monoLegato}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateEngineSetting('playMode', 'poly')}
                    className={`px-3 py-1.5 text-xs font-bold rounded cursor-pointer whitespace-nowrap ${
                      settings.playMode === 'poly' ? 'bg-[#D4AF37] text-[#09090B]' : 'text-[#A89E84]'
                    }`}
                  >
                    {t.poly}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => updateEngineSetting('warmEqEnabled', !settings.warmEqEnabled)}
                  aria-pressed={settings.warmEqEnabled}
                  className={`px-3 py-1.5 text-xs font-bold rounded-md border cursor-pointer whitespace-nowrap ${
                    settings.warmEqEnabled
                      ? 'bg-[#2C230D] border-[#D4AF37] text-[#F5D67A]'
                      : 'bg-[#09090C] border-[#342C1B] text-[#7D745F]'
                  }`}
                >
                  {settings.warmEqEnabled ? t.warmEqOn : t.warmEqOff}
                </button>

                <div className="flex items-center gap-1 rounded-md border border-[#342C1B] bg-[#09090C] p-0.5" dir="ltr">
                  <span className="text-[11px] text-[#8C8269] px-1.5 font-mono">{t.transposeShort}</span>
                  <button
                    type="button"
                    aria-label={t.transposeMinusAria}
                    disabled={(settings.transpose ?? 0) <= -12}
                    onClick={() =>
                      updateEngineSetting('transpose', Math.max(-12, (settings.transpose ?? 0) - 1))
                    }
                    className="px-2 py-1 text-xs font-bold rounded text-[#C8BE9F] hover:bg-[#1C180E] disabled:opacity-35 cursor-pointer"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    title={t.transposeResetTitle}
                    onClick={() => updateEngineSetting('transpose', 0)}
                    className={`px-2 py-1 text-xs font-mono font-bold rounded cursor-pointer ${
                      (settings.transpose ?? 0) !== 0
                        ? 'bg-[#D4AF37] text-[#09090B]'
                        : 'text-[#F3D37A]'
                    }`}
                  >
                    {(settings.transpose ?? 0) > 0
                      ? `+${settings.transpose}`
                      : settings.transpose ?? 0}
                  </button>
                  <button
                    type="button"
                    aria-label={t.transposePlusAria}
                    disabled={(settings.transpose ?? 0) >= 12}
                    onClick={() =>
                      updateEngineSetting('transpose', Math.min(12, (settings.transpose ?? 0) + 1))
                    }
                    className="px-2 py-1 text-xs font-bold rounded text-[#C8BE9F] hover:bg-[#1C180E] disabled:opacity-35 cursor-pointer"
                  >
                    +
                  </button>
                </div>

                <div className="flex items-center gap-1 rounded-md border border-[#342C1B] bg-[#09090C] p-0.5" dir="ltr">
                  <span className="text-[11px] text-[#8C8269] px-1.5 font-mono">{t.octaveShort}</span>
                  {([-2, -1, 0, 1, 2] as const).map((oct) => (
                    <button
                      key={oct}
                      type="button"
                      onClick={() => updateEngineSetting('octaveShift', oct)}
                      className={`px-2 py-1.5 text-xs font-mono font-bold rounded cursor-pointer ${
                        settings.octaveShift === oct ? 'bg-[#D4AF37] text-[#09090B]' : 'text-[#C8BE9F]'
                      }`}
                    >
                      {oct > 0 ? `+${oct}` : oct}
                    </button>
                  ))}
                </div>

                <select
                  aria-label={t.pitchBendAria}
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
                    <span>{t.saveBtn}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => engine.panic()}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md border border-[#5E2820] text-[#F09A8E] hover:bg-[#23100E] cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>{t.panicBtn}</span>
                </button>
              </div>
            </div>

            {/* Keyboard Split (Upper / Lower — Bass & Pad) */}
            <div className="chassis-surface rounded-lg border border-[#164E63] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#67E8F9]">
                  <Columns2 className="w-4 h-4 text-[#22D3EE]" />
                  <span>{t.splitTitle}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateEngineSetting('splitEnabled', !settings.splitEnabled)}
                    className={`px-3 py-1 rounded text-xs font-bold border cursor-pointer transition-colors ${
                      settings.splitEnabled
                        ? 'bg-[#22D3EE] border-[#CFFAFE] text-[#041319]'
                        : 'bg-[#0C0C10] border-[#3F404A] text-[#9CA3AF]'
                    }`}
                  >
                    {settings.splitEnabled ? t.splitOn : t.splitOff}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateEngineSetting('lowerHold', !settings.lowerHold)}
                    aria-pressed={Boolean(settings.lowerHold)}
                    title={t.lowerHoldTitle}
                    className={`flex items-center gap-1 px-3 py-1 rounded text-xs font-bold border cursor-pointer transition-colors ${
                      settings.lowerHold
                        ? 'bg-gradient-to-b from-[#FDE047] via-[#F59E0B] to-[#B45309] border-[#FEF9C3] text-[#090704]'
                        : 'bg-[#071117] border-[#1E6078] text-[#A5F3FC] hover:border-[#F59E0B]'
                    }`}
                  >
                    {settings.lowerHold ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    <span>{t.lowerHoldBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleLowerLock}
                    aria-pressed={lowerLocked}
                    title={t.lowerLockTitle}
                    className={`flex items-center gap-1 px-3 py-1 rounded text-xs font-extrabold border cursor-pointer transition-colors ${
                      lowerLocked
                        ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FFFBEB] text-[#090704] shadow-[0_0_10px_rgba(245,158,11,0.65)]'
                        : 'bg-[#17130A] border-[#6E5620] text-[#F5D67A] hover:border-[#FBBF24]'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{t.lowerLockBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => engine.stopLower()}
                    title={t.stopLowerTitle}
                    className={`flex items-center gap-1 px-3 py-1 rounded text-xs font-extrabold border cursor-pointer transition-colors ${
                      (telemetry.lowerPlayingCount ?? 0) > 0
                        ? 'bg-gradient-to-b from-[#FB7185] via-[#E11D48] to-[#9F1239] border-[#FFE4E6] text-white'
                        : 'bg-[#1F0C10] border-[#7F1D1D] text-[#FDA4AF] hover:bg-[#3B111A]'
                    }`}
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>{t.stopLowerBtn}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <label className="md:col-span-5 flex flex-col gap-1 text-xs">
                  <span className="text-[#A5F3FC] font-bold">{t.lowerSoundLabel}</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={t.lowerSoundLabel}
                      value={settings.lowerInstrumentId || ''}
                      onChange={(e) => void handleSelectLowerInstrument(e.target.value || null)}
                      className="flex-1 min-w-0 bg-[#071117] border border-[#1E6078] rounded-md px-3 py-2 text-xs sm:text-sm font-bold text-[#ECFEFF] focus:outline-none focus:border-[#22D3EE]"
                    >
                      <option value="">{t.lowerSoundNone}</option>
                      {instruments
                        .filter((i) => i.id !== activeInstrumentId)
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {formatKronosBankSlot(i.programNumber)} — {i.name}
                          </option>
                        ))}
                    </select>
                    {settings.lowerInstrumentId && (() => {
                      const lowerInst = instruments.find((i) => i.id === settings.lowerInstrumentId);
                      return lowerInst ? (
                        <button
                          type="button"
                          onClick={() => openVoiceInspector(lowerInst, 'lower')}
                          title={t.viEditLowerBtnTitle}
                          aria-label={t.viEditLowerBtnTitle}
                          className="h-9 w-9 rounded-md border border-[#22D3EE]/80 bg-[#0A2933] hover:bg-[#06B6D4] hover:text-[#041319] text-[#67E8F9] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      ) : null;
                    })()}
                  </div>
                </label>

                <label className="md:col-span-2 flex flex-col gap-1 text-xs">
                  <span className="text-[#A5F3FC] font-bold">{t.splitPointLabel}</span>
                  <select
                    aria-label={t.splitPointLabel}
                    value={settings.splitPoint ?? 60}
                    onChange={(e) => updateEngineSetting('splitPoint', Number(e.target.value))}
                    className="bg-[#071117] border border-[#1E6078] rounded-md px-2.5 py-2 text-xs font-mono font-bold text-[#ECFEFF] focus:outline-none focus:border-[#22D3EE]"
                    dir="ltr"
                  >
                    {[36, 41, 43, 45, 48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 72].map((m) => (
                      <option key={m} value={m}>
                        {midiToNoteName(m)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="md:col-span-3 flex flex-col gap-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#A5F3FC] font-bold">{t.lowerVolumeLabel}</span>
                    <span className="font-mono text-[#67E8F9]">
                      {Math.round((settings.lowerVolume ?? 0.78) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.2}
                    step={0.01}
                    value={settings.lowerVolume ?? 0.78}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      engine.setLowerVolume(v);
                      updateEngineSetting('lowerVolume', v);
                    }}
                    className="juzi-slider w-full"
                  />
                </label>

                <div className="md:col-span-2 flex flex-col gap-1 text-xs">
                  <span className="text-[#A5F3FC] font-bold">{t.lowerOctaveLabel}</span>
                  <div className="flex items-center justify-between gap-1 rounded-md border border-[#1E6078] bg-[#071117] p-0.5" dir="ltr">
                    {([-2, -1, 0, 1, 2] as const).map((oct) => (
                      <button
                        key={oct}
                        type="button"
                        onClick={() => updateEngineSetting('lowerOctave', oct)}
                        className={`flex-1 py-1 text-[11px] font-mono font-bold rounded cursor-pointer ${
                          (settings.lowerOctave ?? 0) === oct
                            ? 'bg-[#22D3EE] text-[#041319]'
                            : 'text-[#A5F3FC]'
                        }`}
                      >
                        {oct > 0 ? `+${oct}` : oct}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Dual Layer (Second Stacked Sound) */}
            <div className="chassis-surface rounded-lg border border-[#3E3219] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#F5D67A]">
                  <Layers className="w-4 h-4 text-[#F59E0B]" />
                  <span>{t.dualLayerTitle}</span>
                </div>
                <span className="font-mono text-xs text-[#9E947A]">
                  {settings.layerInstrumentId ? t.dualLayerOn : t.dualLayerOff}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <label className="md:col-span-7 flex flex-col gap-1 text-xs">
                  <span className="text-[#CFC6A8] font-bold">{t.secondarySound}</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={t.secondarySound}
                      value={settings.layerInstrumentId || ''}
                      onChange={(e) => void handleSelectLayerInstrument(e.target.value || null)}
                      className="flex-1 min-w-0 bg-[#09090C] border border-[#382F1C] rounded-md px-3 py-2 text-xs sm:text-sm font-bold text-[#F5E6B8] focus:outline-none focus:border-[#D4AF37]"
                    >
                      <option value="">{t.secondarySoundNone}</option>
                      {instruments
                        .filter((i) => i.id !== activeInstrumentId)
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {formatKronosBankSlot(i.programNumber)} — {i.name}
                          </option>
                        ))}
                    </select>
                    {settings.layerInstrumentId && (() => {
                      const layerInst = instruments.find((i) => i.id === settings.layerInstrumentId);
                      return layerInst ? (
                        <button
                          type="button"
                          onClick={() => openVoiceInspector(layerInst, 'layer')}
                          title={t.viEditLayerBtnTitle}
                          aria-label={t.viEditLayerBtnTitle}
                          className="h-9 w-9 rounded-md border border-[#F59E0B]/80 bg-[#2A1907] hover:bg-[#F59E0B] hover:text-[#090704] text-[#FDBA74] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      ) : null;
                    })()}
                  </div>
                </label>

                <label className="md:col-span-5 flex flex-col gap-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#CFC6A8] font-bold">{t.layerVolume}</span>
                    <span className="font-mono text-[#F5D67A]">
                      {Math.round((settings.layerVolume ?? 0.65) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.2}
                    step={0.01}
                    value={settings.layerVolume ?? 0.65}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      engine.setLayerVolume(v);
                      updateEngineSetting('layerVolume', v);
                    }}
                    className="juzi-slider w-full"
                  />
                </label>
              </div>
            </div>

            {/* Ultra-Low Latency Mode (Silent Keep-Alive Oscillator) */}
            <div className="chassis-surface rounded-lg border border-[#2B2417] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs min-w-0">
                <Zap className={`w-4 h-4 shrink-0 ${lowLatencyMode ? 'text-[#FBBF24]' : 'text-[#6A6250]'}`} />
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="font-bold text-[#F2EFE7]">{t.lowLatencyTitle}</div>
                  <div className="text-[11px] text-[#9E947A] leading-snug max-w-md">{t.lowLatencyDesc}</div>
                </div>
              </div>
              <button
                type="button"
                aria-pressed={lowLatencyMode}
                onClick={() => setLowLatencyMode((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md border text-xs font-extrabold cursor-pointer transition-all whitespace-nowrap shrink-0 ${
                  lowLatencyMode
                    ? 'border-[#FEF08A] bg-gradient-to-b from-[#F59E0B] to-[#92400E] text-[#090704] shadow-[0_0_12px_rgba(245,158,11,0.45)]'
                    : 'border-[#3F404A] bg-[#121217] text-[#9CA3AF] hover:border-[#D4AF37]'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{lowLatencyMode ? t.lowLatencyOn : t.lowLatencyOff}</span>
              </button>
            </div>

            {/* MIDI Input Connection Card */}
            <div className="chassis-surface rounded-lg border border-[#2B2417] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Usb className={`w-4 h-4 ${midiState.connected ? 'text-[#F59E0B]' : 'text-[#6A6250]'}`} />
                <div>
                  <div className="font-bold text-[#F2EFE7]">{localizedMidiStatus}</div>
                  {midiState.error && <div className="text-[11px] text-[#F4A599]">{t.midiError}</div>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {midiState.inputs.length > 0 && (
                  <select
                    value={midiState.selectedInputId}
                    onChange={(e) => midiRef.current?.setSelectedInput(e.target.value)}
                    className="bg-[#09090C] border border-[#342C1B] rounded-md px-2 py-1 text-xs text-[#F3D37A]"
                  >
                    <option value="all">{t.allDevices(midiState.inputs.length)}</option>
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
                  <span>{t.reconnectMidi}</span>
                </button>
              </div>
            </div>

            {/* App Version & Real GitHub version.json Update Checker (Preserves IndexedDB permanently) */}
            <div className="chassis-surface rounded-lg border border-[#2B2417] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5 text-xs">
                <span className="font-bold text-[#F2EFE7]">
                  {t.appVersionLabel}{' '}
                  <span className="font-mono text-[#F5D67A]" dir="ltr">
                    v{effectiveVersion}
                  </span>
                </span>
                <span className="text-[11px] text-[#9E947A]">
                  {t.indexedDbSafeNote}
                </span>
              </div>
              <button
                type="button"
                disabled={updateBusy}
                onClick={() => void handleCheckForUpdates(false)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[#6E5620] bg-[#17130A] hover:border-[#F5D67A] disabled:opacity-50 text-[#F8E29B] text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${updateBusy ? 'animate-spin' : ''}`} />
                <span>{updateBusy ? t.checkingUpdates : t.checkUpdates}</span>
              </button>
            </div>

            {/* App Icon Customization & 1024x1024 Export Card */}
            <div className="chassis-surface rounded-lg border border-[#2B2417] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={customAppIcon || './app-icon.png'}
                  alt={t.appIconTitle}
                  className="w-14 h-14 rounded-xl border border-[#6E5620] object-cover shrink-0 bg-[#08080A] shadow-lg"
                />
                <div className="flex flex-col gap-0.5 text-xs min-w-0">
                  <span className="font-bold text-[#F2EFE7]">{t.appIconTitle}</span>
                  <span className="text-[11px] text-[#9E947A] leading-snug max-w-md">
                    {t.appIconDesc}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  ref={appIconInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    handleAppIconFileChange(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => appIconInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#6E5620] bg-[#17130A] hover:border-[#F5D67A] text-[#F8E29B] text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>{t.changeAppIconBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAppIcon}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-gradient-to-b from-[#DFBD56] to-[#A6811E] text-[#09090B] border border-[#F8E29B] text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t.downloadAppIconBtn}</span>
                </button>
                {customAppIcon && (
                  <button
                    type="button"
                    onClick={handleResetAppIcon}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#3F3624] bg-[#101014] hover:border-[#9E947A] text-[#D8CFAF] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t.resetAppIconBtn}</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ===== VIEW 1B: SWAM-STYLE EXPRESSIVE SOLO STAGE ===== */}
        {view === 'solo-stage' && (
          <SoloStagePanel
            soloEngine={soloEngine}
            getAudioContext={() => engine.getAudioContext()}
            tashreeqCents={tashreeqCents}
            onCloseToLive={() => setView('live')}
            onNotify={showToast}
          />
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
            onAuditionInstrumentFile={handleAuditionInstrumentFile}
            onLoadLiveInstrumentFile={handleLoadLiveInstrumentFile}
            onSaveInstrumentFile={handleSaveInstrumentFile}
            onAuditionNki={handleAuditionNki}
            onLoadLiveNki={handleLoadLiveNki}
            onSaveNki={handleSaveNki}
            onAuditionSamples={handleAuditionSamples}
            onLoadLiveSamples={handleLoadLiveSamples}
            onSaveSamples={handleSaveSamples}
            busyMessage={busyMessage}
            pendingFiles={pendingBrowserImport}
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
            onExportPack={handleExportSoundPack}
            onImportPack={handleImportSoundPack}
            onImportFilesToBrowser={handleImportFilesToBrowser}
            onEditInstrument={(inst) => openVoiceInspector(inst, 'upper')}
            packBusy={packBusy}
          />
        )}
      </main>

      {/* Sleek Black & Gold Rename Sound Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setRenameTarget(null)}
        >
          <form
            className="w-full max-w-sm rounded-xl border border-[#D4AF37] bg-gradient-to-b from-[#171510] to-[#09090B] p-5 text-[#F2EFE7] shadow-[0_16px_48px_rgba(0,0,0,0.92)] flex flex-col gap-3.5"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveRename();
            }}
            role="dialog"
            aria-modal="true"
            aria-label={t.renameSoundTitle}
          >
            <div className="flex items-center justify-between border-b border-[#342C1B] pb-2.5">
              <div className="flex items-center gap-2 text-[#F5D67A]">
                <Pencil className="w-4 h-4 text-[#F59E0B]" />
                <h2 className="text-base font-extrabold">{t.renameSoundTitle}</h2>
              </div>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                aria-label={t.closeBtn}
                className="p-1 text-[#9E947A] hover:text-[#F5D67A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-bold text-[#CFC6A8]">{t.renameSoundLabel}</span>
              <input
                type="text"
                autoFocus
                value={renameDraft}
                onChange={(e) => {
                  setRenameDraft(e.target.value);
                  if (renameError) setRenameError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setRenameTarget(null);
                }}
                placeholder={t.renameSoundPlaceholder}
                className="w-full rounded-lg border border-[#5D491F] bg-[#09090C] px-3 py-2.5 text-sm font-bold text-white placeholder-[#6E6652] focus:outline-none focus:border-[#FBBF24]"
              />
              {renameError && <span className="text-[11px] text-[#F4A599]">{renameError}</span>}
            </label>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 h-10 px-4 rounded-lg bg-gradient-to-b from-[#FEF08A] via-[#E5A91A] to-[#9E6B09] border border-[#FFFBEB] text-[#090704] text-sm font-extrabold hover:brightness-110 transition-all cursor-pointer"
              >
                {t.saveBtn}
              </button>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="h-10 px-4 rounded-lg border border-[#3F404A] bg-[#121217] hover:border-[#D4AF37] text-[#E5E7EB] text-xs font-bold cursor-pointer"
              >
                {t.cancelBtn}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sleek Black & Gold In-App Live OTA Update Modal (Zero external redirects!) */}
      {updateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={handleDismissUpdateModal}
        >
          <div
            className="w-full max-w-md rounded-xl border border-[#D4AF37] bg-gradient-to-b from-[#171510] to-[#09090B] p-5 text-[#F2EFE7] shadow-[0_16px_48px_rgba(0,0,0,0.92)] flex flex-col gap-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t.updateAvailableTitle}
          >
            <div className="flex items-center justify-between border-b border-[#342C1B] pb-3">
              <div className="flex items-center gap-2 text-[#F5D67A]">
                <RefreshCw className={`w-5 h-5 text-[#F59E0B] ${otaSyncing ? 'animate-spin' : ''}`} />
                <h2 className="text-base font-extrabold">{t.updateAvailableTitle}</h2>
              </div>
              <button
                type="button"
                disabled={otaSyncing}
                onClick={handleDismissUpdateModal}
                aria-label={t.closeBtn}
                className="p-1 text-[#9E947A] hover:text-[#F5D67A] disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-md border border-[#2B2417] bg-[#0B0B0F] p-2.5">
                <div className="text-[#9E947A] mb-0.5">{t.updateCurrentLabel}</div>
                <div className="font-mono font-bold text-[#CFC6A8]" dir="ltr">
                  v{effectiveVersion}
                </div>
              </div>
              <div className="rounded-md border border-[#7D6324] bg-[#1A1508] p-2.5">
                <div className="text-[#F5D67A] mb-0.5">{t.updateLatestLabel}</div>
                <div className="font-mono font-extrabold text-[#FEF08A]" dir="ltr">
                  v{updateModal.version.replace(/^v/i, '')}
                </div>
              </div>
            </div>

            <div className="rounded-md border border-[#2B2417] bg-[#0B0B0F] p-3 text-xs">
              <div className="font-bold text-[#D4AF37] mb-1">{t.updateNotesLabel}</div>
              <p className="text-[#E8E2CF] leading-relaxed">
                {lang === 'en'
                  ? updateModal.notesEn || updateModal.releaseNotes || updateModal.notes || ''
                  : updateModal.releaseNotes || updateModal.notes || updateModal.notesEn || ''}
              </p>
            </div>

            {(otaSyncing || otaDone || otaProgress) && (
              <div className="rounded-md border border-[#5D491F] bg-[#0C0B08] p-3 flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#F5D67A]">
                    {otaDone
                      ? isNativeAndroidApp()
                        ? t.apkDownloadReadyLabel
                        : t.otaUpdateComplete
                      : isNativeAndroidApp()
                        ? t.otaUpdatingLabel(otaProgress?.percent ?? 0)
                        : t.webClearingCacheLabel}
                  </span>
                  <span className="font-mono text-[#FEF08A]" dir="ltr">
                    {otaProgress?.percent ?? 0}%
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-[#1C180F] border border-[#3E3219] overflow-hidden">
                  <div
                    style={{ width: `${Math.max(0, Math.min(100, otaProgress?.percent ?? 0))}%` }}
                    className="h-full bg-gradient-to-r from-[#B45309] via-[#F59E0B] to-[#FEF08A] transition-all duration-200"
                  />
                </div>
                <div className="text-[10px] text-[#9E947A]">{t.indexedDbSafeNote}</div>
              </div>
            )}

            {otaError && (
              <div className="rounded-md border border-[#7C3227] bg-[#1B0D0B] px-3 py-2 text-xs text-[#F4A599]">
                {otaError}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={otaSyncing || otaDone}
                onClick={() => void handleStartInAppUpdate()}
                className="flex-1 flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-gradient-to-b from-[#FEF08A] via-[#E5A91A] to-[#9E6B09] border border-[#FFFBEB] text-[#090704] text-sm font-extrabold hover:brightness-110 disabled:opacity-60 transition-all cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${otaSyncing ? 'animate-spin' : ''}`} />
                <span>{otaError ? t.otaRetryBtn : t.downloadUpdateNow}</span>
              </button>
              <button
                type="button"
                disabled={otaSyncing}
                onClick={handleDismissUpdateModal}
                className="h-10 px-4 rounded-lg border border-[#3F404A] bg-[#121217] hover:border-[#D4AF37] disabled:opacity-40 text-[#E5E7EB] text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {t.updateDismissBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      <BleMidiModal
        open={bleModalOpen}
        bleState={bleState}
        midiConnected={midiState.connected}
        midiDeviceNames={midiState.inputs.map((i) => i.name).join(', ')}
        onScanAndConnect={() => void bleMidiRef.current?.scanAndConnect()}
        onOpenIosPicker={() => bleMidiRef.current?.openIosSystemPicker()}
        onDisconnect={() => bleMidiRef.current?.disconnect()}
        onClose={() => setBleModalOpen(false)}
      />

      <VolumeHudOverlay
        channel={volumeHudChannel}
        upperVolume={masterVolume}
        lowerVolume={settings.lowerVolume ?? 0.78}
        interactionTick={volumeHudTick}
        onChangeUpper={handleChangeUpperVolume}
        onChangeLower={handleChangeLowerVolume}
        onClose={() => setVolumeHudChannel(null)}
      />

      <VoiceInspectorModal
        open={Boolean(inspectorTarget)}
        instrument={inspectorTarget?.instrument ?? null}
        role={inspectorTarget?.role ?? 'upper'}
        slotDsp={
          inspectorTarget
            ? slotDspMap[makeSlotDspKey(inspectorTarget.role, inspectorTarget.instrument.id)] ??
              getDefaultSlotDsp(inspectorTarget.role)
            : getDefaultSlotDsp('upper')
        }
        masterFx={masterFx}
        availableRoles={{
          upper: activeInst ?? undefined,
          layer: settings.layerInstrumentId
            ? instruments.find((i) => i.id === settings.layerInstrumentId)
            : undefined,
          lower: settings.lowerInstrumentId
            ? instruments.find((i) => i.id === settings.lowerInstrumentId)
            : undefined,
        }}
        onSwitchRole={(r, inst) => setInspectorTarget({ role: r, instrument: inst })}
        onChangeSlotDsp={handleChangeInspectorSlotDsp}
        onChangeMasterFx={handleChangeMasterFx}
        onResetTrack={handleResetInspectorTrack}
        onResetAllTracks={handleResetAllTracks}
        onRenameInstrument={(inst, newName) => void handleInlineRenameInstrument(inst, newName)}
        onClose={() => setInspectorTarget(null)}
      />

      {taqsimSliceEngineRef.current && (
        <AiTaqsimModal
          open={aiTaqsimOpen}
          onClose={() => setAiTaqsimOpen(false)}
          engine={taqsimSliceEngineRef.current}
          telemetry={taqsimTelemetry}
          packs={taqsimPacks}
          selectedPackId={selectedTaqsimPackId}
          onSelectPackId={setSelectedTaqsimPackId}
          onPacksChange={setTaqsimPacks}
          instruments={instruments}
          activeInstrumentId={activeInstrumentId}
          onToast={(msg) => showToast(msg)}
        />
      )}

      <OfflineBadge />
    </div>
  );
}
