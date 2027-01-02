import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  FileAudio,
  FolderOpen,
  HardDrive,
  Pencil,
  Play,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { JuzisoundAudioEngine } from '../engine/audioEngine';
import { formatBytes, midiToNoteName } from '../engine/maqamat';
import { useI18n } from '../i18n/translations';
import type { LoadedInstrument, SavedInstrument, ZoneMetadata } from '../types/sampler';

interface LibraryInspectorPanelProps {
  instruments: SavedInstrument[];
  activeInstrumentId: string | null;
  loadedInstrument: LoadedInstrument | null;
  storageUsage: { usage: number; quota: number } | null;
  engine: JuzisoundAudioEngine;
  onSelectInstrument: (id: string, switchToLive?: boolean) => void;
  onDeleteInstrument: (id: string) => Promise<void>;
  onUpdateInstrument: (updated: SavedInstrument) => Promise<void>;
  onSwapZoneEndianness: (instrument: SavedInstrument, zone: ZoneMetadata) => Promise<void>;
  onExportPack: () => Promise<void>;
  onImportPack: (file: File) => Promise<void>;
  onImportFilesToBrowser: (files: File[]) => void;
  onEditInstrument: (inst: SavedInstrument) => void;
  packBusy?: boolean;
}

const SOURCE_LABELS: Record<SavedInstrument['sourceType'], string> = {
  'korg-pcg': 'Korg PCG',
  'korg-kmp': 'Korg KMP',
  'korg-ksf': 'Korg KSF',
  'korg-pcm': 'Korg PCM',
  'kontakt-nki': 'Kontakt NKI',
  'instrument-file': '.Instrument',
  wav: 'WAV',
  sf2: 'SF2',
};

export const LibraryInspectorPanel: React.FC<LibraryInspectorPanelProps> = ({
  instruments,
  activeInstrumentId,
  loadedInstrument,
  storageUsage,
  engine,
  onSelectInstrument,
  onDeleteInstrument,
  onUpdateInstrument,
  onSwapZoneEndianness,
  onExportPack,
  onImportPack,
  onImportFilesToBrowser,
  onEditInstrument,
  packBusy = false,
}) => {
  const { t, isRtl } = useI18n();
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const packInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const fileEl = filesInputRef.current;
    if (fileEl) {
      fileEl.setAttribute('multiple', '');
      fileEl.setAttribute('accept', '*/*');
    }
    const folderEl = folderInputRef.current;
    if (folderEl) {
      folderEl.setAttribute('multiple', '');
      folderEl.setAttribute('webkitdirectory', '');
      folderEl.setAttribute('directory', '');
      folderEl.setAttribute('accept', '*/*');
    }
  }, []);

  const activeInst =
    loadedInstrument?.instrument && loadedInstrument.instrument.id === activeInstrumentId
      ? loadedInstrument.instrument
      : instruments.find((i) => i.id === activeInstrumentId) || null;

  const selectedZone =
    activeInst?.zones.find((z) => z.id === selectedZoneId) || activeInst?.zones[0] || null;

  useEffect(() => {
    if (!activeInst || !selectedZone || !loadedInstrument || loadedInstrument.instrument.id !== activeInst.id) {
      return;
    }
    const sample = loadedInstrument.samples.get(selectedZone.sampleId);
    const canvas = waveCanvasRef.current;
    if (!sample || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle baseline
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const chData = sample.buffer.getChannelData(0);
    const len = chData.length;
    const step = Math.max(1, Math.floor(len / w));

    // Highlight loop region if enabled
    if (selectedZone.loopEnabled && selectedZone.loopEnd > selectedZone.loopStart) {
      const x1 = (selectedZone.loopStart / len) * w;
      const x2 = (selectedZone.loopEnd / len) * w;
      ctx.fillStyle = 'rgba(212, 175, 55, 0.12)';
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
    }

    // Draw real PCM waveform peaks
    ctx.fillStyle = '#D4AF37';
    for (let x = 0; x < w; x++) {
      const start = x * step;
      let min = 1;
      let max = -1;
      for (let i = 0; i < step && start + i < len; i++) {
        const s = chData[start + i];
        if (s < min) min = s;
        if (s > max) max = s;
      }
      const yTop = h / 2 - max * (h * 0.46);
      const yBot = h / 2 - min * (h * 0.46);
      ctx.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
    }

    // Loop marker lines
    if (selectedZone.loopEnabled && selectedZone.loopEnd > selectedZone.loopStart) {
      const x1 = (selectedZone.loopStart / len) * w;
      const x2 = (selectedZone.loopEnd / len) * w;
      ctx.strokeStyle = '#F8E29B';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x1, 0);
      ctx.lineTo(x1, h);
      ctx.moveTo(x2, 0);
      ctx.lineTo(x2, h);
      ctx.stroke();
    }
  }, [activeInst, selectedZone, loadedInstrument]);

  const updateZoneField = (zoneId: string, partial: Partial<ZoneMetadata>) => {
    if (!activeInst) return;
    const updated: SavedInstrument = {
      ...activeInst,
      zones: activeInst.zones.map((z) => (z.id === zoneId ? { ...z, ...partial } : z)),
    };
    void onUpdateInstrument(updated);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Saved IndexedDB Library List */}
      <section className="lg:col-span-5 chassis-surface rounded-lg border border-[#2B2417] p-4 flex flex-col gap-3">
        <input
          ref={packInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImportPack(f);
            e.target.value = '';
          }}
        />
        <input
          ref={filesInputRef}
          type="file"
          multiple
          accept="*/*"
          className="hidden"
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            if (list.length > 0) {
              if (list.length === 1 && /\.jzpack$/i.test(list[0].name)) {
                void onImportPack(list[0]);
              } else {
                onImportFilesToBrowser(list);
              }
            }
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          accept="*/*"
          className="hidden"
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            if (list.length > 0) {
              onImportFilesToBrowser(list);
            }
            e.target.value = '';
          }}
        />

        <div className="flex items-center justify-between border-b border-[#252016] pb-3">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-base font-bold text-[#F3D37A]">{t.libraryTitle}</h2>
          </div>
          {storageUsage && (
            <span className="font-mono text-xs text-[#9E947A]">
              {formatBytes(storageUsage.usage)}
            </span>
          )}
        </div>

        {/* Universal Import Buttons (All Sound Files / Compressed Sets & Full .SET Folders) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            disabled={packBusy}
            onClick={() => filesInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-md border border-[#8E7025] bg-gradient-to-b from-[#2A210D] to-[#171207] hover:border-[#F5D67A] disabled:opacity-40 text-[#FEF08A] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <FileAudio className="w-3.5 h-3.5 shrink-0 text-[#F59E0B]" />
            <span className="truncate">{t.libImportFilesBtn}</span>
          </button>
          <button
            type="button"
            disabled={packBusy}
            onClick={() => folderInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-md border border-[#3E3219] bg-[#14120C] hover:border-[#D4AF37] disabled:opacity-40 text-[#F3D37A] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
            <span className="truncate">{t.libImportFolderBtn}</span>
          </button>
        </div>

        {/* Export / Import Complete Personal Sound Pack (.jzpack) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={packBusy || instruments.length === 0}
            onClick={() => void onExportPack()}
            className="flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md border border-[#5D491F] bg-[#12100B] hover:border-[#F5D67A] disabled:opacity-40 text-[#E5C158] text-[11px] font-bold cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3 h-3 shrink-0" />
            <span className="truncate">{t.exportPackBtn}</span>
          </button>
          <button
            type="button"
            disabled={packBusy}
            onClick={() => packInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md border border-[#3F404A] bg-[#121217] hover:border-[#D4AF37] disabled:opacity-40 text-[#E5E7EB] text-[11px] font-bold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3 h-3 shrink-0 text-[#D4AF37]" />
            <span className="truncate">{t.importPackBtn}</span>
          </button>
        </div>

        {instruments.length === 0 ? (
          <div className="py-12 px-4 text-center text-sm text-[#9E947A] leading-relaxed">
            {t.libraryEmptyLine1}
            <br />
            {t.libraryEmptyLine2Before}
            <strong className="text-[#E5C158]">{t.libraryEmptyLine2Highlight}</strong>
            {t.libraryEmptyLine2After}
          </div>
        ) : (
          <div className="divide-y divide-[#201C14] max-h-[540px] overflow-y-auto">
            {instruments.map((inst) => {
              const isSelected = inst.id === activeInstrumentId;
              return (
                <div
                  key={inst.id}
                  className={`py-3 px-2.5 flex items-center justify-between gap-2 transition-colors rounded ${
                    isSelected ? 'bg-[#1D180D]' : 'hover:bg-[#13110D]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectInstrument(inst.id, false)}
                    className={`flex items-center gap-3 min-w-0 flex-1 ${
                      isRtl ? 'text-right' : 'text-left'
                    } cursor-pointer`}
                  >
                    <span
                      className={`font-mono text-sm font-bold px-2 py-1 rounded border shrink-0 ${
                        isSelected
                          ? 'bg-[#D4AF37] text-[#09090B] border-[#F8E29B]'
                          : 'bg-[#09090C] text-[#E5C158] border-[#382F1C]'
                      }`}
                    >
                      {String(inst.programNumber).padStart(3, '0')}
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-sm font-semibold text-[#F2EFE7] truncate">{inst.name}</span>
                      <span className="text-[11px] text-[#9E947A] font-mono truncate">
                        {SOURCE_LABELS[inst.sourceType]} · {t.zonesBadge(inst.zones.length)} · {formatBytes(inst.totalBytes)}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditInstrument(inst);
                      }}
                      title={t.viInspectorBtnTitle}
                      aria-label={t.viInspectorBtnTitle}
                      className="p-2 rounded border border-[#6E5620] bg-[#19150A] text-[#FEF08A] hover:border-[#FDE047] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectInstrument(inst.id, true)}
                      title={t.livePlayTitle}
                      className="p-2 rounded border border-[#352C1B] text-[#E5C158] hover:border-[#D4AF37] cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteInstrument(inst.id)}
                      title={t.deleteTitle}
                      className="p-2 rounded border border-[#352C1B] text-[#9E947A] hover:text-[#F07E6E] hover:border-[#7C3227] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Right: Key Zone Map & PCM Waveform Inspector */}
      <section className="lg:col-span-7 chassis-surface rounded-lg border border-[#2B2417] p-4 flex flex-col gap-4">
        {!activeInst ? (
          <div className="py-20 text-center text-sm text-[#9E947A]">
            {t.inspectorEmpty}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252016] pb-3">
              <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
                <label className="text-xs text-[#9E947A]">{t.soundNameLabel}</label>
                <input
                  type="text"
                  value={activeInst.name}
                  onChange={(e) => void onUpdateInstrument({ ...activeInst, name: e.target.value })}
                  className="bg-[#09090C] border border-[#382F1C] rounded px-3 py-1.5 text-sm font-bold text-[#F3D37A] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div className="flex flex-col gap-1 w-28">
                <label className="text-xs text-[#9E947A]">{t.programNumLabel}</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={activeInst.programNumber}
                  onChange={(e) => {
                    const num = Math.max(1, Math.min(999, Number(e.target.value) || 1));
                    void onUpdateInstrument({ ...activeInst, programNumber: num });
                  }}
                  className="bg-[#09090C] border border-[#382F1C] rounded px-3 py-1.5 text-sm font-mono text-[#F3D37A] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            {/* Visual Key Zone Range Bars (0..127 MIDI) */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs text-[#9E947A]">
                <span>{t.keyZonesTitle}</span>
                <span className="font-mono">{t.sampleCount(activeInst.zones.length)}</span>
              </div>
              <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto bg-[#070709] border border-[#241E14] rounded p-2.5" dir="ltr">
                {activeInst.zones.map((zone) => {
                  const isSel = selectedZone?.id === zone.id;
                  const leftPct = (zone.lowKey / 127) * 100;
                  const widthPct = Math.max(2, ((zone.highKey - zone.lowKey + 1) / 128) * 100);
                  const rootPct = (zone.rootKey / 127) * 100;
                  return (
                    <button
                      key={zone.id}
                      type="button"
                      onClick={() => setSelectedZoneId(zone.id)}
                      className={`relative h-7 rounded bg-[#141318] border transition-colors text-left cursor-pointer ${
                        isSel ? 'border-[#F3D37A]' : 'border-[#252016] hover:border-[#6C5620]'
                      }`}
                    >
                      <div
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`absolute top-0.5 bottom-0.5 rounded-sm ${
                          isSel ? 'bg-[#D4AF37]/45 border border-[#F3D37A]' : 'bg-[#8F7021]/30 border border-[#8F7021]/60'
                        }`}
                      />
                      <div
                        style={{ left: `${rootPct}%` }}
                        className="absolute top-0 bottom-0 w-0.5 bg-[#F8E29B]"
                        title={`Root: ${midiToNoteName(zone.rootKey)}`}
                      />
                      <span className="relative z-10 px-2 font-mono text-[10px] text-[#F2E9CF] flex items-center justify-between h-full">
                        <span className="truncate max-w-[160px]">{zone.name}</span>
                        <span className="text-[#E5C158] shrink-0">
                          {midiToNoteName(zone.lowKey)}–{midiToNoteName(zone.highKey)} · V{zone.lowVel}–{zone.highVel}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Zone Waveform & Parameters */}
            {selectedZone && (
              <div className="flex flex-col gap-3 pt-2 border-t border-[#252016]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="text-sm font-bold text-[#F3D37A] font-mono" dir="ltr">
                      {selectedZone.name}
                    </span>
                    <span className="text-xs text-[#9E947A] font-mono">
                      {selectedZone.sampleRate} Hz · {selectedZone.channels === 2 ? 'Stereo' : 'Mono'} ·{' '}
                      {(selectedZone.numFrames / selectedZone.sampleRate).toFixed(2)}s ·{' '}
                      Loop: {selectedZone.loopEnabled ? `${selectedZone.loopStart}–${selectedZone.loopEnd}` : t.loopOff}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => engine.auditionZone(selectedZone)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-[#5A4820] text-[#F3D37A] hover:border-[#D4AF37] cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{t.auditionZoneBtn}</span>
                    </button>
                    {selectedZone.endianness && (
                      <button
                        type="button"
                        onClick={() => void onSwapZoneEndianness(activeInst, selectedZone)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border border-[#3E3219] text-[#D8CFAF] hover:border-[#D4AF37] cursor-pointer"
                        title={t.swapEndianTitle}
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>{t.swapEndianBtn(selectedZone.endianness.toUpperCase())}</span>
                      </button>
                    )}
                  </div>
                </div>

                <canvas
                  ref={waveCanvasRef}
                  width={680}
                  height={92}
                  className="w-full h-24 rounded bg-[#050507] border border-[#241E14]"
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <label className="flex flex-col gap-1 text-[#A89E84]">
                    <span>{t.lowKeyLabel}</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={selectedZone.lowKey}
                      onChange={(e) =>
                        updateZoneField(selectedZone.id, {
                          lowKey: Math.max(0, Math.min(127, Number(e.target.value) || 0)),
                        })
                      }
                      className="bg-[#09090C] border border-[#382F1C] rounded px-2 py-1 text-[#F2EFE7] font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[#A89E84]">
                    <span>{t.highKeyLabel}</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={selectedZone.highKey}
                      onChange={(e) =>
                        updateZoneField(selectedZone.id, {
                          highKey: Math.max(0, Math.min(127, Number(e.target.value) || 127)),
                        })
                      }
                      className="bg-[#09090C] border border-[#382F1C] rounded px-2 py-1 text-[#F2EFE7] font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[#A89E84]">
                    <span>{t.rootKeyLabel}</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={selectedZone.rootKey}
                      onChange={(e) =>
                        updateZoneField(selectedZone.id, {
                          rootKey: Math.max(0, Math.min(127, Number(e.target.value) || 60)),
                        })
                      }
                      className="bg-[#09090C] border border-[#382F1C] rounded px-2 py-1 text-[#F2EFE7] font-mono"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-[#D8CFAF] pt-5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedZone.loopEnabled}
                      onChange={(e) =>
                        updateZoneField(selectedZone.id, { loopEnabled: e.target.checked })
                      }
                      className="accent-[#D4AF37]"
                    />
                    <span>{t.enableLoopLabel}</span>
                  </label>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
