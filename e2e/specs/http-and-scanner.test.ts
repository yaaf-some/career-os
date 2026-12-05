import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, baseUrl, rawFetch } from '../lib/server.js';

const seed = JSON.parse(readFileSync(new URL('../fixtures/jobs.json', import.meta.url), 'utf8'));

describe('HTTP contracts, CSP, service worker, and scanner', () => {
  beforeAll(async () => {
    // Defensive: clear any mail integration left by earlier specs.
    await api('/api/integrations/mail', { method: 'DELETE' }).catch(() => {});
  });


  it('refuses cross-site writes and writes without X-CareerOS-Client with 403', async () => {
    const crossSite = await api('/api/jobs/backfill-descriptions', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
      data: {},
    });
    expect(crossSite.status).toBe(403);

    const noClientHeader = await rawFetch('/api/jobs/backfill-descriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(noClientHeader.status).toBe(403);
  });

  it('agrees with the scanner on description fetch and backfill contracts', async () => {
    await api('/api/jobs/ingest', { method: 'POST', data: seed });
    const { jobs } = (await (await api('/api/jobs?limit=200')).json()) as {
      jobs: { id: string }[];
    };
    expect(jobs.length).toBeGreaterThan(0);

    const fetchRes = await api(`/api/jobs/${jobs[0].id}/fetch-description`, { method: 'POST' });
    expect(await fetchRes.json()).toEqual({ status: 'unsupported' });

    const backfill = (await (
      await api('/api/jobs/backfill-descriptions', { method: 'POST', data: {} })
    ).json()) as { failed: number };
    expect(backfill.failed).toBe(0);
  });

  it('serves /sw.js with push-only listener and strict CSP on /', async () => {
    const sw = await rawFetch('/sw.js');
    expect(sw.status).toBe(200);
    expect(sw.headers.get('content-type') ?? '').toMatch(/javascript/);
    const text = await sw.text();
    expect(text).toContain("addEventListener('push'");
    expect(text).not.toContain("addEventListener('fetch'");

    const page = await rawFetch('/');
    const csp = [
      page.headers.get('content-security-policy'),
      page.headers.get('content-security-policy-report-only'),
    ].join(' ');
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain('trusted-types editor-paste career-os-sw');
  });

  it('reports alerts and mail status without secrets and returns 409 when unconfigured', async () => {
    const alerts = (await (await api('/api/alerts/status')).json()) as Record<string, unknown>;
    expect(alerts.vapidConfigured).toBe(false);
    expect(alerts.vapidPublicKey).toBeNull();
    expect(alerts.subscriptionCount).toBe(0);
    expect(alerts.smtpConfigured).toBe(false);
    expect(JSON.stringify(alerts)).not.toMatch(/private|password/i);

    const mail = (await (await api('/api/mail/status')).json()) as Record<string, unknown>;
    expect(mail.configured).toBe(false);
    // The word may appear inside a problem message ("IMAP password is not set");
    // what must never appear is a password field carrying a value.
    expect(JSON.stringify(mail)).not.toMatch(/"password"\s*:/i);

    const sync = await api('/api/sync/mail', { method: 'POST' });
    expect(sync.status).toBe(409);
    expect(((await sync.json()) as { code: string }).code).toBe('MAIL_NOT_CONFIGURED');

    const testPush = await api('/api/alerts/push/test', { method: 'POST' });
    expect(testPush.status).toBe(409);
    expect(((await testPush.json()) as { code: string }).code).toBe('PUSH_NOT_CONFIGURED');

    const digest = await api('/api/alerts/digest/test', { method: 'POST' });
    expect(digest.status).toBe(409);
    expect(((await digest.json()) as { code: string }).code).toBe('SMTP_NOT_CONFIGURED');
  });

  it('serves /api/files without Drive folders and valid PWA icons/manifest', async () => {
    const index = (await (await api('/api/files')).json()) as {
      folders?: unknown;
      jobs: unknown[];
    };
    expect(index.folders).toBeUndefined();
    expect(Array.isArray(index.jobs)).toBe(true);

    for (const path of [
      '/apple-touch-icon.png',
      '/icon-192.png',
      '/icon-512.png',
      '/icon-maskable-512.png',
    ]) {
      const res = await fetch(`${baseUrl()}${path}`);
      expect(res.headers.get('content-type') ?? '', path).toContain('image/png');
    }
    const manifest = (await (await fetch(`${baseUrl()}/manifest.webmanifest`)).json()) as {
      orientation?: unknown;
      theme_color: string;
    };
    expect(manifest.orientation).toBeUndefined();
    expect(manifest.theme_color).toBe('#e6e8ed');
  });
});
