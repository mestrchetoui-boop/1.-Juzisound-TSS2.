import React from 'react';
import { Bluetooth, BluetoothConnected, BluetoothOff, Loader2, Radio, X } from 'lucide-react';
import type { BleMidiState } from '../engine/bleMidi';
import { useI18n } from '../i18n/translations';

interface BleMidiModalProps {
  open: boolean;
  bleState: BleMidiState;
  midiConnected: boolean;
  midiDeviceNames: string;
  onScanAndConnect: () => void;
  onOpenIosPicker?: () => void;
  onDisconnect: () => void;
  onClose: () => void;
}

export const BleMidiModal: React.FC<BleMidiModalProps> = ({
  open,
  bleState,
  midiConnected,
  midiDeviceNames,
  onScanAndConnect,
  onOpenIosPicker,
  onDisconnect,
  onClose,
}) => {
  const { t } = useI18n();

  if (!open) return null;

  const isNative = bleState.isNativeBle || bleState.isIosNative;
  const errorText =
    bleState.error === 'WEB_BT_UNSUPPORTED'
      ? isNative
        ? null
        : t.bleMidiUnsupported
      : bleState.error === 'GATT_UNAVAILABLE'
        ? t.bleMidiConnectErr
        : bleState.error
          ? `${t.bleMidiConnectErr} (${bleState.error})`
          : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[#22D3EE]/70 bg-gradient-to-b from-[#0E1821] to-[#080B0E] p-5 text-[#F2EFE7] shadow-[0_16px_48px_rgba(0,0,0,0.92)] flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t.bleMidiTitle}
      >
        <div className="flex items-center justify-between border-b border-[#1E3B4A] pb-3">
          <div className="flex items-center gap-2 text-[#67E8F9]">
            {bleState.connected ? (
              <BluetoothConnected className="w-5 h-5 text-[#34D399]" />
            ) : (
              <Bluetooth className="w-5 h-5 text-[#22D3EE]" />
            )}
            <h2 className="text-base font-extrabold">{t.bleMidiTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.closeBtn}
            className="p-1 text-[#9CA3AF] hover:text-[#67E8F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#CBD5E1] leading-relaxed">{t.bleMidiDesc}</p>

        {/* Live Status Box */}
        <div className="rounded-lg border border-[#1E3B4A] bg-[#071015] p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Radio
              className={`w-4 h-4 shrink-0 ${
                bleState.connected || (bleState.isIosNative && midiConnected)
                  ? 'text-[#34D399]'
                  : bleState.scanning
                    ? 'text-[#22D3EE] animate-pulse'
                    : 'text-[#64748B]'
              }`}
            />
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-bold text-[#F1F5F9] truncate">
                {bleState.connected && bleState.deviceName
                  ? t.bleMidiConnectedTo(bleState.deviceName)
                  : bleState.isIosNative && midiConnected
                    ? t.bleMidiConnectedTo(midiDeviceNames || 'CoreMIDI')
                    : bleState.scanning
                      ? t.bleMidiScanning
                      : t.bleMidiNotConnected}
              </span>
              <span className="text-[10px] font-mono text-[#67E8F9]/80" dir="ltr">
                {bleState.isNativeBle
                  ? 'Native BLE-MIDI · 03B80E5A-EDE8-4B33-A751-6CE34EC4C700'
                  : bleState.isIosNative
                    ? 'iOS CoreBluetooth MIDI (CABTMIDICentral)'
                    : 'BLE-MIDI · 03B80E5A-EDE8-4B33-A751-6CE34EC4C700'}
              </span>
            </div>
          </div>
        </div>

        {errorText && (
          <div className="rounded-md border border-[#7C3227] bg-[#1B0D0B] px-3 py-2 text-xs text-[#F4A599]">
            {errorText}
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            disabled={bleState.scanning}
            onClick={onScanAndConnect}
            className="flex-1 flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-gradient-to-b from-[#67E8F9] via-[#06B6D4] to-[#155E75] border border-[#CFFAFE] text-[#041319] text-sm font-extrabold hover:brightness-110 disabled:opacity-60 transition-all cursor-pointer"
          >
            {bleState.scanning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Bluetooth className="w-4 h-4" />
            )}
            <span>
              {bleState.scanning
                ? t.bleMidiScanning
                : bleState.isIosNative && !bleState.isNativeBle
                  ? t.bleMidiOpenIosBtn
                  : t.bleMidiScanBtn}
            </span>
          </button>

          {bleState.connected && (
            <button
              type="button"
              onClick={onDisconnect}
              className="flex items-center gap-1.5 h-10 px-3 rounded-lg border border-[#7F1D1D] bg-[#220C10] hover:bg-[#3A1118] text-[#FDA4AF] text-xs font-bold cursor-pointer"
            >
              <BluetoothOff className="w-3.5 h-3.5" />
              <span>{t.bleMidiDisconnectBtn}</span>
            </button>
          )}
        </div>

        {bleState.isIosNative && bleState.isNativeBle && onOpenIosPicker && (
          <button
            type="button"
            onClick={onOpenIosPicker}
            className="w-full h-9 rounded-lg border border-[#1E6078] bg-[#07161E] hover:border-[#67E8F9] text-[#67E8F9] text-xs font-bold cursor-pointer"
          >
            {t.bleMidiOpenIosBtn}
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full h-9 rounded-lg border border-[#334155] bg-[#0F172A] hover:border-[#67E8F9] text-[#CBD5E1] text-xs font-bold cursor-pointer"
        >
          {t.closeBtn}
        </button>
      </div>
    </div>
  );
};
