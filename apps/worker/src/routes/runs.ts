import { Hono } from 'hono';
import type { AppBindings } from '../env';

export const runs = new Hono<AppBindings>();

runs.get('/sync-runs', async (c) => {
  const { results } = await c.env.DB
    .prepare(
      `SELECT id, run_type, status, items_fetched, error_message, started_at, finished_at
       FROM sync_runs ORDER BY started_at DESC, id LIMIT 50`,
    )
    .all();
  return c.json({ runs: results });
});
