import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, nowIso, parseBody } from '../lib/http';

/** Only these keys can be written, each with its own validation: no free-form settings. */
const VALUE_SCHEMAS = {
  home_location_area: z.string().trim().min(1).max(200),
  travel_mode: z.enum(['drive', 'transit']),
  /** The one-time hints already shown (a short slug each), so a new device never repeats one. */
  hints_shown: z
    .array(z.string().regex(/^[a-z0-9-]{1,32}$/))
    .max(16)
    .transform((names) => [...new Set(names)]),
} as const;

type SettingKey = keyof typeof VALUE_SCHEMAS;

const isSettingKey = (key: string): key is SettingKey => Object.hasOwn(VALUE_SCHEMAS, key);

const bodySchema = z.object({ value: z.unknown() });

export const settings = new Hono<AppBindings>()
  .get('/settings', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT key, value_json, updated_at FROM settings ORDER BY key',
    ).all<{ key: string; value_json: string; updated_at: string }>();
    return c.json({ settings: results });
  })
  .put('/settings/:key', jsonBody(bodySchema), async (c) => {
    const key = c.req.param('key');
    if (!isSettingKey(key)) throw new HttpError(404, 'unknown setting', 'UNKNOWN_SETTING');
    const { value } = await parseBody(c, bodySchema);
    const parsed = VALUE_SCHEMAS[key].safeParse(value);
    if (!parsed.success) {
      throw new HttpError(400, `invalid value for ${key}`, 'INVALID_REQUEST');
    }
    const db = c.env.DB;
    const updatedAt = nowIso();
    const valueJson = JSON.stringify(parsed.data);
    await db.batch([
      db
        .prepare(
          `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        )
        .bind(key, valueJson, updatedAt),
      auditStatement(db, c.get('user'), 'setting.update', key),
    ]);
    return c.json({ key, value_json: valueJson, updated_at: updatedAt });
  });
