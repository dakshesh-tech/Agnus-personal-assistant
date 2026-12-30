import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, BookOpen, MessageSquare } from 'lucide-react';
import {
  formatJournalDateHeading,
  getDayOfWeek,
  getMonthGridCells,
  getMonthLabel,
} from '../lib/dates';
import type { ConversationDay, JournalEntry } from '../types';
import { JournalReader } from './JournalReader';

interface CalendarViewProps {
  todayDate: string;
  conversationDays: ConversationDay[];
  journals: JournalEntry[];
  onOpenConversation: (date: string) => void;
  onEnsureJournalLoaded: (date: string) => Promise<JournalEntry | null>;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CalendarView: React.FC<CalendarViewProps> = ({
  todayDate,
  conversationDays,
  journals,
  onOpenConversation,
  onEnsureJournalLoaded,
}) => {
  const [todayYear, todayMonth] = todayDate.split('-').map(Number);
  const [viewYear, setViewYear] = useState(todayYear);
  const [viewMonth, setViewMonth] = useState(todayMonth - 1);
  const [selectedDate, setSelectedDate] = useState<string>(todayDate);
  const [readingDate, setReadingDate] = useState<string | null>(null);

  const journalMap = useMemo(() => {
    const m = new Map<string, JournalEntry>();
    journals.forEach((j) => m.set(j.date, j));
    return m;
  }, [journals]);

  const convMap = useMemo(() => {
    const m = new Map<string, ConversationDay>();
    conversationDays.forEach((c) => m.set(c.date, c));
    return m;
  }, [conversationDays]);

  const cells = useMemo(() => getMonthGridCells(viewYear, viewMonth), [viewYear, viewMonth]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const jumpToToday = () => {
    setViewYear(todayYear);
    setViewMonth(todayMonth - 1);
    setSelectedDate(todayDate);
  };

  if (readingDate) {
    return (
      <JournalReader
        date={readingDate}
        todayDate={todayDate}
        journal={journalMap.get(readingDate) || null}
        conversationSummary={convMap.get(readingDate)}
        onBack={() => setReadingDate(null)}
        onOpenConversation={onOpenConversation}
      />
    );
  }

  const selectedJournal = journalMap.get(selectedDate) || null;
  const selectedConv = convMap.get(selectedDate);
  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const journalsThisMonth = conversationDays.filter(
    (c) => c.date.startsWith(monthPrefix) && (c.hasJournal || journalMap.has(c.date))
  ).length;
  const activeDaysThisMonth = conversationDays.filter(
    (c) => c.date.startsWith(monthPrefix) && c.messageCount > 0
  ).length;

  const handleDateClick = (date: string) => {
    setSelectedDate(date);
    const conv = convMap.get(date);
    if (conv?.hasJournal && !journalMap.has(date)) {
      void onEnsureJournalLoaded(date);
    }
    // On mobile screens, immediately open the distraction-free reading view
    if (window.innerWidth < 1024) {
      setReadingDate(date);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-black animate-agnus-in">
      <header className="sticky top-0 z-20 flex h-[56px] shrink-0 items-center justify-between border-b border-white/[0.08] bg-black/90 px-4 backdrop-blur-md lg:px-8">
        <div className="flex items-center gap-3">
          <h1 className="text-[15px] font-semibold tracking-tight text-white">Calendar</h1>
          <span className="text-zinc-600" aria-hidden="true">
            ·
          </span>
          <span className="text-xs tabular-nums text-zinc-400">
            {journalsThisMonth} {journalsThisMonth === 1 ? 'journal' : 'journals'}
          </span>
        </div>

        {(viewYear !== todayYear || viewMonth !== todayMonth - 1) && (
          <button
            type="button"
            onClick={jumpToToday}
            className="rounded-lg px-2.5 py-1.5 text-xs font-medium transition hover:bg-white/5"
            style={{ color: 'var(--agnus-accent)' }}
          >
            Today
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 lg:px-8 lg:py-10">
        <div className="mx-auto grid w-full max-w-5xl gap-8 lg:grid-cols-[1fr_340px] lg:gap-12">
          {/* Calendar Grid Column */}
          <div>
            {/* Month and Year Navigation */}
            <div className="mb-8 flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-semibold tracking-tight text-white">
                  {getMonthLabel(viewYear, viewMonth)}
                </h2>
                <div className="mt-1 flex items-center gap-2 text-xs tabular-nums text-zinc-400">
                  <button
                    type="button"
                    onClick={() => setViewYear((y) => y - 1)}
                    className="transition hover:text-white"
                    aria-label="Previous year"
                  >
                    ‹
                  </button>
                  <span>{viewYear}</span>
                  <button
                    type="button"
                    onClick={() => setViewYear((y) => y + 1)}
                    className="transition hover:text-white"
                    aria-label="Next year"
                  >
                    ›
                  </button>
                  <span className="mx-1 text-zinc-700" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    {activeDaysThisMonth} active {activeDaysThisMonth === 1 ? 'day' : 'days'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111111] text-zinc-300 transition hover:bg-[#181818] hover:text-white"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={goNextMonth}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111111] text-zinc-300 transition hover:bg-[#181818] hover:text-white"
                  aria-label="Next month"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Weekday Header */}
            <div className="mb-2 grid grid-cols-7 text-center">
              {WEEKDAYS.map((wd) => (
                <div key={wd} className="py-2 text-[11px] font-medium text-zinc-500">
                  {wd}
                </div>
              ))}
            </div>

            {/* Day Matrix */}
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {cells.map((cell, idx) => {
                if (!cell.date || cell.day === null) {
                  return <div key={`empty-${idx}`} className="aspect-square" />;
                }
                const dateStr = cell.date;
                const isToday = dateStr === todayDate;
                const isSelected = dateStr === selectedDate;
                const conv = convMap.get(dateStr);
                const hasJournal = journalMap.has(dateStr) || Boolean(conv?.hasJournal);
                const hasConvOnly = Boolean(conv && conv.messageCount > 0 && !hasJournal);

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => handleDateClick(dateStr)}
                    className={`relative flex aspect-square min-h-[44px] flex-col items-center justify-center rounded-xl text-sm tabular-nums transition active:scale-[0.96] ${
                      isSelected
                        ? 'bg-[#1f1f1f] text-white'
                        : hasJournal
                          ? 'bg-[#141414] text-white hover:bg-[#1d1d1d]'
                          : 'bg-transparent text-zinc-400 hover:bg-[#111111] hover:text-zinc-200'
                    }`}
                    style={
                      hasJournal && !isSelected
                        ? { boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--agnus-accent) 45%, transparent)' }
                        : isToday
                          ? { boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.45)' }
                          : isSelected
                            ? { boxShadow: 'inset 0 0 0 1px var(--agnus-accent)' }
                            : undefined
                    }
                    aria-label={`${formatJournalDateHeading(dateStr)}${hasJournal ? ', journal completed' : hasConvOnly ? ', conversation awaiting journal' : ''}`}
                  >
                    <span className={isToday || hasJournal ? 'font-semibold' : 'font-normal'}>
                      {cell.day}
                    </span>

                    {/* Quiet status marker */}
                    <span className="mt-1 flex h-1.5 items-center justify-center gap-1">
                      {hasJournal && (
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--agnus-accent)' }}
                        />
                      )}
                      {hasConvOnly && <span className="h-1 w-3 rounded-full bg-zinc-500" />}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Quiet Legend */}
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/[0.07] pt-5 text-xs text-zinc-500">
              <div className="flex items-center gap-2">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--agnus-accent)' }}
                />
                <span>Completed journal</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-1 w-3 rounded-full bg-zinc-500" />
                <span>Conversation awaiting journal</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm border border-white/45" />
                <span>Today</span>
              </div>
            </div>
          </div>

          {/* Desktop Day Preview Column */}
          <aside className="hidden lg:block">
            <div className="rounded-2xl border border-white/[0.08] bg-[#111111] p-7">
              <p className="text-xs text-zinc-400">
                {getDayOfWeek(selectedDate)}
                <span className="mx-1.5 text-zinc-600" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">{formatJournalDateHeading(selectedDate)}</span>
              </p>

              {selectedJournal ? (
                <div className="mt-5">
                  <h3 className="font-journal text-2xl font-medium leading-snug text-white">
                    {selectedJournal.title}
                  </h3>
                  <p className="font-journal mt-4 line-clamp-5 text-sm leading-relaxed text-zinc-300">
                    {selectedJournal.dayOverview || selectedJournal.agnusReflection}
                  </p>
                  {selectedJournal.oneThingToRemember && (
                    <p className="font-journal mt-5 border-t border-white/[0.08] pt-4 text-sm italic leading-relaxed text-zinc-200">
                      {selectedJournal.oneThingToRemember}
                    </p>
                  )}
                  <div className="mt-7 flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => setReadingDate(selectedDate)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-black transition active:scale-[0.98]"
                      style={{ backgroundColor: 'var(--agnus-accent)' }}
                    >
                      <BookOpen className="h-4 w-4" />
                      Read journal
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenConversation(selectedDate)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#181818] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-[#222222] hover:text-white"
                    >
                      <MessageSquare className="h-4 w-4" />
                      Open conversation
                    </button>
                  </div>
                </div>
              ) : selectedConv && selectedConv.messageCount > 0 ? (
                <div className="mt-6">
                  <h3 className="text-base font-medium text-white">Journal pending</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                    Your journal for this day is being prepared.
                    {selectedDate >= todayDate
                      ? ' Entries are generated automatically once midnight passes.'
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenConversation(selectedDate)}
                    className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#181818] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#222222]"
                  >
                    <MessageSquare className="h-4 w-4" />
                    Open conversation
                  </button>
                </div>
              ) : (
                <div className="mt-6">
                  <h3 className="text-base font-medium text-zinc-200">Quiet day</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-500">
                    No memories recorded for this day.
                  </p>
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* Recent Journals List on Mobile below Calendar */}
        {journals.length > 0 && (
          <section className="mx-auto mt-10 max-w-5xl border-t border-white/[0.08] pt-7 lg:hidden">
            <h3 className="text-xs font-medium tracking-wide text-zinc-400">Recent journals</h3>
            <div className="mt-4 divide-y divide-white/[0.07]">
              {journals.slice(0, 5).map((j) => (
                <button
                  key={j.date}
                  type="button"
                  onClick={() => setReadingDate(j.date)}
                  className="flex w-full items-center justify-between gap-4 py-4 text-left transition active:opacity-75"
                >
                  <div className="min-w-0">
                    <p className="font-journal truncate text-base font-medium text-white">
                      {j.title}
                    </p>
                    <p className="mt-0.5 text-xs tabular-nums text-zinc-500">
                      {j.dayOfWeek} · {formatJournalDateHeading(j.date)}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-600" />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
