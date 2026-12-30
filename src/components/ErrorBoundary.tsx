import React from 'react';
import { AgnusMark } from './AgnusMark';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let readable = 'Something went wrong while rendering Agnus.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed.error === 'string') {
        readable = parsed.error.includes('Missing or insufficient permissions')
          ? 'Your session could not access this private record. Please sign out and sign back in.'
          : parsed.error;
      }
    } catch {
      if (error.message && error.message.length < 180) {
        readable = error.message;
      }
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-black px-6 text-center text-white">
          <AgnusMark size={44} className="mb-6" />
          <h1 className="text-xl font-semibold tracking-tight">Unable to load Agnus</h1>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 rounded-xl border border-white/15 bg-[#181818] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#222222]"
          >
            Reload app
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
