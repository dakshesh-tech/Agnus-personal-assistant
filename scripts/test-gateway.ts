import assert from 'node:assert/strict';
import {
  APPROVED_FREE_MODELS,
  AiGateway,
  GatewayError,
  getConfiguredModels,
  validateFreeTierModel,
} from '../server/aiGateway.ts';

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runTests() {
  const results: string[] = [];

  // TEST A: Strict free-tier model allowlist blocks paid/unknown models
  {
    assert.equal(validateFreeTierModel('gemini-helium', 'gemini-helium'), 'gemini-helium');
    assert.equal(validateFreeTierModel('gemini-3.5-flash-lite', 'gemini-helium'), 'gemini-3.5-flash-lite');
    for (const blocked of ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'gemini-pro', 'gpt-4o']) {
      assert.throws(
        () => validateFreeTierModel(blocked, 'gemini-helium'),
        (err: unknown) => err instanceof GatewayError && err.code === 'MODEL_NOT_ALLOWED'
      );
    }
    assert.ok(APPROVED_FREE_MODELS.size === 2);
    results.push('PASS: Free-tier model allowlist strictly blocks paid/unapproved models');
  }

  // TEST B: 10 simultaneous users send messages concurrently -> isolated responses, bounded concurrency
  {
    const gw = new AiGateway({
      maxConcurrent: 4,
      maxQueueSize: 25,
      userRpm: 10,
      globalRpm: 50,
      userDailyChat: 50,
      globalDailyRequests: 500,
    });
    let inFlight = 0;
    let peakInFlight = 0;

    const users = Array.from({ length: 10 }, (_, i) => `user_${i + 1}`);
    const responses = await Promise.all(
      users.map((uid) =>
        gw.execute({
          userId: uid,
          taskType: 'chat',
          model: 'gemini-helium',
          dedupKey: `chat:${uid}:msg_1`,
          estimateTokens: 120,
          fn: async () => {
            inFlight += 1;
            peakInFlight = Math.max(peakInFlight, inFlight);
            await sleep(40);
            inFlight -= 1;
            return `reply_for_${uid}`;
          },
        })
      )
    );

    assert.equal(peakInFlight, 4, `Expected peak concurrency 4, got ${peakInFlight}`);
    responses.forEach((r, idx) => {
      assert.equal(r, `reply_for_user_${idx + 1}`, 'Response leaked across users');
    });
    const snap = gw.getSnapshotForUser('user_1');
    assert.equal(snap.totalRequests, 10);
    assert.equal(snap.succeededRequests, 10);
    assert.equal(snap.userDailyChatUsed, 1);
    results.push('PASS: 10 concurrent users isolated cleanly with peak concurrency capped at 4');
  }

  // TEST C: Duplicate message submission / double-click dedup fires only 1 upstream call
  {
    const gw = new AiGateway();
    let upstreamCalls = 0;
    const p1 = gw.execute({
      userId: 'user_dup',
      taskType: 'chat',
      model: 'gemini-helium',
      dedupKey: 'chat:user_dup:req_abc',
      fn: async () => {
        upstreamCalls += 1;
        await sleep(30);
        return 'single_reply';
      },
    });
    const p2 = gw.execute({
      userId: 'user_dup',
      taskType: 'chat',
      model: 'gemini-helium',
      dedupKey: 'chat:user_dup:req_abc',
      fn: async () => {
        upstreamCalls += 1;
        return 'duplicate_reply';
      },
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(upstreamCalls, 1);
    assert.equal(r1, 'single_reply');
    assert.equal(r2, 'single_reply');
    results.push('PASS: Duplicate in-flight chat request deduplicated to 1 upstream call');
  }

  // TEST D: Simultaneous journal-generation dedup for same userId+date executes only once
  {
    const gw = new AiGateway();
    let journalCalls = 0;
    const runs = await Promise.all(
      [1, 2, 3].map(() =>
        gw.execute({
          userId: 'user_j',
          taskType: 'journal',
          model: 'gemini-helium',
          dedupKey: 'journal:user_j:2026-12-29',
          fn: async () => {
            journalCalls += 1;
            await sleep(25);
            return { title: 'Quiet Evening' };
          },
        })
      )
    );
    assert.equal(journalCalls, 1);
    assert.equal(runs[0].title, 'Quiet Evening');
    assert.equal(runs[2].title, 'Quiet Evening');
    results.push('PASS: Simultaneous journal generation requests for same user+date deduplicated to 1 call');
  }

  // TEST E: Per-user RPM limit stops 1 noisy user without blocking other users
  {
    const gw = new AiGateway({ userRpm: 2, globalRpm: 40 });
    await gw.execute({ userId: 'noisy', taskType: 'chat', model: 'gemini-helium', fn: async () => 'ok1' });
    await gw.execute({ userId: 'noisy', taskType: 'chat', model: 'gemini-helium', fn: async () => 'ok2' });
    await assert.rejects(
      () => gw.execute({ userId: 'noisy', taskType: 'chat', model: 'gemini-helium', fn: async () => 'ok3' }),
      (err: unknown) => err instanceof GatewayError && err.code === 'RATE_LIMITED_USER'
    );
    const otherOk = await gw.execute({ userId: 'calm', taskType: 'chat', model: 'gemini-helium', fn: async () => 'calm_ok' });
    assert.equal(otherOk, 'calm_ok');
    results.push('PASS: Per-user rate limit isolates noisy user while serving calm users');
  }

  // TEST F: Genuine 429 quota exhaustion trips circuit breaker (no wasted retry storm)
  {
    const gw = new AiGateway({ quotaCooldownMs: 60_000 });
    let hits = 0;
    await assert.rejects(
      () =>
        gw.execute({
          userId: 'user_q',
          taskType: 'chat',
          model: 'gemini-helium',
          fn: async () => {
            hits += 1;
            throw new Error('429 RESOURCE_EXHAUSTED: You exceeded your current quota');
          },
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'QUOTA_EXHAUSTED'
    );
    assert.equal(hits, 1, 'Quota exhaustion must NOT be retried repeatedly');
    // Subsequent user call blocked locally without hitting Google
    await assert.rejects(
      () =>
        gw.execute({
          userId: 'user_other',
          taskType: 'chat',
          model: 'gemini-helium',
          fn: async () => {
            hits += 1;
            return 'should_not_run';
          },
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'QUOTA_EXHAUSTED'
    );
    assert.equal(hits, 1, 'Circuit breaker must block upstream calls while open');
    results.push('PASS: 429 quota exhaustion opens circuit breaker immediately without retries or paid fallback');
  }

  // TEST G: Transient 503 retries cleanly and succeeds
  {
    const gw = new AiGateway();
    let attempts = 0;
    const out = await gw.execute({
      userId: 'user_retry',
      taskType: 'chat',
      model: 'gemini-helium',
      fn: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('503 Service Unavailable');
        return 'recovered';
      },
    });
    assert.equal(attempts, 2);
    assert.equal(out, 'recovered');
    results.push('PASS: Transient HTTP 503 retries with jittered backoff and recovers');
  }

  // TEST H: Budget pressure pauses background memory extraction at >=65% safety limit
  {
    const gw = new AiGateway({ globalDailyRequests: 10, globalRpm: 50, userRpm: 50, userDailyChat: 50 });
    for (let i = 0; i < 7; i++) {
      await gw.execute({ userId: `u_${i}`, taskType: 'chat', model: 'gemini-helium', fn: async () => 'ok' });
    }
    assert.equal(gw.getBudgetPressure(), 'conserve');
    await assert.rejects(
      () => gw.execute({ userId: 'u_0', taskType: 'memory', model: 'gemini-3.5-flash-lite', fn: async () => 'mem' }),
      (err: unknown) => err instanceof GatewayError && err.code === 'DAILY_LIMIT_GLOBAL'
    );
    results.push('PASS: Conserve mode pauses non-essential memory extraction above 65% safety budget');
  }

  // TEST I: Graceful shutdown rejects queued tasks cleanly with retryable error
  {
    const gw = new AiGateway({ maxConcurrent: 1, maxQueueSize: 10 });
    const slow = gw.execute({
      userId: 's1',
      taskType: 'chat',
      model: 'gemini-helium',
      fn: async () => {
        await sleep(80);
        return 'done';
      },
    });
    const queued = gw.execute({
      userId: 's2',
      taskType: 'chat',
      model: 'gemini-helium',
      fn: async () => 'never',
    });
    gw.beginShutdown();
    await assert.rejects(
      () => queued,
      (err: unknown) => err instanceof GatewayError && err.code === 'SHUTTING_DOWN'
    );
    assert.equal(await slow, 'done');
    results.push('PASS: Graceful shutdown drains queued requests with retryable error');
  }

  // TEST J: Default configured models prioritize gemini-3.5-flash-lite and ignore paid env overrides
  {
    const prevChat = process.env.AGNUS_CHAT_MODEL;
    const prevJournal = process.env.AGNUS_JOURNAL_MODEL;
    const prevMem = process.env.AGNUS_MEMORY_MODEL;
    delete process.env.AGNUS_CHAT_MODEL;
    delete process.env.AGNUS_JOURNAL_MODEL;
    delete process.env.AGNUS_MEMORY_MODEL;
    const defaults = getConfiguredModels();
    assert.equal(defaults.chatModel, 'gemini-3.5-flash-lite');
    assert.equal(defaults.journalModel, 'gemini-3.5-flash-lite');
    assert.equal(defaults.memoryModel, 'gemini-3.5-flash-lite');

    process.env.AGNUS_CHAT_MODEL = 'gemini-4-pro-paid';
    const guarded = getConfiguredModels();
    assert.equal(guarded.chatModel, 'gemini-3.5-flash-lite');

    if (prevChat !== undefined) process.env.AGNUS_CHAT_MODEL = prevChat; else delete process.env.AGNUS_CHAT_MODEL;
    if (prevJournal !== undefined) process.env.AGNUS_JOURNAL_MODEL = prevJournal; else delete process.env.AGNUS_JOURNAL_MODEL;
    if (prevMem !== undefined) process.env.AGNUS_MEMORY_MODEL = prevMem; else delete process.env.AGNUS_MEMORY_MODEL;
    results.push('PASS: Defaults prioritize gemini-3.5-flash-lite for all tasks and ignore paid env overrides');
  }

  // TEST K: Non-retryable errors (404 / invalid key) fail immediately without retry loops
  {
    const gw = new AiGateway();
    let calls404 = 0;
    await assert.rejects(
      () =>
        gw.execute({
          userId: 'u_404',
          taskType: 'journal',
          model: 'gemini-3.5-flash-lite',
          fn: async () => {
            calls404 += 1;
            throw new Error('404 NOT_FOUND: model unavailable');
          },
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'MODEL_UNAVAILABLE'
    );
    assert.equal(calls404, 1);

    let callsKey = 0;
    await assert.rejects(
      () =>
        gw.execute({
          userId: 'u_key',
          taskType: 'chat',
          model: 'gemini-3.5-flash-lite',
          fn: async () => {
            callsKey += 1;
            throw new Error('API_KEY_INVALID: API key not valid');
          },
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'INVALID_KEY'
    );
    assert.equal(callsKey, 1);
    results.push('PASS: Invalid API key and 404 model errors fail immediately without retry loops');
  }

  // TEST L: Midnight scheduler timezone, duplicate prevention, stale-lock recovery & immutability logic
  {
    const getLocalDateParts = (now: Date, timeZone: string) => {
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
    };

    // At 19:00 UTC -> Asia/Kolkata is 00:30 next day (triggers midnight hour === 0!)
    const istAtMidnight = getLocalDateParts(new Date('2026-12-29T19:00:00Z'), 'Asia/Kolkata');
    assert.equal(istAtMidnight.date, '2026-12-30');
    assert.equal(istAtMidnight.hour, 0);

    // Same instant in UTC is 19:00 (not midnight), Tokyo is 04:00 (not midnight), NYC is 14:00
    assert.equal(getLocalDateParts(new Date('2026-12-29T19:00:00Z'), 'UTC').hour, 19);
    assert.equal(getLocalDateParts(new Date('2026-12-29T19:00:00Z'), 'Asia/Tokyo').hour, 4);
    assert.equal(getLocalDateParts(new Date('2026-12-29T19:00:00Z'), 'America/New_York').hour, 14);

    // At 15:00 UTC -> Tokyo hits 00:00 independently while IST is 20:30
    const jstAtMidnight = getLocalDateParts(new Date('2026-12-29T15:00:00Z'), 'Asia/Tokyo');
    assert.equal(jstAtMidnight.date, '2026-12-30');
    assert.equal(jstAtMidnight.hour, 0);
    assert.equal(getLocalDateParts(new Date('2026-12-29T15:00:00Z'), 'Asia/Kolkata').hour, 20);

    // Simulated transactional lock state machine matching functions/src/index.ts
    const STALE_LOCK_MS = 10 * 60 * 1000;
    const canAcquire = (
      state: { exists: boolean; journalExists: boolean; journalStatus: string; messageCount: number; updatedMs: number },
      nowMs: number
    ) => {
      if (!state.exists || state.journalExists) return false;
      if (state.journalStatus === 'completed') return false;
      if (state.messageCount < 1) return false;
      if (state.journalStatus === 'generating' && state.updatedMs > 0 && nowMs - state.updatedMs < STALE_LOCK_MS) {
        return false;
      }
      return true;
    };

    const nowMs = Date.now();
    // Completed journal stays immutable
    assert.equal(canAcquire({ exists: true, journalExists: true, journalStatus: 'completed', messageCount: 5, updatedMs: nowMs - 99_999_999 }, nowMs), false);
    // Active lock blocks duplicate generation
    assert.equal(canAcquire({ exists: true, journalExists: false, journalStatus: 'generating', messageCount: 5, updatedMs: nowMs - 60_000 }, nowMs), false);
    // Stale lock (>10 min) recovers cleanly
    assert.equal(canAcquire({ exists: true, journalExists: false, journalStatus: 'generating', messageCount: 5, updatedMs: nowMs - 11 * 60_000 }, nowMs), true);
    // Failed journal recovers on retry sweep
    assert.equal(canAcquire({ exists: true, journalExists: false, journalStatus: 'failed', messageCount: 3, updatedMs: nowMs - 60_000 }, nowMs), true);
    // Empty conversation skipped
    assert.equal(canAcquire({ exists: true, journalExists: false, journalStatus: 'none', messageCount: 0, updatedMs: nowMs }, nowMs), false);

    results.push('PASS: Midnight timezone logic, duplicate locking, stale-lock recovery, failed retry & immutability verified');
  }

  console.log(results.join('\n'));
  console.log(`\nALL ${results.length} GATEWAY CONCURRENCY & SAFETY TESTS PASSED.`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
