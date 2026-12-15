/**
 * The daily credentials check (ADR-046 decisions 6 to 8). The daily Cron, and the first scheduled run
 * after each release, read the account's API tokens, the Access service tokens and the last day of the
 * account audit log with the app's one read token (`CF_ANALYTICS_TOKEN`, `career-os-app-read`), compare
 * them with the bundled inventory, and keep the lines in `settings` under `credentials_check`. Today and
 * the usage page show them until a later run finds them fixed. A read that fails is its own line, never
 * silence. Only names, dates and counts are kept or logged; no token value or ID.
 */
import inventoryJson from '../../../../.github/credentials.json';
import { DAILY_CRON } from '../discovery';
import type { Env } from '../env';
import { type AuditEntry, auditLines, credentialLines, type ListedKey, parseInventory } from './check';

export const INVENTORY = parseInventory(inventoryJson);

/** The tokens whose changes are expected: ephemeral STS apply and deploy tokens (ADR-047). */
export const ALLOWED_CHANGERS = [
  'career-os-sts-infra-apply-*',
  'career-os-sts-deploy-*',
  'career-os-apply',
  'career-os-deploy',
] as const;

const API = 'https://api.cloudflare.com/client/v4';
const KEY = 'credentials_check';
/** Past this, the check itself has stopped running, which is a line too. */
const STALE_MS = 2 * 86_400_000;

export interface CredentialsCheck {
  /** When the check last ran, or null when it never has. */
  checkedAt: string | null;
  /** One plain line per thing that needs the owner; empty when all is well. */
  lines: string[];
}

interface Stored extends CredentialsCheck {
  sha: string | null;
}

type Read<T> = { ok: true; value: T } | { ok: false };

async function getJson<T>(fetcher: typeof fetch, token: string, path: string): Promise<Read<T>> {
  try {
    const res = await fetcher(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return { ok: false };
    const body = (await res.json()) as { success?: boolean; result?: T };
    return body?.success === false || body?.result === undefined
      ? { ok: false }
      : { ok: true, value: body.result };
  } catch {
    return { ok: false };
  }
}

const keysOf = (rows: unknown, field: 'expires_on' | 'expires_at'): ListedKey[] =>
  (Array.isArray(rows) ? rows : []).map((r: Record<string, unknown>) => ({
    name: String(r.name ?? ''),
    expires: typeof r[field] === 'string' ? (r[field] as string) : null,
  }));

/** Reads Cloudflare and builds the lines. Exported for tests; the Cron calls `runCredentialsCheck`. */
export async function checkCredentials(
  env: Pick<Env, 'CF_ACCOUNT_ID' | 'CF_ANALYTICS_TOKEN'>,
  now: Date,
  fetcher: typeof fetch = fetch,
): Promise<string[]> {
  const account = env.CF_ACCOUNT_ID;
  const token = env.CF_ANALYTICS_TOKEN;
  if (!account || !token) {
    return [
      'The key check cannot run: the Worker has no CF_ACCOUNT_ID or CF_ANALYTICS_TOKEN (secrets runbook).',
    ];
  }
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const audit = new URLSearchParams({ since, before: now.toISOString(), limit: '1000' });
  for (const t of ['create', 'update', 'delete']) audit.append('action_type', t);

  const [tokens, services, log] = await Promise.all([
    getJson<unknown[]>(fetcher, token, `/accounts/${account}/tokens?per_page=50`),
    getJson<unknown[]>(fetcher, token, `/accounts/${account}/access/service_tokens?per_page=100`),
    getJson<AuditEntry[]>(fetcher, token, `/accounts/${account}/logs/audit?${audit}`),
  ]);

  const lines: string[] = [];
  const cannot = (what: string, permission: string) =>
    lines.push(`The key check cannot read ${what}: give career-os-app-read ${permission} (secrets runbook).`);
  if (!tokens.ok) cannot('the account API tokens', 'Account API Tokens Read');
  if (!services.ok) cannot('the Access service tokens', 'Access: Service Tokens Read');
  if (!log.ok) cannot('the audit log', 'Audit Logs Read');

  lines.push(
    ...credentialLines(
      INVENTORY,
      {
        accountTokens: tokens.ok ? keysOf(tokens.value, 'expires_on') : null,
        serviceTokens: services.ok ? keysOf(services.value, 'expires_at') : null,
      },
      now.toISOString().slice(0, 10),
    ),
  );
  if (log.ok) lines.push(...auditLines(Array.isArray(log.value) ? log.value : [], ALLOWED_CHANGERS));
  return lines;
}

async function readStored(db: D1Database): Promise<Stored | null> {
  const row = await db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .bind(KEY)
    .first<{ value_json: string }>();
  if (!row) return null;
  try {
    const v = JSON.parse(row.value_json) as Partial<Stored>;
    return {
      checkedAt: typeof v.checkedAt === 'string' ? v.checkedAt : null,
      lines: Array.isArray(v.lines) ? v.lines.filter((l): l is string => typeof l === 'string') : [],
      sha: typeof v.sha === 'string' ? v.sha : null,
    };
  } catch {
    return null;
  }
}

/** Runs the check and keeps its lines, replacing the last run's. */
export async function runCredentialsCheck(
  env: Env,
  now: Date,
  fetcher: typeof fetch = fetch,
): Promise<string[]> {
  const lines = await checkCredentials(env, now, fetcher);
  const stored: Stored = { checkedAt: now.toISOString(), lines, sha: env.GIT_SHA ?? null };
  await env.DB.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  )
    .bind(KEY, JSON.stringify(stored), stored.checkedAt)
    .run();
  console.log(JSON.stringify({ event: 'credentials_check', lines: lines.length }));
  return lines;
}

/** The daily Cron always runs it; any other tick runs it only when this release has not been checked yet. */
export async function runCredentialsCheckIfDue(env: Env, cron: string, now: Date): Promise<string[] | null> {
  if (cron !== DAILY_CRON) {
    const stored = await readStored(env.DB);
    if (!env.GIT_SHA || stored?.sha === env.GIT_SHA) return null;
  }
  return runCredentialsCheck(env, now);
}

/** What Today and the usage page show: the last run's lines, plus a line when the check itself stopped. */
export async function readCredentialsCheck(db: D1Database, now: Date): Promise<CredentialsCheck> {
  const stored = await readStored(db);
  if (!stored?.checkedAt) return { checkedAt: null, lines: [] };
  const lines = [...stored.lines];
  if (now.getTime() - Date.parse(stored.checkedAt) > STALE_MS) {
    lines.unshift(`The key check last ran on ${stored.checkedAt.slice(0, 10)}; the daily run has stopped.`);
  }
  return { checkedAt: stored.checkedAt, lines };
}
