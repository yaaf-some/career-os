import { Hono } from 'hono';
import { verifyAuditChain } from '../audit/export';
import type { AppBindings } from '../env';

export const audit = new Hono<AppBindings>();

/**
 * Re-checks the last week of the audit export's hash chain against the locked bucket (read only).
 * `ok: false` with `brokenAt: null` means there is no bucket yet. docs/runbooks/audit-export.md.
 */
audit.get('/audit/chain', async (c) => {
  const latest = await c.env.DB.prepare('SELECT day, rows FROM audit_exports ORDER BY day DESC LIMIT 1').first<{
    day: string;
    rows: number;
  }>();
  return c.json({ latest: latest ?? null, ...(await verifyAuditChain(c.env)) });
});
