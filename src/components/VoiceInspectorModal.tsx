import React, { useEffect, useState } from 'react';
import {
  Check,
  Pencil,
  RotateCcw,
  Sliders,
  Sparkles,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/translations';
import type { SavedInstrument } from '../types/sampler';
import {
  formatPanReadout,
  formatSignedReadout,
  getDefaultSlotDsp,
  type MasterFxSettings,
  type SlotDspSettings,
  type VoiceInspectorTab,
  type VoiceRole,
} from '../types/voiceDsp';
import { RotaryKnob } from './RotaryKnob';

interface VoiceInspectorModalProps {
  open: boolean;
  instrument: SavedInstrument | null;
  role: VoiceRole;
  slotDsp: SlotDspSettings;
  masterFx: MasterFxSettings;
  availableRoles?: Partial<Record<VoiceRole, SavedInstrument>>;
  onSwitchRole?: (role: VoiceRole, inst: SavedInstrument) => void;
  onChangeSlotDsp: (partial: Partial<SlotDspSettings>) => void;
  onChangeMasterFx: (partial: Partial<MasterFxSettings>) => void;
  onResetTrack: () => void;
  onResetAllTracks: () => void;
  onRenameInstrument?: (inst: SavedInstrument, newName: string) => void;
  onClose: () => void;
}

const ROLE_BADGE_STYLE: Record<VoiceRole, string> = {
  upper: 'border-[#FDE047] bg-[#2D2207] text-[#FEF08A]',
  layer: 'border-[#F59E0B] bg-[#2A1907] text-[#FDBA74]',
  lower: 'border-[#22D3EE] bg-[#07222B] text-[#67E8F9]',
};

export const VoiceInspectorModal: React.FC<VoiceInspectorModalProps> = ({
  open,
  instrument,
  role,
  slotDsp,
  masterFx,
  availableRoles,
  onSwitchRole,
  onChangeSlotDsp,
  onChangeMasterFx,
  onResetTrack,
  onResetAllTracks,
  onRenameInstrument,
  onClose,
}) => {
  const { t, isRtl } = useI18n();
  const [activeTab, setActiveTab] = useState<VoiceInspectorTab>('volumePan');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  useEffect(() => {
    setEditingName(false);
    setNameDraft(instrument?.name || '');
  }, [instrument?.id, instrument?.name, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingName) setEditingName(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, editingName, onClose]);

  if (!open || !instrument) return null;

  const defaults = getDefaultSlotDsp(role);
  const roleLabel =
    role === 'lower' ? t.viRoleLower : role === 'layer' ? t.viRoleLayer : t.viRoleUpper;
  const accentColor = role === 'lower' ? '#22D3EE' : role === 'layer' ? '#FB923C' : '#F5C443';

  const commitRename = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== instrument.name && onRenameInstrument) {
      onRenameInstrument(instrument, trimmed);
    }
    setEditingName(false);
  };

  const tabs: Array<{ id: VoiceInspectorTab; label: string }> = [
    { id: 'volumePan', label: t.viTabVolumePan },
    { id: 'fxSend', label: t.viTabFxSend },
    { id: 'eqGain', label: t.viTabEqGain },
    { id: 'tuning', label: t.viTabTuning },
    { id: 'masterFx', label: t.viTabMasterFx },
    { id: 'easyEdit', label: t.viTabEasyEdit },
  ];

  const renderPlayMuteToggle = () => (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChangeSlotDsp({ muted: !slotDsp.muted })}
        className={`flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-extrabold cursor-pointer transition-all ${
          slotDsp.muted
            ? 'border-[#FB7185] bg-gradient-to-b from-[#9F1239] to-[#4C0519] text-[#FFE4E6] shadow-[0_0_10px_rgba(244,63,94,0.45)]'
            : 'border-[#34D399]/80 bg-gradient-to-b from-[#065F46] to-[#022C22] text-[#A7F3D0] shadow-[0_0_10px_rgba(16,185,129,0.3)]'
        }`}
      >
        {slotDsp.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        <span>{slotDsp.muted ? t.viMute : t.viPlay}</span>
      </button>
    </div>
  );

  const wToWdRatio = (wetPct: number) => {
    const w = Math.max(0, Math.min(100, Math.round(wetPct)));
    if (w === 0) return 'Dry';
    return `${w}:${100 - w}`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-1.5 sm:p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.viTitle}
        onClick={(e) => e.stopPropagation()}
        dir={isRtl ? 'rtl' : 'ltr'}
        className="w-full max-w-3xl max-h-[94dvh] rounded-xl border-2 border-[#D4AF37] bg-gradient-to-b from-[#171612] via-[#0F0F13] to-[#08080A] text-[#F2EFE7] shadow-[0_24px_64px_rgba(0,0,0,0.96),0_0_0_1px_rgba(255,255,255,0.06)_inset] flex flex-col overflow-hidden"
      >
        {/* Top Korg LCD Header */}
        <header className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-gradient-to-b from-[#252118] to-[#12110E] border-b border-[#5A471E]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`font-mono text-[10px] font-black px-2 py-0.5 rounded border shrink-0 tracking-wider ${ROLE_BADGE_STYLE[role]}`}
            >
              {roleLabel}
            </span>

            {editingName ? (
              <div className="flex items-center gap-1.5 flex-1 min-w-[140px] max-w-[280px]">
                <input
                  type="text"
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setEditingName(false);
                  }}
                  className="flex-1 min-w-0 rounded border border-[#FBBF24] bg-[#070709] px-2 py-0.5 text-sm font-bold text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitRename}
                  aria-label={t.saveBtn}
                  className="h-6 w-6 rounded bg-[#E5A91A] text-[#090704] flex items-center justify-center cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-extrabold text-sm sm:text-base text-[#FEF08A] truncate">
                  {instrument.name}
                </span>
                {onRenameInstrument && (
                  <button
                    type="button"
                    onClick={() => setEditingName(true)}
                    title={t.renameSoundBtn}
                    aria-label={t.renameSoundBtn}
                    className="h-6 w-6 rounded border border-[#5A471E] bg-[#19150A] hover:border-[#FDE047] text-[#F5D67A] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            <span className="hidden md:inline-flex items-center gap-1 font-mono text-[10px] text-[#A89E84] border border-[#342C1B] bg-[#0B0B0F] px-2 py-0.5 rounded shrink-0">
              {t.viAutoSavedBadge}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Optional quick channel switcher if multiple tracks are active */}
            {availableRoles && onSwitchRole && (
              <div className="flex items-center gap-1 bg-[#09090C] border border-[#342C1B] rounded p-0.5" dir="ltr">
                {(['upper', 'layer', 'lower'] as VoiceRole[]).map((r) => {
                  const target = availableRoles[r];
                  if (!target) return null;
                  const active = r === role;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => onSwitchRole(r, target)}
                      className={`px-2 py-0.5 rounded text-[10px] font-black uppercase cursor-pointer transition-colors ${
                        active
                          ? r === 'lower'
                            ? 'bg-[#06B6D4] text-[#041319]'
                            : r === 'layer'
                              ? 'bg-[#F97316] text-[#090704]'
                              : 'bg-[#F5C443] text-[#090704]'
                          : 'text-[#8C8269] hover:text-[#F5D67A]'
                      }`}
                    >
                      {r === 'upper' ? 'UP1' : r === 'layer' ? 'UP2' : 'LOW'}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t.closeBtn}
              className="h-8 w-8 rounded-md border border-[#4A3C1E] bg-[#16130C] hover:border-[#FDE047] text-[#F5D67A] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main Screen Body (Korg LCD Style) */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-[radial-gradient(ellipse_at_top,#1B1810_0%,#0B0B0F_70%)]">
          {/* TAB 1: VOLUME / PAN (IMG_2468) */}
          {activeTab === 'volumePan' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#292317]">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-[#F5C443]" />
                  <span className="text-sm font-extrabold text-[#F5D67A]">{t.viTabVolumePan}</span>
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-[#CFC6A8] cursor-pointer px-2 py-1 rounded border border-[#342C1B] bg-[#0B0B0F]">
                    <input
                      type="checkbox"
                      checked={slotDsp.dry}
                      onChange={(e) => onChangeSlotDsp({ dry: e.target.checked })}
                      className="accent-[#F5C443]"
                    />
                    <span>{t.viDry}</span>
                  </label>
                  {renderPlayMuteToggle()}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
                {/* Pan Knob Column */}
                <div className="sm:col-span-4 rounded-lg border border-[#342C1B] bg-[#0D0D12] p-3 flex flex-col items-center justify-center gap-2">
                  <RotaryKnob
                    label={t.viPan}
                    value={slotDsp.pan}
                    min={-64}
                    max={63}
                    step={1}
                    defaultValue={0}
                    size={84}
                    bipolar
                    accentColor={accentColor}
                    displayValue={formatPanReadout(slotDsp.pan)}
                    onChange={(pan) => onChangeSlotDsp({ pan })}
                  />
                </div>

                {/* Volume Fader (0..127) + Gain Boost (100%..250%) */}
                <div className="sm:col-span-8 rounded-lg border border-[#342C1B] bg-[#0D0D12] p-4 flex flex-col justify-center gap-5">
                  <label className="flex flex-col gap-2" dir="ltr">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-[#E6E0CF]">{t.viVolumeFader}</span>
                      <span className="font-mono text-sm font-black text-[#FEF08A] bg-[#070709] border border-[#5A471E] px-2.5 py-0.5 rounded">
                        {Math.round(slotDsp.volume)} / 127
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={127}
                      step={1}
                      value={slotDsp.volume}
                      onChange={(e) => onChangeSlotDsp({ volume: Number(e.target.value) })}
                      className="juzi-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-2" dir="ltr">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-[#E6E0CF]">{t.viGainBoost}</span>
                      <span
                        className={`font-mono text-sm font-black px-2.5 py-0.5 rounded border ${
                          slotDsp.gainBoostPct > 100
                            ? 'text-[#090704] bg-gradient-to-b from-[#FEF08A] to-[#F59E0B] border-[#FFFBEB]'
                            : 'text-[#F5D67A] bg-[#070709] border-[#5A471E]'
                        }`}
                      >
                        {Math.round(slotDsp.gainBoostPct)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={100}
                      max={250}
                      step={5}
                      value={slotDsp.gainBoostPct}
                      onChange={(e) => onChangeSlotDsp({ gainBoostPct: Number(e.target.value) })}
                      className="juzi-slider w-full"
                    />
                    <span className="text-[10px] text-[#9E947A]">{t.viGainBoostNote}</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: FX SEND (IMG_2469) */}
          {activeTab === 'fxSend' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#292317]">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#F5C443]" />
                  <span className="text-sm font-extrabold text-[#F5D67A]">{t.viTabFxSend}</span>
                </div>
                {renderPlayMuteToggle()}
              </div>

              <div className="rounded-lg border border-[#342C1B] bg-[#0D0D12] p-4 grid grid-cols-3 gap-3 items-center justify-items-center">
                <div className="flex flex-col items-center gap-1.5">
                  <RotaryKnob
                    label={t.viMaster1}
                    value={slotDsp.fxSend1}
                    min={0}
                    max={127}
                    step={1}
                    defaultValue={defaults.fxSend1}
                    size={80}
                    accentColor="#F5C443"
                    onChange={(fxSend1) => onChangeSlotDsp({ fxSend1 })}
                  />
                  <span className="text-[10px] text-[#9E947A] text-center">{t.viMaster1Sub}</span>
                </div>
                <div className="flex flex-col items-center gap-1.5">
                  <RotaryKnob
                    label={t.viMaster2}
                    value={slotDsp.fxSend2}
                    min={0}
                    max={127}
                    step={1}
                    defaultValue={defaults.fxSend2}
                    size={80}
                    accentColor="#22D3EE"
                    onChange={(fxSend2) => onChangeSlotDsp({ fxSend2 })}
                  />
                  <span className="text-[10px] text-[#9E947A] text-center">{t.viMaster2Sub}</span>
                </div>
                <div className="flex flex-col items-center gap-1.5">
                  <RotaryKnob
                    label={t.viMaster3}
                    value={slotDsp.fxSend3}
                    min={0}
                    max={127}
                    step={1}
                    defaultValue={defaults.fxSend3}
                    size={80}
                    accentColor="#C084FC"
                    onChange={(fxSend3) => onChangeSlotDsp({ fxSend3 })}
                  />
                  <span className="text-[10px] text-[#9E947A] text-center">{t.viMaster3Sub}</span>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: EQ GAIN (IMG_2470) */}
          {activeTab === 'eqGain' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#292317]">
                <div className="flex items-center gap-2">
                  <Waves className="w-4 h-4 text-[#F5C443]" />
                  <span className="text-sm font-extrabold text-[#F5D67A]">{t.viTabEqGain}</span>
                </div>
                {renderPlayMuteToggle()}
              </div>

              <div className="rounded-lg border border-[#342C1B] bg-[#0D0D12] p-4 grid grid-cols-3 gap-3 items-center justify-items-center">
                <RotaryKnob
                  label={t.viHiGain}
                  value={slotDsp.eqHighDb}
                  min={-18}
                  max={18}
                  step={0.5}
                  defaultValue={0}
                  size={84}
                  bipolar
                  accentColor="#FBBF24"
                  displayValue={formatSignedReadout(slotDsp.eqHighDb, 'dB')}
                  onChange={(eqHighDb) => onChangeSlotDsp({ eqHighDb })}
                />
                <RotaryKnob
                  label={t.viMidGain}
                  value={slotDsp.eqMidDb}
                  min={-18}
                  max={18}
                  step={0.5}
                  defaultValue={0}
                  size={84}
                  bipolar
                  accentColor="#34D399"
                  displayValue={formatSignedReadout(slotDsp.eqMidDb, 'dB')}
                  onChange={(eqMidDb) => onChangeSlotDsp({ eqMidDb })}
                />
                <RotaryKnob
                  label={t.viLowGain}
                  value={slotDsp.eqLowDb}
                  min={-18}
                  max={18}
                  step={0.5}
                  defaultValue={0}
                  size={84}
                  bipolar
                  accentColor="#60A5FA"
                  displayValue={formatSignedReadout(slotDsp.eqLowDb, 'dB')}
                  onChange={(eqLowDb) => onChangeSlotDsp({ eqLowDb })}
                />
              </div>
            </div>
          )}

          {/* TAB 4: TUNING (IMG_2471) */}
          {activeTab === 'tuning' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#292317]">
                <span className="text-sm font-extrabold text-[#F5D67A]">{t.viTabTuning}</span>
                {renderPlayMuteToggle()}
              </div>

              <div className="rounded-lg border border-[#342C1B] bg-[#0D0D12] p-4 grid grid-cols-3 gap-3 items-start justify-items-center">
                <div className="flex flex-col items-center gap-1.5">
                  <RotaryKnob
                    label={t.viPbSens}
                    value={slotDsp.pbSensitivity}
                    min={0}
                    max={12}
                    step={1}
                    defaultValue={defaults.pbSensitivity}
                    size={82}
                    accentColor={slotDsp.pbSensitivity === 0 ? '#22D3EE' : '#F5C443'}
                    displayValue={String(Math.round(slotDsp.pbSensitivity)).padStart(2, '0')}
                    onChange={(pbSensitivity) => onChangeSlotDsp({ pbSensitivity })}
                  />
                  {role === 'lower' && (
                    <span className="text-[10px] text-[#67E8F9] text-center max-w-[115px] leading-tight">
                      {t.viPbSensLowerHint}
                    </span>
                  )}
                </div>

                <RotaryKnob
                  label={t.viOctTranspose}
                  value={slotDsp.octTranspose}
                  min={-2}
                  max={2}
                  step={1}
                  defaultValue={0}
                  size={82}
                  bipolar
                  accentColor="#F5C443"
                  displayValue={
                    slotDsp.octTranspose > 0 ? `+${slotDsp.octTranspose}` : String(slotDsp.octTranspose)
                  }
                  onChange={(octTranspose) => onChangeSlotDsp({ octTranspose })}
                />

                <RotaryKnob
                  label={t.viDetune}
                  value={slotDsp.detune}
                  min={-64}
                  max={63}
                  step={1}
                  defaultValue={0}
                  size={82}
                  bipolar
                  accentColor="#F5C443"
                  displayValue={formatSignedReadout(slotDsp.detune, '¢')}
                  onChange={(detune) => onChangeSlotDsp({ detune })}
                />
              </div>
            </div>
          )}

          {/* TAB 5: MASTER FX (IMG_2472) */}
          {activeTab === 'masterFx' && (
            <div className="flex flex-col gap-2.5">
              <div className="text-xs font-black tracking-wider text-[#F5D67A] uppercase pb-1 border-b border-[#292317]">
                {t.viMfxTitle}
              </div>

              {/* Master FX 1: Reverb SmoothHall */}
              <div className="rounded-lg border border-[#4A3C1E] bg-[#0D0D12] p-3 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-black text-[#F5C443]">1</span>
                    <button
                      type="button"
                      onClick={() => onChangeMasterFx({ mfx1Enabled: !masterFx.mfx1Enabled })}
                      className={`px-2.5 py-0.5 rounded text-[11px] font-extrabold border cursor-pointer ${
                        masterFx.mfx1Enabled
                          ? 'bg-[#E5A91A] border-[#FEF08A] text-[#090704]'
                          : 'bg-[#18181B] border-[#3F3F46] text-[#9CA3AF]'
                      }`}
                    >
                      {masterFx.mfx1Enabled ? t.viOn : t.viOff}
                    </button>
                    <span className="font-bold text-xs sm:text-sm text-[#FEF08A]">{t.viMfx1Name}</span>
                  </div>
                  <span className="font-mono text-xs font-bold text-[#F5D67A] bg-[#070709] border border-[#342C1B] px-2 py-0.5 rounded" dir="ltr">
                    W/D: {wToWdRatio(masterFx.mfx1WetPct)}
                  </span>
                </div>

                <label className="flex items-center gap-3 text-xs" dir="ltr">
                  <span className="text-[#CFC6A8] w-16 shrink-0">{t.viWetDry}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={masterFx.mfx1WetPct}
                    onChange={(e) => onChangeMasterFx({ mfx1WetPct: Number(e.target.value) })}
                    className="juzi-slider flex-1"
                  />
                  <span className="font-mono text-[#F5D67A] w-10 text-right">{masterFx.mfx1WetPct}%</span>
                </label>
              </div>

              {/* Master FX 2: St. Dynamic Delay */}
              <div className="rounded-lg border border-[#1E6078] bg-[#081217] p-3 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-black text-[#22D3EE]">2</span>
                    <button
                      type="button"
                      onClick={() => onChangeMasterFx({ mfx2Enabled: !masterFx.mfx2Enabled })}
                      className={`px-2.5 py-0.5 rounded text-[11px] font-extrabold border cursor-pointer ${
                        masterFx.mfx2Enabled
                          ? 'bg-[#06B6D4] border-[#CFFAFE] text-[#041319]'
                          : 'bg-[#18181B] border-[#3F3F46] text-[#9CA3AF]'
                      }`}
                    >
                      {masterFx.mfx2Enabled ? t.viOn : t.viOff}
                    </button>
                    <span className="font-bold text-xs sm:text-sm text-[#CFFAFE]">{t.viMfx2Name}</span>
                  </div>
                  <span className="font-mono text-xs font-bold text-[#67E8F9] bg-[#050C10] border border-[#164E63] px-2 py-0.5 rounded" dir="ltr">
                    W/D: {wToWdRatio(masterFx.mfx2WetPct)} · {t.viToMfx1}: {masterFx.mfx2ToMfx1}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs" dir="ltr">
                  <label className="flex items-center gap-2">
                    <span className="text-[#A5F3FC] w-16 shrink-0">{t.viWetDry}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={masterFx.mfx2WetPct}
                      onChange={(e) => onChangeMasterFx({ mfx2WetPct: Number(e.target.value) })}
                      className="juzi-slider flex-1"
                    />
                    <span className="font-mono text-[#67E8F9] w-9 text-right">{masterFx.mfx2WetPct}%</span>
                  </label>

                  <label className="flex items-center gap-2">
                    <span className="text-[#A5F3FC] w-16 shrink-0">{t.viDelayTime}</span>
                    <input
                      type="range"
                      min={60}
                      max={900}
                      step={10}
                      value={masterFx.mfx2DelayMs}
                      onChange={(e) => onChangeMasterFx({ mfx2DelayMs: Number(e.target.value) })}
                      className="juzi-slider flex-1"
                    />
                    <span className="font-mono text-[#67E8F9] w-12 text-right">{masterFx.mfx2DelayMs}ms</span>
                  </label>

                  <label className="flex items-center gap-2">
                    <span className="text-[#A5F3FC] w-16 shrink-0">{t.viFeedback}</span>
                    <input
                      type="range"
                      min={5}
                      max={80}
                      step={1}
                      value={masterFx.mfx2FeedbackPct}
                      onChange={(e) => onChangeMasterFx({ mfx2FeedbackPct: Number(e.target.value) })}
                      className="juzi-slider flex-1"
                    />
                    <span className="font-mono text-[#67E8F9] w-9 text-right">{masterFx.mfx2FeedbackPct}%</span>
                  </label>

                  <label className="flex items-center gap-2">
                    <span className="text-[#A5F3FC] w-16 shrink-0">{t.viToMfx1}</span>
                    <input
                      type="range"
                      min={0}
                      max={127}
                      step={1}
                      value={masterFx.mfx2ToMfx1}
                      onChange={(e) => onChangeMasterFx({ mfx2ToMfx1: Number(e.target.value) })}
                      className="juzi-slider flex-1"
                    />
                    <span className="font-mono text-[#67E8F9] w-9 text-right">{masterFx.mfx2ToMfx1}</span>
                  </label>
                </div>
              </div>

              {/* Master FX 3: Stereo Chorus / Enhancer */}
              <div className="rounded-lg border border-[#3B2654] bg-[#100B16] p-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-black text-[#C084FC]">3</span>
                    <button
                      type="button"
                      onClick={() => onChangeMasterFx({ mfx3Enabled: !masterFx.mfx3Enabled })}
                      className={`px-2.5 py-0.5 rounded text-[11px] font-extrabold border cursor-pointer ${
                        masterFx.mfx3Enabled
                          ? 'bg-[#A855F7] border-[#E9D5FF] text-white'
                          : 'bg-[#18181B] border-[#3F3F46] text-[#9CA3AF]'
                      }`}
                    >
                      {masterFx.mfx3Enabled ? t.viOn : t.viOff}
                    </button>
                    <span className="font-bold text-xs sm:text-sm text-[#E9D5FF]">{t.viMfx3Name}</span>
                  </div>
                  <span className="font-mono text-xs font-bold text-[#D8B4FE] bg-[#09060D] border border-[#3B2654] px-2 py-0.5 rounded" dir="ltr">
                    W/D: {wToWdRatio(masterFx.mfx3WetPct)}
                  </span>
                </div>

                <label className="flex items-center gap-3 text-xs" dir="ltr">
                  <span className="text-[#D8B4FE] w-16 shrink-0">{t.viWetDry}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={masterFx.mfx3WetPct}
                    onChange={(e) => onChangeMasterFx({ mfx3WetPct: Number(e.target.value) })}
                    className="juzi-slider flex-1"
                  />
                  <span className="font-mono text-[#D8B4FE] w-10 text-right">{masterFx.mfx3WetPct}%</span>
                </label>
              </div>
            </div>
          )}

          {/* TAB 6: EASY SOUND EDIT (IMG_2473) */}
          {activeTab === 'easyEdit' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
              {/* 2x4 Rotary Knob Matrix */}
              <div className="md:col-span-9 rounded-lg border border-[#342C1B] bg-[#0D0D12] p-3 grid grid-cols-4 gap-x-2 gap-y-3 justify-items-center">
                <RotaryKnob
                  label={t.viAttack}
                  value={slotDsp.attack}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.attack}
                  size={64}
                  accentColor={accentColor}
                  onChange={(attack) => onChangeSlotDsp({ attack })}
                />
                <RotaryKnob
                  label={t.viDecay}
                  value={slotDsp.decay}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.decay}
                  size={64}
                  accentColor={accentColor}
                  onChange={(decay) => onChangeSlotDsp({ decay })}
                />
                <RotaryKnob
                  label={t.viRelease}
                  value={slotDsp.release}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.release}
                  size={64}
                  accentColor={accentColor}
                  onChange={(release) => onChangeSlotDsp({ release })}
                />
                <RotaryKnob
                  label={t.viCutoff}
                  value={slotDsp.cutoff}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.cutoff}
                  size={64}
                  accentColor="#FBBF24"
                  onChange={(cutoff) => onChangeSlotDsp({ cutoff })}
                />
                <RotaryKnob
                  label={t.viReson}
                  value={slotDsp.resonance}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.resonance}
                  size={64}
                  accentColor="#FB923C"
                  onChange={(resonance) => onChangeSlotDsp({ resonance })}
                />
                <RotaryKnob
                  label={t.viLfoDpt}
                  value={slotDsp.lfoDepth}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.lfoDepth}
                  size={64}
                  accentColor="#34D399"
                  onChange={(lfoDepth) => onChangeSlotDsp({ lfoDepth })}
                />
                <RotaryKnob
                  label={t.viLfoSpd}
                  value={slotDsp.lfoSpeed}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.lfoSpeed}
                  size={64}
                  accentColor="#34D399"
                  onChange={(lfoSpeed) => onChangeSlotDsp({ lfoSpeed })}
                />
                <RotaryKnob
                  label={t.viLfoDel}
                  value={slotDsp.lfoDelay}
                  min={0}
                  max={127}
                  step={1}
                  defaultValue={defaults.lfoDelay}
                  size={64}
                  accentColor="#34D399"
                  onChange={(lfoDelay) => onChangeSlotDsp({ lfoDelay })}
                />
              </div>

              {/* Right Column: Portamento + Reset Track / Reset All Tracks */}
              <div className="md:col-span-3 flex flex-col gap-2.5">
                <div className="rounded-lg border border-[#342C1B] bg-[#0D0D12] p-3 flex flex-col items-center justify-center gap-2 flex-1">
                  <span className="text-[11px] font-extrabold text-[#F5D67A]">{t.viPortamento}</span>
                  <RotaryKnob
                    label={t.viTime}
                    value={slotDsp.portamentoTime}
                    min={0}
                    max={127}
                    step={1}
                    defaultValue={defaults.portamentoTime}
                    size={62}
                    accentColor={slotDsp.portamentoEnabled ? '#F5C443' : '#6B7280'}
                    onChange={(portamentoTime) => onChangeSlotDsp({ portamentoTime })}
                  />
                  <label className="flex items-center gap-1.5 text-xs font-bold text-[#E6E0CF] cursor-pointer mt-0.5">
                    <input
                      type="checkbox"
                      checked={slotDsp.portamentoEnabled}
                      onChange={(e) => onChangeSlotDsp({ portamentoEnabled: e.target.checked })}
                      className="accent-[#F5C443]"
                    />
                    <span>{slotDsp.portamentoEnabled ? t.viOn : t.viOff}</span>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={onResetTrack}
                  className="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg border border-[#6E5620] bg-gradient-to-b from-[#2A2210] to-[#141008] hover:border-[#FDE047] text-[#FEF08A] text-[11px] font-extrabold cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.viResetTrack}</span>
                </button>

                <button
                  type="button"
                  onClick={onResetAllTracks}
                  className="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg border border-[#5E2820] bg-[#1C0F0D] hover:border-[#FB7185] text-[#FDA4AF] text-[11px] font-bold cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.viResetAllTracks}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Horizontal 6-Tab Bar (matching Korg Pa-Series screen tabs!) */}
        <nav
          aria-label={t.viTitle}
          className="shrink-0 grid grid-cols-6 border-t-2 border-[#5A471E] bg-gradient-to-b from-[#171612] to-[#0A0A0D]"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`h-11 sm:h-12 px-1 flex items-center justify-center text-center text-[10px] sm:text-xs font-extrabold leading-tight border-r last:border-r-0 border-[#2D2516] cursor-pointer transition-all ${
                  active
                    ? 'bg-gradient-to-b from-[#FEF08A] via-[#E5A91A] to-[#9E6B09] text-[#090704] shadow-[0_0_14px_rgba(245,196,67,0.45)_inset]'
                    : 'bg-gradient-to-b from-[#23211D] to-[#121216] text-[#CFC6A8] hover:text-[#FEF08A] hover:from-[#2C281E]'
                }`}
              >
                <span className="line-clamp-2">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};
