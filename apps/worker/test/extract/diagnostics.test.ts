/**
 * What the Worker writes about a model call (#551): counts, IDs, timing and error codes, never the
 * posting, the prompt, the reply or an error's message. Synthetic markers go in all four, on the
 * Cron, manual and golden paths, and must show up in no console line, audit row or response.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { FREQUENT_CRON } from '../../src/discovery';
import type { Env } from '../../src/env';
import type { AiBinding } from '../../src/extract/ai';
import worker from '../../src/index';
import { makeClient } from '../api-helpers';
import { FakeD1 } from '../d1';
import { PLATFORM_POSTING } from './fixtures';
import { GOLDEN_POSTINGS } from './golden/postings';

const MARKER = 'zzmarker';
const POSTING = `${PLATFORM_POSTING}\n- ${MARKER}-posting tooling`;

/** A model whose every call ends the given way, with the marker in whatever comes back. */
const MODELS: Record<string, () => Promise<unknown>> = {
  success: async () => ({
    response: { requirements: [{ level: 'nice', skill: `${MARKER}-skill`, quote: `${MARKER}-posting` }] },
    usage: { neurons: 10 },
  }),
  timeout: async () => {
    throw new Error(`3046: request timeout while reading ${MARKER}-error`);
  },
  malformed: async () => ({ response: `{ not json ${MARKER}-reply` }),
};

function captureConsole() {
  const lines: string[] = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  }
  return lines;
}

const insertJob = (d1: FakeD1) =>
  d1
    .prepare(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
       VALUES ('p1', 'k-p1', 'https://career.example.com/jobs/p1', 'Example Cloud', 'Platform Engineer', 'manual', 'pending_triage', ?, ?, ?)`,
    )
    .bind(POSTING, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
    .run();

const rows = async (d1: FakeD1, table: string) =>
  JSON.stringify((await d1.prepare(`SELECT * FROM ${table}`).all()).results);

afterEach(() => vi.restoreAllMocks());

describe.each(Object.keys(MODELS))('diagnostics when the model call ends in %s', (outcome) => {
  const binding: AiBinding = { run: MODELS[outcome] as AiBinding['run'] };

  it('keeps the Cron path clean', async () => {
    const lines = captureConsole();
    const d1 = new FakeD1();
    await insertJob(d1);
    const env = { ENVIRONMENT: 'test', DB: d1.asD1(), AI: binding } as unknown as Env;
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext;
    await worker.scheduled?.(
      { cron: FREQUENT_CRON, scheduledTime: Date.now() } as ScheduledController,
      env,
      ctx,
    );
    await Promise.all(pending);

    expect(lines.some((l) => l.includes('extraction_tick'))).toBe(true);
    expect(lines.join('\n')).not.toContain(MARKER);
    expect(await rows(d1, 'ai_audit')).toContain('jd');
    expect(await rows(d1, 'ai_audit')).not.toContain(MARKER);
  });

  it('keeps the manual path clean', async () => {
    const lines = captureConsole();
    const client = await makeClient({ ai: binding });
    await insertJob(client.db);
    const res = await client.post('/api/extract/run', {});

    expect(res.status).toBe(200);
    expect(res.json.aiCalls).toBeGreaterThan(0);
    expect(JSON.stringify(res.json)).not.toContain(MARKER);
    expect(lines.join('\n')).not.toContain(MARKER);
    expect(await rows(client.db, 'ai_audit')).not.toContain(MARKER);
    expect(await rows(client.db, 'audit_log')).not.toContain(MARKER);
  });

  // The golden route answers the owner with the parsed reply on purpose (it is the recording).
  it('keeps the golden path’s logs and audit rows clean', async () => {
    const lines = captureConsole();
    const client = await makeClient({ ai: binding });
    const posting = GOLDEN_POSTINGS.find((p) => !p.guarded);
    if (!posting) throw new Error('the set has a readable posting');
    const res = await client.post('/api/golden/run', {
      postings: [{ id: posting.id, text: `${posting.text}\n${MARKER}-posting` }],
    });

    expect(res.status).toBe(200);
    expect(lines.join('\n')).not.toContain(MARKER);
    expect(await rows(client.db, 'ai_audit')).not.toContain(MARKER);
    expect(await rows(client.db, 'audit_log')).not.toContain(MARKER);
    if (outcome !== 'success') expect(JSON.stringify(res.json)).not.toContain(MARKER);
  });
});
