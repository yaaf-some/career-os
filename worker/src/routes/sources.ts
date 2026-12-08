import { Hono } from 'hono';
import { z } from 'zod';
import { auditStatement } from '../lib/audit';
import { parsePostingUrl } from '../lib/canonical';
import { HttpError, newId, parseBody } from '../lib/http';
import type { AppBindings } from '../env';

const PROVIDERS = ['greenhouse', 'ashby', 'lever', 'reddit', 'auto'] as const;

const createSchema = z.object({
  company: z.string().trim().min(1).max(200),
  provider: z.enum(PROVIDERS),
  careers_url: z.string().min(1).max(2048),
  enabled: z.boolean().default(true),
});

const patchSchema = z.object({ enabled: z.boolean() });

const SOURCE_SELECT = `
  SELECT s.id, s.company, s.provider, s.careers_url, s.enabled, s.last_scanned_at, s.last_error,
         (SELECT count(*) FROM jobs j WHERE j.source_id = s.id) AS matched_count
  FROM sources s`;

interface SourceRow {
  id: string;
  company: string;
  provider: string;
  careers_url: string;
  enabled: number;
  last_scanned_at: string | null;
  last_error: string | null;
  matched_count: number;
}

const toApi = (r: SourceRow) => ({ ...r, enabled: r.enabled === 1 });

async function getSource(db: D1Database, id: string) {
  const row = await db.prepare(`${SOURCE_SELECT} WHERE s.id = ?`).bind(id).first<SourceRow>();
  return row ? toApi(row) : null;
}

export const sources = new Hono<AppBindings>();

sources.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(`${SOURCE_SELECT} ORDER BY s.company COLLATE NOCASE, s.id`).all<SourceRow>();
  // The filtered-posting audit arrives with discovery (phase 3); the field keeps the web contract.
  return c.json({ sources: results.map(toApi), filtered_audit: [] });
});

sources.post('/sources', async (c) => {
  const body = await parseBody(c, createSchema);
  const url = parsePostingUrl(body.careers_url);
  // Sources are fetched by the Worker later, so only https is accepted.
  if (!url || url.protocol !== 'https:') {
    throw new HttpError(400, 'careers_url must be an https link', 'INVALID_URL');
  }
  const db = c.env.DB;
  const id = newId();
  await db.batch([
    db
      .prepare('INSERT INTO sources (id, company, provider, careers_url, enabled) VALUES (?, ?, ?, ?, ?)')
      .bind(id, body.company, body.provider, url.toString(), body.enabled ? 1 : 0),
    auditStatement(db, c.get('user'), 'source.create', id, { provider: body.provider }),
  ]);
  return c.json(await getSource(db, id), 201);
});

sources.patch('/sources/:id', async (c) => {
  const id = c.req.param('id');
  const { enabled } = await parseBody(c, patchSchema);
  const db = c.env.DB;
  const update = await db.prepare('UPDATE sources SET enabled = ? WHERE id = ?').bind(enabled ? 1 : 0, id).run();
  if ((update.meta.changes ?? 0) === 0) throw new HttpError(404, 'source not found', 'NOT_FOUND');
  await auditStatement(db, c.get('user'), enabled ? 'source.enable' : 'source.disable', id).run();
  return c.json(await getSource(db, id));
});

// Scanning boards is the discovery work of phase 3 (Cron + guarded fetcher).
sources.post('/sources/scan', () => {
  throw new HttpError(501, 'scanning arrives with discovery (phase 3)', 'NOT_IMPLEMENTED');
});
