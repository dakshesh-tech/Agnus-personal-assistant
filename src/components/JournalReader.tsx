import React from 'react';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import { AgnusMark } from './AgnusMark';
import { formatJournalDateHeading, getDayOfWeek } from '../lib/dates';
import type { ConversationDay, JournalEntry } from '../types';

interface JournalReaderProps {
  date: string;
  todayDate: string;
  journal: JournalEntry | null;
  conversationSummary: ConversationDay | undefined;
  onBack: () => void;
  onOpenConversation: (date: string) => void;
}

interface SectionBlock {
  label: string;
  content: string;
}

export const JournalReader: React.FC<JournalReaderProps> = ({
  date,
  todayDate,
  journal,
  conversationSummary,
  onBack,
  onOpenConversation,
}) => {
  const hasConversation = Boolean(conversationSummary && conversationSummary.messageCount > 0);
  const isTodayOrFuture = date >= todayDate;

  const sections: SectionBlock[] = journal
    ? [
        { label: 'Day Overview', content: journal.dayOverview },
        { label: 'Emotional Landscape', content: journal.emotionalLandscape },
        { label: 'Important Thoughts and Realisations', content: journal.importantThoughts },
        { label: 'Personal Growth', content: journal.personalGrowth },
        { label: 'Habits and Discipline', content: journal.habitsAndDiscipline },
        { label: 'Relationships and Social Life', content: journal.relationshipsAndSocial },
        { label: 'Challenges and Areas to Improve', content: journal.challengesToImprove },
      ].filter((s) => s.content && s.content.trim().length > 0)
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-black animate-agnus-in">
      <header className="sticky top-0 z-20 flex h-[56px] shrink-0 items-center justify-between border-b border-white/[0.08] bg-black/90 px-4 backdrop-blur-md lg:px-8">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg pr-3 text-sm font-medium text-zinc-300 transition hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Calendar
        </button>

        {hasConversation && (
          <button
            type="button"
            onClick={() => onOpenConversation(date)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-zinc-400 transition hover:bg-white/5 hover:text-white"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Conversation
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-10 sm:px-8 lg:py-16">
        {journal ? (
          <article className="mx-auto max-w-2xl pb-16">
            <header className="pb-10 border-b border-white/[0.09]">
              <p className="text-xs tracking-wide text-zinc-400">
                {journal.dayOfWeek || getDayOfWeek(date)}
                <span className="mx-2 text-zinc-600" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">{formatJournalDateHeading(date)}</span>
              </p>

              <h1
                className="font-journal mt-4 text-3xl font-medium leading-tight tracking-tight text-white sm:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                {journal.title}
              </h1>
            </header>

            <div className="mt-10 space-y-11">
              {sections.map((section) => (
                <section key={section.label}>
                  <h2 className="text-xs font-medium tracking-wide text-zinc-400">
                    {section.label}
                  </h2>
                  <p className="font-journal mt-3.5 text-[16.5px] leading-[1.82] text-zinc-100 whitespace-pre-wrap">
                    {section.content}
                  </p>
                </section>
              ))}

              {journal.agnusReflection && journal.agnusReflection.trim().length > 0 && (
                <section className="border-t border-white/[0.09] pt-10">
                  <div className="flex items-center gap-2.5">
                    <AgnusMark size={18} />
                    <h2 className="text-xs font-medium tracking-wide" style={{ color: 'var(--agnus-accent)' }}>
                      Agnus’s Reflection
                    </h2>
                  </div>
                  <p className="font-journal mt-4 text-[16.5px] italic leading-[1.82] text-zinc-200 whitespace-pre-wrap">
                    {journal.agnusReflection}
                  </p>
                </section>
              )}

              {journal.oneThingToRemember && journal.oneThingToRemember.trim().length > 0 && (
                <section className="rounded-2xl bg-[#111111] p-6 sm:p-8 border border-white/[0.07]">
                  <h2 className="text-xs font-medium tracking-wide text-zinc-400">
                    One Thing to Remember
                  </h2>
                  <p
                    className="font-journal mt-3 text-xl font-medium leading-relaxed text-white sm:text-2xl"
                    style={{ textWrap: 'balance' }}
                  >
                    {journal.oneThingToRemember}
                  </p>
                </section>
              )}
            </div>
          </article>
        ) : hasConversation ? (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center py-24 text-center">
            <AgnusMark size={38} className="mb-6 opacity-80" />
            <h1 className="font-journal text-2xl font-medium text-white">
              {formatJournalDateHeading(date)}
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-zinc-400">
              Your journal for this day is being prepared.
            </p>
            {isTodayOrFuture && (
              <p className="mt-2 text-xs leading-relaxed text-zinc-500">
                Journals are only created once the day has ended at midnight.
              </p>
            )}
            <button
              type="button"
              onClick={() => onOpenConversation(date)}
              className="mt-8 rounded-xl border border-white/12 bg-[#181818] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#222222]"
            >
              View conversation
            </button>
          </div>
        ) : (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center py-24 text-center">
            <h1 className="font-journal text-2xl font-medium text-white">
              {formatJournalDateHeading(date)}
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-zinc-400">
              No memories recorded for this day.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
