import { auth } from './firebase';
import type {
  AgnusModel,
  AiIntensity,
  CommunicationStyle,
  HabitItem,
  MemoryCategory,
  MemoryItem,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  quotaExhausted?: boolean;
  retryAfterSec?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    quotaExhausted?: boolean,
    retryAfterSec?: number
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.quotaExhausted = quotaExhausted;
    this.retryAfterSec = retryAfterSec;
  }
}

async function authedRequest<T>(
  endpoint: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('Please sign in to continue.', 401, 'UNAUTHENTICATED');
  }
  const token = await user.getIdToken();
  const res = await fetch(endpoint, {
    method,
    headers: {
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
    },
    ...(method === 'POST' && body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status}).`,
      res.status,
      typeof data.code === 'string' ? data.code : undefined,
      Boolean(data.quotaExhausted),
      typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined
    );
  }
  return data as T;
}

export interface UsageStatus {
  dayUtc: string;
  note: string;
  quotaCircuitOpen: boolean;
  quotaRetryAfterSec: number;
  activeRequests: number;
  queuedRequests: number;
  globalDailyRemaining: number;
  userDailyChatUsed: number;
  userDailyChatRemaining: number;
  budgetPressure: 'normal' | 'conserve' | 'exhausted';
}

export async function fetchUsageStatus(): Promise<UsageStatus> {
  return authedRequest<UsageStatus>('/api/usage', 'GET');
}

export async function sendChatMessageToServer(payload: {
  clientRequestId?: string;
  message: string;
  history: Array<{ sender: 'user' | 'agnus'; content: string; date?: string }>;
  memories: Array<{ category: MemoryCategory; content: string }>;
  habits: Array<Pick<HabitItem, 'name' | 'type' | 'notes' | 'status'>>;
  preferredName: string;
  nickname: string;
  communicationStyle: CommunicationStyle;
  aiIntensity: AiIntensity;
  timezone: string;
  model: AgnusModel;
}): Promise<{ reply: string; modelUsed: string }> {
  return authedRequest('/api/chat', 'POST', payload);
}

export async function extractMemoriesFromServer(payload: {
  messages: Array<{ sender: 'user' | 'agnus'; content: string }>;
  existingMemories: Array<Pick<MemoryItem, 'category' | 'content'>>;
}): Promise<{ memories: Array<{ category: MemoryCategory; content: string }>; skipped?: boolean }> {
  return authedRequest('/api/memory/extract', 'POST', payload);
}

export interface GeneratedJournalPayload {
  date: string;
  dayOfWeek: string;
  title: string;
  dayOverview: string;
  emotionalLandscape: string;
  importantThoughts: string;
  personalGrowth: string;
  habitsAndDiscipline: string;
  relationshipsAndSocial: string;
  challengesToImprove: string;
  agnusReflection: string;
  oneThingToRemember: string;
  modelUsed: string;
  generatedAtMs: number;
}

export async function generateJournalOnServer(payload: {
  date: string;
  timezone: string;
  messages: Array<{ sender: 'user' | 'agnus'; content: string; timestampMs: number }>;
  memories: Array<{ category: MemoryCategory; content: string }>;
  preferredName: string;
  model: AgnusModel;
}): Promise<{ journal: GeneratedJournalPayload }> {
  return authedRequest('/api/journal/generate', 'POST', payload);
}

export async function testAiConnection(
  model: AgnusModel
): Promise<{
  ok: boolean;
  model?: string;
  freeTierApproved?: boolean;
  latencyMs?: number;
  error?: string;
}> {
  return authedRequest('/api/ai/test', 'POST', { model });
}
