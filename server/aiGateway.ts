/**
 * Centralized Free-Tier AI Gateway for Agnus.
 *
 * Enforces:
 * - Strictly approved free-tier Gemini models only (zero paid fallback)
 * - Fair FIFO concurrency queue with per-user & global rate limits
 * - In-flight & short-TTL duplicate request deduplication
 * - Quota-exhaustion circuit breaker (stops calling Google when free quota runs out)
 * - Jittered exponential backoff for transient 5xx/network errors only
 * - Request timeout guards so hung calls never exhaust concurrency slots
 * - App-side usage monitoring counters (estimates only, not Google billing telemetry)
 * - Graceful shutdown draining
 */

export const APPROVED_FREE_MODELS = new Set<string>([
  'gemini-3.5-flash-lite',
  'gemini-helium',
]);

export type AiTaskType = 'chat' | 'journal' | 'memory' | 'test';

export interface ModelConfig {
  chatModel: string;
  journalModel: string;
  memoryModel: string;
}

export function getConfiguredModels(): ModelConfig {
  const pick = (envVal: string | undefined, fallback: string): string => {
    const candidate = (envVal || '').trim();
    if (candidate && APPROVED_FREE_MODELS.has(candidate)) {
      return candidate;
    }
    return fallback;
  };
  return {
    chatModel: pick(process.env.AGNUS_CHAT_MODEL, 'gemini-3.5-flash-lite'),
    journalModel: pick(process.env.AGNUS_JOURNAL_MODEL, 'gemini-3.5-flash-lite'),
    memoryModel: pick(process.env.AGNUS_MEMORY_MODEL, 'gemini-3.5-flash-lite'),
  };
}

export function validateFreeTierModel(requested: unknown, fallback: string): string {
  if (requested === undefined || requested === null || requested === '') {
    return fallback;
  }
  if (typeof requested !== 'string' || !APPROVED_FREE_MODELS.has(requested.trim())) {
    throw new GatewayError(
      403,
      'MODEL_NOT_ALLOWED',
      'Only approved free-tier Gemini models are permitted on this server.'
    );
  }
  return requested.trim();
}

export class GatewayError extends Error {
  status: number;
  code:
    | 'MODEL_NOT_ALLOWED'
    | 'RATE_LIMITED_USER'
    | 'RATE_LIMITED_GLOBAL'
    | 'QUOTA_EXHAUSTED'
    | 'DAILY_LIMIT_USER'
    | 'DAILY_LIMIT_GLOBAL'
    | 'QUEUE_FULL'
    | 'TIMEOUT'
    | 'MISSING_KEY'
    | 'INVALID_KEY'
    | 'MODEL_UNAVAILABLE'
    | 'UPSTREAM_ERROR'
    | 'SHUTTING_DOWN';
  retryAfterSec?: number;

  constructor(
    status: number,
    code: GatewayError['code'],
    message: string,
    retryAfterSec?: number
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

export interface GatewayConfig {
  maxConcurrent: number;
  maxQueueSize: number;
  maxQueuedPerUser: number;
  userRpm: number;
  globalRpm: number;
  userDailyChat: number;
  userDailyJournals: number;
  globalDailyRequests: number;
  quotaCooldownMs: number;
  timeoutChatMs: number;
  timeoutJournalMs: number;
}

function readIntEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function loadGatewayConfig(): GatewayConfig {
  return {
    maxConcurrent: readIntEnv('AGNUS_MAX_CONCURRENT_AI', 4, 1, 16),
    maxQueueSize: readIntEnv('AGNUS_MAX_QUEUE_SIZE', 25, 5, 100),
    maxQueuedPerUser: 2,
    userRpm: readIntEnv('AGNUS_USER_RPM', 10, 2, 60),
    globalRpm: readIntEnv('AGNUS_GLOBAL_RPM', 45, 5, 300),
    userDailyChat: readIntEnv('AGNUS_USER_DAILY_CHAT', 60, 10, 500),
    userDailyJournals: 6,
    globalDailyRequests: readIntEnv('AGNUS_GLOBAL_DAILY_REQUESTS', 400, 20, 5000),
    quotaCooldownMs: 15 * 60 * 1000, // 15 minutes pause on genuine daily quota exhaustion
    timeoutChatMs: 45_000,
    timeoutJournalMs: 90_000,
  };
}

interface QueuedTask {
  userId: string;
  taskType: AiTaskType;
  run: () => Promise<void>;
  reject: (err: GatewayError) => void;
}

interface DedupEntry {
  expiresAtMs: number;
  promise: Promise<unknown>;
  inFlight: boolean;
}

export interface UsageSnapshot {
  dayUtc: string;
  note: string;
  quotaCircuitOpen: boolean;
  quotaRetryAfterSec: number;
  activeRequests: number;
  queuedRequests: number;
  totalRequests: number;
  succeededRequests: number;
  failedRequests: number;
  rateLimitErrors: number;
  journalRequests: number;
  totalEstimatedTokens: number;
  averageLatencyMs: number;
  byModel: Record<string, number>;
  globalDailyRemaining: number;
  userDailyChatUsed: number;
  userDailyChatRemaining: number;
  budgetPressure: 'normal' | 'conserve' | 'exhausted';
}

export class AiGateway {
  readonly config: GatewayConfig;
  private activeCount = 0;
  private queue: QueuedTask[] = [];
  private shuttingDown = false;

  // Rate limiting & usage tracking (resets automatically at UTC day boundary)
  private usageDayUtc = new Date().toISOString().slice(0, 10);
  private globalMinuteHits: number[] = [];
  private userMinuteHits = new Map<string, number[]>();
  private userDailyCounts = new Map<string, { total: number; chat: number; journal: number }>();
  private globalCounters = {
    totalRequests: 0,
    succeededRequests: 0,
    failedRequests: 0,
    rateLimitErrors: 0,
    journalRequests: 0,
    totalLatencyMs: 0,
    totalEstimatedTokens: 0,
    byModel: {} as Record<string, number>,
  };

  // Quota-exhaustion circuit breaker
  private circuitOpenUntilMs = 0;
  private consecutive429s = 0;

  // Duplicate request deduplication
  private dedupMap = new Map<string, DedupEntry>();

  constructor(overrides?: Partial<GatewayConfig>) {
    this.config = { ...loadGatewayConfig(), ...overrides };
  }

  private rollDayIfNeeded(nowMs: number) {
    const today = new Date(nowMs).toISOString().slice(0, 10);
    if (today !== this.usageDayUtc) {
      this.usageDayUtc = today;
      this.userDailyCounts.clear();
      this.globalCounters = {
        totalRequests: 0,
        succeededRequests: 0,
        failedRequests: 0,
        rateLimitErrors: 0,
        journalRequests: 0,
        totalLatencyMs: 0,
        totalEstimatedTokens: 0,
        byModel: {},
      };
      this.consecutive429s = 0;
      this.circuitOpenUntilMs = 0;
    }
  }

  private pruneHits(arr: number[], nowMs: number): number[] {
    const cutoff = nowMs - 60_000;
    let i = 0;
    while (i < arr.length && arr[i] < cutoff) i++;
    return i > 0 ? arr.slice(i) : arr;
  }

  getBudgetPressure(nowMs = Date.now()): 'normal' | 'conserve' | 'exhausted' {
    this.rollDayIfNeeded(nowMs);
    if (nowMs < this.circuitOpenUntilMs) return 'exhausted';
    if (this.globalCounters.totalRequests >= this.config.globalDailyRequests) return 'exhausted';
    const ratio = this.globalCounters.totalRequests / Math.max(1, this.config.globalDailyRequests);
    if (ratio >= 0.65) return 'conserve';
    return 'normal';
  }

  getSnapshotForUser(userId: string): UsageSnapshot {
    const nowMs = Date.now();
    this.rollDayIfNeeded(nowMs);
    const u = this.userDailyCounts.get(userId) || { total: 0, chat: 0, journal: 0 };
    const quotaCircuitOpen = nowMs < this.circuitOpenUntilMs;
    const quotaRetryAfterSec = quotaCircuitOpen
      ? Math.max(1, Math.ceil((this.circuitOpenUntilMs - nowMs) / 1000))
      : 0;
    const avgLatency =
      this.globalCounters.succeededRequests > 0
        ? Math.round(this.globalCounters.totalLatencyMs / this.globalCounters.succeededRequests)
        : 0;

    return {
      dayUtc: this.usageDayUtc,
      note: 'Server-side usage estimates for quota safety; not exact Google billing metrics.',
      quotaCircuitOpen,
      quotaRetryAfterSec,
      activeRequests: this.activeCount,
      queuedRequests: this.queue.length,
      totalRequests: this.globalCounters.totalRequests,
      succeededRequests: this.globalCounters.succeededRequests,
      failedRequests: this.globalCounters.failedRequests,
      rateLimitErrors: this.globalCounters.rateLimitErrors,
      journalRequests: this.globalCounters.journalRequests,
      totalEstimatedTokens: this.globalCounters.totalEstimatedTokens,
      averageLatencyMs: avgLatency,
      byModel: { ...this.globalCounters.byModel },
      globalDailyRemaining: Math.max(
        0,
        this.config.globalDailyRequests - this.globalCounters.totalRequests
      ),
      userDailyChatUsed: u.chat,
      userDailyChatRemaining: Math.max(0, this.config.userDailyChat - u.chat),
      budgetPressure: this.getBudgetPressure(nowMs),
    };
  }

  private checkLimits(userId: string, taskType: AiTaskType, nowMs: number) {
    this.rollDayIfNeeded(nowMs);

    if (this.shuttingDown) {
      throw new GatewayError(
        503,
        'SHUTTING_DOWN',
        'Agnus is restarting briefly. Please try again in a few seconds.',
        5
      );
    }

    if (nowMs < this.circuitOpenUntilMs) {
      const waitSec = Math.max(1, Math.ceil((this.circuitOpenUntilMs - nowMs) / 1000));
      throw new GatewayError(
        429,
        'QUOTA_EXHAUSTED',
        'Agnus has temporarily reached its free-tier AI limit. Your messages remain saved—please try again later.',
        waitSec
      );
    }

    // Conserve remaining quota: pause non-essential background memory extraction when usage >= 65%
    if (taskType === 'memory' && this.getBudgetPressure(nowMs) !== 'normal') {
      throw new GatewayError(
        429,
        'DAILY_LIMIT_GLOBAL',
        'Background memory extraction paused to conserve free-tier quota.'
      );
    }

    if (this.globalCounters.totalRequests >= this.config.globalDailyRequests) {
      throw new GatewayError(
        429,
        'DAILY_LIMIT_GLOBAL',
        'Daily free-tier safety limit reached. Your messages and journals remain safe—AI replies resume after the daily reset.',
        3600
      );
    }

    const userStats = this.userDailyCounts.get(userId) || { total: 0, chat: 0, journal: 0 };
    if (taskType === 'chat' && userStats.chat >= this.config.userDailyChat) {
      throw new GatewayError(
        429,
        'DAILY_LIMIT_USER',
        `You reached today's fair-use limit (${this.config.userDailyChat} AI replies). Your conversations remain accessible.`
      );
    }
    if (taskType === 'journal' && userStats.journal >= this.config.userDailyJournals) {
      throw new GatewayError(
        429,
        'DAILY_LIMIT_USER',
        'Daily journal generation limit reached. Pending journals will retry automatically later.'
      );
    }

    // Sliding 1-minute global rate limit
    this.globalMinuteHits = this.pruneHits(this.globalMinuteHits, nowMs);
    if (this.globalMinuteHits.length >= this.config.globalRpm) {
      throw new GatewayError(
        429,
        'RATE_LIMITED_GLOBAL',
        'Agnus is busy right now. Please wait a few seconds and retry.',
        10
      );
    }

    // Sliding 1-minute per-user rate limit
    const uHits = this.pruneHits(this.userMinuteHits.get(userId) || [], nowMs);
    this.userMinuteHits.set(userId, uHits);
    if (uHits.length >= this.config.userRpm) {
      throw new GatewayError(
        429,
        'RATE_LIMITED_USER',
        'Please pause briefly before sending another message.',
        8
      );
    }
  }

  private recordAttempt(userId: string, taskType: AiTaskType, model: string, nowMs: number) {
    this.globalMinuteHits.push(nowMs);
    const uHits = this.userMinuteHits.get(userId) || [];
    uHits.push(nowMs);
    this.userMinuteHits.set(userId, uHits);

    const u = this.userDailyCounts.get(userId) || { total: 0, chat: 0, journal: 0 };
    u.total += 1;
    if (taskType === 'chat') u.chat += 1;
    if (taskType === 'journal') u.journal += 1;
    this.userDailyCounts.set(userId, u);

    this.globalCounters.totalRequests += 1;
    if (taskType === 'journal') this.globalCounters.journalRequests += 1;
    this.globalCounters.byModel[model] = (this.globalCounters.byModel[model] || 0) + 1;
  }

  private pruneDedup(nowMs: number) {
    if (this.dedupMap.size < 200) return;
    for (const [key, entry] of this.dedupMap.entries()) {
      if (!entry.inFlight && entry.expiresAtMs <= nowMs) {
        this.dedupMap.delete(key);
      }
    }
  }

  private isGenuineQuotaExhaustion(message: string): boolean {
    return /daily|quota|limit:\s*0|billing|per\s*day|exceeded your current quota|RESOURCE_EXHAUSTED/i.test(
      message
    );
  }

  private isTransientError(message: string): boolean {
    return /500|502|503|504|ETIMEDOUT|ECONNRESET|fetch failed|overloaded|unavailable/i.test(message);
  }

  private isRateLimitBurst(message: string): boolean {
    return /\b429\b|too many requests|rate limit/i.test(message);
  }

  private mapError(err: unknown): GatewayError {
    if (err instanceof GatewayError) return err;
    const msg = err instanceof Error ? err.message : String(err);

    if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(msg)) {
      return new GatewayError(
        502,
        'INVALID_KEY',
        'The server Gemini API key is invalid or unauthorized. Please check Settings > Secrets.'
      );
    }
    if (this.isGenuineQuotaExhaustion(msg)) {
      return new GatewayError(
        429,
        'QUOTA_EXHAUSTED',
        'Agnus temporarily reached Google’s free-tier AI quota. Your message is saved—please retry after the quota resets.',
        900
      );
    }
    if (this.isRateLimitBurst(msg)) {
      return new GatewayError(
        429,
        'RATE_LIMITED_GLOBAL',
        'AI rate limit reached briefly. Please wait a moment and try again.',
        15
      );
    }
    if (/NOT_FOUND|404/i.test(msg)) {
      return new GatewayError(
        502,
        'MODEL_UNAVAILABLE',
        'The configured free-tier Gemini model is currently unavailable. No paid fallback was used.'
      );
    }
    if (/aborted|timed out/i.test(msg)) {
      return new GatewayError(
        504,
        'TIMEOUT',
        'The AI response took too long and timed out. Please try again.'
      );
    }
    return new GatewayError(
      500,
      'UPSTREAM_ERROR',
      'Agnus could not complete the AI request right now. Please try again.'
    );
  }

  private pumpQueue() {
    while (this.activeCount < this.config.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.activeCount += 1;
      void next.run().finally(() => {
        this.activeCount -= 1;
        this.pumpQueue();
      });
    }
  }

  /**
   * Executes an AI task through:
   * 1. Free-tier model check
   * 2. Deduplication check
   * 3. Rate & quota checks
   * 4. Fair FIFO concurrency queue
   * 5. Timeout + jittered backoff for transient errors ONLY (never retries daily quota exhaustion!)
   */
  async execute<T>(params: {
    userId: string;
    taskType: AiTaskType;
    model: string;
    dedupKey?: string;
    estimateTokens?: number;
    fn: () => Promise<T>;
  }): Promise<T> {
    if (!APPROVED_FREE_MODELS.has(params.model)) {
      throw new GatewayError(
        403,
        'MODEL_NOT_ALLOWED',
        'Refusing to invoke an unapproved or potentially paid model.'
      );
    }

    const nowMs = Date.now();
    this.pruneDedup(nowMs);

    if (params.dedupKey) {
      const existing = this.dedupMap.get(params.dedupKey);
      if (existing && (existing.inFlight || existing.expiresAtMs > nowMs)) {
        return existing.promise as Promise<T>;
      }
    }

    this.checkLimits(params.userId, params.taskType, nowMs);

    const queuedForUser = this.queue.filter((q) => q.userId === params.userId).length;
    if (queuedForUser >= this.config.maxQueuedPerUser) {
      throw new GatewayError(
        429,
        'RATE_LIMITED_USER',
        'You already have a request in progress. Please wait for it to finish.',
        5
      );
    }
    if (this.queue.length >= this.config.maxQueueSize) {
      throw new GatewayError(
        503,
        'QUEUE_FULL',
        'Agnus is handling peak demand right now. Please try again shortly.',
        10
      );
    }

    this.recordAttempt(params.userId, params.taskType, params.model, nowMs);

    const timeoutMs =
      params.taskType === 'journal' ? this.config.timeoutJournalMs : this.config.timeoutChatMs;

    const taskPromise = new Promise<T>((resolve, reject) => {
      const executeAttempt = async () => {
        const startedAt = Date.now();
        try {
          const result = await this.runWithRetries(params.fn, timeoutMs, params.taskType);
          this.consecutive429s = 0;
          this.globalCounters.succeededRequests += 1;
          this.globalCounters.totalLatencyMs += Date.now() - startedAt;
          if (params.estimateTokens && params.estimateTokens > 0) {
            this.globalCounters.totalEstimatedTokens += Math.round(params.estimateTokens);
          }
          resolve(result);
        } catch (err) {
          const mapped = this.mapError(err);
          this.globalCounters.failedRequests += 1;
          if (mapped.status === 429) {
            this.globalCounters.rateLimitErrors += 1;
            this.consecutive429s += 1;
            if (mapped.code === 'QUOTA_EXHAUSTED' || this.consecutive429s >= 5) {
              this.circuitOpenUntilMs = Date.now() + this.config.quotaCooldownMs;
            }
          }
          reject(mapped);
        }
      };

      if (this.activeCount < this.config.maxConcurrent) {
        this.activeCount += 1;
        void executeAttempt().finally(() => {
          this.activeCount -= 1;
          this.pumpQueue();
        });
      } else {
        this.queue.push({
          userId: params.userId,
          taskType: params.taskType,
          run: executeAttempt,
          reject,
        });
      }
    });

    if (params.dedupKey) {
      const entry: DedupEntry = {
        expiresAtMs: nowMs + 15_000,
        promise: taskPromise,
        inFlight: true,
      };
      this.dedupMap.set(params.dedupKey, entry);
      void taskPromise.finally(() => {
        entry.inFlight = false;
        entry.expiresAtMs = Date.now() + 10_000;
      });
    }

    return taskPromise;
  }

  private async runWithRetries<T>(
    fn: () => Promise<T>,
    timeoutMs: number,
    taskType: AiTaskType
  ): Promise<T> {
    const maxAttempts = taskType === 'journal' ? 3 : 2;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await withTimeout(fn(), timeoutMs);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);

        // NEVER retry genuine quota exhaustion or invalid credentials
        if (
          this.isGenuineQuotaExhaustion(msg) ||
          /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|NOT_FOUND|404/i.test(msg)
        ) {
          throw err;
        }

        const canRetry = this.isTransientError(msg);
        if (!canRetry || attempt === maxAttempts) {
          throw err;
        }

        // Exponential backoff with jitter (500ms..2200ms)
        const base = 500 * Math.pow(2, attempt - 1);
        const jitter = Math.floor(Math.random() * 350);
        await new Promise((r) => setTimeout(r, base + jitter));
      }
    }
    throw lastError;
  }

  beginShutdown() {
    this.shuttingDown = true;
    const pending = this.queue.splice(0, this.queue.length);
    for (const item of pending) {
      item.reject(
        new GatewayError(
          503,
          'SHUTTING_DOWN',
          'Agnus is restarting briefly. Your message is safe—please retry in a few seconds.',
          5
        )
      );
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Upstream AI request timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const aiGateway = new AiGateway();
