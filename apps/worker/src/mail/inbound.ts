/**
 * Job-alert emails in, in two halves so each stays small (docs/runbooks/job-alerts.md):
 *
 * - `receiveMail` is the Worker's `email` handler. It stores an alert from LinkedIn, Indeed or
 *   Glassdoor as it is (one query) and forwards anything else to the owner's own inbox, so a
 *   message such as Gmail's forwarding confirmation still reaches a person.
 * - `runMailTick` runs on its own Cron (MAIL_CRON), never inside the discovery tick, because each
 *   has its own D1 query budget. One step a tick: parse one stored message into finds, or take the
 *   next few finds through the same intake as Add a job (dedupe, location rule, `via:` tag).
 */
import PostalMime from 'postal-mime';
import type { Fetcher } from '../discovery/client';
import type { Env } from '../env';
import { intakeJob } from '../intake/intake';
import { newId } from '../lib/http';
import { type AlertFind, type AlertSite, alertSite, parseAlert } from './alerts';

/** Must match the third `triggers.scheduled` entry in apps/web/cloudflare.config.ts. */
export const MAIL_CRON = '7,22,37,52 * * * *';
/** Larger messages are not stored; an alert is well under this. */
export const MAX_RAW_BYTES = 1_000_000;
/** Finds taken through intake per tick. Each may look at the company's scanned board. */
export const FINDS_PER_TICK = 3;

/** The address part of a From header: `LinkedIn <jobs-noreply@linkedin.com>` → the address. */
export function fromAddress(header: string | null): string | null {
  if (!header) return null;
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(header)?.[1];
  const bare = /([^\s<>"]+@[^\s<>"]+)/.exec(header)?.[1];
  return (angled ?? bare ?? null)?.toLowerCase() ?? null;
}

type MailEnv = Pick<Env, 'DB' | 'ALLOWED_EMAIL'>;

export async function receiveMail(
  message: ForwardableEmailMessage,
  env: MailEnv,
  now: Date = new Date(),
): Promise<'stored' | 'forwarded' | 'dropped'> {
  const site = alertSite(fromAddress(message.headers.get('from')));
  if (!site || message.rawSize > MAX_RAW_BYTES) {
    // Not an alert this app reads: hand it to the owner rather than lose it.
    if (env.ALLOWED_EMAIL && message.canBeForwarded) {
      try {
        await message.forward(env.ALLOWED_EMAIL);
        return 'forwarded';
      } catch {
        return 'dropped';
      }
    }
    return 'dropped';
  }
  const raw = await new Response(message.raw).text();
  const iso = now.toISOString();
  await env.DB.prepare(
    `INSERT INTO inbound_mail (id, received_at, site, raw, status, updated_at) VALUES (?, ?, ?, ?, 'new', ?)`,
  )
    .bind(newId(), iso, site, raw, iso)
    .run();
  console.log(JSON.stringify({ event: 'mail_stored', site, bytes: message.rawSize }));
  return 'stored';
}

interface MailRow {
  id: string;
  site: AlertSite;
  raw: string | null;
  status: 'new' | 'parsed';
  finds_json: string | null;
  next_index: number;
}

export interface MailTick {
  step: 'idle' | 'parsed' | 'intake';
  found?: number;
  added?: number;
}

const defaultFetcher: Fetcher = (url, init) => fetch(url, init);

export async function runMailTick(
  env: Pick<Env, 'DB'>,
  now: Date = new Date(),
  fetcher: Fetcher = defaultFetcher,
): Promise<MailTick> {
  const db = env.DB;
  const iso = now.toISOString();
  const row = await db
    .prepare(
      `SELECT id, site, raw, status, finds_json, next_index FROM inbound_mail WHERE status IN ('new', 'parsed') ORDER BY received_at, id LIMIT 1`,
    )
    .first<MailRow>();
  if (!row) return { step: 'idle' };

  if (row.status === 'new') {
    let finds: AlertFind[] = [];
    let subject: string | null = null;
    try {
      const email = await PostalMime.parse(row.raw ?? '');
      subject = (email.subject ?? '').slice(0, 200) || null;
      const html =
        email.html ??
        (email.text ? `<pre>${email.text.replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</pre>` : '');
      finds = parseAlert(row.site, html);
    } catch {
      await db
        .prepare(`UPDATE inbound_mail SET status = 'failed', raw = NULL, updated_at = ? WHERE id = ?`)
        .bind(iso, row.id)
        .run();
      return { step: 'parsed', found: 0 };
    }
    // The raw message is dropped here: only the finds are kept.
    await db
      .prepare(
        `UPDATE inbound_mail SET status = ?, subject = ?, raw = NULL, finds_json = ?, found = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(finds.length === 0 ? 'done' : 'parsed', subject, JSON.stringify(finds), finds.length, iso, row.id)
      .run();
    console.log(JSON.stringify({ event: 'mail_parsed', site: row.site, found: finds.length }));
    return { step: 'parsed', found: finds.length };
  }

  let finds: AlertFind[] = [];
  try {
    finds = JSON.parse(row.finds_json ?? '[]') as AlertFind[];
  } catch {
    finds = [];
  }
  const batch = finds.slice(row.next_index, row.next_index + FINDS_PER_TICK);
  let added = 0;
  for (const f of batch) {
    const result = await intakeJob(
      db,
      {
        url: f.url,
        ...(f.title ? { title: f.title } : {}),
        ...(f.company ? { company: f.company } : {}),
        ...(f.location ? { location: f.location } : {}),
        via: row.site,
      },
      { sourceType: 'discovery', actor: `mail:${row.site}`, fetcher },
    );
    if (result.status === 'added') added++;
  }
  const next = row.next_index + batch.length;
  await db
    .prepare(
      `UPDATE inbound_mail SET next_index = ?, added = added + ?, status = ?, updated_at = ? WHERE id = ?`,
    )
    .bind(next, added, next >= finds.length ? 'done' : 'parsed', iso, row.id)
    .run();
  console.log(JSON.stringify({ event: 'mail_intake', site: row.site, taken: batch.length, added }));
  return { step: 'intake', added };
}
