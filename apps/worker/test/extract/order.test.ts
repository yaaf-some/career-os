import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/env';
import type { AiBinding } from '../../src/extract/ai';
import { isTechnicalTitle, paddedTitleSql, technicalRankSql } from '../../src/extract/order';
import { DAILY_NEURON_CAP, runExtraction } from '../../src/extract/run';
import { FakeD1 } from '../d1';
import { PLATFORM_POSTING } from './fixtures';

/** A model that answers every call with no requirements, and counts the calls. */
function quietAi() {
  let calls = 0;
  const binding: AiBinding = {
    run: async () => {
      calls++;
      return { response: { requirements: [] } };
    },
  };
  return { binding, calls: () => calls };
}

function setup(ai?: AiBinding) {
  const d1 = new FakeD1();
  const env = { ENVIRONMENT: 'test', DB: d1.asD1(), ...(ai ? { AI: ai } : {}) } as unknown as Env;
  return { d1, env };
}

async function insertJob(d1: FakeD1, id: string, title: string, createdAt: string) {
  await d1
    .prepare(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
       VALUES (?, ?, ?, 'Example Cloud', ?, 'manual', 'pending_triage', ?, ?, ?)`,
    )
    .bind(
      id,
      `k-${id}`,
      `https://career.example.com/jobs/${id}`,
      title,
      PLATFORM_POSTING,
      createdAt,
      createdAt,
    )
    .run();
}

/** Runs one posting at a time and returns the order they were read in. */
async function readOrder(d1: FakeD1, env: Env, n: number): Promise<string[]> {
  const order: string[] = [];
  for (let i = 0; i < n; i++) {
    expect((await runExtraction(env, { limit: 1 })).processed).toBe(1);
    const row = await d1
      .prepare(
        `SELECT job_id FROM extraction_runs WHERE status = 'complete' AND job_id NOT IN (${order.map(() => '?').join(',') || "''"})`,
      )
      .bind(...order)
      .first<{ job_id: string }>();
    order.push(row?.job_id ?? 'none');
  }
  return order;
}

const TITLES: [string, boolean][] = [
  ['DevOps Engineer', true],
  ['Site Reliability Engineer (SRE)', true],
  ['Platform Engineer, Kubernetes', true],
  ['Cloud/Infrastructure Engineer', true],
  ['Solutions Engineer - West', true],
  ['Forward-Deployed Engineer', true],
  ['Technical Support Engineer II', true],
  ['DEVELOPER   RELATIONS', true],
  ['Senior Release Engineer: Mobile', true],
  ['Account Executive', false],
  ['Marketing Manager', false],
  ['Cloudy Day Barista', false],
  ['Sales Development Representative', false],
  ['Product Designer', false],
];

describe('technical titles (issue #438)', () => {
  it('reads a title the same way in SQL and in TypeScript', async () => {
    const d1 = new FakeD1();
    for (const [title, technical] of TITLES) {
      expect(isTechnicalTitle(title), title).toBe(technical);
      const row = await d1
        .prepare(
          `WITH c AS (SELECT ${paddedTitleSql('?1')} AS t) SELECT ${technicalRankSql('t')} AS rank FROM c`,
        )
        .bind(title)
        .first<{ rank: number }>();
      expect(row?.rank, title).toBe(technical ? 1 : 0);
    }
  });
});

describe('extraction queue order (issue #438)', () => {
  it('reads technical titles first, newest first within each group, and others after', async () => {
    const ai = quietAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'other-new', 'Account Executive', '2026-12-14T00:00:00.000Z');
    await insertJob(d1, 'tech-old', 'DevOps Engineer', '2026-12-01T00:00:00.000Z');
    await insertJob(d1, 'other-old', 'Marketing Coordinator', '2026-12-02T00:00:00.000Z');
    await insertJob(d1, 'tech-new', 'Site Reliability Engineer', '2026-12-10T00:00:00.000Z');
    await insertJob(d1, 'tech-mid', 'Solutions Engineer', '2026-12-05T00:00:00.000Z');

    expect(await readOrder(d1, env, 5)).toEqual([
      'tech-new',
      'tech-mid',
      'tech-old',
      'other-new',
      'other-old',
    ]);
    expect(ai.calls()).toBe(5);
  });

  it('a new technical posting goes ahead of an older backlog of other titles', async () => {
    const { d1, env } = setup(quietAi().binding);
    for (let i = 0; i < 5; i++) {
      await insertJob(d1, `other-${i}`, 'Account Executive', `2026-12-0${i + 1}T00:00:00.000Z`);
    }
    await insertJob(d1, 'tech', 'Platform Engineer', '2026-11-01T00:00:00.000Z');
    expect(await readOrder(d1, env, 1)).toEqual(['tech']);
  });

  it('leaves the day’s Neuron cap as it was, and still stops at it', async () => {
    expect(DAILY_NEURON_CAP).toBe(8_000);
    const ai = quietAi();
    const { d1, env } = setup(ai.binding);
    await insertJob(d1, 'tech', 'DevOps Engineer', '2026-12-10T00:00:00.000Z');
    const day = new Date().toISOString().slice(0, 10);
    await d1
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'ai_neurons', ?)")
      .bind(day, DAILY_NEURON_CAP)
      .run();
    expect(await runExtraction(env)).toMatchObject({ processed: 1, aiCalls: 0, stoppedFor: 'budget' });
    expect(ai.calls()).toBe(0);
  });
});
