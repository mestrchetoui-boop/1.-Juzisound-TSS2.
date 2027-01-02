import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { KronosSlotColor } from '../types/sampler';
import type { KorgSetFamily } from '../engine/korgPaParser';

export type AppLang = 'ar' | 'en';

const STORAGE_KEY = 'juzisound_lang';

export interface Translations {
  // Header & toggles
  scaleToggle: string;
  scaleToggleTitle: string;
  keysToggle: string;
  keysToggleTitle: string;
  superArt: string;
  superArtTitle: string;
  fxBtn: string;
  fxBtnShort: string;
  setsBtn: string;
  libraryBtn: (count: number) => string;
  midiConnectedShort: string;
  midiDisconnectedShort: string;
  midiConnected: (names?: string) => string;
  midiDisconnected: string;
  midiNoDevices: string;
  midiUnsupported: string;
  midiError: string;
  langBtnLabel: string;
  langBtnTitle: string;
  fullscreenEnterTitle: string;
  fullscreenExitTitle: string;
  hideBarsTitle: string;
  showBarsTitle: string;
  appBrandEmpty: string;

  // Bluetooth MIDI
  bleMidiBtn: string;
  bleMidiBtnTitle: string;
  bleMidiTitle: string;
  bleMidiDesc: string;
  bleMidiScanBtn: string;
  bleMidiOpenIosBtn: string;
  bleMidiScanning: string;
  bleMidiDisconnectBtn: string;
  bleMidiConnectedTo: (name: string) => string;
  bleMidiNotConnected: string;
  bleMidiUnsupported: string;
  bleMidiConnectErr: string;

  // QuickKeypad (16-slot Kronos grid)
  gridAria: string;
  bankPrev: string;
  bankNext: string;
  bankMinusLabel: string;
  bankPlusLabel: string;
  changeSlotColorAria: (slot: string) => string;
  changeSlotColorTitle: string;
  pickSlotColorAria: string;
  colors: Record<KronosSlotColor, string>;

  // TashreeqPanel
  tashreeqAria: string;
  tashreeqReset: string;
  tashreeqResetTitle: string;

  // LiveKeyboard & bottom dock
  keyboardAria: string;
  monoLegato: string;
  poly: string;
  portamento: string;
  octaveShort: string;
  octaveMinusAria: string;
  octavePlusAria: string;

  // FX View
  fxTitle: string;
  backToLive: string;
  noSampleLoaded: string;
  noSoundLoadedTitle: string;
  previewTag: string;
  progTag: (num: string) => string;
  zonesUpper: (count: number) => string;
  volume: string;
  filterVelocity: string;
  reverb: string;
  chorus: string;
  attack: string;
  release: string;
  glidePortamento: string;
  warmEqOn: string;
  warmEqOff: string;
  pitchBendAria: string;
  saveBtn: string;
  panicBtn: string;
  dualLayerTitle: string;
  dualLayerOn: string;
  dualLayerOff: string;
  secondarySound: string;
  secondarySoundNone: string;
  layerVolume: string;
  allDevices: (count: number) => string;
  reconnectMidi: string;
  appVersionLabel: string;
  indexedDbSafeNote: string;
  lowLatencyTitle: string;
  lowLatencyDesc: string;
  lowLatencyOn: string;
  lowLatencyOff: string;
  checkUpdates: string;
  checkUpdatesTopShort: string;
  checkingUpdates: string;

  // Update Modal
  updateAvailableTitle: string;
  updateCurrentLabel: string;
  updateLatestLabel: string;
  updateNotesLabel: string;
  downloadUpdateNow: string;
  otaUpdatingLabel: (pct: number) => string;
  otaUpdateComplete: string;
  apkDownloadReadyLabel: string;
  apkDownloadStartedMsg: string;
  webClearingCacheLabel: string;
  otaUpdateFailed: string;
  otaCacheUnavailable: string;
  otaRetryBtn: string;
  updateDismissBtn: string;
  closeBtn: string;
  updateOfflineMsg: string;
  updateLatestToast: string;
  updateCheckErr: string;

  // Toasts
  toastSettingsSaved: (name: string) => string;
  toastLayerEnabled: (name: string) => string;
  toastLayerFailed: string;

  // Transpose & Keyboard Split (Upper / Lower)
  transposeShort: string;
  transposeResetTitle: string;
  transposeMinusAria: string;
  transposePlusAria: string;
  octaveResetTitle: string;
  splitBtn: string;
  splitTitle: string;
  splitOn: string;
  splitOff: string;
  splitPointLabel: string;
  splitPickKeyBtn: string;
  splitPickKeyHint: string;
  lowerSoundLabel: string;
  lowerSoundNone: string;
  lowerVolumeLabel: string;
  lowerOctaveLabel: string;
  upperLabel: string;
  lowerLabel: string;
  lowerHoldBtn: string;
  lowerHoldTitle: string;
  stopLowerBtn: string;
  stopLowerTitle: string;
  splitSettingsBtn: string;
  splitSettingsTitle: string;
  lowerLockBtn: string;
  lowerLockTitle: string;
  soloVolShort: (pct: number) => string;
  lowerVolShort: (pct: number) => string;
  hudSoloTitle: string;
  hudLowerTitle: string;
  toastSplitPointSet: (noteName: string) => string;
  toastLowerEnabled: (name: string) => string;
  toastLowerFailed: string;
  toastPackExported: (instCount: number, sampleCount: number) => string;
  toastPackShared: (instCount: number, sampleCount: number) => string;
  toastPackExportFailed: string;
  toastPackImported: (instCount: number, sampleCount: number) => string;
  toastPackImportFailed: string;
  renameSoundTitle: string;
  renameSoundLabel: string;
  renameSoundPlaceholder: string;
  renameSoundBtn: string;
  renameSoundSavedToast: (name: string) => string;
  renameSoundEmptyErr: string;
  cancelBtn: string;
  exportSetTopBtn: string;
  exportSetTopTitle: string;
  exportSetShareTitle: string;
  exportSetShareText: (instCount: number) => string;
  toastLoadFailed: string;
  toastReadyToPlay: (name: string, zones: number) => string;
  toastSavingPermanent: (name: string) => string;
  toastSavedPermanent: (name: string, prog: string) => string;
  toastExtractFailed: string;
  toastDeleted: string;
  toastEndianSwapped: string;
  toastEndianFailed: string;

  // SetBrowserPanel
  browserTitle: string;
  browserSubtitle: string;
  openFilesBtn: string;
  openFolderBtn: string;
  openingFolderStatus: string;
  openingFilesStatus: string;
  folderEmptyErr: string;
  autoLoop: string;
  searchPlaceholder: string;
  mergeSamples: (count: number) => string;
  batchNamePlaceholder: string;
  auditionBtn: string;
  auditionTitle: string;
  stopBtn: string;
  playBtn: string;
  playTitle: string;
  addToLibraryBtn: string;
  noSearchResults: string;
  indexingKsc: (i: number, total: number, name: string) => string;
  indexingPcg: (i: number, total: number, name: string) => string;
  indexingPrf: (i: number, total: number, name: string) => string;
  indexingKst: (i: number, total: number, name: string) => string;
  indexingKmp: (i: number, total: number, name: string) => string;
  indexingNki: (i: number, total: number, name: string) => string;
  indexingZip: (name: string) => string;
  indexingSf2: (name: string) => string;
  indexingInstrument: (name: string) => string;
  indexError: string;
  zipError: string;
  sf2Error: string;
  instrumentError: string;
  filesCountLabel: (count: number) => string;
  setFamilyLabel: Record<KorgSetFamily, string>;
  kontaktProtectedTitle: string;
  kontaktProtectedDesc: (ncwCount: number, nkxCount: number, wavCount: number) => string;
  kontaktProtectedBadge: string;
  kontaktNoWavBadge: string;
  kontaktMatchedWavs: (count: number) => string;
  kontaktPlayAllWavBtn: (count: number) => string;
  kontaktShowWavBtn: (count: number) => string;
  kontaktNoResultsHint: string;

  // LibraryInspectorPanel
  libraryTitle: string;
  exportPackBtn: string;
  importPackBtn: string;
  libImportFilesBtn: string;
  libImportFolderBtn: string;
  libraryEmptyLine1: string;
  libraryEmptyLine2Before: string;
  libraryEmptyLine2Highlight: string;
  libraryEmptyLine2After: string;
  zonesBadge: (count: number) => string;
  livePlayTitle: string;
  deleteTitle: string;
  inspectorEmpty: string;
  soundNameLabel: string;
  programNumLabel: string;
  keyZonesTitle: string;
  sampleCount: (count: number) => string;
  loopOff: string;
  auditionZoneBtn: string;
  swapEndianBtn: (endian: string) => string;
  swapEndianTitle: string;
  lowKeyLabel: string;
  highKeyLabel: string;
  rootKeyLabel: string;
  enableLoopLabel: string;

  // PWA & Offline
  pwaInstallOffline: string;
  pwaInstallIos: string;
  pwaIosGuideTitle: string;
  pwaIosStep1Before: string;
  pwaIosStep1Bold: string;
  pwaIosStep1After: string;
  pwaIosStep2Before: string;
  pwaIosStep2Bold: string;
  pwaIosStep2After: string;
  okBtn: string;
  offlineBadge: string;

  // App Icon Customization
  appIconTitle: string;
  appIconDesc: string;
  changeAppIconBtn: string;
  downloadAppIconBtn: string;
  resetAppIconBtn: string;
  toastIconSaved: string;
  toastIconReset: string;
  toastIconDownloaded: string;
  toastIconFailed: string;

  // Voice Inspector & DSP Editor Modal
  viTitle: string;
  viRoleUpper: string;
  viRoleLayer: string;
  viRoleLower: string;
  viTabVolumePan: string;
  viTabFxSend: string;
  viTabEqGain: string;
  viTabTuning: string;
  viTabMasterFx: string;
  viTabEasyEdit: string;
  viVolumeFader: string;
  viGainBoost: string;
  viGainBoostNote: string;
  viPan: string;
  viDry: string;
  viPlay: string;
  viMute: string;
  viMaster1: string;
  viMaster1Sub: string;
  viMaster2: string;
  viMaster2Sub: string;
  viMaster3: string;
  viMaster3Sub: string;
  viHiGain: string;
  viMidGain: string;
  viLowGain: string;
  viPbSens: string;
  viPbSensLowerHint: string;
  viOctTranspose: string;
  viDetune: string;
  viMfxTitle: string;
  viMfx1Name: string;
  viMfx2Name: string;
  viMfx3Name: string;
  viWetDry: string;
  viDelayTime: string;
  viFeedback: string;
  viToMfx1: string;
  viOn: string;
  viOff: string;
  viAttack: string;
  viDecay: string;
  viRelease: string;
  viCutoff: string;
  viReson: string;
  viLfoDpt: string;
  viLfoSpd: string;
  viLfoDel: string;
  viPortamento: string;
  viTime: string;
  viResetTrack: string;
  viResetAllTracks: string;
  viTrackResetToast: (name: string) => string;
  viAllTracksResetToast: string;
  viAutoSavedBadge: string;
  viInspectorBtnTitle: string;
  viEditLowerBtnTitle: string;
  viEditLayerBtnTitle: string;

  // SOLO STAGE
  soloStageBtn: string;
  soloStageTitle: string;
  soloVibrato: string;
  soloGlide: string;
  soloReverb: string;
  soloLoadSampleBtn: string;
  soloClearSampleBtn: string;
  soloJoyPitch: string;
  soloJoyUp: string;
  soloJoyDown: string;
  soloResetPhysics: string;
  soloSf2PickerTitle: string;
  soloUnsupportedFile: string;
  soloSampleLoadErr: string;
  soloSampleLoadedToast: (name: string) => string;
  soloSampleClearedToast: string;
  soloModeBuiltin: string;
  soloModeLibrary: string;
  soloLibsBtn: (count: number) => string;
  soloLibsModalTitle: string;
  soloLibsModalSubtitle: string;
  soloLibAddBtn: string;
  soloLibsEmpty: string;
  soloLibCount: (count: number) => string;
  soloLibScanning: (name: string) => string;
  soloLibLoadingSound: (name: string) => string;
  soloLibImportedToast: (name: string, count: number) => string;
  soloLibDeletedToast: string;
  soloLibNoPlayableInZip: string;
  soloLibUnsupported: string;
  soloLibEmptyHint: string;

  // AI Live Taqsim & Style Companion
  aiTaqsimBtn: string;
  aiTaqsimTitle: string;
  aiTaqsimSubtitle: string;
  aiTaqsimTabImport: string;
  aiTaqsimTabLive: string;
  aiTaqsimImportDesc: string;
  aiTaqsimStyleNameLabel: string;
  aiTaqsimStyleNamePlaceholder: string;
  aiTaqsimInstrumentHintLabel: string;
  aiTaqsimHintNay: string;
  aiTaqsimHintViolin: string;
  aiTaqsimHintSaz: string;
  aiTaqsimHintOud: string;
  aiTaqsimHintQanun: string;
  aiTaqsimHintOther: string;
  aiTaqsimPickAudioBtn: string;
  aiTaqsimExtracting: (pct: number) => string;
  aiTaqsimLibraryTitle: (count: number) => string;
  aiTaqsimLibraryEmpty: string;
  aiTaqsimPhrasesBadge: (count: number) => string;
  aiTaqsimNotesBadge: (count: number) => string;
  aiTaqsimSelectStyleBtn: string;
  aiTaqsimSelectedBadge: string;
  aiTaqsimPreviewBtn: string;
  aiTaqsimStartMicBtn: string;
  aiTaqsimStopMicBtn: string;
  aiTaqsimListeningBadge: string;
  aiTaqsimReplyingBadge: string;
  aiTaqsimIdleBadge: string;
  aiTaqsimSingerPitchLabel: string;
  aiTaqsimRestingNoteLabel: string;
  aiTaqsimSuggestedMaqamLabel: string;
  aiTaqsimApplyScaleBtn: string;
  aiTaqsimScaleAppliedToast: (maqam: string) => string;
  aiTaqsimAutoReplyLabel: string;
  aiTaqsimAutoReplyHint: string;
  aiTaqsimVoiceSelectLabel: string;
  aiTaqsimVoiceCurrentDefault: string;
  aiTaqsimMidiOutLabel: string;
  aiTaqsimMidiOutInternalOnly: string;
  aiTaqsimBleOutLabel: string;
  aiTaqsimSilenceSensLabel: string;
  aiTaqsimTriggerReplyBtn: string;
  aiTaqsimStopReplyBtn: string;
  aiTaqsimResetMaqamBtn: string;
  aiTaqsimNeedStyleWarning: string;
  aiTaqsimMicDeniedErr: string;
  aiTaqsimMicUnsupportedErr: string;
  aiTaqsimExtractOkToast: (name: string, phrases: number) => string;
  aiTaqsimExtractErr: string;
  aiTaqsimDeletedToast: string;
  aiTaqsimOfflineBadge: string;
  aiTaqsimStageIntro: string;
  aiTaqsimStageListening: string;
  aiTaqsimStageReplying: string;
  aiTaqsimStartMawwalBtn: string;
  aiTaqsimStopMawwalBtn: string;
  aiTaqsimPadBadge: string;
  aiTaqsimPadTapToStart: string;
  aiTaqsimPadTapToStop: string;
  aiTaqsimAssignPadLabel: string;
  aiTaqsimAssignPadNone: string;
  aiTaqsimTurnLabel: (n: number) => string;
}

const AR: Translations = {
  scaleToggle: 'التشريق',
  scaleToggleTitle: 'إظهار أو إخفاء علبة التشريق (يبقى التشريق فعالاً في الصوت)',
  keysToggle: 'الكلافيي',
  keysToggleTitle: 'إظهار أو إخفاء كلافيي التجربة السفلي',
  superArt: 'لمسة حية',
  superArtTitle: 'لمسة حية — مرتبطة أيضاً بعجلة التعديل',
  fxBtn: 'المؤثرات FX',
  fxBtnShort: 'FX',
  setsBtn: 'السيتات',
  libraryBtn: (c) => `المكتبة (${c})`,
  midiConnectedShort: 'USB MIDI',
  midiDisconnectedShort: 'بدون MIDI',
  midiConnected: (names) => (names ? `USB MIDI متصل: ${names}` : 'USB MIDI متصل'),
  midiDisconnected: 'MIDI غير متصل',
  midiNoDevices: 'لا يوجد جهاز MIDI متصل',
  midiUnsupported: 'المتصفح لا يدعم Web MIDI',
  midiError: 'تعذر الاتصال بجهاز MIDI',
  langBtnLabel: 'AR / EN',
  langBtnTitle: 'التبديل بين العربية والإنجليزية',
  fullscreenEnterTitle: 'تفعيل وضع الشاشة الكاملة',
  fullscreenExitTitle: 'إنهاء وضع الشاشة الكاملة',
  hideBarsTitle: 'إخفاء جميع الأشرطة وتكبير مربعات الأصوات لكامل الشاشة',
  showBarsTitle: 'إظهار الأشرطة العلوية والسفلية',
  appBrandEmpty: 'جوزي ساوند 2',

  bleMidiBtn: 'بلوتوث MIDI',
  bleMidiBtnTitle: 'الاتصال اللاسلكي بكلافيي عبر Bluetooth MIDI (Yamaha MD-BT01 / CME WIDI)',
  bleMidiTitle: 'الاتصال اللاسلكي Bluetooth MIDI',
  bleMidiDesc: 'ابحث عن أجهزة Bluetooth MIDI القريبة مثل Yamaha MD-BT01 أو CME WIDI أو أي أورغ يدعم BLE-MIDI للربط المباشر مع محرك الصوت.',
  bleMidiScanBtn: 'بحث واتصال بـ Bluetooth MIDI',
  bleMidiOpenIosBtn: 'فتح قائمة أجهزة بلوتوث MIDI',
  bleMidiScanning: 'جاري البحث عن أجهزة قريبة...',
  bleMidiDisconnectBtn: 'قطع الاتصال',
  bleMidiConnectedTo: (name) => `متصل لاسلكياً: ${name}`,
  bleMidiNotConnected: 'لا يوجد جهاز بلوتوث MIDI متصل حالياً',
  bleMidiUnsupported: 'متصفح الويب الحالي لا يدعم Web Bluetooth API. افتح متصفح Chrome أو Edge، أو استخدم تطبيق الأندرويد/الآيفون للربط المباشر.',
  bleMidiConnectErr: 'تعذر الاتصال بجهاز بلوتوث MIDI.',

  gridAria: 'شبكة أصوات العرض الحي',
  bankPrev: 'البنك السابق',
  bankNext: 'البنك التالي',
  bankMinusLabel: 'سابق',
  bankPlusLabel: 'تالي',
  changeSlotColorAria: (slot) => `تغيير لون الخانة ${slot}`,
  changeSlotColorTitle: 'تغيير لون المربع',
  pickSlotColorAria: 'اختيار لون المربع',
  colors: {
    charcoal: 'رمادي داكن',
    red: 'أحمر',
    orange: 'برتقالي',
    yellow: 'أصفر',
    green: 'أخضر',
    cyan: 'سماوي',
    blue: 'أزرق',
    purple: 'بنفسجي',
    gold: 'ذهبي',
  },

  tashreeqAria: 'علبة التشريق',
  tashreeqReset: 'تصفير',
  tashreeqResetTitle: 'تصفير التشريق',

  keyboardAria: 'كلافيي تجربة الصوت',
  monoLegato: 'أحادي / متصل',
  poly: 'متعدد',
  portamento: 'انزلاق',
  octaveShort: 'أوكتاف',
  octaveMinusAria: 'خفض الأوكتاف',
  octavePlusAria: 'رفع الأوكتاف',

  fxTitle: 'المؤثرات والتحكم بالصوت (FX)',
  backToLive: 'العودة للعزف الحي',
  noSampleLoaded: 'لا يوجد صوت محمّل',
  noSoundLoadedTitle: 'اختر صوتاً من المكتبة أو السيتات',
  previewTag: 'معاينة',
  progTag: (num) => `برنامج ${num}`,
  zonesUpper: (c) => `${c} مناطق`,
  volume: 'مستوى الصوت',
  filterVelocity: 'الفلتر (حساسية اللمس)',
  reverb: 'الصدى (Reverb)',
  chorus: 'الكورس',
  attack: 'بداية النغمة',
  release: 'تلاشي النغمة',
  glidePortamento: 'سرعة الانزلاق',
  warmEqOn: 'معادل دافئ: مفعل',
  warmEqOff: 'معادل دافئ: مغلق',
  pitchBendAria: 'مدى انحناء النغمة',
  saveBtn: 'حفظ',
  panicBtn: 'إيقاف طارئ',
  dualLayerTitle: 'دمج طبقة صوتية ثانية',
  dualLayerOn: 'مفعّلة',
  dualLayerOff: 'مغلقة',
  secondarySound: 'الصوت الثانوي',
  secondarySoundNone: 'بدون طبقة ثانية',
  layerVolume: 'مستوى الطبقة الثانية',
  allDevices: (c) => `كل الأجهزة (${c})`,
  reconnectMidi: 'إعادة اتصال MIDI',
  appVersionLabel: 'إصدار التطبيق:',
  indexedDbSafeNote: 'قاعدة بيانات الأصوات مستقلة وآمنة ولن تُمسح عند التحديث.',
  lowLatencyTitle: '⚡ وضع الاستجابة الفورية (Low Latency Mode)',
  lowLatencyDesc: 'يبقي معالج الصوت مستيقظاً بإشارة صامتة لاستجابة فورية لحظة لمس المفاتيح دون أي تأخير.',
  lowLatencyOn: 'مفعّل',
  lowLatencyOff: 'إيقاف',
  checkUpdates: 'فحص التحديثات',
  checkUpdatesTopShort: 'فحص التحديثات',
  checkingUpdates: 'جاري الفحص...',

  updateAvailableTitle: '✨ يتوفر تحديث جديد للتطبيق!',
  updateCurrentLabel: 'الإصدار الحالي',
  updateLatestLabel: 'الإصدار الجديد',
  updateNotesLabel: 'تفاصيل التحديث',
  downloadUpdateNow: '🚀 تحديث الآن',
  otaUpdatingLabel: (pct) => `جاري تجهيز التحديث... ${pct}%`,
  otaUpdateComplete: 'تم تحديث الكاش! جاري إعادة التحميل...',
  apkDownloadReadyLabel: 'بدأ تحميل ملف التحديث (APK) — ثبّته فوق التطبيق للحفاظ على كل أصواتك.',
  apkDownloadStartedMsg: 'بدأ تحميل ملف Korg-Yamaha-Pro-Latest.apk. ثبّته فوق التطبيق ولن تُمسح أصواتك.',
  webClearingCacheLabel: 'جاري مسح الكاش القديم وتحميل الإصدار الجديد...',
  otaUpdateFailed: 'تعذر تحديث التطبيق. تأكد من الاتصال بالإنترنت وحاول مرة أخرى.',
  otaCacheUnavailable: 'التخزين المؤقت للتحديث غير متاح على هذا الجهاز حالياً.',
  otaRetryBtn: 'إعادة المحاولة',
  updateDismissBtn: 'تجاهل / لاحقاً',
  closeBtn: 'إغلاق',
  updateOfflineMsg: 'لا يوجد اتصال بالإنترنت، التطبيق يعمل في وضع الحفلات الأوفلاين.',
  updateLatestToast: 'أنت تستخدم أحدث إصدار من التطبيق.',
  updateCheckErr: 'تعذر فحص التحديثات الآن.',

  toastSettingsSaved: (name) => `تم حفظ إعدادات «${name}»`,
  toastLayerEnabled: (name) => `تم تفعيل الطبقة الثانية: «${name}»`,
  toastLayerFailed: 'تعذر تحميل الطبقة الثانية.',

  transposeShort: 'ترانسبوز',
  transposeResetTitle: 'اضغط لتصفير الترانسبوز (0)',
  transposeMinusAria: 'خفض الترانسبوز نصف تون',
  transposePlusAria: 'رفع الترانسبوز نصف تون',
  octaveResetTitle: 'اضغط لتصفير الأوكتاف (0)',
  splitBtn: 'تقسيم',
  splitTitle: 'تقسيم الكلافيي يمين (Upper) ويسار (Lower)',
  splitOn: 'مفعّل',
  splitOff: 'مغلق',
  splitPointLabel: 'نقطة التقسيم',
  splitPickKeyBtn: 'اضغط مفتاحاً',
  splitPickKeyHint: 'اضغط على أي مفتاح لتحديد نقطة التقسيم',
  lowerSoundLabel: 'صوت اليسار (Lower)',
  lowerSoundNone: '— اختر صوتاً لليسار (باص / أرضية) —',
  lowerVolumeLabel: 'مستوى اليسار',
  lowerOctaveLabel: 'أوكتاف اليسار',
  upperLabel: 'يمين Upper',
  lowerLabel: 'يسار Lower',
  lowerHoldBtn: 'تثبيت الأرضية',
  lowerHoldTitle: 'تثبيت صوت اليسار (Lower Hold) حتى الضغط على كورد جديد',
  stopLowerBtn: 'إيقاف الأرضية',
  stopLowerTitle: 'إيقاف صوت الجهة اليسرى (Lower) فوراً دون التأثير على اليمين',
  splitSettingsBtn: 'إعدادات التقسيم',
  splitSettingsTitle: 'إظهار أو إخفاء إعدادات صوت اليسار ونقطة التقسيم لتوسيع الشاشة',
  lowerLockBtn: 'قفل الأرضية',
  lowerLockTitle: 'قفل صوت اليسار (Lower) بحيث يستمر متواصلاً ولا يتغير عند التبديل بين مربعات اليد اليمنى',
  soloVolShort: (pct) => `الصولو ${pct}%`,
  lowerVolShort: (pct) => `الأرضية ${pct}%`,
  hudSoloTitle: 'مستوى صوت الصولو (Upper)',
  hudLowerTitle: 'مستوى صوت الأرضية (Lower)',
  toastSplitPointSet: (n) => `تم ضبط نقطة التقسيم عند ${n}`,
  toastLowerEnabled: (name) => `تم تعيين صوت اليسار: «${name}»`,
  toastLowerFailed: 'تعذر تحميل صوت اليسار.',
  toastPackExported: (ic, sc) => `تم تصدير السيت الكامل (${ic} صوت · ${sc} عينة)`,
  toastPackShared: (ic, sc) => `جاهز للمشاركة (${ic} صوت · ${sc} عينة)`,
  toastPackExportFailed: 'فشل تصدير السيت الكامل.',
  toastPackImported: (ic, sc) => `تم استيراد السيت بنجاح (${ic} صوت · ${sc} عينة)`,
  toastPackImportFailed: 'فشل استيراد ملف السيت.',
  renameSoundTitle: 'تغيير اسم الصوت',
  renameSoundLabel: 'الاسم الجديد للصوت',
  renameSoundPlaceholder: 'اكتب اسم الصوت الجديد...',
  renameSoundBtn: 'تغيير الاسم',
  renameSoundSavedToast: (name) => `تم تغيير اسم الصوت إلى «${name}»`,
  renameSoundEmptyErr: 'يرجى إدخال اسم صالح للصوت.',
  cancelBtn: 'إلغاء',
  exportSetTopBtn: 'تصدير السيت',
  exportSetTopTitle: 'تصدير ومشاركة السيت الكامل لصديق (.jzpack)',
  exportSetShareTitle: 'سيت أصوات Juzisound TSS-2',
  exportSetShareText: (c) => `سيت أصوات كامل يحتوي على ${c} صوت مع الألوان والإعدادات`,
  toastLoadFailed: 'تعذر تحميل الصوت من المكتبة المحلية.',
  toastReadyToPlay: (name, zones) => `جاهز للعزف: «${name}» (${zones} عينة)`,
  toastSavingPermanent: (name) => `حفظ دائم داخل المكتبة: ${name}...`,
  toastSavedPermanent: (name, prog) => `تم حفظ «${name}» نهائياً برقم ${prog}`,
  toastExtractFailed: 'فشل استخراج الصوت.',
  toastDeleted: 'تم حذف الصوت من المكتبة.',
  toastEndianSwapped: 'تم عكس بايتات العينة (BE ↔ LE).',
  toastEndianFailed: 'تعذر عكس بايتات العينة.',

  browserTitle: 'متصفح السيتات والملفات',
  browserSubtitle: 'يقرأ ملفات KSC / PCG / KMP / Kontakt NKI / .Instrument / SF2 / WAV بأسمائها الحقيقية دون تحميل العينات في الذاكرة.',
  openFilesBtn: 'استيراد صوت مضغوط ZIP / متعدد',
  openFolderBtn: 'فتح مجلد صوت KMP / Kontakt',
  openingFolderStatus: 'جاري فتح مجلد العينات وقراءة الملفات...',
  openingFilesStatus: 'جاري فتح منتقي الملفات المتعددة وZIP...',
  folderEmptyErr: 'المجلد المحدد لا يحتوي على ملفات KMP أو KSF أو NKI أو .Instrument أو WAV مدعومة.',
  autoLoop: 'تكرار تلقائي',
  searchPlaceholder: 'بحث بالاسم أو البنك...',
  mergeSamples: (c) => `دمج ${c} عينة`,
  batchNamePlaceholder: 'اسم الصوت...',
  auditionBtn: 'سماع',
  auditionTitle: 'سماع ومعاينة الصوت قبل حفظه',
  stopBtn: 'إيقاف',
  playBtn: 'عزف',
  playTitle: 'فتح على الكلافيي',
  addToLibraryBtn: 'إضافة لمكتبتي',
  noSearchResults: 'لا توجد نتائج مطابقة للبحث.',
  indexingKsc: (i, t, n) => `قراءة فهرس KSC (${i}/${t}): ${n}`,
  indexingPcg: (i, t, n) => `قراءة أصوات PCG (${i}/${t}): ${n}`,
  indexingPrf: (i, t, n) => `قراءة ملفات الأداء (${i}/${t}): ${n}`,
  indexingKst: (i, t, n) => `قراءة مجموعات الكيبورد (${i}/${t}): ${n}`,
  indexingKmp: (i, t, n) => `قراءة خرائط المفاتيح KMP (${i}/${t}): ${n}`,
  indexingNki: (i, t, n) => `تحليل مكتبة Kontakt NKI (${i}/${t}): ${n}`,
  indexingZip: (n) => `قراءة فهرس الأرشيف دون استهلاك الذاكرة: ${n}...`,
  indexingSf2: (n) => `فهرسة أصوات SF2: ${n}...`,
  indexingInstrument: (n) => `تحليل ملف Instrument واستخراج الخريطة: ${n}...`,
  indexError: 'حدث خطأ أثناء فهرسة الملفات.',
  zipError: 'تعذر قراءة ملف الأرشيف.',
  sf2Error: 'تعذر تحليل ملف SF2.',
  instrumentError: 'تعذر قراءة ملف .Instrument أو استخراج عيناته الصوتية.',
  filesCountLabel: (c) => `${c} ملفات`,
  setFamilyLabel: {
    kronos: 'سيت كرونوس',
    pa3x: 'سيت أورغ 3',
    'pa4x-5x': 'سيت أورغ 4 / 5',
    'pa-mixed': 'سيت أورغ مدمج',
    kontakt: 'مكتبة Kontakt',
    generic: 'ملفات عامة',
  },
  kontaktProtectedTitle: 'تنبيه: عينات Kontakt محمية / مشفرة (.ncw / .nkx)',
  kontaktProtectedDesc: (ncw, nkx, wav) => {
    const parts: string[] = [];
    if (ncw > 0) parts.push(`${ncw} ملف NCW`);
    if (nkx > 0) parts.push(`${nkx} ملف NKX`);
    const foundTxt = parts.length > 0 ? parts.join(' و ') : 'ملفات NKI مشفرة';
    return wav > 0
      ? `تم اكتشاف ${foundTxt} (صيغة محمية لا يدعم المتصفح فك تشفيرها). لكن تتوفر ${wav} عينة WAV قابلة للعزف والتشغيل الفوري أدناه!`
      : `تم اكتشاف ${foundTxt} (صيغة Kontakt محمية ومشفرة لا يدعم المتصفح تشغيلها مباشرة). لعزفها داخل التطبيق يرجى تحويل عيناتها إلى WAV أو SF2.`;
  },
  kontaktProtectedBadge: 'مشفر NCW/NKX',
  kontaktNoWavBadge: 'بدون WAV',
  kontaktMatchedWavs: (c) => `${c} عينة WAV`,
  kontaktPlayAllWavBtn: (c) => `عزف كل الـ WAV كصوت واحد (${c})`,
  kontaktShowWavBtn: (c) => `عرض عينات WAV (${c})`,
  kontaktNoResultsHint: 'لم يُعثر على ملفات WAV أو NKI أو KMP/PCG قابلة للتشغيل داخل هذا المجلد أو الأرشيف.',

  libraryTitle: 'مكتبتي الحية',
  exportPackBtn: 'تصدير السيت لصديق',
  importPackBtn: 'استيراد سيت .jzpack',
  libImportFilesBtn: 'ملفات أصوات / سيت مضغوط',
  libImportFolderBtn: 'مجلد سيت كامل (.SET)',
  libraryEmptyLine1: 'لا توجد أصوات محفوظة في المكتبة المحلية بعد.',
  libraryEmptyLine2Before: 'انتقل إلى ',
  libraryEmptyLine2Highlight: 'متصفح السيتات والملفات',
  libraryEmptyLine2After: ' واستورد ملفاتك الحقيقية ثم اضغط «إضافة لمكتبتي».',
  zonesBadge: (c) => `${c} منطقة`,
  livePlayTitle: 'عزف مباشر',
  deleteTitle: 'حذف الصوت من المكتبة',
  inspectorEmpty: 'اختر صوتاً من المكتبة لعرض خريطة توزيع المفاتيح وموجة PCM ونقاط التكرار.',
  soundNameLabel: 'اسم الصوت',
  programNumLabel: 'رقم البرنامج',
  keyZonesTitle: 'خريطة توزيع المفاتيح (C-1 إلى G9)',
  sampleCount: (c) => `${c} عينة`,
  loopOff: 'مغلق',
  auditionZoneBtn: 'تجربة العينة',
  swapEndianBtn: (e) => `عكس BE/LE (${e})`,
  swapEndianTitle: 'عكس ترتيب البايتات إذا ظهر تشويش في عينة خام',
  lowKeyLabel: 'أدنى مفتاح',
  highKeyLabel: 'أعلى مفتاح',
  rootKeyLabel: 'المفتاح الأصلي',
  enableLoopLabel: 'تفعيل التكرار الناعم',

  pwaInstallOffline: 'تثبيت بدون إنترنت',
  pwaInstallIos: 'تثبيت للآيفون',
  pwaIosGuideTitle: 'تثبيت التطبيق على الآيفون والآيباد',
  pwaIosStep1Before: '1. اضغط على زر ',
  pwaIosStep1Bold: 'المشاركة',
  pwaIosStep1After: ' في شريط المتصفح.',
  pwaIosStep2Before: '2. اختر ',
  pwaIosStep2Bold: 'إضافة إلى الشاشة الرئيسية',
  pwaIosStep2After: ' للعمل الكامل بدون إنترنت.',
  okBtn: 'حسناً',
  offlineBadge: 'وضع عدم الاتصال — الأصوات المحفوظة تعمل بكامل الدقة',

  appIconTitle: 'أيقونة التطبيق (App Icon)',
  appIconDesc: 'اختر صورة مخصصة لتظهر كشعار في الشريط العلوي، أو حمّلها بمقاس 1024×1024 باسم app-icon.png لرفعها في public/.',
  changeAppIconBtn: 'تغيير صورة الأيقونة',
  downloadAppIconBtn: 'تحميل app-icon.png (1024×1024)',
  resetAppIconBtn: 'استعادة الافتراضية',
  toastIconSaved: 'تم حفظ صورة الأيقونة الجديدة بنجاح.',
  toastIconReset: 'تمت استعادة أيقونة الكرونوس الافتراضية.',
  toastIconDownloaded: 'تم تجهيز وتحميل ملف app-icon.png بمقاس 1024×1024.',
  toastIconFailed: 'تعذرت قراءة ملف الصورة.',

  viTitle: 'محرر الصوت والمؤثرات الاحترافي',
  viRoleUpper: 'يمين UPPER',
  viRoleLayer: 'طبقة LAYER',
  viRoleLower: 'أرضية LOWER',
  viTabVolumePan: 'Volume/Pan',
  viTabFxSend: 'FX Send',
  viTabEqGain: 'EQ Gain',
  viTabTuning: 'Tuning',
  viTabMasterFx: 'Master FX',
  viTabEasyEdit: 'Easy Edit',
  viVolumeFader: 'مستوى الصوت (Volume)',
  viGainBoost: 'تضخيم نقي (Gain Boost)',
  viGainBoostNote: 'محمي بمحدّد ذكي (Limiter) حتى 250% بدون تشويش.',
  viPan: 'Pan',
  viDry: 'Dry (خام)',
  viPlay: 'Play',
  viMute: 'Mute',
  viMaster1: 'Master 1',
  viMaster1Sub: 'صدى SmoothHall',
  viMaster2: 'Master 2',
  viMaster2Sub: 'ديلاي ستيريو',
  viMaster3: 'Master 3',
  viMaster3Sub: 'كورس / توسيع',
  viHiGain: 'Hi Gain [dB]',
  viMidGain: 'Mid Gain [dB]',
  viLowGain: 'Low Gain [dB]',
  viPbSens: 'PB Sensitivity',
  viPbSensLowerHint: 'الافتراضي 0 لحماية الأرضية من البتش بند',
  viOctTranspose: 'Oct.Transpose',
  viDetune: 'Detune',
  viMfxTitle: 'MASTER FX RACK',
  viMfx1Name: 'Reverb SmoothHall',
  viMfx2Name: 'St. Dynamic Delay',
  viMfx3Name: 'Stereo Chorus / Enhancer',
  viWetDry: 'W / D',
  viDelayTime: 'الزمن',
  viFeedback: 'التكرار',
  viToMfx1: 'إلى MFX1',
  viOn: 'On',
  viOff: 'Off',
  viAttack: 'Attack',
  viDecay: 'Decay',
  viRelease: 'Release',
  viCutoff: 'Cutoff',
  viReson: 'Reson.',
  viLfoDpt: 'Lfo Dpt',
  viLfoSpd: 'Lfo Spd',
  viLfoDel: 'Lfo Del',
  viPortamento: 'Portamento',
  viTime: 'Time',
  viResetTrack: 'Reset Track',
  viResetAllTracks: 'Reset All',
  viTrackResetToast: (name) => `تمت إعادة ضبط إعدادات «${name}»`,
  viAllTracksResetToast: 'تمت إعادة ضبط جميع الخانات للوضع الافتراضي',
  viAutoSavedBadge: 'حفظ تلقائي لكل خانة',
  viInspectorBtnTitle: 'تعديل الصوت والمؤثرات (Voice Inspector)',
  viEditLowerBtnTitle: 'تعديل صوت الأرضية (Lower)',
  viEditLayerBtnTitle: 'تعديل صوت الطبقة الثانية (Layer)',

  soloStageBtn: 'SOLO STAGE',
  soloStageTitle: 'SOLO STAGE',
  soloVibrato: 'الفيبراتو',
  soloGlide: 'الانزلاق Glide',
  soloReverb: 'الصدى Reverb',
  soloLoadSampleBtn: 'تحميل عينة (.wav/.mp3/.sf2)',
  soloClearSampleBtn: 'حذف العينة المخصصة والعودة للمحرك',
  soloJoyPitch: 'Pitch Bend',
  soloJoyUp: 'ضغط / تعبير / رشّ',
  soloJoyDown: 'فيبراتو إضافي',
  soloResetPhysics: 'إعادة ضبط فيزياء الآلة',
  soloSf2PickerTitle: 'اختر صوتاً من ملف SF2',
  soloUnsupportedFile: 'يرجى اختيار ملف .wav أو .mp3 أو .sf2.',
  soloSampleLoadErr: 'تعذر تحميل العينة المخصصة.',
  soloSampleLoadedToast: (name) => `تم تحميل العينة المخصصة: «${name}»`,
  soloSampleClearedToast: 'تم حذف العينة المخصصة والعودة لمحرك الصولو.',
  soloModeBuiltin: 'صوت التطبيق الأساسي',
  soloModeLibrary: 'صوت المكتبة',
  soloLibsBtn: (c) => (c > 0 ? `المكتبات (${c})` : 'المكتبات'),
  soloLibsModalTitle: 'المكتبات المحفوظة (SF2 / Korg .SET)',
  soloLibsModalSubtitle: 'يُضاف كل ملف كمكتبة مستقلة دون استبدال المكتبات السابقة ويعمل 100% أوفلاين.',
  soloLibAddBtn: 'استيراد مكتبة (.sf2 / .zip / .wav / .mp3)',
  soloLibsEmpty: 'لا توجد مكتبات محفوظة بعد. اضغط على «استيراد مكتبة» لإضافة ملفات SF2 أو أرشيفات Korg .SET (.zip) أو أصوات WAV/MP3.',
  soloLibCount: (c) => `${c} صوت`,
  soloLibScanning: (name) => `جاري فهرسة ${name}...`,
  soloLibLoadingSound: (name) => `جاري تحميل الصوت «${name}»...`,
  soloLibImportedToast: (name, c) => `تمت إضافة «${name}» (${c} صوت) للمكتبات المحفوظة`,
  soloLibDeletedToast: 'تم حذف المكتبة.',
  soloLibNoPlayableInZip: 'لم يتم العثور على عينات WAV/MP3/OGG/PCM/KSF/KMP داخل هذا الأرشيف.',
  soloLibUnsupported: 'صيغة غير مدعومة. اختر .sf2 أو .zip أو .set أو .wav أو .mp3.',
  soloLibEmptyHint: 'اختر صوتاً من زر «المكتبات» ليعزف حصرياً بدلاً من الصوت الأساسي.',

  aiTaqsimBtn: 'AI Taqsim',
  aiTaqsimTitle: 'مرافق التقاسيم الذكي الحي (AI Live Taqsim)',
  aiTaqsimSubtitle: 'استخلص أسلوب العزف (ناي، كمان، ساز، عود) من أي ملف صوتي ليتفاعل حياً مع صوت المغني في الموال.',
  aiTaqsimTabImport: 'تدريب الأسلوب',
  aiTaqsimTabLive: 'التحكم الحي',
  aiTaqsimImportDesc: 'ارفع ملفاً صوتياً (MP3/WAV) يحتوي على تقسيم أو صولو شرقي لاستخراج النوتات، الإحساس، العُرب، وانحناءات النغمة وحفظها في مكتبتك أوفلاين.',
  aiTaqsimStyleNameLabel: 'اسم الأسلوب',
  aiTaqsimStyleNamePlaceholder: 'مثال: تقسيم ناي بياتي',
  aiTaqsimInstrumentHintLabel: 'نوع الآلة المرجعية',
  aiTaqsimHintNay: 'ناي',
  aiTaqsimHintViolin: 'كمان',
  aiTaqsimHintSaz: 'ساز',
  aiTaqsimHintOud: 'عود',
  aiTaqsimHintQanun: 'قانون',
  aiTaqsimHintOther: 'أخرى',
  aiTaqsimPickAudioBtn: 'رفع فيديو أو صوت (MP4 / MOV / MP3 / WAV) واستخراج الأسلوب',
  aiTaqsimExtracting: (pct) => `جاري تحليل النغمات والعُرب واستخراج الجمل... ${pct}%`,
  aiTaqsimLibraryTitle: (c) => `مكتبة الأساليب المحفوظة (${c})`,
  aiTaqsimLibraryEmpty: 'لا توجد أساليب محفوظة بعد. ارفع ملف تقسيم صوتي أو فيديو لاستخراج أول أسلوب عزف.',
  aiTaqsimPhrasesBadge: (c) => `${c} جملة`,
  aiTaqsimNotesBadge: (c) => `${c} نوتة`,
  aiTaqsimSelectStyleBtn: 'تفعيل للحي',
  aiTaqsimSelectedBadge: 'مفعّل',
  aiTaqsimPreviewBtn: 'معاينة',
  aiTaqsimStartMicBtn: 'تشغيل الميكروفون والمتابعة الحية',
  aiTaqsimStopMicBtn: 'إيقاف الميكروفون',
  aiTaqsimListeningBadge: 'يستمع للمغني',
  aiTaqsimReplyingBadge: 'يعزف الرد الآن',
  aiTaqsimIdleBadge: 'جاهز',
  aiTaqsimSingerPitchLabel: 'طبقة المغني الآن',
  aiTaqsimRestingNoteLabel: 'نغمة الركوز',
  aiTaqsimSuggestedMaqamLabel: 'المقام المقترح',
  aiTaqsimApplyScaleBtn: 'تطبيق التشريق',
  aiTaqsimScaleAppliedToast: (m) => `تم تطبيق تشريق مقام ${m}`,
  aiTaqsimAutoReplyLabel: 'رد تلقائي بعد سكون 500ms',
  aiTaqsimAutoReplyHint: 'ينتظر توقف الفنان 500ms ثم يحاسبه بجملة متوافقة مع نغمة الركوز والمقام.',
  aiTaqsimVoiceSelectLabel: 'الصوت / الآلة للرد الحي (من مكتبة التطبيق)',
  aiTaqsimVoiceCurrentDefault: '— الصوت النشط حالياً في الأورغ —',
  aiTaqsimMidiOutLabel: 'إخراج USB MIDI خارجي (اختياري)',
  aiTaqsimMidiOutInternalOnly: 'المحرك الداخلي فقط',
  aiTaqsimBleOutLabel: 'إرسال الرد عبر Bluetooth MIDI أيضاً',
  aiTaqsimSilenceSensLabel: 'حساسية الميكروفون / عتبة السكون',
  aiTaqsimTriggerReplyBtn: 'رد يدوي الآن',
  aiTaqsimStopReplyBtn: 'إيقاف الرد',
  aiTaqsimResetMaqamBtn: 'تصفير التحليل',
  aiTaqsimNeedStyleWarning: 'اختر أسلوب تقسيم من تبويب «تدريب الأسلوب» أو ارفع فيديو/ملفاً صوتياً لتفعيل الردود الحية.',
  aiTaqsimMicDeniedErr: 'تم رفض صلاحية الميكروفون. اسمح بالوصول للميكروفون من إعدادات المتصفح/الجهاز.',
  aiTaqsimMicUnsupportedErr: 'هذا المتصفح لا يدعم التقاط الصوت عبر الميكروفون.',
  aiTaqsimExtractOkToast: (name, p) => `تم حفظ أسلوب «${name}» (${p} جملة موسيقية)`,
  aiTaqsimExtractErr: 'تعذر استخراج الجمل الموسيقية من هذا الملف الصوتي أو الفيديو.',
  aiTaqsimDeletedToast: 'تم حذف الأسلوب من المكتبة.',
  aiTaqsimOfflineBadge: 'معالجة محلية 100% أوفلاين بدون API',
  aiTaqsimStageIntro: '1. مقدمة أصلية',
  aiTaqsimStageListening: '2. يستمع للفنان',
  aiTaqsimStageReplying: '3. يرد الذكاء الاصطناعي',
  aiTaqsimStartMawwalBtn: 'بدء الموال (مقدمة ← استماع ← رد)',
  aiTaqsimStopMawwalBtn: 'إيقاف الموال',
  aiTaqsimPadBadge: 'AI TAQSIM',
  aiTaqsimPadTapToStart: 'اضغط لبدء الموال (مقدمة ← استماع ← رد)',
  aiTaqsimPadTapToStop: 'اضغط لإيقاف الموال',
  aiTaqsimAssignPadLabel: 'تثبيت على Pad:',
  aiTaqsimAssignPadNone: 'بدون تثبيت (زر AI Taqsim فقط)',
  aiTaqsimTurnLabel: (n) => `رد #${n}`,
};

const EN: Translations = {
  scaleToggle: 'Scale',
  scaleToggleTitle: 'Show or hide the 1-octave scale tuning bar (tuning stays active in audio)',
  keysToggle: 'Keys',
  keysToggleTitle: 'Show or hide the bottom touch keyboard',
  superArt: 'Articulation',
  superArtTitle: 'Live Articulation — also linked to Modulation Wheel CC1',
  fxBtn: 'Effects FX',
  fxBtnShort: 'FX',
  setsBtn: 'Sets',
  libraryBtn: (c) => `Library (${c})`,
  midiConnectedShort: 'USB MIDI',
  midiDisconnectedShort: 'NO MIDI',
  midiConnected: (names) => (names ? `USB MIDI Connected: ${names}` : 'USB MIDI Connected'),
  midiDisconnected: 'MIDI Disconnected',
  midiNoDevices: 'No MIDI device detected',
  midiUnsupported: 'Web MIDI not supported in this browser',
  midiError: 'Failed to connect MIDI device',
  langBtnLabel: 'EN / AR',
  langBtnTitle: 'Switch language between English and Arabic',
  fullscreenEnterTitle: 'Enter fullscreen mode',
  fullscreenExitTitle: 'Exit fullscreen mode',
  hideBarsTitle: 'Hide all bars and expand the 16 pads to full screen',
  showBarsTitle: 'Restore top, bank, and keyboard bars',
  appBrandEmpty: 'Juzisound TSS-2',

  bleMidiBtn: 'BLE MIDI',
  bleMidiBtnTitle: 'Connect wirelessly via Bluetooth MIDI (Yamaha MD-BT01 / CME WIDI)',
  bleMidiTitle: 'Wireless Bluetooth MIDI',
  bleMidiDesc: 'Scan for nearby BLE-MIDI devices such as Yamaha MD-BT01, CME WIDI, or wireless keyboards to connect straight to the audio engine.',
  bleMidiScanBtn: 'Scan & Connect BLE-MIDI',
  bleMidiOpenIosBtn: 'Open Bluetooth MIDI Picker',
  bleMidiScanning: 'Scanning for nearby devices...',
  bleMidiDisconnectBtn: 'Disconnect',
  bleMidiConnectedTo: (name) => `Connected wirelessly: ${name}`,
  bleMidiNotConnected: 'No Bluetooth MIDI device connected',
  bleMidiUnsupported: 'Web Bluetooth API is unavailable in this browser. Use Chrome/Edge or the native Android/iOS app for direct BLE-MIDI.',
  bleMidiConnectErr: 'Could not connect to the Bluetooth MIDI device.',

  gridAria: 'Live Set List 16-Slot Grid',
  bankPrev: 'Previous Bank',
  bankNext: 'Next Bank',
  bankMinusLabel: 'Bank-',
  bankPlusLabel: 'Bank+',
  changeSlotColorAria: (slot) => `Change color of slot ${slot}`,
  changeSlotColorTitle: 'Change tile color',
  pickSlotColorAria: 'Choose tile color',
  colors: {
    charcoal: 'Charcoal',
    red: 'Red',
    orange: 'Orange',
    yellow: 'Yellow',
    green: 'Green',
    cyan: 'Cyan',
    blue: 'Blue',
    purple: 'Purple',
    gold: 'Gold',
  },

  tashreeqAria: 'Scale Tuning Octave',
  tashreeqReset: 'Reset',
  tashreeqResetTitle: 'Reset all quarter-tone tuning',

  keyboardAria: 'Playable Test Keyboard',
  monoLegato: 'Mono / Legato',
  poly: 'Poly',
  portamento: 'Portamento',
  octaveShort: 'OCT',
  octaveMinusAria: 'Octave Down',
  octavePlusAria: 'Octave Up',

  fxTitle: 'Effects & Engine Control (FX)',
  backToLive: 'Back to Live Stage',
  noSampleLoaded: 'NO SAMPLE LOADED',
  noSoundLoadedTitle: 'Select a sound from Library or Sets',
  previewTag: 'PREVIEW',
  progTag: (num) => `PROG ${num}`,
  zonesUpper: (c) => `${c} ZONES`,
  volume: 'Volume',
  filterVelocity: 'Filter (Velocity)',
  reverb: 'Reverb',
  chorus: 'Chorus',
  attack: 'Attack',
  release: 'Release',
  glidePortamento: 'Glide (Portamento)',
  warmEqOn: 'Warm EQ: ON',
  warmEqOff: 'Warm EQ: OFF',
  pitchBendAria: 'Pitch Bend Range',
  saveBtn: 'Save',
  panicBtn: 'Panic',
  dualLayerTitle: 'Dual Layer (Second Sound)',
  dualLayerOn: 'Active',
  dualLayerOff: 'Off',
  secondarySound: 'Layer Sound',
  secondarySoundNone: 'No secondary layer',
  layerVolume: 'Layer Volume',
  allDevices: (c) => `All Devices (${c})`,
  reconnectMidi: 'Reconnect MIDI',
  appVersionLabel: 'App Version:',
  indexedDbSafeNote: 'Your saved sound library is stored separately and will never be erased during updates.',
  lowLatencyTitle: '⚡ Low Latency Mode',
  lowLatencyDesc: 'Runs a silent keep-alive oscillator so the mobile audio engine stays awake for zero-delay note response.',
  lowLatencyOn: 'ON',
  lowLatencyOff: 'OFF',
  checkUpdates: 'Check for Updates',
  checkUpdatesTopShort: 'Updates',
  checkingUpdates: 'Checking...',

  updateAvailableTitle: '✨ New App Update Available!',
  updateCurrentLabel: 'Current Version',
  updateLatestLabel: 'New Version',
  updateNotesLabel: 'Release Notes',
  downloadUpdateNow: '🚀 Update Now',
  otaUpdatingLabel: (pct) => `Preparing update... ${pct}%`,
  otaUpdateComplete: 'Cache cleared! Reloading latest version...',
  apkDownloadReadyLabel: 'Downloading Korg-Yamaha-Pro-Latest.apk — install over current app to keep all sounds.',
  apkDownloadStartedMsg: 'Downloading Korg-Yamaha-Pro-Latest.apk. Install over the app to keep all your sounds.',
  webClearingCacheLabel: 'Clearing old cache & loading the new version...',
  otaUpdateFailed: 'Failed to update the app. Check your internet connection and retry.',
  otaCacheUnavailable: 'In-app update cache is unavailable on this WebView.',
  otaRetryBtn: 'Retry',
  updateDismissBtn: 'Dismiss / Later',
  closeBtn: 'Close',
  updateOfflineMsg: 'No internet connection. The app is running in offline live mode.',
  updateLatestToast: 'You are using the latest version of the app.',
  updateCheckErr: 'Unable to check for updates right now.',

  toastSettingsSaved: (name) => `Saved settings for "${name}"`,
  toastLayerEnabled: (name) => `Dual layer enabled: "${name}"`,
  toastLayerFailed: 'Could not load secondary layer.',

  transposeShort: 'TRANS',
  transposeResetTitle: 'Click to reset transpose (0)',
  transposeMinusAria: 'Transpose down one semitone',
  transposePlusAria: 'Transpose up one semitone',
  octaveResetTitle: 'Click to reset octave (0)',
  splitBtn: 'Split',
  splitTitle: 'Keyboard Split: Right (Upper) / Left (Lower)',
  splitOn: 'ON',
  splitOff: 'OFF',
  splitPointLabel: 'Split Point',
  splitPickKeyBtn: 'Tap Key',
  splitPickKeyHint: 'Press any key to set the split point',
  lowerSoundLabel: 'Lower Sound',
  lowerSoundNone: '— Select Left Hand Sound (Bass / Pad) —',
  lowerVolumeLabel: 'Lower Vol',
  lowerOctaveLabel: 'Lower Oct',
  upperLabel: 'Upper',
  lowerLabel: 'Lower',
  lowerHoldBtn: 'Lower Hold',
  lowerHoldTitle: 'Latch left-hand Lower chord until a new Lower chord is played',
  stopLowerBtn: 'Stop Lower',
  stopLowerTitle: 'Fade out left-hand Lower sound immediately (20ms) without affecting Upper',
  splitSettingsBtn: 'Split Setup',
  splitSettingsTitle: 'Show or hide Lower sound, split point, volume, and octave settings',
  lowerLockBtn: 'Lower Lock',
  lowerLockTitle: 'Lock Lower channel so left-hand sound keeps playing unchanged while switching Upper pads',
  soloVolShort: (pct) => `Solo ${pct}%`,
  lowerVolShort: (pct) => `Lower ${pct}%`,
  hudSoloTitle: 'Solo Volume (Upper)',
  hudLowerTitle: 'Lower Volume (Left Hand)',
  toastSplitPointSet: (n) => `Split point set to ${n}`,
  toastLowerEnabled: (name) => `Lower sound assigned: "${name}"`,
  toastLowerFailed: 'Could not load lower sound.',
  toastPackExported: (ic, sc) => `Exported full sound pack (${ic} sounds · ${sc} samples)`,
  toastPackShared: (ic, sc) => `Ready to share (${ic} sounds · ${sc} samples)`,
  toastPackExportFailed: 'Failed to export sound pack.',
  toastPackImported: (ic, sc) => `Imported sound pack (${ic} sounds · ${sc} samples)`,
  toastPackImportFailed: 'Failed to import sound pack file.',
  renameSoundTitle: 'Rename Sound',
  renameSoundLabel: 'New Sound Name',
  renameSoundPlaceholder: 'Enter a new name...',
  renameSoundBtn: 'Rename Sound',
  renameSoundSavedToast: (name) => `Renamed sound to "${name}"`,
  renameSoundEmptyErr: 'Please enter a valid sound name.',
  cancelBtn: 'Cancel',
  exportSetTopBtn: 'Export Set',
  exportSetTopTitle: 'Export & share full sound pack (.jzpack)',
  exportSetShareTitle: 'Juzisound TSS-2 Sound Pack',
  exportSetShareText: (c) => `Complete sound pack with ${c} sounds, colors & FX settings`,
  toastLoadFailed: 'Could not load sound from local library.',
  toastReadyToPlay: (name, zones) => `Ready to play: "${name}" (${zones} samples)`,
  toastSavingPermanent: (name) => `Saving permanently to library: ${name}...`,
  toastSavedPermanent: (name, prog) => `Saved "${name}" permanently at slot ${prog}`,
  toastExtractFailed: 'Failed to extract sound.',
  toastDeleted: 'Sound deleted from library.',
  toastEndianSwapped: 'Swapped sample byte order (BE ↔ LE).',
  toastEndianFailed: 'Could not swap sample byte order.',

  browserTitle: 'Korg Kronos / Pa Set & SF2 / WAV Browser',
  browserSubtitle: 'Reads KSC / PCG / KMP / Kontakt NKI / .Instrument / SF2 / WAV with real patch names without loading PCM audio into RAM.',
  openFilesBtn: 'Import ZIP / Multi-File',
  openFolderBtn: 'Open KMP / Kontakt Folder',
  openingFolderStatus: 'Opening sample folder and scanning files...',
  openingFilesStatus: 'Opening multi-file & ZIP picker...',
  folderEmptyErr: 'The selected folder contains no supported KMP, KSF, NKI, .Instrument, or WAV files.',
  autoLoop: 'Auto Loop',
  searchPlaceholder: 'Search by name or bank...',
  mergeSamples: (c) => `Merge ${c} samples`,
  batchNamePlaceholder: 'Sound name...',
  auditionBtn: 'Preview',
  auditionTitle: 'Preview sound before saving',
  stopBtn: 'Stop',
  playBtn: 'Play',
  playTitle: 'Open on live keyboard',
  addToLibraryBtn: 'Add to Library',
  noSearchResults: 'No matching results found.',
  indexingKsc: (i, t, n) => `Reading KSC index (${i}/${t}): ${n}`,
  indexingPcg: (i, t, n) => `Reading PCG programs (${i}/${t}): ${n}`,
  indexingPrf: (i, t, n) => `Reading Perform banks (${i}/${t}): ${n}`,
  indexingKst: (i, t, n) => `Reading Keyboard Sets (${i}/${t}): ${n}`,
  indexingKmp: (i, t, n) => `Reading KMP keymaps (${i}/${t}): ${n}`,
  indexingNki: (i, t, n) => `Analyzing Kontakt NKI (${i}/${t}): ${n}`,
  indexingZip: (n) => `Indexing archive lazily: ${n}...`,
  indexingSf2: (n) => `Indexing SF2 presets: ${n}...`,
  indexingInstrument: (n) => `Analyzing .Instrument file: ${n}...`,
  indexError: 'Error occurred while indexing files.',
  zipError: 'Could not read ZIP / SET archive.',
  sf2Error: 'Could not parse SF2 SoundFont file.',
  instrumentError: 'Could not parse .Instrument file or extract playable audio.',
  filesCountLabel: (c) => `${c} files`,
  setFamilyLabel: {
    kronos: 'Kronos Set',
    pa3x: 'Pa3X Set',
    'pa4x-5x': 'Pa4X / Pa5X Set',
    'pa-mixed': 'Mixed Pa Set',
    kontakt: 'Kontakt Library',
    generic: 'General Files',
  },
  kontaktProtectedTitle: 'Notice: Protected / Encrypted Kontakt Samples (.ncw / .nkx)',
  kontaktProtectedDesc: (ncw, nkx, wav) => {
    const parts: string[] = [];
    if (ncw > 0) parts.push(`${ncw} NCW`);
    if (nkx > 0) parts.push(`${nkx} NKX`);
    const foundTxt = parts.length > 0 ? parts.join(' & ') : 'encrypted NKI patch data';
    return wav > 0
      ? `Detected ${foundTxt} (proprietary format not directly decodable in the browser). However, ${wav} playable WAV samples are listed below and ready to play immediately!`
      : `Detected ${foundTxt} (proprietary encrypted Kontakt format not playable directly in the browser). Convert samples to WAV or SF2 to play them here.`;
  },
  kontaktProtectedBadge: 'Encrypted NCW/NKX',
  kontaktNoWavBadge: 'No WAV',
  kontaktMatchedWavs: (c) => `${c} WAV`,
  kontaktPlayAllWavBtn: (c) => `Map & Play All WAV (${c})`,
  kontaktShowWavBtn: (c) => `Show WAV Samples (${c})`,
  kontaktNoResultsHint: 'No playable WAV, NKI, KMP, or PCG files were found inside this folder or archive.',

  libraryTitle: 'Saved Live Library',
  exportPackBtn: 'Export Set',
  importPackBtn: 'Import .jzpack',
  libImportFilesBtn: 'Sound Files / ZIP',
  libImportFolderBtn: 'Full Folder (.SET)',
  libraryEmptyLine1: 'No sounds are saved in your local library yet.',
  libraryEmptyLine2Before: 'Open ',
  libraryEmptyLine2Highlight: 'Sets & Files Browser',
  libraryEmptyLine2After: ', import your real files, then tap "Add to Library".',
  zonesBadge: (c) => `${c} Zones`,
  livePlayTitle: 'Play Live',
  deleteTitle: 'Delete sound from library',
  inspectorEmpty: 'Select a sound from the library to inspect its Key Zones, PCM waveform, and loop points.',
  soundNameLabel: 'Sound Name',
  programNumLabel: 'Program Number',
  keyZonesTitle: 'Key Zone Map (C-1 to G9)',
  sampleCount: (c) => `${c} samples`,
  loopOff: 'Off',
  auditionZoneBtn: 'Audition Sample',
  swapEndianBtn: (e) => `Swap BE/LE (${e})`,
  swapEndianTitle: 'Invert 16-bit byte order if a raw Korg sample sounds noisy',
  lowKeyLabel: 'Low Key',
  highKeyLabel: 'High Key',
  rootKeyLabel: 'Root Key',
  enableLoopLabel: 'Enable smooth loop',

  pwaInstallOffline: 'Install Offline',
  pwaInstallIos: 'Install iOS',
  pwaIosGuideTitle: 'Install on iPhone / iPad',
  pwaIosStep1Before: '1. Tap the ',
  pwaIosStep1Bold: 'Share',
  pwaIosStep1After: ' button in Safari.',
  pwaIosStep2Before: '2. Choose ',
  pwaIosStep2Bold: 'Add to Home Screen',
  pwaIosStep2After: ' for full offline live use.',
  okBtn: 'OK',
  offlineBadge: 'Offline Mode — Saved sounds play at full quality',

  appIconTitle: 'App Icon',
  appIconDesc: 'Pick a custom image to display in the top bar, or download it at 1024×1024 as app-icon.png for public/.',
  changeAppIconBtn: 'Change App Icon',
  downloadAppIconBtn: 'Download app-icon.png (1024×1024)',
  resetAppIconBtn: 'Reset Default',
  toastIconSaved: 'Custom app icon saved.',
  toastIconReset: 'Default Kronos app icon restored.',
  toastIconDownloaded: 'Downloaded app-icon.png at 1024×1024.',
  toastIconFailed: 'Could not read image file.',

  viTitle: 'Voice Inspector & DSP Editor',
  viRoleUpper: 'UPPER',
  viRoleLayer: 'LAYER',
  viRoleLower: 'LOWER',
  viTabVolumePan: 'Volume/Pan',
  viTabFxSend: 'FX Send',
  viTabEqGain: 'EQ Gain',
  viTabTuning: 'Tuning',
  viTabMasterFx: 'Master FX',
  viTabEasyEdit: 'Easy Edit',
  viVolumeFader: 'Volume Fader',
  viGainBoost: 'Clean Gain Boost',
  viGainBoostNote: 'Protected by a safety limiter up to 250% with zero clipping.',
  viPan: 'Pan',
  viDry: 'Dry',
  viPlay: 'Play',
  viMute: 'Mute',
  viMaster1: 'Master 1',
  viMaster1Sub: 'SmoothHall Rev',
  viMaster2: 'Master 2',
  viMaster2Sub: 'Dynamic Delay',
  viMaster3: 'Master 3',
  viMaster3Sub: 'Chorus / Wide',
  viHiGain: 'Hi Gain [dB]',
  viMidGain: 'Mid Gain [dB]',
  viLowGain: 'Low Gain [dB]',
  viPbSens: 'PB Sensitivity',
  viPbSensLowerHint: 'Default 0 protects Lower/Pad from Pitch Bend',
  viOctTranspose: 'Oct.Transpose',
  viDetune: 'Detune',
  viMfxTitle: 'MASTER FX RACK',
  viMfx1Name: 'Reverb SmoothHall',
  viMfx2Name: 'St. Dynamic Delay',
  viMfx3Name: 'Stereo Chorus / Enhancer',
  viWetDry: 'W / D',
  viDelayTime: 'Time',
  viFeedback: 'Feedback',
  viToMfx1: 'to MFX1',
  viOn: 'On',
  viOff: 'Off',
  viAttack: 'Attack',
  viDecay: 'Decay',
  viRelease: 'Release',
  viCutoff: 'Cutoff',
  viReson: 'Reson.',
  viLfoDpt: 'Lfo Dpt',
  viLfoSpd: 'Lfo Spd',
  viLfoDel: 'Lfo Del',
  viPortamento: 'Portamento',
  viTime: 'Time',
  viResetTrack: 'Reset Track',
  viResetAllTracks: 'Reset All',
  viTrackResetToast: (name) => `Reset DSP settings for "${name}"`,
  viAllTracksResetToast: 'All track DSP settings reset to defaults',
  viAutoSavedBadge: 'Auto-saved per slot',
  viInspectorBtnTitle: 'Edit Voice & DSP (Voice Inspector)',
  viEditLowerBtnTitle: 'Edit Lower Sound DSP',
  viEditLayerBtnTitle: 'Edit Layer Sound DSP',

  soloStageBtn: 'SOLO STAGE',
  soloStageTitle: 'SOLO STAGE',
  soloVibrato: 'Vibrato',
  soloGlide: 'Glide',
  soloReverb: 'Reverb',
  soloLoadSampleBtn: 'Load Sample (.wav/.mp3/.sf2)',
  soloClearSampleBtn: 'Clear custom sample',
  soloJoyPitch: 'Pitch Bend',
  soloJoyUp: 'Expr / Growl / Rash',
  soloJoyDown: 'Vibrato Bloom',
  soloResetPhysics: 'Reset instrument physics',
  soloSf2PickerTitle: 'Pick SF2 Preset',
  soloUnsupportedFile: 'Please select a .wav, .mp3, or .sf2 file.',
  soloSampleLoadErr: 'Failed to load custom sample.',
  soloSampleLoadedToast: (name) => `Custom sample loaded: "${name}"`,
  soloSampleClearedToast: 'Custom sample cleared — restored physics engine.',
  soloModeBuiltin: 'Built-in',
  soloModeLibrary: 'Library Sample',
  soloLibsBtn: (c) => (c > 0 ? `Libraries (${c})` : 'Libraries'),
  soloLibsModalTitle: 'Saved Libraries (SF2 / Korg .SET)',
  soloLibsModalSubtitle: 'Every imported file is appended offline without overwriting previous libraries.',
  soloLibAddBtn: 'Import Library (.sf2 / .zip / .wav / .mp3)',
  soloLibsEmpty: 'No saved libraries yet. Tap "Import Library" to add SF2 SoundFonts, Korg .SET (.zip) archives, or WAV/MP3 sounds.',
  soloLibCount: (c) => `${c} sounds`,
  soloLibScanning: (name) => `Indexing ${name}...`,
  soloLibLoadingSound: (name) => `Loading "${name}"...`,
  soloLibImportedToast: (name, c) => `Saved "${name}" (${c} sounds) to Libraries`,
  soloLibDeletedToast: 'Library deleted.',
  soloLibNoPlayableInZip: 'No playable WAV/MP3/OGG/PCM/KSF/KMP files found inside this archive.',
  soloLibUnsupported: 'Unsupported file. Pick .sf2, .zip, .set, .wav, or .mp3.',
  soloLibEmptyHint: 'Pick a sound from Libraries to play exclusively instead of the built-in synth.',

  aiTaqsimBtn: 'AI Taqsim',
  aiTaqsimTitle: 'AI Live Taqsim & Style Companion',
  aiTaqsimSubtitle: 'Extract playing style (Ney, Violin, Saz, Oud) from any audio clip to answer a live singer during mawwal.',
  aiTaqsimTabImport: 'Import Style',
  aiTaqsimTabLive: 'Live Companion',
  aiTaqsimImportDesc: 'Upload an MP3/WAV solo or taqsim recording to extract notes, velocity, phrasing, and microtonal pitch-bend curves offline.',
  aiTaqsimStyleNameLabel: 'Style Name',
  aiTaqsimStyleNamePlaceholder: 'e.g. Bayati Ney Taqsim',
  aiTaqsimInstrumentHintLabel: 'Reference Instrument',
  aiTaqsimHintNay: 'Ney',
  aiTaqsimHintViolin: 'Violin',
  aiTaqsimHintSaz: 'Saz',
  aiTaqsimHintOud: 'Oud',
  aiTaqsimHintQanun: 'Qanun',
  aiTaqsimHintOther: 'Other',
  aiTaqsimPickAudioBtn: 'Upload Video or Audio (MP4 / MOV / MP3 / WAV) & Extract',
  aiTaqsimExtracting: (pct) => `Extracting notes, vibrato & phrases... ${pct}%`,
  aiTaqsimLibraryTitle: (c) => `Saved Style Library (${c})`,
  aiTaqsimLibraryEmpty: 'No saved styles yet. Upload a taqsim video or audio file to extract your first style.',
  aiTaqsimPhrasesBadge: (c) => `${c} phrases`,
  aiTaqsimNotesBadge: (c) => `${c} notes`,
  aiTaqsimSelectStyleBtn: 'Use Live',
  aiTaqsimSelectedBadge: 'Active',
  aiTaqsimPreviewBtn: 'Preview',
  aiTaqsimStartMicBtn: 'Start Live Mic Tracking',
  aiTaqsimStopMicBtn: 'Stop Mic',
  aiTaqsimListeningBadge: 'Listening',
  aiTaqsimReplyingBadge: 'Replying Live',
  aiTaqsimIdleBadge: 'Standby',
  aiTaqsimSingerPitchLabel: 'Singer Pitch',
  aiTaqsimRestingNoteLabel: 'Resting Note',
  aiTaqsimSuggestedMaqamLabel: 'Suggested Maqam',
  aiTaqsimApplyScaleBtn: 'Apply Scale',
  aiTaqsimScaleAppliedToast: (m) => `Applied quarter-tone tuning for ${m}`,
  aiTaqsimAutoReplyLabel: 'Auto-reply after 500ms silence',
  aiTaqsimAutoReplyHint: 'Waits for a 500ms vocal pause, then generates a response transposed to the singer’s resting note & maqam.',
  aiTaqsimVoiceSelectLabel: 'Reply Voice / Instrument (from Library)',
  aiTaqsimVoiceCurrentDefault: '— Current Active Keyboard Sound —',
  aiTaqsimMidiOutLabel: 'External USB MIDI Output (Optional)',
  aiTaqsimMidiOutInternalOnly: 'Internal Audio Engine Only',
  aiTaqsimBleOutLabel: 'Also send replies via Bluetooth MIDI',
  aiTaqsimSilenceSensLabel: 'Mic Sensitivity / Silence Threshold',
  aiTaqsimTriggerReplyBtn: 'Trigger Reply Now',
  aiTaqsimStopReplyBtn: 'Stop Reply',
  aiTaqsimResetMaqamBtn: 'Reset Analysis',
  aiTaqsimNeedStyleWarning: 'Select or upload a style in "Import Style" to enable live Taqsim replies.',
  aiTaqsimMicDeniedErr: 'Microphone access denied. Enable mic permission in browser/device settings.',
  aiTaqsimMicUnsupportedErr: 'Microphone capture is not supported in this browser.',
  aiTaqsimExtractOkToast: (name, p) => `Saved style "${name}" (${p} phrases)`,
  aiTaqsimExtractErr: 'Failed to extract phrases from this video or audio file.',
  aiTaqsimDeletedToast: 'Style deleted from library.',
  aiTaqsimOfflineBadge: '100% Local Offline DSP — Zero API',
  aiTaqsimStageIntro: '1. Original Intro',
  aiTaqsimStageListening: '2. Listening',
  aiTaqsimStageReplying: '3. AI Replying',
  aiTaqsimStartMawwalBtn: 'Start Mawwal (Intro → Listen → Reply)',
  aiTaqsimStopMawwalBtn: 'Stop Mawwal',
  aiTaqsimPadBadge: 'AI TAQSIM',
  aiTaqsimPadTapToStart: 'Tap to start Mawwal (Intro → Listen → Reply)',
  aiTaqsimPadTapToStop: 'Tap to stop Mawwal',
  aiTaqsimAssignPadLabel: 'Pin to Pad:',
  aiTaqsimAssignPadNone: 'Unpinned (AI Taqsim button only)',
  aiTaqsimTurnLabel: (n) => `Reply #${n}`,
};

interface LanguageContextValue {
  lang: AppLang;
  isRtl: boolean;
  t: Translations;
  setLang: (lang: AppLang) => void;
  toggleLang: () => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readInitialLang(): AppLang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'ar') return saved;
  } catch {
    // ignore storage errors
  }
  return 'ar';
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLang>(readInitialLang);

  useEffect(() => {
    const dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  const setLang = useCallback((next: AppLang) => setLangState(next), []);
  const toggleLang = useCallback(() => setLangState((prev) => (prev === 'ar' ? 'en' : 'ar')), []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      isRtl: lang === 'ar',
      t: lang === 'ar' ? AR : EN,
      setLang,
      toggleLang,
    }),
    [lang, setLang, toggleLang]
  );

  return React.createElement(LanguageContext.Provider, { value }, children);
};

export function useI18n(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useI18n must be used inside LanguageProvider');
  return ctx;
}
