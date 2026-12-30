import type { MidiState } from '../types/sampler';
import { midiToNoteName } from './maqamat';

export interface MidiHandlers {
  onNoteOn: (note: number, velocity: number) => void;
  onNoteOff: (note: number) => void;
  onPitchBend: (normalized: number) => void;
  onModulation: (normalized: number) => void;
  onVolume: (normalized: number) => void;
  onSustain: (down: boolean) => void;
  onProgramChange: (programNumber1Based: number) => void;
  onAllNotesOff: () => void;
  onStateChange: (state: MidiState) => void;
}

export class MidiManager {
  private access: MIDIAccess | null = null;
  private handlers: MidiHandlers;
  private selectedInputId = 'all';
  private state: MidiState = {
    supported: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
    connected: false,
    inputs: [],
    selectedInputId: 'all',
    lastMessage: 'بانتظار توصيل كلافيي USB-MIDI',
    lastNote: null,
    lastVelocity: 0,
    pitchBend: 0,
    modulation: 0,
    sustain: false,
    error: null,
  };

  private nativeMidiHandler: ((ev: Event) => void) | null = null;
  private nativeDevicesHandler: ((ev: Event) => void) | null = null;
  private reconnectHandler: (() => void) | null = null;
  private inSysex = false;

  constructor(handlers: MidiHandlers) {
    this.handlers = handlers;
  }

  public getState(): MidiState {
    return { ...this.state };
  }

  public async connect(): Promise<void> {
    this.attachNativeMidiBridge();
    this.attachAutoReconnectListeners();
    this.pingIosNativeBridge('start');

    if (!this.state.supported) {
      // On iOS WKWebView / Capacitor where navigator.requestMIDIAccess is absent,
      // stay ready for the native CoreMIDI bridge events without throwing errors.
      const hasNative = this.hasNativeBridge();
      this.state = {
        ...this.state,
        supported: hasNative,
        lastMessage: hasNative
          ? 'جسر iOS CoreMIDI جاهز (Auto-Reconnect)'
          : 'بانتظار توصيل كلافيي USB-MIDI',
        error: hasNative
          ? null
          : 'المتصفح الحالي لا يدعم Web MIDI API. استخدم Chrome/Edge أو نسخة APK/IPA الأصلية مع كابل USB-MIDI.',
      };
      this.emit();
      return;
    }

    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.access = access;
      access.onstatechange = () => this.refreshPorts();
      this.state.error = null;
      this.refreshPorts();
    } catch (err) {
      this.state = {
        ...this.state,
        connected: false,
        error: err instanceof Error ? err.message : 'تم رفض إذن الوصول إلى جهاز MIDI.',
      };
      this.emit();
    }
  }

  public reconnect(): void {
    this.pingIosNativeBridge('reconnect');
    if (this.access) {
      this.refreshPorts();
    } else if (typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function') {
      void this.connect();
    }
  }

  private pingIosNativeBridge(action: 'start' | 'reconnect' | 'status'): void {
    if (typeof window === 'undefined') return;
    const wk = (
      window as unknown as {
        webkit?: {
          messageHandlers?: {
            juzisoundMidi?: { postMessage: (payload: { action: string }) => void };
          };
        };
      }
    ).webkit;
    try {
      wk?.messageHandlers?.juzisoundMidi?.postMessage({ action });
    } catch {
      // ignore if handler not registered on desktop web
    }
  }

  private hasNativeBridge(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      JuzisoundNativeMidi?: { isAvailable?: boolean };
      Capacitor?: { isNativePlatform?: () => boolean };
      webkit?: { messageHandlers?: { juzisoundMidi?: unknown } };
    };
    return !!(
      w.JuzisoundNativeMidi?.isAvailable ||
      w.webkit?.messageHandlers?.juzisoundMidi ||
      w.Capacitor?.isNativePlatform?.()
    );
  }

  private attachAutoReconnectListeners(): void {
    if (typeof window === 'undefined' || this.reconnectHandler) return;
    this.reconnectHandler = () => {
      if (document.visibilityState === 'visible') {
        this.reconnect();
      }
    };
    window.addEventListener('focus', this.reconnectHandler);
    document.addEventListener('visibilitychange', this.reconnectHandler);
  }

  private attachNativeMidiBridge(): void {
    if (typeof window === 'undefined' || this.nativeMidiHandler) return;

    this.nativeMidiHandler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ bytes?: number[] }>).detail;
      if (!detail?.bytes || detail.bytes.length === 0) return;
      this.handleRawBytes(detail.bytes);
    };

    this.nativeDevicesHandler = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ devices?: { id: string; name: string; manufacturer?: string }[] }>
      ).detail;
      if (!Array.isArray(detail?.devices)) return;
      const mapped = detail.devices.map((d) => ({
        id: d.id,
        name: d.name || 'USB MIDI Keyboard',
        manufacturer: d.manufacturer || '',
      }));
      this.state.supported = true;
      this.state.error = null;
      this.state.inputs = mapped;
      this.state.connected = mapped.length > 0;
      this.state.lastMessage =
        mapped.length > 0 ? `متصل بالآيفون: ${mapped[0].name}` : 'لم يتم اكتشاف جهاز MIDI متصل';
      this.emit();
    };

    window.addEventListener('juzisound:midi', this.nativeMidiHandler);
    window.addEventListener('juzisound:midi-devices', this.nativeDevicesHandler);

    // Expose direct push helpers for native iOS AppDelegate (CoreMIDI) & Android Kotlin evaluateJavascript calls
    const w = window as unknown as {
      __juzisoundPushMidi?: (status: number, d1: number, d2: number) => void;
      onNativeMIDIReceived?: (bytes: number[], deviceName?: string) => void;
    };
    w.__juzisoundPushMidi = (status: number, d1: number, d2: number) => {
      this.handleRawBytes([status, d1, d2]);
    };
    w.onNativeMIDIReceived = (bytes: number[], deviceName?: string) => {
      if (!Array.isArray(bytes) || bytes.length === 0) return;
      const name = deviceName && deviceName.trim() ? deviceName.trim() : 'USB MIDI Keyboard';
      const wasDisconnected = !this.state.connected;
      this.state.supported = true;
      this.state.error = null;
      this.state.connected = true;
      if (!this.state.inputs.some((i) => i.name === name)) {
        this.state.inputs = [{ id: `ios-coremidi-${this.state.inputs.length}`, name, manufacturer: 'CoreMIDI' }, ...this.state.inputs];
      }
      if (wasDisconnected) {
        this.state.lastMessage = `متصل بالآيفون: ${name}`;
        this.emit();
      }
      this.handleRawBytes(bytes);
    };
  }

  public setSelectedInput(id: string): void {
    this.selectedInputId = id;
    this.state.selectedInputId = id;
    this.bindInputs();
    this.emit();
  }

  private refreshPorts(): void {
    if (!this.access) return;
    const inputs: { id: string; name: string; manufacturer: string }[] = [];
    this.access.inputs.forEach((input) => {
      inputs.push({
        id: input.id,
        name: input.name || 'USB MIDI Keyboard',
        manufacturer: input.manufacturer || '',
      });
    });

    this.state.inputs = inputs;
    this.state.connected = inputs.length > 0;
    if (inputs.length === 0) {
      this.state.lastMessage = 'لم يتم اكتشاف جهاز MIDI متصل';
    } else if (this.state.lastMessage.startsWith('بانتظار') || this.state.lastMessage.startsWith('لم يتم')) {
      this.state.lastMessage = `متصل: ${inputs[0].name}`;
    }
    this.bindInputs();
    this.emit();
  }

  private bindInputs(): void {
    if (!this.access) return;
    this.access.inputs.forEach((input) => {
      const active = this.selectedInputId === 'all' || input.id === this.selectedInputId;
      input.onmidimessage = active ? (ev) => this.handleMessage(ev) : null;
    });
  }

  private handleMessage(event: MIDIMessageEvent): void {
    const data = event.data;
    if (!data || data.length === 0) return;
    this.handleRawBytes(data);
  }

  public handleRawBytes(data: ArrayLike<number>): void {
    if (!data || data.length === 0) return;
    const first = data[0] & 0xff;

    // Explicitly ignore all incoming external SysEx messages (0xF0 ... 0xF7),
    // including Universal Real-Time/Non-Real-Time Scale Tuning (0x7F/0x7E ... 0x08)
    // and Korg/Yamaha scale SysEx so internal Tashreeq tuning stays authoritative.
    if (first === 0xf0) {
      this.inSysex = true;
      for (let i = 1; i < data.length; i++) {
        if ((data[i] & 0xff) === 0xf7) {
          this.inSysex = false;
          break;
        }
      }
      return;
    }
    if (this.inSysex) {
      for (let i = 0; i < data.length; i++) {
        if ((data[i] & 0xff) === 0xf7) {
          this.inSysex = false;
          break;
        }
      }
      return;
    }
    if (first >= 0xf1) {
      // Ignore system common / SysEx end / realtime tuning bytes
      return;
    }

    const status = first & 0xf0;
    const d1 = data[1] ?? 0;
    const d2 = data[2] ?? 0;

    if (!this.state.connected) {
      this.state.connected = true;
      this.state.error = null;
    }

    if (status === 0x90 && d2 > 0) {
      // Note On
      this.state.lastNote = d1;
      this.state.lastVelocity = d2;
      this.state.lastMessage = `Note On ${midiToNoteName(d1)} · Vel ${d2}`;
      this.handlers.onNoteOn(d1, d2);
      this.emit();
    } else if (status === 0x80 || (status === 0x90 && d2 === 0)) {
      // Note Off
      this.state.lastMessage = `Note Off ${midiToNoteName(d1)}`;
      this.handlers.onNoteOff(d1);
      this.emit();
    } else if (status === 0xe0) {
      // 14-bit Pitch Bend (-8192 .. +8191)
      const val14 = (d2 << 7) | d1;
      const norm = (val14 - 8192) / 8192;
      this.state.pitchBend = norm;
      this.state.lastMessage = `Pitch Bend ${Math.round(norm * 100)}%`;
      this.handlers.onPitchBend(norm);
      this.emit();
    } else if (status === 0xb0) {
      // Control Change
      if (d1 === 1) {
        const mod = d2 / 127;
        this.state.modulation = mod;
        this.state.lastMessage = `Modulation ${d2}`;
        this.handlers.onModulation(mod);
        this.emit();
      } else if (d1 === 7) {
        this.handlers.onVolume(d2 / 127);
        this.state.lastMessage = `CC7 Volume ${d2}`;
        this.emit();
      } else if (d1 === 64) {
        const down = d2 >= 64;
        this.state.sustain = down;
        this.state.lastMessage = down ? 'Sustain ON' : 'Sustain OFF';
        this.handlers.onSustain(down);
        this.emit();
      } else if (d1 === 123 || d1 === 120) {
        this.handlers.onAllNotesOff();
        this.state.lastMessage = 'All Notes Off';
        this.emit();
      }
    } else if (status === 0xc0) {
      // Program Change (switch saved IndexedDB live sounds immediately)
      this.state.lastMessage = `Program Change #${d1 + 1}`;
      this.handlers.onProgramChange(d1 + 1);
      this.emit();
    }
  }

  private emit(): void {
    this.handlers.onStateChange({ ...this.state });
  }

  public dispose(): void {
    if (this.access) {
      this.access.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
      this.access.onstatechange = null;
    }
    if (typeof window !== 'undefined') {
      if (this.nativeMidiHandler) {
        window.removeEventListener('juzisound:midi', this.nativeMidiHandler);
        this.nativeMidiHandler = null;
      }
      if (this.nativeDevicesHandler) {
        window.removeEventListener('juzisound:midi-devices', this.nativeDevicesHandler);
        this.nativeDevicesHandler = null;
      }
      if (this.reconnectHandler) {
        window.removeEventListener('focus', this.reconnectHandler);
        document.removeEventListener('visibilitychange', this.reconnectHandler);
        this.reconnectHandler = null;
      }
      const w = window as unknown as {
        __juzisoundPushMidi?: unknown;
        onNativeMIDIReceived?: unknown;
      };
      delete w.__juzisoundPushMidi;
      delete w.onNativeMIDIReceived;
    }
  }
}
