import React, { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { useI18n } from '../i18n/translations';

export const PWAInstallButton: React.FC = () => {
  const { t } = useI18n();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-[#4D3F1E] text-[#F3D37A] hover:border-[#D4AF37] hover:bg-[#1A160D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>{t.pwaInstallOffline}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-[#4D3F1E] text-[#F3D37A] hover:border-[#D4AF37] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t.pwaInstallIos}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-sm rounded-lg border border-[#5A4820] bg-[#111015] p-5 text-[#F2EFE7]">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-[#F3D37A]">{t.pwaIosGuideTitle}</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-[#9E947A] hover:text-[#F3D37A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-[#D8CFAF] leading-relaxed">
                {t.pwaIosStep1Before}
                <strong>{t.pwaIosStep1Bold}</strong>
                {t.pwaIosStep1After}
                <br />
                {t.pwaIosStep2Before}
                <strong>{t.pwaIosStep2Bold}</strong>
                {t.pwaIosStep2After}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full py-2 rounded bg-[#D4AF37] text-[#09090B] text-sm font-bold cursor-pointer"
              >
                {t.okBtn}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineBadge: React.FC = () => {
  const { t, isRtl } = useI18n();
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      className={`fixed bottom-4 ${
        isRtl ? 'left-4' : 'right-4'
      } z-50 flex items-center gap-2 rounded border border-[#A8862A] bg-[#17130A] px-3 py-1.5 text-xs font-semibold text-[#F6D66E] shadow-lg`}
    >
      <WifiOff className="w-3.5 h-3.5" />
      <span>{t.offlineBadge}</span>
    </div>
  );
};
