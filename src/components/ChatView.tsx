import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronLeft, ChevronRight, Mic, MicOff, RefreshCw } from 'lucide-react';
import { AgnusMark } from './AgnusMark';
import {
  formatMessageTime,
  formatShortDate,
  getNextDateStr,
  getPreviousDateStr,
} from '../lib/dates';
import type { ChatMessage, ConversationDay } from '../types';

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface SendMessageResult {
  saved: boolean;
  replied: boolean;
  quotaExhausted?: boolean;
}

interface ChatViewProps {
  uid: string;
  todayDate: string;
  activeDate: string;
  onSelectDate: (date: string) => void;
  timezone: string;
  preferredName: string;
  messages: ChatMessage[];
  conversationDays: ConversationDay[];
  loadingMessages: boolean;
  isSending: boolean;
  errorMessage: string | null;
  quotaNotice: boolean;
  onDismissError: () => void;
  onSendMessage: (content: string) => Promise<SendMessageResult>;
  onRetryPendingReply: () => Promise<SendMessageResult>;
  isOnline: boolean;
}

const INITIAL_VISIBLE_MESSAGES = 40;

export const ChatView: React.FC<ChatViewProps> = ({
  uid,
  todayDate,
  activeDate,
  onSelectDate,
  timezone,
  preferredName,
  messages,
  conversationDays,
  loadingMessages,
  isSending,
  errorMessage,
  quotaNotice,
  onDismissError,
  onSendMessage,
  onRetryPendingReply,
  isOnline,
}) => {
  const draftKey = `agnus_draft_${uid}_${todayDate}`;
  const [draft, setDraft] = useState<string>(() => {
    try {
      return localStorage.getItem(draftKey) || '';
    } catch {
      return '';
    }
  });
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_MESSAGES);
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isToday = activeDate === todayDate;
  const activeSummary = conversationDays.find((d) => d.date === activeDate);
  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const hasUnansweredUserMsg = Boolean(isToday && !isSending && !loadingMessages && lastMsg?.sender === 'user');

  // Reset pagination window whenever day changes
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_MESSAGES);
  }, [activeDate]);

  // Load draft whenever day changes
  useEffect(() => {
    try {
      setDraft(localStorage.getItem(draftKey) || '');
    } catch {
      setDraft('');
    }
  }, [draftKey]);

  // Persist unsent draft cleanly
  useEffect(() => {
    try {
      if (draft) {
        localStorage.setItem(draftKey, draft);
      } else {
        localStorage.removeItem(draftKey);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [draft, draftKey]);

  // Check optional Web Speech API availability
  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    setSpeechSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  // Scroll to bottom cleanly when new messages arrive
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: messages.length > 0 ? 'smooth' : 'auto' });
  }, [messages.length, isSending, activeDate]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
  }, [draft]);

  const toggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';
    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          transcript += `${event.results[i][0].transcript} `;
        }
      }
      const cleaned = transcript.trim();
      if (cleaned) {
        setDraft((prev) => (prev ? `${prev.trim()} ${cleaned}` : cleaned));
      }
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;
    setIsListening(true);
    try {
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  const submitCurrent = async () => {
    const text = draft.trim();
    if (!text || isSending) return;
    if (!isToday) {
      onSelectDate(todayDate);
    }
    setDraft('');
    const result = await onSendMessage(text);
    // Only restore draft if the message could NOT be saved to Firestore.
    // If saved=true and replied=false, the message is safely persisted — no duplicate risk!
    if (!result.saved) {
      setDraft(text);
    } else {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // Ignore
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitCurrent();
    }
  };

  const statusText = !isOnline
    ? 'Offline'
    : isSending
      ? 'Thinking…'
      : isToday
        ? `Today · ${formatShortDate(todayDate)}`
        : formatShortDate(activeDate);

  const canGoNext = activeDate < todayDate;
  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const displayedMessages = hiddenCount > 0 ? messages.slice(hiddenCount) : messages;

  return (
    <div className="flex h-full min-h-0 flex-col bg-black">
      {/* Minimal Header */}
      <header className="sticky top-0 z-20 flex h-[56px] shrink-0 items-center justify-between border-b border-white/[0.08] bg-black/90 px-4 backdrop-blur-md lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <AgnusMark size={24} className="shrink-0 lg:hidden" />
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-[15px] font-semibold tracking-tight text-white">
                Agnus
              </h1>
              <span className="hidden text-zinc-600 sm:inline" aria-hidden="true">
                ·
              </span>
              <span
                className="hidden truncate text-xs sm:inline"
                style={{
                  color: !isOnline
                    ? '#F59E0B'
                    : isSending
                      ? 'var(--agnus-accent)'
                      : '#71717A',
                }}
              >
                {statusText}
              </span>
            </div>
            <p
              className="truncate text-[11px] sm:hidden"
              style={{
                color: !isOnline
                  ? '#F59E0B'
                  : isSending
                    ? 'var(--agnus-accent)'
                    : '#71717A',
              }}
            >
              {statusText}
            </p>
          </div>
        </div>

        {/* Subtle Daily History Navigation */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onSelectDate(getPreviousDateStr(activeDate))}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/5 hover:text-white"
            aria-label="Previous day"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          {!isToday && (
            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              className="h-8 rounded-lg px-2.5 text-xs font-medium transition hover:bg-white/5 whitespace-nowrap"
              style={{ color: 'var(--agnus-accent)' }}
            >
              Today
            </button>
          )}

          <button
            type="button"
            onClick={() => canGoNext && onSelectDate(getNextDateStr(activeDate))}
            disabled={!canGoNext}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-25"
            aria-label="Next day"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Scrollable Conversation Area */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 lg:px-8">
        <div className="mx-auto flex w-full max-w-2xl flex-col">
          {!isToday && (
            <div className="mb-8 flex items-center justify-between gap-4 border-b border-white/[0.07] pb-4 text-xs text-zinc-400">
              <span>
                Conversation from {formatShortDate(activeDate)}
                {activeSummary?.hasJournal ? ' · Journal completed' : ''}
              </span>
              <button
                type="button"
                onClick={() => onSelectDate(todayDate)}
                className="shrink-0 font-medium text-white transition hover:opacity-80"
              >
                Return to today
              </button>
            </div>
          )}

          {loadingMessages ? (
            <div className="flex flex-1 flex-col items-center justify-center py-24 text-center">
              <p className="text-xs text-zinc-500">Loading conversation…</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-20 text-center animate-agnus-in">
              <AgnusMark size={40} className="mb-6 opacity-90" />
              <h2
                className="text-xl font-medium tracking-tight text-white"
                style={{ textWrap: 'balance' }}
              >
                {isToday
                  ? preferredName
                    ? `What is on your mind, ${preferredName}?`
                    : 'What is on your mind today?'
                  : 'No conversation recorded on this day.'}
              </h2>
              <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-zinc-500">
                {isToday
                  ? 'Write freely about anything—your thoughts, relationships, habits, or something you are trying to work through.'
                  : 'Select another date above or return to today to start talking.'}
              </p>
            </div>
          ) : (
            <div className="space-y-7 pb-4">
              {hiddenCount > 0 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 40)}
                    className="rounded-xl border border-white/[0.09] bg-[#111111] px-4 py-2 text-xs text-zinc-400 transition hover:bg-[#181818] hover:text-white"
                  >
                    Load earlier messages ({hiddenCount} more)
                  </button>
                </div>
              )}

              {displayedMessages.map((msg) => {
                const isUser = msg.sender === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col animate-agnus-in ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {isUser ? (
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#181818] px-4 py-3 text-[15px] leading-[1.6] text-white whitespace-pre-wrap break-words sm:max-w-[78%]">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="max-w-[95%] text-[15px] leading-[1.7] text-zinc-100 whitespace-pre-wrap break-words sm:max-w-[88%]">
                        {msg.content}
                      </div>
                    )}
                    <span className="mt-1.5 px-1 text-[11px] tabular-nums text-zinc-600">
                      {isUser ? 'You' : 'Agnus'} · {formatMessageTime(msg.timestampMs, timezone)}
                    </span>
                  </div>
                );
              })}

              {isSending && (
                <div className="flex flex-col items-start animate-agnus-in">
                  <div className="flex items-center gap-1.5 py-2">
                    <span
                      className="h-1.5 w-1.5 rounded-full opacity-80"
                      style={{ backgroundColor: 'var(--agnus-accent)' }}
                    />
                    <span className="text-xs text-zinc-400">Thinking…</span>
                  </div>
                </div>
              )}

              {/* Clean recovery affordance if a message was saved right before refresh/failure */}
              {hasUnansweredUserMsg && !errorMessage && isOnline && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111111] px-4 py-3 text-xs text-zinc-400">
                  <span>Your last message is saved. Agnus has not replied yet.</span>
                  <button
                    type="button"
                    onClick={() => void onRetryPendingReply()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 font-medium text-white transition hover:bg-white/15"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry reply
                  </button>
                </div>
              )}
            </div>
          )}

          {errorMessage && (
            <div
              className={`my-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                quotaNotice
                  ? 'border-amber-500/25 bg-amber-950/20 text-amber-100'
                  : 'border-red-500/20 bg-red-950/20 text-red-200'
              }`}
              role="alert"
            >
              <span className="flex-1 leading-relaxed">{errorMessage}</span>
              <div className="flex shrink-0 items-center gap-2">
                {hasUnansweredUserMsg && isOnline && !quotaNotice && (
                  <button
                    type="button"
                    onClick={() => {
                      onDismissError();
                      void onRetryPendingReply();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 font-medium text-white transition hover:bg-white/15"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry reply
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDismissError}
                  className="text-zinc-400 transition hover:text-white"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>
      </div>

      {/* Bottom Composer */}
      <div className="shrink-0 border-t border-white/[0.06] bg-black px-3 py-3 lg:px-8 lg:py-4">
        <div className="mx-auto w-full max-w-2xl">
          <div className="flex items-end gap-2 rounded-2xl border border-white/[0.1] bg-[#141414] px-3 py-2 transition focus-within:border-white/25">
            {speechSupported && isToday && (
              <button
                type="button"
                onClick={toggleVoiceInput}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-white/5 hover:text-white"
                style={isListening ? { color: 'var(--agnus-accent)' } : undefined}
                aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              >
                {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            )}

            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              maxLength={12000}
              disabled={isSending}
              placeholder={
                isToday
                  ? isListening
                    ? 'Listening…'
                    : 'Write to Agnus…'
                  : 'Write to start today’s conversation…'
              }
              className="max-h-[148px] min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-relaxed text-white placeholder:text-zinc-500 focus:outline-none disabled:opacity-60"
            />

            <button
              type="button"
              onClick={() => void submitCurrent()}
              disabled={!draft.trim() || isSending || !isOnline}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-black transition active:scale-95 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-zinc-500"
              style={
                draft.trim() && !isSending && isOnline
                  ? { backgroundColor: 'var(--agnus-accent)' }
                  : undefined
              }
              aria-label="Send message"
            >
              <ArrowUp className="h-4 w-4 stroke-[2.2]" />
            </button>
          </div>
          <p className="mt-2 hidden text-center text-[11px] text-zinc-600 sm:block">
            Conversations are saved automatically · Your journal is written after midnight
          </p>
        </div>
      </div>
    </div>
  );
};
