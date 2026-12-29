/**
 * Real Bluetooth MIDI (BLE-MIDI) Engine
 * - Android & iOS (Capacitor native app): @capacitor-community/bluetooth-le (BleClient)
 * - Optional iOS CoreAudioKit picker: CABTMIDICentralViewController
 * - Desktop Chrome / Edge / browsers: Web Bluetooth API (BLE-MIDI Service UUID)
 *
 * BLE-MIDI GATT Spec:
 * - Service UUID:        03b80e5a-ede8-4b33-a751-6ce34ec4c700
 * - Characteristic UUID: 7772e5db-3868-4112-a1a9-f2669d106bf3
 */
import { Capacitor } from '@capacitor/core';
import { BleClient, ConnectionPriority } from '@capacitor-community/bluetooth-le';

export const BLE_MIDI_SERVICE_UUID = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_MIDI_CHARACTERISTIC_UUID = '7772e5db-3868-4112-a1a9-f2669d106bf3';

export interface BleMidiState {
  supported: boolean;
  isNativeBle: boolean;
  isIosNative: boolean;
  scanning: boolean;
  connected: boolean;
  deviceName: string | null;
  lastMessage: string;
  error: string | null;
}

interface BluetoothCharacteristicLike extends EventTarget {
  value?: DataView;
  startNotifications: () => Promise<BluetoothCharacteristicLike>;
  stopNotifications?: () => Promise<BluetoothCharacteristicLike>;
}

interface BluetoothServiceLike {
  getCharacteristic: (uuid: string) => Promise<BluetoothCharacteristicLike>;
}

interface BluetoothGattServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothGattServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BluetoothServiceLike>;
}

interface BluetoothDeviceLike extends EventTarget {
  id: string;
  name?: string;
  gatt?: BluetoothGattServerLike;
}

interface NavigatorWithBluetooth extends Navigator {
  bluetooth?: {
    requestDevice: (options: {
      filters: { services: string[] }[];
      optionalServices?: string[];
    }) => Promise<BluetoothDeviceLike>;
  };
}

interface WindowWithIosMidi extends Window {
  webkit?: {
    messageHandlers?: {
      juzisoundMidi?: {
        postMessage: (payload: { action: string }) => void;
      };
    };
  };
}

export function isNativeCapacitorBleAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isIosNativeBleMidiAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithIosMidi;
  return Boolean(w.webkit?.messageHandlers?.juzisoundMidi);
}

export function isWebBluetoothSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return typeof (navigator as NavigatorWithBluetooth).bluetooth?.requestDevice === 'function';
}

export function openIosNativeBleMidiPicker(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithIosMidi;
  try {
    if (w.webkit?.messageHandlers?.juzisoundMidi) {
      w.webkit.messageHandlers.juzisoundMidi.postMessage({ action: 'bleMidi' });
      return true;
    }
  } catch {
    // ignore if handler not present
  }
  return false;
}

/**
 * Decodes a BLE-MIDI packet (RFC / Apple BLE-MIDI spec) into standard 1..3-byte MIDI messages.
 * Byte 0: header (0x80..0xBF, bit 7 = 1)
 * Each message may be preceded by a timestamp byte (bit 7 = 1).
 * Handles running status, SysEx skipping, and real-time bytes (>= 0xF8).
 */
export function parseBleMidiPacket(
  bytes: Uint8Array,
  onMessage: (msg: number[]) => void,
  state: { runningStatus: number }
): void {
  const len = bytes.length;
  if (len < 2) return;

  // Byte 0 is BLE-MIDI header byte (ignore timestamp high bits)
  let i = 1;
  let inSysex = false;

  while (i < len) {
    const b = bytes[i];

    // System real-time bytes can occur anywhere
    if (b >= 0xf8) {
      i += 1;
      continue;
    }

    if (inSysex) {
      if (b === 0xf7) {
        inSysex = false;
      }
      i += 1;
      continue;
    }

    // Timestamp byte (MSB = 1) followed by either status byte (MSB = 1) or running-status data byte (MSB = 0)
    if ((b & 0x80) !== 0) {
      // Look ahead: if next byte also has MSB = 1, current byte is timestamp and next is status
      if (i + 1 < len && (bytes[i + 1] & 0x80) !== 0) {
        i += 1;
        const status = bytes[i];
        if (status >= 0xf8) {
          i += 1;
          continue;
        }
        if (status === 0xf0) {
          inSysex = true;
          i += 1;
          continue;
        }
        if (status === 0xf7) {
          i += 1;
          continue;
        }
        state.runningStatus = status < 0xf0 ? status : 0;
        i += 1;
      } else {
        // Current byte is timestamp before a running-status data byte (or stray trailing timestamp)
        i += 1;
        if (i >= len) break;
      }
    }

    const status = state.runningStatus;
    if (status === 0) {
      i += 1;
      continue;
    }

    const cmd = status & 0xf0;
    if (cmd === 0x80 || cmd === 0x90 || cmd === 0xa0 || cmd === 0xb0 || cmd === 0xe0) {
      if (i + 1 >= len) break;
      const d1 = bytes[i];
      const d2 = bytes[i + 1];
      if ((d1 & 0x80) !== 0 || (d2 & 0x80) !== 0) {
        // Misaligned / embedded timestamp; continue cleanly
        continue;
      }
      onMessage([status, d1, d2]);
      i += 2;
    } else if (cmd === 0xc0 || cmd === 0xd0) {
      if (i >= len) break;
      const d1 = bytes[i];
      if ((d1 & 0x80) !== 0) {
        continue;
      }
      onMessage([status, d1, 0]);
      i += 1;
    } else {
      i += 1;
    }
  }
}

export class BleMidiManager {
  private device: BluetoothDeviceLike | null = null;
  private characteristic: BluetoothCharacteristicLike | null = null;
  private nativeDeviceId: string | null = null;
  private bleInitialized = false;
  private parserState = { runningStatus: 0 };
  private onRawMessage: (bytes: number[], deviceName: string) => void;
  private onStateChange: (state: BleMidiState) => void;
  private boundCharListener: ((ev: Event) => void) | null = null;
  private boundDisconnectListener: (() => void) | null = null;

  private state: BleMidiState = {
    supported: isNativeCapacitorBleAvailable() || isWebBluetoothSupported() || isIosNativeBleMidiAvailable(),
    isNativeBle: isNativeCapacitorBleAvailable(),
    isIosNative: isIosNativeBleMidiAvailable(),
    scanning: false,
    connected: false,
    deviceName: null,
    lastMessage: '',
    error: null,
  };

  constructor(
    onRawMessage: (bytes: number[], deviceName: string) => void,
    onStateChange: (state: BleMidiState) => void
  ) {
    this.onRawMessage = onRawMessage;
    this.onStateChange = onStateChange;
  }

  public getState(): BleMidiState {
    const isNative = isNativeCapacitorBleAvailable();
    const isIos = isIosNativeBleMidiAvailable();
    return {
      ...this.state,
      supported: isNative || isWebBluetoothSupported() || isIos,
      isNativeBle: isNative,
      isIosNative: isIos,
    };
  }

  private emit(): void {
    this.onStateChange(this.getState());
  }

  public openIosSystemPicker(): void {
    if (isIosNativeBleMidiAvailable() && openIosNativeBleMidiPicker()) {
      this.state.error = null;
      this.state.lastMessage = 'CABTMIDICentralViewController';
      this.emit();
    }
  }

  public async scanAndConnect(): Promise<void> {
    this.state.error = null;

    // 1. Native Android / iOS Capacitor App: use @capacitor-community/bluetooth-le (BleClient)
    if (isNativeCapacitorBleAvailable()) {
      this.state.scanning = true;
      this.emit();

      try {
        if (!this.bleInitialized) {
          await BleClient.initialize({ androidNeverForLocation: true });
          this.bleInitialized = true;
        }

        if (Capacitor.getPlatform() === 'android') {
          try {
            const enabled = await BleClient.isEnabled();
            if (!enabled) {
              await BleClient.requestEnable();
            }
          } catch {
            // Continue — device picker will surface Bluetooth state if still off
          }
        }

        const device = await BleClient.requestDevice({
          services: [BLE_MIDI_SERVICE_UUID],
          optionalServices: [BLE_MIDI_SERVICE_UUID],
        });

        await this.disconnectAsync();
        this.nativeDeviceId = device.deviceId;
        const devName = device.name || 'Bluetooth MIDI';

        await BleClient.connect(device.deviceId, () => {
          this.nativeDeviceId = null;
          this.parserState.runningStatus = 0;
          this.state.connected = false;
          this.state.deviceName = null;
          this.state.lastMessage = '';
          this.state.scanning = false;
          this.emit();
        });

        // Request lowest possible BLE connection interval on Android for real-time MIDI feel
        if (Capacitor.getPlatform() === 'android') {
          await BleClient.requestConnectionPriority(
            device.deviceId,
            ConnectionPriority.CONNECTION_PRIORITY_HIGH
          ).catch(() => {});
        }

        this.parserState.runningStatus = 0;

        await BleClient.startNotifications(
          device.deviceId,
          BLE_MIDI_SERVICE_UUID,
          BLE_MIDI_CHARACTERISTIC_UUID,
          (dv: DataView) => {
            if (!dv || dv.byteLength < 2) return;
            const packet = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
            parseBleMidiPacket(
              packet,
              (msg) => {
                this.state.lastMessage = msg.map((v) => v.toString(16).padStart(2, '0')).join(' ');
                this.onRawMessage(msg, devName);
              },
              this.parserState
            );
          }
        );

        this.state.connected = true;
        this.state.deviceName = devName;
        this.state.scanning = false;
        this.state.error = null;
        this.emit();
      } catch (err) {
        this.state.scanning = false;
        const domErr = err as { name?: string; message?: string };
        const msg = String(domErr?.message || '');
        if (
          domErr?.name === 'NotFoundError' ||
          /cancelled|canceled|no device|dismissed|user abort/i.test(msg)
        ) {
          this.state.error = null;
        } else {
          this.state.error = msg || 'BLE_CONNECT_FAILED';
        }
        this.emit();
      }
      return;
    }

    // 2. Fallback: iOS WKWebView without Capacitor BleClient bridge -> native CoreAudioKit picker
    if (isIosNativeBleMidiAvailable()) {
      const opened = openIosNativeBleMidiPicker();
      if (opened) {
        this.state.lastMessage = 'CABTMIDICentralViewController';
        this.emit();
        return;
      }
    }

    // 3. Web Browser (Chrome / Edge / Desktop): Web Bluetooth API
    const nav = navigator as NavigatorWithBluetooth;
    if (!nav.bluetooth || typeof nav.bluetooth.requestDevice !== 'function') {
      this.state.error = 'WEB_BT_UNSUPPORTED';
      this.emit();
      return;
    }

    this.state.scanning = true;
    this.emit();

    try {
      const device = await nav.bluetooth.requestDevice({
        filters: [{ services: [BLE_MIDI_SERVICE_UUID] }],
        optionalServices: [BLE_MIDI_SERVICE_UUID],
      });

      this.disconnect();
      this.device = device;
      const devName = device.name || 'Bluetooth MIDI';

      this.boundDisconnectListener = () => {
        this.state.connected = false;
        this.state.deviceName = null;
        this.state.lastMessage = '';
        this.characteristic = null;
        this.parserState.runningStatus = 0;
        this.emit();
      };
      device.addEventListener('gattserverdisconnected', this.boundDisconnectListener);

      if (!device.gatt) {
        throw new Error('GATT_UNAVAILABLE');
      }

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
      const characteristic = await service.getCharacteristic(BLE_MIDI_CHARACTERISTIC_UUID);

      this.characteristic = characteristic;
      this.parserState.runningStatus = 0;

      this.boundCharListener = (ev: Event) => {
        const target = ev.target as BluetoothCharacteristicLike | null;
        const dv = target?.value;
        if (!dv || dv.byteLength < 2) return;
        const packet = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
        parseBleMidiPacket(
          packet,
          (msg) => {
            this.state.lastMessage = msg.map((v) => v.toString(16).padStart(2, '0')).join(' ');
            this.onRawMessage(msg, devName);
          },
          this.parserState
        );
      };

      characteristic.addEventListener('characteristicvaluechanged', this.boundCharListener);
      await characteristic.startNotifications();

      this.state.connected = true;
      this.state.deviceName = devName;
      this.state.scanning = false;
      this.state.error = null;
      this.emit();
    } catch (err) {
      this.state.scanning = false;
      const domErr = err as { name?: string; message?: string };
      // User cancelling the Bluetooth picker is not an error
      if (domErr?.name === 'NotFoundError' || /cancelled|canceled/i.test(domErr?.message || '')) {
        this.state.error = null;
      } else {
        this.state.error = domErr?.message || 'BLE_CONNECT_FAILED';
      }
      this.emit();
    }
  }

  private async disconnectAsync(): Promise<void> {
    if (this.nativeDeviceId) {
      const devId = this.nativeDeviceId;
      this.nativeDeviceId = null;
      try {
        await BleClient.stopNotifications(
          devId,
          BLE_MIDI_SERVICE_UUID,
          BLE_MIDI_CHARACTERISTIC_UUID
        );
      } catch {
        // ignore cleanup errors
      }
      try {
        await BleClient.disconnect(devId);
      } catch {
        // ignore cleanup errors
      }
    }
    this.cleanupWebBluetooth();
  }

  private cleanupWebBluetooth(): void {
    try {
      if (this.characteristic && this.boundCharListener) {
        this.characteristic.removeEventListener('characteristicvaluechanged', this.boundCharListener);
        void this.characteristic.stopNotifications?.();
      }
    } catch {
      // ignore cleanup errors
    }
    try {
      if (this.device && this.boundDisconnectListener) {
        this.device.removeEventListener('gattserverdisconnected', this.boundDisconnectListener);
      }
      if (this.device?.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    } catch {
      // ignore cleanup errors
    }
    this.characteristic = null;
    this.device = null;
    this.boundCharListener = null;
    this.boundDisconnectListener = null;
  }

  public disconnect(): void {
    if (this.nativeDeviceId) {
      const devId = this.nativeDeviceId;
      this.nativeDeviceId = null;
      void BleClient.stopNotifications(
        devId,
        BLE_MIDI_SERVICE_UUID,
        BLE_MIDI_CHARACTERISTIC_UUID
      )
        .catch(() => {})
        .finally(() => {
          void BleClient.disconnect(devId).catch(() => {});
        });
    }
    this.cleanupWebBluetooth();
    this.parserState.runningStatus = 0;
    this.state.connected = false;
    this.state.deviceName = null;
    this.state.scanning = false;
    this.emit();
  }

  public dispose(): void {
    this.disconnect();
  }
}
