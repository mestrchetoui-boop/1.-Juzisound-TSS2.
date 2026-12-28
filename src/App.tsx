import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Library,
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
  SlidersHorizontal,
  Sparkles,
  Square,
  Usb,
  X,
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
  exportSoundPackBlob,
  getNextProgramNumber,
  getStorageUsage,
  importSoundPackFromFile,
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
import { OfflineBadge, PWAInstallButton } from './components/PWAInstallButton';
import { formatKronosBankSlot, QuickKeypad } from './components/QuickKeypad';
import { SetBrowserPanel } from './components/SetBrowserPanel';
import { VUMeterCanvas } from './components/VUMeterCanvas';
import { useI18n } from './i18n/translations';

type WorkspaceView = 'live' | 'fx' | 'browser' | 'library';

const APP_VERSION = '1.0.0';
const UPDATE_VERSION_URL =
  'https://raw.githubusercontent.com/mestrchetoui-boop/1.-Juzisound-TSS2./main/public/version.json';

const PREF_SHOW_SCALE_KEY = 'juzisound_show_scale';
const PREF_SHOW_KEYS_KEY = 'juzisound_show_keys';
const PREF_APP_ICON_KEY = 'juzisound_app_icon';

interface RemoteVersionInfo {
  version: string;
  notes?: string;
  notesEn?: string;
  downloadUrl: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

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

  const midiRef = useRef<MidiManager | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  const [view, setView] = useState<WorkspaceView>('live');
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
  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const [superArtEnabled, setSuperArtEnabled] = useState(false);
  const [modWheelActive, setModWheelActive] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateModal, setUpdateModal] = useState<RemoteVersionInfo | null>(null);
  const [renameTarget, setRenameTarget] = useState<SavedInstrument | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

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
        const restoredLayerId = loaded.instrument.settings?.layerInstrumentId ?? null;
        const restoredLayerVol = loaded.instrument.settings?.layerVolume ?? 0.65;
        setSettings({
          ...DEFAULT_INSTRUMENT_SETTINGS,
          ...loaded.instrument.settings,
          volume: restoredVol,
          chorusMix: loaded.instrument.settings?.chorusMix ?? DEFAULT_INSTRUMENT_SETTINGS.chorusMix,
          filterBrightness:
            loaded.instrument.settings?.filterBrightness ?? DEFAULT_INSTRUMENT_SETTINGS.filterBrightness,
          warmEqEnabled:
            loaded.instrument.settings?.warmEqEnabled ?? DEFAULT_INSTRUMENT_SETTINGS.warmEqEnabled,
          layerInstrumentId: restoredLayerId,
          layerVolume: restoredLayerVol,
        });
        if (restoredLayerId && restoredLayerId !== id) {
          try {
            const layerLoaded = await loadInstrumentForPlayback(restoredLayerId, ctx);
            engine.setLayerInstrument(layerLoaded);
            engine.setLayerVolume(restoredLayerVol);
          } catch {
            engine.setLayerInstrument(null);
          }
        } else {
          engine.setLayerInstrument(null);
        }
        if (switchToLive) setView('live');
      } catch (err) {
        showToast(err instanceof Error ? err.message : tRef.current.toastLoadFailed, 'err');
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

  const handleCheckForUpdates = useCallback(async (silent = false) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (!silent) showToast(t.updateOfflineMsg, 'err');
      return;
    }
    if (!silent) setUpdateBusy(true);
    try {
      let data: RemoteVersionInfo | null = null;
      // 1. Fetch real GitHub raw version.json manifest
      try {
        const res = await fetch(UPDATE_VERSION_URL, { cache: 'no-store' });
        if (res.ok) {
          data = (await res.json()) as RemoteVersionInfo;
        }
      } catch {
        // Fallback handled only on manual check below
      }
      // 2. Fallback to same-origin ./version.json only when manually triggered
      if (!data && !silent) {
        try {
          const localRes = await fetch('./version.json', { cache: 'no-store' });
          if (localRes.ok) {
            data = (await localRes.json()) as RemoteVersionInfo;
          }
        } catch {
          // ignore
        }
      }

      if (!data || !data.version) {
        if (!silent) showToast(t.updateCheckErr, 'err');
        return;
      }

      if (compareSemver(data.version, APP_VERSION) > 0) {
        setUpdateModal({
          version: data.version,
          notes: data.notes,
          notesEn: data.notesEn,
          downloadUrl: data.downloadUrl || 'https://github.com/mestrchetoui-boop/1.-Juzisound-TSS2./releases/latest',
        });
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
  }, [showToast, t]);

  // Automatic silent OTA check when the app opens with internet access
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void handleCheckForUpdates(true);
    }, 1500);
    return () => window.clearTimeout(timer);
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
    engine.setLayerInstrument(null);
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
    await saveInstrumentWithSamples(
      {
        ...instrument,
        settings: { ...instrument.settings, volume: instrument.settings.volume ?? masterVolume },
      },
      parsedSamples
    );
    await refreshLibrary();
    await selectSavedInstrument(instrument.id, false);
    showToast(t.toastSavedPermanent(instrument.name, String(instrument.programNumber).padStart(3, '0')));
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
    if (settings.layerInstrumentId === id) {
      engine.setLayerInstrument(null);
      updateEngineSetting('layerInstrumentId', null);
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
      showToast(t.toastEndianSwapped);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.toastEndianFailed, 'err');
    }
  };

  const activeInst = loadedInstrument?.instrument || null;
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
      {/* Korg Kronos Top Header & LCD Display */}
      <header className="shrink-0 z-30 kronos-header w-full">
        <div className="w-full px-2 sm:px-3 py-1 flex items-center justify-between gap-1.5 sm:gap-2">
          {/* Kronos LCD Readout: Bank/Slot + Large Sound Name + Live VU Meter */}
          <div className="kronos-lcd rounded-md px-2 sm:px-3 py-1 flex items-center justify-between gap-2 min-w-0 flex-1 max-w-[540px]">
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
                onClick={() => openRenameModal(activeInst)}
                title={t.renameSoundBtn}
                aria-label={t.renameSoundBtn}
                className="w-6 h-6 rounded flex items-center justify-center border border-[#5D491F] bg-[#1A1508] hover:border-[#F5D67A] text-[#F5D67A] shrink-0 cursor-pointer transition-colors"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}

            <div className="hidden sm:block shrink-0">
              <VUMeterCanvas engine={engine} compact />
            </div>
          </div>

          {/* Right Kronos Function Buttons: Scale Toggle + Keys Toggle + Lang + MIDI + Articulation + FX + Sets + Library */}
          <div className="flex items-center gap-1 shrink-0 overflow-x-auto no-scrollbar">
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
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-all ${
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
              className="flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border border-[#5D491F] bg-[#17130A] hover:border-[#F5D67A] text-[#F5D67A] text-[10px] sm:text-[11px] font-mono font-extrabold whitespace-nowrap cursor-pointer transition-colors"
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
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[10px] sm:text-[11px] font-mono font-bold whitespace-nowrap cursor-pointer transition-colors ${
                midiState.connected
                  ? 'border-[#34D399]/70 bg-[#0B2219] text-[#A7F3D0]'
                  : 'border-[#3F404A] bg-[#121217] text-[#9CA3AF] hover:border-[#7B7D8A]'
              }`}
              dir="ltr"
            >
              <Usb className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">
                {midiState.connected ? t.midiConnectedShort : t.midiDisconnectedShort}
              </span>
            </button>

            {/* Super Articulation (linked with Mod Wheel CC1) */}
            <button
              type="button"
              onClick={handleToggleSuperArt}
              aria-pressed={superArtEnabled || modWheelActive}
              title={t.superArtTitle}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-all ${
                superArtEnabled || modWheelActive
                  ? 'bg-gradient-to-b from-[#FEF08A] via-[#F59E0B] to-[#B45309] border-[#FFFBEB] text-[#090704] shadow-[0_0_14px_rgba(245,158,11,0.65)]'
                  : 'bg-gradient-to-b from-[#242016] to-[#13110C] border-[#786026] text-[#F5D67A] hover:border-[#F59E0B]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">{t.superArt}</span>
            </button>

            {/* FX Button */}
            <button
              type="button"
              onClick={() => setView(view === 'fx' ? 'live' : 'fx')}
              title={t.fxBtn}
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 sm:px-2.5 rounded border text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-all ${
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
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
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
              className={`flex items-center gap-1 h-9 landscape:h-8 px-2 rounded border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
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

            <div className="hidden 2xl:flex">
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
        {view === 'live' && (
          <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
            {/* Bank Tabs + Optional Tashreeq + 16 Vibrant Color-Coded 3D Slots */}
            <QuickKeypad
              instruments={instruments}
              activeInstrumentId={activeInstrumentId}
              tashreeqCents={tashreeqCents}
              showScale={showScale}
              expandedMode={expandedMode}
              onToggleTashreeq={handleToggleTashreeq}
              onResetTashreeq={handleResetTashreeq}
              onSelectInstrument={(id) => void selectSavedInstrument(id)}
              onSetSlotColor={(inst, color) => void handleSetSlotColor(inst, color)}
              onRenameInstrument={openRenameModal}
            />

            {/* Bottom Keyboard Dock (hidden when showKeys is false so 4x4 grid expands to 85%+ height!) */}
            {showKeys && (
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

                  {/* Octave - / + Control */}
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10px] font-bold text-[#9CA3AF] mr-0.5">{t.octaveShort}</span>
                    <button
                      type="button"
                      aria-label={t.octaveMinusAria}
                      disabled={settings.octaveShift <= -1}
                      onClick={() =>
                        updateEngineSetting(
                          'octaveShift',
                          Math.max(-1, settings.octaveShift - 1) as -1 | 0 | 1
                        )
                      }
                      className="h-7 w-7 rounded border border-[#45464F] bg-gradient-to-b from-[#2A2B32] to-[#131418] hover:border-[#D4AF37] disabled:opacity-35 text-[#F5EFE0] flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono text-xs font-extrabold text-[#F5D67A] w-6 text-center">
                      {settings.octaveShift > 0 ? `+${settings.octaveShift}` : settings.octaveShift}
                    </span>
                    <button
                      type="button"
                      aria-label={t.octavePlusAria}
                      disabled={settings.octaveShift >= 1}
                      onClick={() =>
                        updateEngineSetting(
                          'octaveShift',
                          Math.min(1, settings.octaveShift + 1) as -1 | 0 | 1
                        )
                      }
                      className="h-7 w-7 rounded border border-[#45464F] bg-gradient-to-b from-[#2A2B32] to-[#131418] hover:border-[#D4AF37] disabled:opacity-35 text-[#F5EFE0] flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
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
            )}
          </div>
        )}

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
                  <span className="text-[11px] text-[#8C8269] px-1.5 font-mono">{t.octaveShort}</span>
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
                  <select
                    aria-label={t.secondarySound}
                    value={settings.layerInstrumentId || ''}
                    onChange={(e) => void handleSelectLayerInstrument(e.target.value || null)}
                    className="bg-[#09090C] border border-[#382F1C] rounded-md px-3 py-2 text-xs sm:text-sm font-bold text-[#F5E6B8] focus:outline-none focus:border-[#D4AF37]"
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
                    v{APP_VERSION}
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
            onExportPack={handleExportSoundPack}
            onImportPack={handleImportSoundPack}
            onRenameInstrument={openRenameModal}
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

      {/* Sleek Black & Gold Update Available Modal */}
      {updateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setUpdateModal(null)}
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
                <Download className="w-5 h-5 text-[#F59E0B]" />
                <h2 className="text-base font-extrabold">{t.updateAvailableTitle}</h2>
              </div>
              <button
                type="button"
                onClick={() => setUpdateModal(null)}
                aria-label={t.closeBtn}
                className="p-1 text-[#9E947A] hover:text-[#F5D67A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-md border border-[#2B2417] bg-[#0B0B0F] p-2.5">
                <div className="text-[#9E947A] mb-0.5">{t.updateCurrentLabel}</div>
                <div className="font-mono font-bold text-[#CFC6A8]" dir="ltr">
                  v{APP_VERSION}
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
                  ? updateModal.notesEn || updateModal.notes || ''
                  : updateModal.notes || updateModal.notesEn || ''}
              </p>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <a
                href={updateModal.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-gradient-to-b from-[#FEF08A] via-[#E5A91A] to-[#9E6B09] border border-[#FFFBEB] text-[#090704] text-sm font-extrabold hover:brightness-110 transition-all"
              >
                <Download className="w-4 h-4" />
                <span>{t.downloadUpdateNow}</span>
              </a>
              <button
                type="button"
                onClick={() => setUpdateModal(null)}
                className="h-10 px-4 rounded-lg border border-[#3F404A] bg-[#121217] hover:border-[#D4AF37] text-[#E5E7EB] text-xs font-bold cursor-pointer"
              >
                {t.closeBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      <OfflineBadge />
    </div>
  );
}
