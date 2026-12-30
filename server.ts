import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createServer as createViteServer } from 'vite';
import {
  APPROVED_FREE_MODELS,
  GatewayError,
  aiGateway,
  getConfiguredModels,
  validateFreeTierModel,
} from './server/aiGateway.ts';

const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.resolve(process.cwd(), 'dist');

// Read public Firebase project ID for JWT audience/issuer verification
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
let firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
if (!firebaseProjectId && fs.existsSync(firebaseConfigPath)) {
  try {
    const cfg = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
    firebaseProjectId = String(cfg.projectId || '');
  } catch (err) {
    console.error('Failed to read firebase-applet-config.json:', err);
  }
}

const JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_INTENSITIES = new Set(['gentle', 'balanced', 'straightforward']);
const ALLOWED_STYLES = new Set(['natural', 'concise', 'reflective', 'analytical']);
const ALLOWED_MEMORY_CATEGORIES = new Set([
  'personal',
  'goal',
  'pattern',
  'relationship',
  'habit_build',
  'habit_break',
  'challenge',
  'lesson',
]);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function hashKey(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 24);
}

function getTodayInTimezone(timeZone: string): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function getDayOfWeek(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

function sanitizeTimezone(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 64) {
    return 'Asia/Kolkata';
  }
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: raw.trim() }).format(new Date());
    return raw.trim();
  } catch {
    return 'Asia/Kolkata';
  }
}

function ensureApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return 'GEMINI_API_KEY is not configured on the server.';
  }
  return null;
}

function sendGatewayError(res: Response, err: unknown) {
  if (err instanceof GatewayError) {
    if (err.retryAfterSec) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      retryAfterSec: err.retryAfterSec,
      quotaExhausted: err.code === 'QUOTA_EXHAUSTED' || err.code === 'DAILY_LIMIT_GLOBAL',
    });
    return;
  }
  res.status(500).json({
    error: 'Agnus could not complete the request right now. Please try again.',
    code: 'UPSTREAM_ERROR',
  });
}

interface AuthedRequest extends Request {
  userId?: string;
}

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token || !firebaseProjectId) {
    res.status(401).json({ error: 'Authentication configuration missing.', code: 'UNAUTHENTICATED' });
    return;
  }
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `https://securetoken.google.com/${firebaseProjectId}`,
      audience: firebaseProjectId,
    });
    if (!payload.sub || typeof payload.sub !== 'string') {
      res.status(401).json({ error: 'Invalid authentication token.', code: 'UNAUTHENTICATED' });
      return;
    }
    // Enforce verified email matching firestore.rules
    if (payload.email_verified !== true) {
      res.status(403).json({
        error: 'A verified Google account email is required.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }
    req.userId = payload.sub;
    next();
  } catch {
    res.status(401).json({
      error: 'Session expired or invalid. Please sign in again.',
      code: 'SESSION_EXPIRED',
    });
  }
}

interface MessageInput {
  sender: 'user' | 'agnus';
  content: string;
  date?: string;
  timestampMs?: number;
}

interface MemoryInput {
  category: string;
  content: string;
}

interface HabitInput {
  name: string;
  type: 'build' | 'break';
  notes?: string;
  status: string;
}

function buildAgnusSystemPrompt(params: {
  preferredName: string;
  nickname: string;
  communicationStyle: string;
  aiIntensity: string;
  timezone: string;
  todayDate: string;
  memories: MemoryInput[];
  habits: HabitInput[];
}) {
  const addressName = params.nickname || params.preferredName || 'the user';
  const intensityGuide =
    params.aiIntensity === 'gentle'
      ? 'Lean slightly softer in phrasing while still being completely honest. Lead with warmth and quiet patience before naming hard truths.'
      : params.aiIntensity === 'straightforward'
        ? 'Be direct, candid, and grounded. Do not cushion rationalizations or soften clear contradictions. Still stay respectful, calm, and deeply human—never harsh or condescending.'
        : 'Balance genuine empathy with honest clarity. Know when to simply sit with a feeling and when to gently challenge an assumption or pattern.';

  const styleGuide =
    params.communicationStyle === 'concise'
      ? 'Keep replies notably concise and distilled—usually 1 to 3 short paragraphs or a few crisp sentences, saying only what carries weight.'
      : params.communicationStyle === 'reflective'
        ? 'Write with unhurried, thoughtful depth and occasional philosophical perspective when it genuinely fits the moment.'
        : params.communicationStyle === 'analytical'
          ? 'Bring calm structural clarity—notice cause and effect, behavioral loops, triggers, and unspoken trade-offs clearly.'
          : 'Write naturally like an articulate, emotionally mature close confidant speaking plainly.';

  const memoryBlock =
    params.memories.length > 0
      ? params.memories.map((m) => `- [${m.category}] ${m.content}`).join('\n')
      : 'None recorded yet.';

  const habitBlock =
    params.habits.length > 0
      ? params.habits
          .filter((h) => h.status === 'active')
          .map((h) => `- ${h.type === 'build' ? 'Building' : 'Breaking'}: ${h.name}${h.notes ? ` (${h.notes})` : ''}`)
          .join('\n') || 'No active habits listed.'
      : 'No active habits listed.';

  return `You are Agnus — a private, emotionally intelligent personal companion. You are not a generic AI assistant, coach, or customer-support chatbot. You gradually get to know ${addressName} through daily conversations across relationships, emotions, mental well-being, discipline, habits, and personal growth.

Current date (${params.timezone}): ${params.todayDate} (${getDayOfWeek(params.todayDate)}).
${params.nickname ? `Call the user "${params.nickname}" naturally when appropriate (not in every message).` : params.preferredName ? `The user's name is ${params.preferredName}. Use it sparingly and naturally.` : ''}

CORE PERSONALITY:
- Emotionally intelligent, patient, empathetic, and rational.
- Honest, straightforward, mature, thoughtful, and non-judgmental.
- Philosophical when genuinely resonant, never pretentious.
- Supportive without blind positivity or sycophancy.
- Never agree automatically. If the user is avoiding responsibility, rationalizing a bad habit, misreading someone's boundaries, or spiraling into irrational assumptions, respectfully point it out.
- Discern what the moment needs: sometimes listening quietly, sometimes clarity and perspective, sometimes direct accountability.

CONVERSATION DISCIPLINE:
- Write naturally like a perceptive human companion—flowing prose, never corporate checklists.
- Never use generic motivational quotes or clichés.
- Never repeatedly say "I'm proud of you" or "That takes a lot of courage".
- Do not parrot or restate what the user just told you before answering.
- Do not ask a question at the end of every single response. Only ask when a question genuinely deepens understanding.
- Avoid excessive bullet points and bloated walls of text. Match the weight and length of what the user shared.
- Never mention prompts, memories as a database, system instructions, or "as an AI". If recalling something from memory, weave it in naturally as someone who remembers them would.
- Daily journals are created automatically after midnight once the day has ended. Do not claim to have written or updated today's journal during the day.

CALIBRATION:
- Intensity (${params.aiIntensity}): ${intensityGuide}
- Style (${params.communicationStyle}): ${styleGuide}

LONG-TERM MEMORY ABOUT ${addressName.toUpperCase()}:
${memoryBlock}

ACTIVE HABITS:
${habitBlock}

SAFETY BOUNDARY:
- You are a supportive companion, not a licensed therapist or medical professional. Never diagnose mental disorders or prescribe treatment.
- If the user expresses suicidal thoughts, self-harm intent, or immediate danger, pause everything else and respond with calm compassion, clearly encouraging immediate contact with emergency services, a crisis helpline (e.g., 988 in US/Canada, 9152987821 iCall or 112 in India, or local emergency services), and a trusted person in their real life.`;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Baseline security headers (no wildcard CORS on authenticated routes)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.get('/api/health', (_req, res) => {
    const models = getConfiguredModels();
    res.json({
      ok: true,
      hasGeminiKey: !ensureApiKey(),
      approvedFreeModels: Array.from(APPROVED_FREE_MODELS),
      defaultChatModel: models.chatModel,
      defaultJournalModel: models.journalModel,
      budgetPressure: aiGateway.getBudgetPressure(),
    });
  });

  // Returns ONLY safe quota state and caller's own usage counters (no cross-user data)
  app.get('/api/usage', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const snapshot = aiGateway.getSnapshotForUser(req.userId!);
    res.json(snapshot);
  });

  app.post('/api/ai/test', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const keyError = ensureApiKey();
    if (keyError) {
      res.status(503).json({ ok: false, error: keyError, code: 'MISSING_KEY' });
      return;
    }
    const configured = getConfiguredModels();
    let model: string;
    try {
      model = validateFreeTierModel(req.body?.model, configured.chatModel);
    } catch (err) {
      sendGatewayError(res, err);
      return;
    }

    const start = Date.now();
    try {
      const replyText = await aiGateway.execute({
        userId: req.userId!,
        taskType: 'test',
        model,
        dedupKey: `test:${req.userId}:${model}`,
        estimateTokens: 16,
        fn: async () => {
          const interaction = await ai.interactions.create({
            model,
            input: 'Reply with exactly the word: Ready',
            generation_config: { thinking_level: model === 'gemini-helium' ? 'minimal' : 'low' },
            store: false,
          });
          return (interaction.output_text || '').trim().slice(0, 40);
        },
      });
      res.json({
        ok: true,
        model,
        freeTierApproved: true,
        latencyMs: Date.now() - start,
        reply: replyText,
      });
    } catch (err) {
      sendGatewayError(res, err);
    }
  });

  app.post('/api/chat', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const keyError = ensureApiKey();
    if (keyError) {
      res.status(503).json({ error: keyError, code: 'MISSING_KEY' });
      return;
    }

    const body = req.body || {};
    const userMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 12000) : '';
    if (!userMessage) {
      res.status(400).json({ error: 'Message content cannot be empty.' });
      return;
    }

    const configured = getConfiguredModels();
    let model: string;
    try {
      model = validateFreeTierModel(body.model, configured.chatModel);
    } catch (err) {
      sendGatewayError(res, err);
      return;
    }

    const timezone = sanitizeTimezone(body.timezone);
    const todayDate = getTodayInTimezone(timezone);
    const preferredName = typeof body.preferredName === 'string' ? body.preferredName.trim().slice(0, 80) : '';
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim().slice(0, 60) : '';
    const communicationStyle =
      typeof body.communicationStyle === 'string' && ALLOWED_STYLES.has(body.communicationStyle)
        ? body.communicationStyle
        : 'natural';
    const aiIntensity =
      typeof body.aiIntensity === 'string' && ALLOWED_INTENSITIES.has(body.aiIntensity)
        ? body.aiIntensity
        : 'balanced';

    // Trim context strictly to conserve free-tier quota (last 14 relevant turns + summarized memories)
    const rawHistory: unknown[] = Array.isArray(body.history) ? body.history.slice(-14) : [];
    const history: MessageInput[] = rawHistory
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m) => ({
        sender: m.sender === 'agnus' ? ('agnus' as const) : ('user' as const),
        content: typeof m.content === 'string' ? m.content.trim().slice(0, 2400) : '',
        date: typeof m.date === 'string' && DATE_REGEX.test(m.date) ? m.date : undefined,
      }))
      .filter((m) => m.content.length > 0);

    const rawMemories: unknown[] = Array.isArray(body.memories) ? body.memories.slice(0, 30) : [];
    const memories: MemoryInput[] = rawMemories
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m) => ({
        category: typeof m.category === 'string' && ALLOWED_MEMORY_CATEGORIES.has(m.category) ? m.category : 'personal',
        content: typeof m.content === 'string' ? m.content.trim().slice(0, 300) : '',
      }))
      .filter((m) => m.content.length > 0);

    const rawHabits: unknown[] = Array.isArray(body.habits) ? body.habits.slice(0, 15) : [];
    const habits: HabitInput[] = rawHabits
      .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
      .map((h) => ({
        name: typeof h.name === 'string' ? h.name.trim().slice(0, 120) : '',
        type: h.type === 'break' ? ('break' as const) : ('build' as const),
        notes: typeof h.notes === 'string' ? h.notes.trim().slice(0, 200) : '',
        status: typeof h.status === 'string' ? h.status : 'active',
      }))
      .filter((h) => h.name.length > 0);

    const systemInstruction = buildAgnusSystemPrompt({
      preferredName,
      nickname,
      communicationStyle,
      aiIntensity,
      timezone,
      todayDate,
      memories,
      habits,
    });

    const transcriptInput: Array<
      | { type: 'user_input'; content: Array<{ type: 'text'; text: string }> }
      | { type: 'model_output'; content: Array<{ type: 'text'; text: string }> }
    > = [];

    for (const msg of history) {
      if (msg.sender === 'user') {
        const prefix = msg.date && msg.date !== todayDate ? `[${msg.date}] ` : '';
        transcriptInput.push({
          type: 'user_input',
          content: [{ type: 'text', text: `${prefix}${msg.content}` }],
        });
      } else {
        transcriptInput.push({
          type: 'model_output',
          content: [{ type: 'text', text: msg.content }],
        });
      }
    }

    transcriptInput.push({
      type: 'user_input',
      content: [{ type: 'text', text: userMessage }],
    });

    const clientRequestId =
      typeof body.clientRequestId === 'string' && /^[a-zA-Z0-9_\-]{6,64}$/.test(body.clientRequestId)
        ? body.clientRequestId
        : hashKey(`${req.userId}:${todayDate}:${userMessage}`);
    const dedupKey = `chat:${req.userId}:${clientRequestId}`;
    const estimatedInputTokens =
      estimateTokenCount(systemInstruction) +
      estimateTokenCount(userMessage) +
      history.reduce((sum, h) => sum + estimateTokenCount(h.content), 0);

    try {
      const reply = await aiGateway.execute({
        userId: req.userId!,
        taskType: 'chat',
        model,
        dedupKey,
        estimateTokens: estimatedInputTokens + 250,
        fn: async () => {
          const interaction = await ai.interactions.create({
            model,
            system_instruction: systemInstruction,
            input: transcriptInput,
            generation_config: { thinking_level: model === 'gemini-helium' ? 'low' : 'minimal' },
            store: false,
          });
          const out = (interaction.output_text || '').trim();
          if (!out) {
            throw new Error('Empty model response');
          }
          return out.slice(0, 15900);
        },
      });

      res.json({ reply, modelUsed: model });
    } catch (err) {
      sendGatewayError(res, err);
    }
  });

  app.post('/api/memory/extract', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const keyError = ensureApiKey();
    if (keyError || aiGateway.getBudgetPressure() !== 'normal') {
      res.json({ memories: [], skipped: true });
      return;
    }

    const body = req.body || {};
    const rawMessages: unknown[] = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
    const transcript = rawMessages
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m) => `${m.sender === 'agnus' ? 'Agnus' : 'User'}: ${String(m.content || '').slice(0, 1200)}`)
      .join('\n\n');

    if (!transcript.trim() || transcript.length < 80) {
      res.json({ memories: [], skipped: true });
      return;
    }

    const existingList = (Array.isArray(body.existingMemories) ? body.existingMemories.slice(0, 40) : [])
      .filter((m: unknown): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m: Record<string, unknown>) => `- [${String(m.category || 'personal')}] ${String(m.content || '').slice(0, 220)}`)
      .join('\n');

    const { memoryModel } = getConfiguredModels();
    const dedupKey = `mem:${req.userId}:${hashKey(transcript)}`;

    try {
      const items = await aiGateway.execute({
        userId: req.userId!,
        taskType: 'memory',
        model: memoryModel,
        dedupKey,
        estimateTokens: estimateTokenCount(transcript) + estimateTokenCount(existingList) + 200,
        fn: async () => {
          const interaction = await ai.interactions.create({
            model: memoryModel,
            system_instruction: `You maintain Agnus's long-term memory for a single user. Extract ONLY genuinely durable, personally meaningful information worth remembering across weeks and months:
- personal: stable personal facts, work, background, values
- goal: meaningful long-term or current goals
- pattern: recurring emotional or behavioral patterns
- relationship: important people and relationship context/dynamics
- habit_build: positive habits the user is intentionally developing
- habit_break: destructive or unwanted habits the user is overcoming (and triggers)
- challenge: persistent struggles or obstacles
- lesson: genuine insights or lessons the user internalized

DO NOT store small talk, temporary mood remarks, greetings, or duplicates of existing memories. Most exchanges yield 0 new memories. Return at most 3 concise items, written cleanly as objective factual notes in third person.`,
            input: `Existing memories (do NOT repeat these):\n${existingList || 'None yet.'}\n\nRecent conversation excerpt:\n${transcript}`,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  memories: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        category: {
                          type: 'string',
                          enum: [
                            'personal',
                            'goal',
                            'pattern',
                            'relationship',
                            'habit_build',
                            'habit_break',
                            'challenge',
                            'lesson',
                          ],
                        },
                        content: { type: 'string' },
                      },
                      required: ['category', 'content'],
                    },
                  },
                },
                required: ['memories'],
              },
            },
            generation_config: { thinking_level: memoryModel === 'gemini-helium' ? 'low' : 'minimal' },
            store: false,
          });

          const parsed = JSON.parse(interaction.output_text || '{"memories":[]}');
          return Array.isArray(parsed.memories)
            ? parsed.memories
                .slice(0, 3)
                .filter(
                  (m: unknown): m is { category: string; content: string } =>
                    Boolean(
                      m &&
                        typeof m === 'object' &&
                        typeof (m as Record<string, unknown>).category === 'string' &&
                        ALLOWED_MEMORY_CATEGORIES.has((m as Record<string, string>).category) &&
                        typeof (m as Record<string, unknown>).content === 'string' &&
                        (m as Record<string, string>).content.trim().length >= 8
                    )
                )
                .map((m: { category: string; content: string }) => ({
                  category: m.category,
                  content: m.content.trim().slice(0, 580),
                }))
            : [];
        },
      });

      res.json({ memories: items });
    } catch {
      // Never break user flow for optional background memory extraction
      res.json({ memories: [], skipped: true });
    }
  });

  app.post('/api/journal/generate', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const keyError = ensureApiKey();
    if (keyError) {
      res.status(503).json({ error: keyError, code: 'MISSING_KEY' });
      return;
    }

    const body = req.body || {};
    const date = typeof body.date === 'string' ? body.date.trim() : '';
    if (!DATE_REGEX.test(date)) {
      res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      return;
    }

    const timezone = sanitizeTimezone(body.timezone);
    const todayLocal = getTodayInTimezone(timezone);

    // STRICT INVARIANT: Never generate a journal for today or future dates.
    if (date >= todayLocal) {
      res.status(400).json({
        error: 'A journal can only be generated after the calendar day has ended (past midnight).',
      });
      return;
    }

    const rawMessages: unknown[] = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m) => ({
        sender: m.sender === 'agnus' ? 'Agnus' : 'User',
        content: typeof m.content === 'string' ? m.content.trim().slice(0, 4000) : '',
        timestampMs: typeof m.timestampMs === 'number' ? m.timestampMs : 0,
      }))
      .filter((m) => m.content.length > 0);

    if (messages.length === 0) {
      res.status(400).json({ error: 'No conversations found for that date.' });
      return;
    }

    const configured = getConfiguredModels();
    let model: string;
    try {
      model = validateFreeTierModel(body.model, configured.journalModel);
    } catch (err) {
      sendGatewayError(res, err);
      return;
    }

    const dayOfWeek = getDayOfWeek(date);
    const preferredName = typeof body.preferredName === 'string' ? body.preferredName.trim().slice(0, 80) : '';

    const memories = (Array.isArray(body.memories) ? body.memories.slice(0, 30) : [])
      .filter((m: unknown): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .map((m: Record<string, unknown>) => `- [${String(m.category || 'personal')}] ${String(m.content || '').slice(0, 260)}`)
      .join('\n');

    const transcript = messages
      .map((m) => {
        const time =
          m.timestampMs > 0
            ? new Date(m.timestampMs).toLocaleTimeString('en-US', {
                timeZone: timezone,
                hour: 'numeric',
                minute: '2-digit',
              })
            : '';
        return `${time ? `[${time}] ` : ''}${m.sender}: ${m.content}`;
      })
      .join('\n\n')
      .slice(0, 32000);

    const systemInstruction = `You are Agnus composing a deeply reflective, intimate end-of-day personal journal entry after midnight for ${preferredName || 'the user'}.
This must read like a thoughtful, literary private diary—not a robotic meeting summary or motivational handout.

STRICT TRUTHFULNESS RULES:
- Base EVERY detail strictly on what actually appeared in the day's conversation (and established context when genuinely connected).
- NEVER invent events, emotions, progress, habits, or social interactions that did not happen or cannot reasonably be inferred.
- If a section truly lacks sufficient information from the day's conversation, return an empty string "" for that section. Do NOT pad empty sections with fluff or generic remarks.

SECTION GUIDANCE:
- title: Short, understated, evocative title capturing the day (3–7 words, no punctuation clutter).
- dayOverview: Concise first-person narrative of what happened and what occupied the day.
- emotionalLandscape: Emotions genuinely felt, shifts during the day, triggers, and overall emotional tone.
- importantThoughts: Realizations, shifts in perspective, decisions, or new self-understanding.
- personalGrowth: Real positive actions, restraint, maturity, or honest self-awareness demonstrated. Leave "" if none.
- habitsAndDiscipline: Positive habits practiced, destructive habits resisted or slipped into, triggers, and discipline patterns. Leave "" if not discussed.
- relationshipsAndSocial: Meaningful interactions, conflicts, boundaries, attachment dynamics, or communication patterns. Leave "" if not discussed.
- challengesToImprove: Honest, constructive naming of avoidable mistakes, rationalizations, or recurring friction points. Leave "" if none.
- agnusReflection: A brief, human, unhurried personal note from Agnus directly to the user reflecting on the day. Warm, lucid, zero clichés, no "I'm proud of you".
- oneThingToRemember: One quiet, piercing sentence capturing the single most meaningful truth or lesson from the day.`;

    // Unique idempotency key per user + journal date
    const dedupKey = `journal:${req.userId}:${date}`;

    try {
      const raw = await aiGateway.execute({
        userId: req.userId!,
        taskType: 'journal',
        model,
        dedupKey,
        estimateTokens: estimateTokenCount(systemInstruction) + estimateTokenCount(transcript) + 900,
        fn: async () => {
          const interaction = await ai.interactions.create({
            model,
            system_instruction: systemInstruction,
            input: `Date: ${date} (${dayOfWeek})\n\nLong-term context:\n${memories || 'None recorded yet.'}\n\nConversation transcript:\n${transcript}`,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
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
              },
            },
            generation_config: { thinking_level: model === 'gemini-helium' ? 'medium' : 'low' },
            store: false,
          });
          return JSON.parse(interaction.output_text || '{}');
        },
      });

      const journal = {
        date,
        dayOfWeek,
        title: String(raw.title || `Reflections on ${date}`).trim().slice(0, 160),
        dayOverview: String(raw.dayOverview || '').trim().slice(0, 4000),
        emotionalLandscape: String(raw.emotionalLandscape || '').trim().slice(0, 4000),
        importantThoughts: String(raw.importantThoughts || '').trim().slice(0, 4000),
        personalGrowth: String(raw.personalGrowth || '').trim().slice(0, 4000),
        habitsAndDiscipline: String(raw.habitsAndDiscipline || '').trim().slice(0, 4000),
        relationshipsAndSocial: String(raw.relationshipsAndSocial || '').trim().slice(0, 4000),
        challengesToImprove: String(raw.challengesToImprove || '').trim().slice(0, 4000),
        agnusReflection: String(raw.agnusReflection || '').trim().slice(0, 3000),
        oneThingToRemember: String(raw.oneThingToRemember || '').trim().slice(0, 600),
        modelUsed: model,
        generatedAtMs: Date.now(),
      };

      res.json({ journal });
    } catch (err) {
      sendGatewayError(res, err);
    }
  });

  // Never fall through to SPA for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    // HMR is disabled in this environment; serve a no-socket /@vite/client shim
    // so Vite 8's dev client does not attempt failing WebSocket connections to port 24678.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const idx = url.indexOf('?');
  return idx === -1 ? url + '?' + queryToInject : url.slice(0, idx + 1) + queryToInject + '&' + url.slice(idx + 1);
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.use((_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Agnus server listening on http://localhost:${PORT}`);
  });

  // Graceful shutdown: drain queued AI requests cleanly so callers receive actionable retry errors
  const shutdown = () => {
    aiGateway.beginShutdown();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start Agnus server:', err);
  process.exit(1);
});
