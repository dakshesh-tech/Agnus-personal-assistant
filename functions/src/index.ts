import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Timestamp } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';

initializeApp();

const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const DATABASE_ID = 'ai-studio-a6b4edf6-d2fd-478e-8abf-0aef1bb4bc05';

// STRICTLY APPROVED FREE-TIER MODELS ONLY — NO PAID FALLBACK
const APPROVED_FREE_MODELS = new Set<string>(['gemini-3.5-flash-lite', 'gemini-helium']);
const DEFAULT_FREE_JOURNAL_MODEL = 'gemini-3.5-flash-lite';
const STALE_LOCK_MS = 10 * 60 * 1000;
const MAX_JOURNALS_PER_RUN = 25;

function getLocalDateParts(now: Date, timeZone: string) {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      hour: Number(parts.hour === '24' ? '0' : parts.hour),
    };
  } catch {
    const iso = now.toISOString();
    return { date: iso.slice(0, 10), hour: now.getUTCHours() };
  }
}

function getDateDaysAgo(dateStr: string, daysAgo: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function getDayOfWeek(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|RESOURCE_EXHAUSTED|quota|limit:\s*0|billing/i.test(msg);
}

const JOURNAL_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    dayOverview: { type: 'string' },
    emotionalLandscape: { type: 'string' },
    importantThoughts: { type: 'string' },
    personalGrowth: { type: 'string' },
    habitsAndDiscipline: { type: 'string' },
    relationshipsAndSocial: { type: 'string' },
    challengesToImprove: { type: 'string' },
    agnusReflection: { type: 'string' },
    oneThingToRemember: { type: 'string' },
  },
  required: [
    'title',
    'dayOverview',
    'emotionalLandscape',
    'importantThoughts',
    'personalGrowth',
    'habitsAndDiscipline',
    'relationshipsAndSocial',
    'challengesToImprove',
    'agnusReflection',
    'oneThingToRemember',
  ],
};

/**
 * Runs every hour via Cloud Scheduler and generates past-day journals
 * right after midnight (and retries recent failed/missed days from the last 2 days)
 * strictly using verified free-tier Gemini models.
 *
 * Guarantees:
 * - Never generates today's journal
 * - Never overwrites a completed journal
 * - Uses transactional locks (recovers stale locks > 10 minutes old)
 * - Stops the entire sweep immediately if Google's free-tier quota is exhausted
 */
export const generateMidnightJournals = onSchedule(
  {
    schedule: '0 * * * *',
    timeZone: 'UTC',
    secrets: [GEMINI_API_KEY],
    retryCount: 1,
    timeoutSeconds: 300,
  },
  async () => {
    const db = getFirestore(DATABASE_ID);
    const ai = new GoogleGenAI({
      apiKey: GEMINI_API_KEY.value(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const usersSnap = await db.collection('users').get();
    const now = new Date();
    let quotaExhausted = false;
    let processedCount = 0;

    for (const userDoc of usersSnap.docs) {
      if (quotaExhausted || processedCount >= MAX_JOURNALS_PER_RUN) break;

      const userData = userDoc.data();
      const userId = userDoc.id;
      const tz =
        typeof userData.timezone === 'string' && userData.timezone
          ? userData.timezone
          : 'Asia/Kolkata';
      const { date: todayLocal, hour } = getLocalDateParts(now, tz);

      // Run at local midnight hour; also retry failed/missed days from the last 2 days every 6 hours
      const candidateDates =
        hour === 0 || hour % 6 === 0
          ? [getDateDaysAgo(todayLocal, 1), getDateDaysAgo(todayLocal, 2)]
          : [];

      if (candidateDates.length === 0) continue;

      for (const targetDate of candidateDates) {
        if (quotaExhausted || processedCount >= MAX_JOURNALS_PER_RUN) break;
        if (targetDate >= todayLocal) continue;

        const convRef = db.doc(`users/${userId}/conversations/${targetDate}`);
        const journalRef = db.doc(`users/${userId}/journals/${targetDate}`);

        // Idempotent transactional lock keyed by userId + targetDate
        const shouldProceed = await db.runTransaction(async (tx) => {
          const [convSnap, journalSnap] = await Promise.all([tx.get(convRef), tx.get(journalRef)]);
          if (!convSnap.exists || journalSnap.exists) return false;
          const conv = convSnap.data()!;
          if (conv.journalStatus === 'completed') return false;
          if (Number(conv.messageCount || 0) < 1) return false;

          if (conv.journalStatus === 'generating') {
            const updated = conv.updatedAt as Timestamp | undefined;
            const updatedMs = updated?.toMillis?.() ?? 0;
            if (updatedMs > 0 && Date.now() - updatedMs < STALE_LOCK_MS) {
              return false;
            }
          }

          tx.update(convRef, {
            journalStatus: 'generating',
            updatedAt: FieldValue.serverTimestamp(),
          });
          return true;
        });

        if (!shouldProceed) continue;
        processedCount += 1;

        try {
          const [messagesSnap, memoriesSnap] = await Promise.all([
            convRef.collection('messages').orderBy('timestampMs', 'asc').limit(300).get(),
            db.collection(`users/${userId}/memories`).limit(30).get(),
          ]);

          const transcript = messagesSnap.docs
            .map((d) => {
              const m = d.data();
              return `${m.sender === 'user' ? 'User' : 'Agnus'}: ${String(m.content || '').slice(0, 4000)}`;
            })
            .join('\n\n')
            .slice(0, 32000);

          if (!transcript.trim()) {
            await convRef.update({ journalStatus: 'none', updatedAt: FieldValue.serverTimestamp() });
            continue;
          }

          const memories = memoriesSnap.docs
            .map((d) => `- [${d.data().category}] ${String(d.data().content || '').slice(0, 260)}`)
            .join('\n');

          const requested = typeof userData.model === 'string' ? userData.model.trim() : '';
          const model = APPROVED_FREE_MODELS.has(requested) ? requested : DEFAULT_FREE_JOURNAL_MODEL;

          const interaction = await ai.interactions.create({
            model,
            system_instruction:
              'You are Agnus writing a deeply personal, honest end-of-day journal from the user\'s actual conversations. Never invent events or emotions. Omit sections (return "") when there is insufficient information. Avoid generic motivational clichés. Write naturally with emotional intelligence.',
            input: `Date: ${targetDate} (${getDayOfWeek(targetDate)})\nKnown context:\n${memories || 'None yet.'}\n\nTranscript:\n${transcript}`,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: JOURNAL_SCHEMA,
            },
            generation_config: { thinking_level: model === 'gemini-helium' ? 'medium' : 'low' },
            store: false,
          });

          const parsed = JSON.parse(interaction.output_text || '{}');

          // Transactional write guarantees an existing completed journal is never overwritten
          await db.runTransaction(async (tx) => {
            const jCheck = await tx.get(journalRef);
            if (jCheck.exists) return;
            tx.set(journalRef, {
              ownerId: userId,
              date: targetDate,
              dayOfWeek: getDayOfWeek(targetDate),
              title: String(parsed.title || `Reflections on ${targetDate}`).slice(0, 160),
              dayOverview: String(parsed.dayOverview || '').slice(0, 4000),
              emotionalLandscape: String(parsed.emotionalLandscape || '').slice(0, 4000),
              importantThoughts: String(parsed.importantThoughts || '').slice(0, 4000),
              personalGrowth: String(parsed.personalGrowth || '').slice(0, 4000),
              habitsAndDiscipline: String(parsed.habitsAndDiscipline || '').slice(0, 4000),
              relationshipsAndSocial: String(parsed.relationshipsAndSocial || '').slice(0, 4000),
              challengesToImprove: String(parsed.challengesToImprove || '').slice(0, 4000),
              agnusReflection: String(parsed.agnusReflection || '').slice(0, 3000),
              oneThingToRemember: String(parsed.oneThingToRemember || '').slice(0, 600),
              status: 'completed',
              messageCount: messagesSnap.size,
              modelUsed: model,
              generatedAtMs: Date.now(),
              createdAt: FieldValue.serverTimestamp(),
            });
            tx.update(convRef, {
              journalStatus: 'completed',
              hasJournal: true,
              updatedAt: FieldValue.serverTimestamp(),
            });
          });
        } catch (err) {
          console.error(`Failed journal generation for ${userId}/${targetDate}:`, err);
          await convRef.update({
            journalStatus: 'failed',
            updatedAt: FieldValue.serverTimestamp(),
          });
          if (isQuotaError(err)) {
            console.warn('Free-tier quota exhausted; pausing remaining journal sweep until next schedule.');
            quotaExhausted = true;
          }
        }
      }
    }
  }
);
