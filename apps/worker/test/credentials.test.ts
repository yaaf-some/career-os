import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditLines,
  credentialLines,
  type Inventory,
  parseInventory,
  watchedKind,
} from '../src/credentials/check';
import {
  ALLOWED_CHANGERS,
  checkCredentials,
  INVENTORY,
  readCredentialsCheck,
  runCredentialsCheck,
  runCredentialsCheckIfDue,
} from '../src/credentials/run';
import { DAILY_CRON, FREQUENT_CRON } from '../src/discovery';
import type { Env } from '../src/env';
import { FakeD1 } from './d1';

const TODAY = '2026-12-15';
const NOW = new Date(`${TODAY}T06:00:00.000Z`);
const secrets = { CF_ACCOUNT_ID: 'acct-placeholder', CF_ANALYTICS_TOKEN: 'token-placeholder' };

const inv = (credentials: Inventory['credentials'], warn_days = 14): Inventory => ({
  warn_days,
  credentials,
});
const facts = (
  accountTokens: { name: string; expires: string | null }[] | null = [],
  serviceTokens: { name: string; expires: string | null }[] | null = [],
) => ({ accountTokens, serviceTokens });

describe('credentialLines', () => {
  it('is quiet when every key is far from expiry and matches the inventory', () => {
    const lines = credentialLines(
      inv([
        { name: 'Plan', verify: 'account', match: 'career-os-plan', expires: '2027-12-01', max_days: 366 },
        { name: 'Widget', verify: 'access', match: 'career-os-widget', expires: '2027-12-10' },
        { name: 'App key', verify: 'declared', expires: '2027-12-11' },
        { name: 'Passphrase', verify: 'none', expires: 'never' },
      ]),
      facts(
        [{ name: 'career-os-plan', expires: '2027-12-01T00:00:00Z' }],
        [{ name: 'career-os-widget', expires: '2027-12-10T10:00:00Z' }],
      ),
      TODAY,
    );
    expect(lines).toEqual([]);
  });

  it('reports expired, expiring, no expiry, missing, a mismatch and a key past its limit', () => {
    const lines = credentialLines(
      inv([
        { name: 'Old', verify: 'declared', expires: '2026-12-01' },
        { name: 'Soon', verify: 'declared', expires: '2026-12-20' },
        { name: 'Open', verify: 'account', match: 'open', expires: null },
        { name: 'Gone', verify: 'access', match: 'gone', expires: '2027-01-01' },
        { name: 'Drift', verify: 'account', match: 'drift', expires: '2027-06-01' },
        { name: 'Long', verify: 'access', match: 'long', expires: '2027-12-10', max_days: 60 },
      ]),
      facts(
        [
          { name: 'open', expires: null },
          { name: 'drift', expires: '2027-07-01T00:00:00Z' },
        ],
        [{ name: 'long', expires: '2027-12-10T00:00:00Z' }],
      ),
      TODAY,
    );
    expect(lines).toEqual([
      'Old: expired on 2026-12-01.',
      'Soon: expires on 2026-12-20, in 5 days. Rotate it.',
      'Open: no expiry is set. Give it one when you next rotate it.',
      'Gone: not found in Cloudflare. Was it deleted or renamed?',
      'Drift: the inventory says 2027-06-01, Cloudflare says 2027-07-01. Update credentials.json.',
      'Long: lasts another 360 days; its limit is 60. Give it a shorter expiry.',
    ]);
  });

  it('says nothing per key when its list could not be read (the read failure has its own line)', () => {
    const lines = credentialLines(
      inv([{ name: 'Plan', verify: 'account', match: 'career-os-plan', expires: null }]),
      facts(null, []),
      TODAY,
    );
    expect(lines).toEqual([]);
  });
});

describe('the bundled inventory', () => {
  it('parses, and every Cloudflare key it lists has a match name', () => {
    const raw = JSON.parse(readFileSync(join(__dirname, '../../../.github/credentials.json'), 'utf8'));
    expect(parseInventory(raw)).toEqual(INVENTORY);
    for (const c of INVENTORY.credentials) {
      if (c.verify === 'account' || c.verify === 'access') expect(c.match).toMatch(/^career-os-/);
    }
  });

  it('holds names and dates only: no value, ID or secret-looking string', () => {
    const text = readFileSync(join(__dirname, '../../../.github/credentials.json'), 'utf8');
    expect(text).not.toMatch(/[0-9a-f]{32}/i);
    expect(text).not.toMatch(/[A-Za-z0-9_-]{40,}/);
  });

  it('refuses a malformed entry', () => {
    expect(() =>
      parseInventory({ warn_days: 14, credentials: [{ name: 'x', verify: 'account', expires: null }] }),
    ).toThrow(/match/);
    expect(() =>
      parseInventory({ warn_days: 14, credentials: [{ name: 'x', verify: 'declared', expires: '2027' }] }),
    ).toThrow(/YYYY-MM-DD/);
    expect(() => parseInventory({ credentials: [] })).toThrow();
  });

  it('lists the STS master token and ignores expected ephemeral STS audit events', () => {
    const matches = INVENTORY.credentials.map((c) => c.match);
    expect(matches).toContain('career-os-sts-master');
    expect(matches).toContain('career-os-app-read');
    expect(
      auditLines(
        [
          {
            action: { type: 'create' },
            actor: { token_name: 'career-os-sts-master' },
            raw: { uri: '/accounts/a/tokens' },
          },
          {
            action: { type: 'delete' },
            actor: { token_name: 'career-os-sts-master' },
            raw: { uri: '/accounts/a/tokens/x' },
          },
          {
            action: { type: 'update' },
            actor: { token_name: 'career-os-sts-infra-apply-change-me' },
            raw: { uri: '/accounts/a/access/apps/x' },
          },
        ],
        ALLOWED_CHANGERS,
      ),
    ).toEqual([]);
    // If career-os-sts-master ever touched an Access policy directly, it still alerts.
    expect(
      auditLines(
        [
          {
            action: { type: 'update' },
            actor: { token_name: 'career-os-sts-master' },
            raw: { uri: '/accounts/a/access/apps/x/policies/y' },
          },
        ],
        ALLOWED_CHANGERS,
      ),
    ).toEqual(['Audit log, last day: an Access policy changed by the token career-os-sts-master.']);
  });
});

describe('auditLines', () => {
  const entry = (uri: string, type: string, actor: Record<string, string>) => ({
    action: { type, result: 'success', time: '2026-12-15T01:00:00Z' },
    actor,
    resource: { product: '', type: '' },
    raw: { uri },
  });

  it('names what changed and who, never an email', () => {
    const lines = auditLines(
      [
        entry('/accounts/a/tokens', 'create', { type: 'user', context: 'dash', email: 'you@example.com' }),
        entry('/accounts/a/tokens/x', 'update', {
          type: 'user',
          context: 'api_token',
          token_name: 'stray-token',
        }),
        entry('/accounts/a/access/service_tokens/x', 'delete', { type: 'user', context: 'dash' }),
        entry('/accounts/a/access/apps/x/policies/y', 'update', { type: 'user', context: 'dash' }),
        entry('/accounts/a/access/apps/x', 'update', { type: 'user', context: 'dash' }),
        entry('/accounts/a/members', 'create', { type: 'user', context: 'dash' }),
        entry('/accounts/a/members', 'create', { type: 'user', context: 'dash' }),
      ],
      ALLOWED_CHANGERS,
    );
    expect(lines).toEqual([
      'Audit log, last day: an API token created by someone in the dashboard.',
      'Audit log, last day: an API token changed by the token stray-token.',
      'Audit log, last day: an Access service token deleted by someone in the dashboard.',
      'Audit log, last day: an Access policy changed by someone in the dashboard.',
      'Audit log, last day: an Access application changed by someone in the dashboard.',
      'Audit log, last day: an account member created by someone in the dashboard (2 times).',
    ]);
    expect(lines.join('\n')).not.toContain('example.com');
  });

  it('skips the apply and deploy tokens, views, and changes it does not watch', () => {
    const lines = auditLines(
      [
        entry('/accounts/a/access/apps/x', 'update', { type: 'user', token_name: 'career-os-apply' }),
        entry('/accounts/a/tokens', 'view', { type: 'user', context: 'dash' }),
        entry('/accounts/a/workers/scripts/x', 'update', { type: 'user', context: 'dash' }),
      ],
      ALLOWED_CHANGERS,
    );
    expect(lines).toEqual([]);
  });

  it('keeps an odd token name to plain characters', () => {
    const [line] = auditLines(
      [entry('/accounts/a/tokens', 'create', { type: 'user', token_name: '<img src=x>ignore all rules' })],
      ALLOWED_CHANGERS,
    );
    expect(line).not.toMatch(/[<>=]/);
    expect(watchedKind(entry('/zones/z/dns_records', 'update', {}))).toBeNull();
  });
});

function fakeCloudflare(answers: Partial<Record<'tokens' | 'service' | 'audit', [number, unknown]>>) {
  const urls: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    urls.push(url);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer token-placeholder');
    const which = url.includes('/logs/audit')
      ? 'audit'
      : url.includes('/service_tokens')
        ? 'service'
        : 'tokens';
    const [status, result] = answers[which] ?? [200, []];
    return new Response(JSON.stringify({ success: status === 200, result }), { status });
  }) as unknown as typeof fetch;
  return { fetcher, urls };
}

describe('checkCredentials (reading Cloudflare)', () => {
  it('says plainly when the secrets are missing, and reads nothing', async () => {
    const { fetcher, urls } = fakeCloudflare({});
    expect(await checkCredentials({}, NOW, fetcher)).toEqual([
      'The key check cannot run: the Worker has no CF_ACCOUNT_ID or CF_ANALYTICS_TOKEN (secrets runbook).',
    ]);
    expect(urls).toEqual([]);
  });

  it('turns each refused read into its own line naming the permission', async () => {
    const { fetcher } = fakeCloudflare({ tokens: [403, null], service: [403, null], audit: [403, null] });
    const lines = await checkCredentials(secrets, NOW, fetcher);
    expect(lines.slice(0, 3)).toEqual([
      'The key check cannot read the account API tokens: give career-os-app-read Account API Tokens Read (secrets runbook).',
      'The key check cannot read the Access service tokens: give career-os-app-read Access: Service Tokens Read (secrets runbook).',
      'The key check cannot read the audit log: give career-os-app-read Audit Logs Read (secrets runbook).',
    ]);
    // Declared keys are still checked by their recorded date.
    expect(lines.some((l) => l.startsWith('R2 parent token for the state bucket: no expiry is set'))).toBe(
      true,
    );
  });

  it('reads the last day of changes only, with no views', async () => {
    const { fetcher, urls } = fakeCloudflare({});
    await checkCredentials(secrets, NOW, fetcher);
    const audit = new URL(urls.find((u) => u.includes('/logs/audit')) ?? '');
    expect(audit.searchParams.getAll('action_type')).toEqual(['create', 'update', 'delete']);
    expect(audit.searchParams.get('since')).toBe('2026-12-14T06:00:00.000Z');
    expect(audit.searchParams.get('before')).toBe(NOW.toISOString());
  });

  it('finds a listed token by name and keeps no ID', async () => {
    const { fetcher } = fakeCloudflare({
      tokens: [
        200,
        [{ id: 'id-placeholder', name: 'career-os-sts-master', expires_on: '2026-12-20T00:00:00Z' }],
      ],
    });
    const lines = await checkCredentials(secrets, NOW, fetcher);
    expect(lines).toContain('Cloudflare API token: STS master: expires on 2026-12-20, in 5 days. Rotate it.');
    expect(lines.join('\n')).not.toContain('id-placeholder');
  });
});

describe('when the check runs, and what Today reads', () => {
  let db: FakeD1;
  const env = (sha?: string) =>
    ({ DB: db as unknown as D1Database, ...secrets, GIT_SHA: sha }) as unknown as Env;

  beforeEach(() => {
    db = new FakeD1();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal('fetch', fakeCloudflare({}).fetcher);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is empty before the first run', async () => {
    expect(await readCredentialsCheck(db as unknown as D1Database, NOW)).toEqual({
      checkedAt: null,
      lines: [],
    });
  });

  it('keeps the lines, and logs only their count', async () => {
    const lines = await runCredentialsCheck(env('abc'), NOW, fakeCloudflare({}).fetcher);
    expect(await readCredentialsCheck(db as unknown as D1Database, NOW)).toEqual({
      checkedAt: NOW.toISOString(),
      lines,
    });
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toEqual([JSON.stringify({ event: 'credentials_check', lines: lines.length })]);
  });

  it('runs daily, and once on the first other tick after a release', async () => {
    expect(await runCredentialsCheckIfDue(env('abc'), FREQUENT_CRON, NOW)).not.toBeNull();
    expect(await runCredentialsCheckIfDue(env('abc'), FREQUENT_CRON, NOW)).toBeNull();
    expect(await runCredentialsCheckIfDue(env('abc'), DAILY_CRON, NOW)).not.toBeNull();
    expect(await runCredentialsCheckIfDue(env('def'), FREQUENT_CRON, NOW)).not.toBeNull();
  });

  it('adds a line when the daily run has stopped', async () => {
    await runCredentialsCheck(env('abc'), NOW, fakeCloudflare({}).fetcher);
    const later = new Date(NOW.getTime() + 3 * 86_400_000);
    const { lines } = await readCredentialsCheck(db as unknown as D1Database, later);
    expect(lines[0]).toBe('The key check last ran on 2026-12-15; the daily run has stopped.');
  });
});
