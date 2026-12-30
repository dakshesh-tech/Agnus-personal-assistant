import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'row' | 'compact';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'row' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    if (variant === 'compact') {
      return (
        <button
          type="button"
          onClick={() => void install()}
          className="flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-[#181818] px-3 py-2.5 text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:text-white"
        >
          <Download className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--agnus-accent)' }} />
          <span className="truncate">Install Agnus</span>
        </button>
      );
    }
    return (
      <div className="flex items-center justify-between gap-4 py-4">
        <div>
          <p className="text-sm font-medium text-white">Install on device</p>
          <p className="mt-0.5 text-xs text-zinc-400">
            Add Agnus to your home screen for a quiet, full-screen experience.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void install()}
          className="shrink-0 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-black transition active:scale-[0.98]"
          style={{ backgroundColor: 'var(--agnus-accent)' }}
        >
          <Download className="h-3.5 w-3.5" />
          Install
        </button>
      </div>
    );
  }

  if (isIOS) {
    return (
      <>
        {variant === 'compact' ? (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-[#181818] px-3 py-2.5 text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:text-white"
          >
            <Download className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--agnus-accent)' }} />
            <span className="truncate">Install on iOS</span>
          </button>
        ) : (
          <div className="flex items-center justify-between gap-4 py-4">
            <div>
              <p className="text-sm font-medium text-white">Install on iPhone or iPad</p>
              <p className="mt-0.5 text-xs text-zinc-400">
                Save Agnus directly to your home screen using Safari.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="shrink-0 rounded-xl border border-white/12 bg-[#181818] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#222222]"
            >
              How to install
            </button>
          </div>
        )}

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-5 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#141414] p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">Add Agnus to Home Screen</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/5 hover:text-white"
                  aria-label="Close instructions"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-3 text-sm leading-relaxed text-zinc-300">
                <li className="flex items-start gap-2.5">
                  <span className="tabular-nums text-zinc-500">1.</span>
                  <span>
                    Tap the <Share className="mx-0.5 inline h-3.5 w-3.5 text-zinc-200" /> Share button in Safari’s toolbar.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="tabular-nums text-zinc-500">2.</span>
                  <span>Scroll down and select <strong className="font-medium text-white">Add to Home Screen</strong>.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="tabular-nums text-zinc-500">3.</span>
                  <span>Tap <strong className="font-medium text-white">Add</strong> to launch Agnus like a native app.</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full rounded-xl bg-white/10 py-2.5 text-sm font-medium text-white transition hover:bg-white/15"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
