import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, nowIso, parseBody } from '../lib/http';

/** Every state a find in the WaterLine sea chest can hold. */
export const CHEST_STATES = ['sealed', 'opened', 'chased', 'kept', 'thrown_back'] as const;
export type ChestState = (typeof CHEST_STATES)[number];

export interface ChestFindRow {
  jobId: string;
  state: ChestState;
  createdAt: string;
  updatedAt: string;
}

const putSchema = z.object({
  state: z.enum(CHEST_STATES),
});

/**
 * Sea chest persistence backed directly by D1 (`sea_chest_finds`).
 * Each find is its own row keyed by `job_id`, so:
 * - state survives reloads and syncs across devices;
 * - concurrent updates to different finds never overwrite each other;
 * - there is no row-count cap, so a new find is never blocked because the chest is full.
 */
export const chest = new Hono<AppBindings>()
  .get('/chest', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT job_id AS jobId, state, created_at AS createdAt, updated_at AS updatedAt
       FROM sea_chest_finds
       ORDER BY updated_at DESC, job_id`,
    ).all<ChestFindRow>();
    return c.json({ finds: results });
  })
  .put('/chest/:jobId', jsonBody(putSchema), async (c) => {
    const jobId = c.req.param('jobId');
    const { state } = await parseBody(c, putSchema);
    const db = c.env.DB;
    const exists = await db.prepare('SELECT id FROM jobs WHERE id = ?').bind(jobId).first<{ id: string }>();
    if (!exists) throw new HttpError(404, 'job not found', 'NOT_FOUND');

    const now = nowIso();
    const [, , readRes] = await db.batch([
      db
        .prepare(
          `INSERT INTO sea_chest_finds (job_id, state, created_at, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (job_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
        )
        .bind(jobId, state, now, now),
      auditStatement(db, c.get('user'), 'chest.state', jobId, { state }),
      db
        .prepare(
          `SELECT job_id AS jobId, state, created_at AS createdAt, updated_at AS updatedAt
           FROM sea_chest_finds
           WHERE job_id = ?`,
        )
        .bind(jobId),
    ]);
    const find = (readRes?.results[0] as ChestFindRow | undefined) ?? {
      jobId,
      state,
      createdAt: now,
      updatedAt: now,
    };
    return c.json({ find });
  });
