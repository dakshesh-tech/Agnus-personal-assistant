import React, { useState } from 'react';
import { AgnusMark } from './AgnusMark';
import { signInWithGoogle } from '../lib/firebase';
import { PWAInstallButton } from './PWAInstallButton';

export const AuthGate: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError(null);
      } else if (code === 'auth/popup-blocked') {
        setError('Your browser blocked the sign-in window. Allow pop-ups for this site and try again.');
      } else {
        setError('Could not sign in with Google. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-black px-6 py-10 text-white">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2.5">
          <AgnusMark size={26} />
          <span className="text-base font-semibold tracking-tight text-white">Agnus</span>
        </div>
        <span className="text-xs text-zinc-500">Private companion</span>
      </div>

      <main className="mx-auto my-auto flex w-full max-w-md flex-col items-center py-12 text-center animate-agnus-in">
        <AgnusMark size={64} className="mb-8" />

        <h1
          className="text-3xl font-semibold tracking-tight text-white sm:text-4xl"
          style={{ textWrap: 'balance' }}
        >
          A quiet place to think clearly.
        </h1>

        <p className="mt-4 max-w-sm text-[15px] leading-relaxed text-zinc-400">
          Talk through your day, relationships, habits, and decisions. Every midnight, Agnus turns those conversations into an honest personal journal.
        </p>

        <button
          type="button"
          onClick={() => void handleSignIn()}
          disabled={loading}
          className="mt-10 flex min-h-[48px] w-full max-w-xs items-center justify-center gap-3 rounded-xl bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
            />
          </svg>
          {loading ? 'Signing in…' : 'Continue with Google'}
        </button>

        {error && (
          <p className="mt-4 max-w-xs text-xs leading-relaxed text-red-400" role="alert">
            {error}
          </p>
        )}

        <div className="mt-8 w-full max-w-xs">
          <PWAInstallButton variant="compact" />
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-md items-center justify-center gap-2 text-xs text-zinc-500">
        <span>Encrypted per account</span>
        <span aria-hidden="true">·</span>
        <span>Synced across devices</span>
      </footer>
    </div>
  );
};
