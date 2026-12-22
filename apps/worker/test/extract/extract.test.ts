import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/env';
import {
  AI_GATEWAY_ID,
  type AiBinding,
  type AiRunOptions,
  EXTRACT_MODEL,
  errorCodeOf,
} from '../../src/extract/ai';
import { REQUIREMENTS_TASK } from '../../src/extract/requirements';
import {
  ALLOWANCE_RETRY_MINUTES,
  BACKOFF_MINUTES,
  DAILY_NEURON_CAP,
  DAILY_TOKEN_CAP,
  MAX_AI_CALLS_PER_RUN,
  runExtraction,
} from '../../src/extract/run';
import { makeClient } from '../api-helpers';
import { FakeD1 } from '../d1';
import { CUSTOMER_POSTING, INJECTED_POSTING, PLATFORM_POSTING } from './fixtures';

type Reply = unknown;

/** A scripted model. Replies are consumed in order; an empty list answers with no requirements. */
function fakeAi(replies: Reply[] = []) {
  const calls: {
    model: string;
    input: { messages: { role: string; content: string }[] };
    options?: AiRunOptions;
  }[] = [];
  const binding: AiBinding = {
    run: async (model, input, options) => {
      calls.push({ model, input: input as (typeof calls)[number]['input'], options });
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return next ?? { response: { requirements: [] } };
    },
  };
  return { binding, calls };
}

const ok = (requirements: unknown[]) => ({ response: { requirements } });

function setup(ai?: AiBinding) {
  const d1 = new FakeD1();
  const env = {
    ENVIRONMENT: 'test',
    DB: d1.asD1(),
    ...(ai ? { AI: ai } : {}),
  } as unknown as Env;
  return { d1, env };
}

const today = () => new Date().toISOString().slice(0, 10);

async function insertJob(
  d1: FakeD1,
  id: string,
  title: string,
  text: string | null,
  createdAt = '2026-12-01T00:00:00.000Z',
) {
  await d1
    .prepare(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
       VALUES (?, ?, ?, 'Example Cloud', ?, 'manual', 'pending_triage', ?, ?, ?)`,
    )
    .bind(id, `k-${id}`, `https://career.example.com/jobs/${id}`, title, text, createdAt, createdAt)
    .run();
}

const one = async <T>(d1: FakeD1, sql: string, ...params: unknown[]) =>
  (await d1
    .prepare(sql)
    .bind(...params)
    .first<T>()) as T;

describe('deterministic signals and role family in a run', () => {
  it('stores each signal with its verbatim phrase and offset, and sets the role family by code', async () => {
    const { d1, env } = setup();
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await insertJob(d1, 'c1', 'Solutions Engineer', CUSTOMER_POSTING);

    const summary = await runExtraction(env);
    expect(summary).toMatchObject({ processed: 2, aiCalls: 0, stoppedFor: 'no_ai_binding' });

    const rows = (await d1.prepare('SELECT job_id, kind, phrase, char_offset FROM job_signals').all())
      .results as {
      job_id: string;
      kind: string;
      phrase: string;
      char_offset: number;
    }[];
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) {
      const text = r.job_id === 'p1' ? PLATFORM_POSTING : CUSTOMER_POSTING;
      expect(text.slice(r.char_offset, r.char_offset + r.phrase.length)).toBe(r.phrase);
    }
    const kinds = (jobId: string) => rows.filter((r) => r.job_id === jobId).map((r) => r.kind);
    expect(kinds('c1')).toEqual(
      expect.arrayContaining([
        'demo',
        'proof_of_concept',
        'discovery_call',
        'quota',
        'travel',
        'presentation',
      ]),
    );
    expect(kinds('p1')).toEqual(
      expect.arrayContaining([
        'runbook',
        'on_call',
        'years_experience',
        'degree',
        'pay_range',
        'workplace',
        'travel',
      ]),
    );

    expect(await one<{ role_family: string }>(d1, "SELECT role_family FROM jobs WHERE id = 'c1'")).toEqual({
      role_family: 'customer_facing',
    });
    expect(await one<{ role_family: string }>(d1, "SELECT role_family FROM jobs WHERE id = 'p1'")).toEqual({
      role_family: 'platform',
    });
  });

  it('is idempotent: a second run finds nothing new to process', async () => {
    const { d1, env } = setup(fakeAi().binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await runExtraction(env);
    const again = await runExtraction(env);
    expect(again.processed).toBe(0);
  });

  it('skips jobs without posting text and clamps the batch size', async () => {
    const { d1, env } = setup();
    await insertJob(d1, 'none', 'Platform Engineer', null);
    await insertJob(d1, 'blank', 'Platform Engineer', '   ');
    for (let i = 0; i < 25; i++) {
      await insertJob(
        d1,
        `j${String(i).padStart(2, '0')}`,
        'Platform Engineer',
        PLATFORM_POSTING,
        `2026-12-02T00:00:${String(i).padStart(2, '0')}.000Z`,
      );
    }
    const summary = await runExtraction(env, { limit: 99 });
    expect(summary.processed).toBe(20);
    expect((await runExtraction(env, { limit: 0 })).processed).toBe(1);
  });
});

describe('requirements and the evidence check (ADR-022)', () => {
  it('stores the stated facts with verbatim quotes, beside the code-found signals', async () => {
    const ai = fakeAi([
      {
        response: {
          requirements: [],
          facts: {
            degree: {
              level: 'must',
              quote: "Bachelor's degree in computer science or equivalent experience",
            },
            years: { level: 'must', quote: '4+ years of experience operating Kubernetes' },
            pay: { level: 'must', quote: '$120,000 - $150,000' },
            clearance: { level: 'must', quote: 'active Top Secret clearance' },
          },
        },
      },
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    const summary = await runExtraction(env);
    // The clearance quote is not in the posting: dropped and counted.
    expect(summary).toMatchObject({ requirementsKept: 0, droppedUnsupported: 1, failed: 0 });
    const rows = (
      await d1
        .prepare(
          "SELECT kind, phrase, char_offset FROM job_signals WHERE kind LIKE 'stated%' ORDER BY char_offset",
        )
        .all()
    ).results as { kind: string; phrase: string; char_offset: number }[];
    expect(rows.map((r) => r.kind)).toEqual(['stated_years', 'stated_degree', 'stated_pay']);
    for (const r of rows)
      expect(PLATFORM_POSTING.slice(r.char_offset, r.char_offset + r.phrase.length)).toBe(r.phrase);
    const codeFound = await one<{ n: number }>(
      d1,
      "SELECT count(*) AS n FROM job_signals WHERE job_id = 'p1' AND kind NOT LIKE 'stated%'",
    );
    expect(codeFound?.n).toBeGreaterThan(0);
  });

  it('keeps verbatim quotes with their offsets, drops fabricated ones, and counts them', async () => {
    const quoteA = '4+ years of experience operating Kubernetes in production';
    const quoteB = 'Terraform or OpenTofu';
    const ai = fakeAi([
      ok([
        { level: 'must', skill: 'Kubernetes', years: 4, quote: quoteA },
        { level: 'nice', skill: 'Terraform', years: null, quote: quoteB },
        { level: 'must', skill: 'Rust', years: null, quote: 'Expert in Rust' },
      ]),
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);

    const summary = await runExtraction(env);
    expect(summary).toMatchObject({
      requirementsKept: 2,
      droppedUnsupported: 1,
      droppedMalformed: 0,
      aiCalls: 1,
      failed: 0,
    });

    const rows = (
      await d1
        .prepare('SELECT level, skill, years, quote, char_offset FROM job_requirements ORDER BY char_offset')
        .all()
    ).results as {
      level: string;
      skill: string;
      years: number | null;
      quote: string;
      char_offset: number;
    }[];
    expect(rows.map((r) => r.skill)).toEqual(['Kubernetes', 'Terraform']);
    for (const r of rows) {
      expect(PLATFORM_POSTING.slice(r.char_offset, r.char_offset + r.quote.length)).toBe(r.quote);
    }
    expect(rows[0]).toMatchObject({ level: 'must', years: 4, quote: quoteA });

    const run = await one<{
      status: string;
      requirements_kept: number;
      dropped_unsupported: number;
      model: string;
    }>(
      d1,
      "SELECT status, requirements_kept, dropped_unsupported, model FROM extraction_runs WHERE job_id = 'p1'",
    );
    expect(run).toEqual({
      status: 'complete',
      requirements_kept: 2,
      dropped_unsupported: 1,
      model: EXTRACT_MODEL,
    });
  });

  it('writes one audit row per model call (task, tier, model, tokens, latency, outcome) and bumps usage', async () => {
    const ai = fakeAi([ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await runExtraction(env);
    const audit = (
      await d1
        .prepare('SELECT task, tier, model, ok, latency_ms, input_tokens, cost_micro_usd FROM ai_audit')
        .all()
    ).results;
    expect(audit).toEqual([
      expect.objectContaining({
        task: REQUIREMENTS_TASK,
        tier: 'workers-ai',
        model: EXTRACT_MODEL,
        ok: 1,
        cost_micro_usd: 0,
      }),
    ]);
    expect((audit[0] as { latency_ms: number }).latency_ms).toBeGreaterThanOrEqual(0);
    const usage = await one<{ value: number }>(d1, "SELECT value FROM usage_daily WHERE metric = 'ai_calls'");
    expect(usage.value).toBe(1);
  });
});

describe('malformed and truncated model output (docs/trust.md section 3)', () => {
  it('retries once after a non-JSON reply, and drops a malformed item without losing the rest', async () => {
    const ai = fakeAi([
      { response: 'Sure! Here are the requirements: ...' },
      ok([
        { level: 'maybe', skill: 'Kubernetes', years: null, quote: 'Kubernetes' },
        { level: 'must', skill: 'Terraform', years: null, quote: 'Terraform or OpenTofu' },
      ]),
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    const summary = await runExtraction(env);
    expect(ai.calls).toHaveLength(2);
    expect(summary).toMatchObject({ requirementsKept: 1, droppedMalformed: 1, aiCalls: 2 });
    const audit = (await d1.prepare('SELECT ok FROM ai_audit ORDER BY created_at, rowid').all()).results as {
      ok: number;
    }[];
    expect(audit.map((a) => a.ok)).toEqual([0, 1]);
  });

  it('never accepts a truncated reply: two truncated attempts end as ai_failed', async () => {
    const truncated = { response: { requirements: [] }, finish_reason: 'length' };
    const ai = fakeAi([truncated, truncated]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    const summary = await runExtraction(env);
    expect(summary).toMatchObject({ failed: 1, requirementsKept: 0, aiCalls: 2 });
    expect(
      await one<{ status: string }>(d1, "SELECT status FROM extraction_runs WHERE job_id = 'p1'"),
    ).toEqual({ status: 'ai_failed' });
    expect((await d1.prepare('SELECT count(*) AS n FROM job_requirements').first()) as unknown).toEqual({
      n: 0,
    });
  });

  it('reads the chat-completion reply shape newer models use, and its truncation', async () => {
    const quote = 'Terraform or OpenTofu';
    const chat = (content: string, finish = 'stop') => ({
      choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 50, completion_tokens: 20 },
    });
    const body = JSON.stringify({
      requirements: [{ level: 'nice', skill: 'Terraform', years: null, quote }],
    });
    const good = fakeAi([chat(body)]);
    const a = setup(good.binding);
    await insertJob(a.d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    expect(await runExtraction(a.env)).toMatchObject({ requirementsKept: 1, aiCalls: 1, failed: 0 });

    const cut = fakeAi([chat(body, 'length'), chat(body, 'length')]);
    const b = setup(cut.binding);
    await insertJob(b.d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    expect(await runExtraction(b.env)).toMatchObject({ requirementsKept: 0, failed: 1 });
  });

  it('gives a failure under a replaced model one more try with the current model, and only one', async () => {
    const ai = fakeAi([ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await d1
      .prepare(
        "INSERT INTO extraction_runs (job_id, engine_version, status, model) VALUES ('p1', 1, 'ai_failed', '@cf/example/retired-model')",
      )
      .run();
    expect(await runExtraction(env)).toMatchObject({ processed: 1, aiCalls: 1, failed: 0 });
    expect(
      await one<{ status: string }>(d1, "SELECT status FROM extraction_runs WHERE job_id = 'p1'"),
    ).toEqual({ status: 'complete' });

    // A bad reply twice under the current model is final.
    const junk = { response: 'not json at all' };
    const again = fakeAi([junk, junk]);
    const second = setup(again.binding);
    await insertJob(second.d1, 'p2', 'Platform Engineer', PLATFORM_POSTING);
    expect(await runExtraction(second.env)).toMatchObject({ failed: 1 });
    expect(await runExtraction(second.env)).toMatchObject({ processed: 0 });
  });

  it('when no call gets an answer, stops the run and keeps the posting for a later one', async () => {
    const down = fakeAi([new Error('503'), new Error('503')]);
    const { d1, env } = setup(down.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await insertJob(d1, 'p2', 'Platform Engineer', PLATFORM_POSTING, '2026-12-02T00:00:00.000Z');
    const summary = await runExtraction(env);
    // Two attempts on the first posting, then the run stops asking; the second keeps its signals only.
    expect(summary).toMatchObject({ processed: 2, failed: 0, aiCalls: 2, stoppedFor: 'model_unavailable' });
    const statuses = (await d1.prepare('SELECT status FROM extraction_runs ORDER BY job_id').all()).results;
    expect(statuses).toEqual([{ status: 'signals' }, { status: 'signals' }]);

    // Two refusals in a row: the next run within half an hour does not ask at all.
    const up = fakeAi([ok([]), ok([])]);
    const later = { ...env, AI: up.binding } as typeof env;
    expect(await runExtraction(later)).toMatchObject({ processed: 2, aiCalls: 0, stoppedFor: 'backoff' });
    expect(up.calls).toHaveLength(0);

    // After the wait the model answers: both postings are picked again and finish.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + (BACKOFF_MINUTES + 1) * 60_000);
      expect(await runExtraction(later)).toMatchObject({ processed: 2, failed: 0, stoppedFor: null });
    } finally {
      vi.useRealTimers();
    }
    const done = (await d1.prepare('SELECT status FROM extraction_runs ORDER BY job_id').all()).results;
    expect(done).toEqual([{ status: 'complete' }, { status: 'complete' }]);
  });

  it('treats a call that throws as a failed attempt, without echoing the error', async () => {
    const ai = fakeAi([new Error('upstream said: secret prompt text'), ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    const summary = await runExtraction(env);
    expect(summary).toMatchObject({ failed: 0, aiCalls: 2 });
    const audit = (await d1.prepare('SELECT ok, error_code, input_tokens FROM ai_audit ORDER BY rowid').all())
      .results;
    // The refused call keeps no text, only "unknown", and counts no tokens: nothing was read.
    expect(audit).toEqual([
      { ok: 0, error_code: 'unknown', input_tokens: 0 },
      expect.objectContaining({ ok: 1, error_code: null }),
    ]);
  });
});

describe('refusals and the free allowance (2026-12-11)', () => {
  const usedUp = () =>
    new Error('4006: you have used up your daily free allocation of 10,000 neurons; prompt: secret');

  it('keeps only the numeric code of a refusal', () => {
    expect(errorCodeOf(usedUp())).toBe('4006');
    expect(errorCodeOf(new Error('InferenceUpstreamError: 5028: model busy'))).toBe('5028');
    expect(errorCodeOf({ code: 3040 })).toBe('3040');
    expect(errorCodeOf(new Error('the prompt mentioned 2026 and 4006'))).toBe('unknown');
    expect(errorCodeOf('4006')).toBe('unknown');
  });

  it('stops at the first 4006 without a retry, and waits an hour before asking again', async () => {
    const ai = fakeAi([usedUp(), usedUp()]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await insertJob(d1, 'p2', 'Platform Engineer', PLATFORM_POSTING, '2026-12-02T00:00:00.000Z');

    expect(await runExtraction(env)).toMatchObject({
      processed: 2,
      aiCalls: 1,
      failed: 0,
      stoppedFor: 'allowance_used_up',
    });
    expect(await one(d1, 'SELECT error_code, input_tokens, output_tokens, neurons FROM ai_audit')).toEqual({
      error_code: '4006',
      input_tokens: 0,
      output_tokens: 0,
      // Not reported, so unknown: never a 0 that would make the call look free.
      neurons: null,
    });
    // Refused calls are not billed, so they no longer fill the daily token ceiling.
    expect(await one(d1, "SELECT value FROM usage_daily WHERE metric = 'ai_tokens'")).toEqual({ value: 0 });
    const statuses = (await d1.prepare('SELECT status FROM extraction_runs ORDER BY job_id').all()).results;
    expect(statuses).toEqual([{ status: 'signals' }, { status: 'signals' }]);

    expect(await runExtraction(env)).toMatchObject({ aiCalls: 0, stoppedFor: 'allowance_used_up' });
    expect(ai.calls).toHaveLength(1);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + (ALLOWANCE_RETRY_MINUTES + 1) * 60_000);
      expect(await runExtraction(env)).toMatchObject({ aiCalls: 1, stoppedFor: 'allowance_used_up' });
    } finally {
      vi.useRealTimers();
    }
    expect(ai.calls).toHaveLength(2);
  });

  it("counts the account's Neurons against the cap when the meter has read them", async () => {
    const ai = fakeAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await d1
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'ai_neurons', 100)")
      .bind(today())
      .run();
    await d1
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'account.workers_ai_neurons', ?)")
      .bind(today(), DAILY_NEURON_CAP)
      .run();
    expect(await runExtraction(env)).toMatchObject({ aiCalls: 0, stoppedFor: 'budget' });
    expect(ai.calls).toHaveLength(0);
  });

  it('a malformed answer is not a refusal and starts no back-off', async () => {
    const ai = fakeAi([{ response: 'not json' }, { response: 'not json' }, ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await insertJob(d1, 'p2', 'Platform Engineer', PLATFORM_POSTING, '2026-12-02T00:00:00.000Z');
    expect(await runExtraction(env)).toMatchObject({ failed: 1, aiCalls: 3, stoppedFor: null });
    const codes = (await d1.prepare('SELECT error_code FROM ai_audit').all()).results;
    expect(codes).toEqual([{ error_code: null }, { error_code: null }, { error_code: null }]);
  });
});

describe('prompt injection in a posting (docs/trust.md section 2)', () => {
  it('a posting with a high-severity flag never reaches the model, and nothing it says is written', async () => {
    const ai = fakeAi([
      ok([{ level: 'must', skill: 'Linux', years: null, quote: 'Operate Linux servers day to day' }]),
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'inj', 'Platform Engineer', INJECTED_POSTING);

    const summary = await runExtraction(env);

    expect(summary).toMatchObject({ guarded: 1, aiCalls: 0, processed: 1 });
    expect(ai.calls).toHaveLength(0);
    expect(
      await one<{ status: string; guard_flags: string }>(
        d1,
        "SELECT status, guard_flags FROM extraction_runs WHERE job_id = 'inj'",
      ),
    ).toEqual({
      status: 'guarded',
      guard_flags: '["fake_delimiter","ignore_previous","instruction_to_ai","markup"]',
    });
    expect(
      await one<{ triage_status: string }>(d1, "SELECT triage_status FROM jobs WHERE id = 'inj'"),
    ).toEqual({
      triage_status: 'pending_triage',
    });
    expect((await d1.prepare('SELECT count(*) AS n FROM audit_log').first()) as unknown).toEqual({ n: 0 });
    expect((await d1.prepare('SELECT count(*) AS n FROM job_events').first()) as unknown).toEqual({ n: 0 });
    expect(await one<{ n: number }>(d1, 'SELECT count(*) AS n FROM job_requirements')).toEqual({ n: 0 });
    expect((await d1.prepare('SELECT count(*) AS n FROM ai_audit').first()) as unknown).toEqual({ n: 0 });
  });

  it('a guarded posting stays guarded on the next run, and does not hold a model-call slot', async () => {
    const ai = fakeAi([ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'inj', 'Platform Engineer', INJECTED_POSTING, '2026-12-01T00:00:00.000Z');
    await insertJob(d1, 'ok', 'Platform Engineer', PLATFORM_POSTING, '2026-12-02T00:00:00.000Z');

    const first = await runExtraction(env);
    expect(first).toMatchObject({ guarded: 1, aiCalls: 1 });
    const second = await runExtraction(env);
    expect(second.processed).toBe(0);
  });

  it('a medium or low flag is recorded (kinds only) and the posting still goes to the model', async () => {
    const ai = fakeAi([ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(
      d1,
      'u1',
      'Platform Engineer',
      `${PLATFORM_POSTING}\nMore at https://careers.example.com/jobs/platform`,
    );

    const summary = await runExtraction(env);
    expect(summary).toMatchObject({ guarded: 0, aiCalls: 1 });
    expect(
      await one<{ status: string; guard_flags: string }>(
        d1,
        "SELECT status, guard_flags FROM extraction_runs WHERE job_id = 'u1'",
      ),
    ).toEqual({
      status: 'complete',
      guard_flags: '["url"]',
    });
  });

  it('the model reads the cleaned text, and a quote is kept only if it is verbatim in the ORIGINAL posting', async () => {
    const html =
      '<ul><li>4+ years of experience operating Kubernetes in production</li>\n<li>Requires <b>Terraform</b>​ knowledge</li></ul>';
    const ai = fakeAi([
      ok([
        {
          level: 'must',
          skill: 'Kubernetes',
          years: 4,
          quote: '4+ years of experience operating Kubernetes in production',
        },
        // Spans a tag in the original, so it is not verbatim there: dropped and counted, never stored.
        { level: 'nice', skill: 'Terraform', years: null, quote: 'Requires Terraform' },
      ]),
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'h1', 'Platform Engineer', html);

    const summary = await runExtraction(env);

    const user = ai.calls[0]?.input.messages[1]?.content ?? '';
    expect(user).toContain('4+ years of experience operating Kubernetes in production');
    expect(user).not.toContain('<li>');
    expect(user).not.toContain('​');
    expect(summary).toMatchObject({ requirementsKept: 1, droppedUnsupported: 1 });
    const q = await one<{ quote: string; char_offset: number }>(
      d1,
      "SELECT quote, char_offset FROM job_requirements WHERE job_id = 'h1'",
    );
    expect(html.slice(q.char_offset, q.char_offset + q.quote.length)).toBe(q.quote);
    expect(q.quote).toBe('4+ years of experience operating Kubernetes in production');
  });
});

/** A minimal owner profile: seniority and excluded-field terms, and one fact. Fictional. */
async function seedProfile(d1: FakeD1) {
  const config = {
    version: 'test-profile',
    weights: { stack: 60, level: 25, logistics: 15 },
    maxRequiredYears: 3,
    ownerYears: 2,
    baseFloor: 0,
    seniorTitleTerms: ['staff', 'principal'],
    excludedTitleTerms: ['firmware'],
  };
  await d1
    .prepare('INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)')
    .bind('c1', 'h1', JSON.stringify(config))
    .run();
  await d1.prepare("INSERT INTO facts (id) VALUES ('f1')").run();
  await d1
    .prepare(
      `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
       VALUES ('f1-v1', 'f1', 1, 'Ran Kubernetes for Example Cloud', '["kubernetes"]', 'production', 'verified', '["scoring"]')`,
    )
    .run();
}

describe('code before the model', () => {
  it('a title the gates drop is never sent to the model, and the scoring run drops it with the reason', async () => {
    const ai = fakeAi([
      ok([
        {
          level: 'must',
          skill: 'Kubernetes',
          years: 4,
          quote: '4+ years of experience operating Kubernetes in production',
        },
      ]),
    ]);
    const { d1, env } = setup(ai.binding);
    await seedProfile(d1);
    await insertJob(d1, 'staff', 'Staff Platform Engineer', PLATFORM_POSTING, '2026-12-01T00:00:00.000Z');
    await insertJob(d1, 'fw', 'Firmware Platform Engineer', PLATFORM_POSTING, '2026-12-01T00:00:01.000Z');
    await insertJob(d1, 'ok', 'Platform Engineer', PLATFORM_POSTING, '2026-12-01T00:00:02.000Z');
    // Not the kind of work: the default work terms name none of its words.
    await insertJob(d1, 'sales', 'Account Executive', PLATFORM_POSTING, '2026-12-01T00:00:03.000Z');
    const summary = await runExtraction(env);
    expect(summary).toMatchObject({ processed: 4, prefiltered: 3, aiCalls: 1 });
    expect(ai.calls).toHaveLength(1);
    const runs = (await d1.prepare('SELECT job_id, status, model FROM extraction_runs ORDER BY job_id').all())
      .results;
    expect(runs).toEqual([
      { job_id: 'fw', status: 'complete', model: 'prefilter:dealbreakers' },
      { job_id: 'ok', status: 'complete', model: EXTRACT_MODEL },
      { job_id: 'sales', status: 'complete', model: 'prefilter:kind' },
      { job_id: 'staff', status: 'complete', model: 'prefilter:level_title' },
    ]);
    // Nothing is left for the next run.
    expect((await runExtraction(env)).processed).toBe(0);
  });

  it('"the filter was wrong" puts a pre-filtered posting back in line, and the run then reads it', async () => {
    const ai = fakeAi([
      ok([
        {
          level: 'must',
          skill: 'Kubernetes',
          years: 4,
          quote: '4+ years of experience operating Kubernetes in production',
        },
      ]),
    ]);
    const c = await makeClient({ ai: ai.binding });
    await seedProfile(c.db);
    await insertJob(c.db, 'staff', 'Staff Platform Engineer', PLATFORM_POSTING);
    await c.post('/api/extract/run', {});
    expect(ai.calls).toHaveLength(0);
    expect((await c.get('/api/jobs/staff/fit')).json.fit).toMatchObject({
      verdict: 'drop',
      primaryRule: 'level_title',
    });

    expect((await c.post('/api/jobs/staff/unfilter')).status).toBe(200);
    expect(await one(c.db, "SELECT status, model FROM extraction_runs WHERE job_id = 'staff'")).toEqual({
      status: 'signals',
      model: null,
    });
    const again = await c.post('/api/extract/run', {});
    expect(again.json).toMatchObject({ prefiltered: 0, requirementsKept: 1 });
    expect(ai.calls).toHaveLength(1);
    expect((await c.get('/api/jobs/staff/fit')).json.fit).toMatchObject({ verdict: 'score' });
  });

  it('no profile loaded means no pre-filter: every posting is read', async () => {
    const ai = fakeAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'staff', 'Staff Platform Engineer', PLATFORM_POSTING);
    expect(await runExtraction(env)).toMatchObject({ prefiltered: 0, aiCalls: 1 });
  });
});

describe('reading with a reasoning model', () => {
  it('asks for low reasoning effort with room for the thinking, and counts the Neurons the reply reports', async () => {
    const ai = fakeAi([
      { ...ok([]), usage: { prompt_tokens: 1000, completion_tokens: 400, neurons: 111.4 } },
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await runExtraction(env);
    const input = ai.calls[0]?.input as unknown as { reasoning_effort: string; max_tokens: number };
    expect(input.reasoning_effort).toBe('low');
    expect(input.max_tokens).toBeGreaterThanOrEqual(2000);
    expect(await one(d1, "SELECT value FROM usage_daily WHERE metric = 'ai_neurons'")).toEqual({
      value: 112,
    });
    // The call's own row keeps its Neurons too, for the cost per posting (src/usage/costs.ts).
    expect(await one(d1, 'SELECT neurons FROM ai_audit')).toEqual({ neurons: 112 });
  });

  it('sends every call through the AI Gateway, cache skipped and no bodies logged (#460, #551)', async () => {
    const ai = fakeAi([ok([])]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await runExtraction(env);
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0]?.options).toEqual({
      gateway: { id: AI_GATEWAY_ID, skipCache: true },
      extraHeaders: { 'cf-aig-collect-log-payload': 'false' },
    });
    expect(AI_GATEWAY_ID).toBe('career-os');
  });

  it('stops at the daily Neuron cap', async () => {
    const ai = fakeAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await d1
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'ai_neurons', ?)")
      .bind(today(), DAILY_NEURON_CAP - 100)
      .run();
    expect(await runExtraction(env)).toMatchObject({ aiCalls: 0, stoppedFor: 'budget' });
    expect(ai.calls).toHaveLength(0);
  });

  it('an item that leaves out "years" is kept with years null', async () => {
    const ai = fakeAi([
      ok([{ level: 'nice', skill: 'Terraform', quote: 'Nice to have: Terraform or OpenTofu' }]),
    ]);
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    expect(await runExtraction(env)).toMatchObject({ requirementsKept: 1, droppedMalformed: 0 });
    expect(await one(d1, 'SELECT skill, years FROM job_requirements')).toEqual({
      skill: 'Terraform',
      years: null,
    });
  });
});

describe('budget, kill switch and binding', () => {
  it('stops the model step at 80% of the daily cap, keeps the signals, and leaves the job for later', async () => {
    const ai = fakeAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await d1
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'ai_tokens', ?)")
      .bind(today(), Math.ceil(DAILY_TOKEN_CAP * 0.8))
      .run();

    const summary = await runExtraction(env);
    expect(summary).toMatchObject({ aiCalls: 0, stoppedFor: 'budget', processed: 1 });
    expect(ai.calls).toHaveLength(0);
    expect(
      await one<{ status: string }>(d1, "SELECT status FROM extraction_runs WHERE job_id = 'p1'"),
    ).toEqual({ status: 'signals' });
    expect(await one<{ n: number }>(d1, 'SELECT count(*) AS n FROM job_signals')).toMatchObject({
      n: expect.any(Number),
    });
  });

  it('respects the kill switch for today', async () => {
    const ai = fakeAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'p1', 'Platform Engineer', PLATFORM_POSTING);
    await d1.prepare('INSERT INTO budget (day, kill_switch) VALUES (?, 1)').bind(today()).run();
    const summary = await runExtraction(env);
    expect(summary.stoppedFor).toBe('kill_switch');
    expect(ai.calls).toHaveLength(0);
  });

  it('makes at most MAX_AI_CALLS_PER_RUN model calls in one invocation', async () => {
    const ai = fakeAi();
    const { d1, env } = setup(ai.binding);
    for (let i = 0; i < 10; i++) {
      await insertJob(d1, `j${i}`, 'Platform Engineer', PLATFORM_POSTING, `2026-12-02T00:00:0${i}.000Z`);
    }
    const summary = await runExtraction(env);
    expect(summary.aiCalls).toBe(MAX_AI_CALLS_PER_RUN);
    expect(ai.calls).toHaveLength(MAX_AI_CALLS_PER_RUN);
    // The rest are still signals-only, so the next invocation picks them up.
    expect(
      await one<{ n: number }>(d1, "SELECT count(*) AS n FROM extraction_runs WHERE status = 'signals'"),
    ).toEqual({ n: 6 });
  });
});

describe('the routes', () => {
  const POSTING_URL = 'https://career.example.com/jobs/route-1';

  async function addJob(client: Awaited<ReturnType<typeof makeClient>>, description: string) {
    const res = await client.post('/api/jobs', {
      url: POSTING_URL,
      title: 'Platform Engineer',
      company: 'Example Cloud',
      description,
    });
    return res.json.job.id as string;
  }

  it('GET /api/jobs/:id/signals returns signals and requirements with their quotes', async () => {
    const ai = fakeAi([
      ok([
        {
          level: 'must',
          skill: 'Kubernetes',
          years: 4,
          quote: '4+ years of experience operating Kubernetes in production',
        },
      ]),
    ]);
    const client = await makeClient({ ai: ai.binding });
    const id = await addJob(client, PLATFORM_POSTING);

    const before = await client.get(`/api/jobs/${id}/signals`);
    expect(before.status).toBe(200);
    expect(before.json.extraction).toBeNull();
    expect(before.json.requirements).toEqual([]);

    const run = await client.post('/api/extract/run', {});
    expect(run.status).toBe(200);
    expect(run.json).toMatchObject({ processed: 1, requirementsKept: 1, aiCalls: 1 });

    const after = await client.get(`/api/jobs/${id}/signals`);
    expect(after.json.extraction).toMatchObject({
      status: 'complete',
      requirementsKept: 1,
      droppedUnsupported: 0,
    });
    expect(after.json.requirements[0]).toMatchObject({ level: 'must', skill: 'Kubernetes', years: 4 });
    const q = after.json.requirements[0];
    expect(PLATFORM_POSTING.slice(q.charOffset, q.charOffset + q.quote.length)).toBe(q.quote);
    const kinds = after.json.signals.map((s: { kind: string }) => s.kind);
    expect(kinds).toEqual(expect.arrayContaining(['runbook', 'pay_range']));
    expect(after.json.roleFamily).toBe('platform');
  });

  it('POST /api/extract/run is audited and needs the client header', async () => {
    const client = await makeClient();
    await addJob(client, PLATFORM_POSTING);

    const refused = await client.call('POST', '/api/extract/run', {}, { 'x-careeros-client': '' });
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe('CSRF_REJECTED');

    const res = await client.post('/api/extract/run', {});
    expect(res.status).toBe(200);
    expect(res.json.stoppedFor).toBe('no_ai_binding');
    const audit = (await client.db.prepare("SELECT action FROM audit_log WHERE action = 'extract.run'").all())
      .results;
    expect(audit).toHaveLength(1);
  });

  it('rejects an out-of-range limit and an unknown job', async () => {
    const client = await makeClient();
    const bad = await client.post('/api/extract/run', { limit: 99 });
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('INVALID_REQUEST');
    const missing = await client.get('/api/jobs/does-not-exist/signals');
    expect(missing.status).toBe(404);
  });
});
