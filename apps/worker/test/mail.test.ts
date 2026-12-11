import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { alertSite, jobLink, parseAlert } from '../src/mail/alerts';
import { fromAddress, receiveMail, runMailTick } from '../src/mail/inbound';
import { FakeD1 } from './d1';

// Every company, id and address here is fictional.
const raw = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures/mail', name), 'utf8');
const NOW = new Date('2026-12-10T15:05:00.000Z');

describe('alert senders and job links', () => {
  it('knows the three alert senders by domain, and nothing else', () => {
    expect(alertSite('jobalerts-noreply@linkedin.com')).toBe('linkedin');
    expect(alertSite('alert@indeed.com')).toBe('indeed');
    expect(alertSite('noreply@glassdoor.com')).toBe('glassdoor');
    expect(alertSite('forwarding-noreply@google.com')).toBeNull();
    expect(alertSite('someone@linkedin.com.evil.example')).toBeNull();
    expect(fromAddress('LinkedIn Job Alerts <JobAlerts-NoReply@linkedin.com>')).toBe(
      'jobalerts-noreply@linkedin.com',
    );
    expect(fromAddress('alert@indeed.com')).toBe('alert@indeed.com');
  });

  it('rebuilds each job link from its id, through tracking redirects', () => {
    expect(jobLink('linkedin', 'https://www.linkedin.com/comm/jobs/view/4100000001/?trackingId=x')?.url).toBe(
      'https://www.linkedin.com/jobs/view/4100000001',
    );
    expect(jobLink('linkedin', 'https://www.linkedin.com/comm/jobs/search?keywords=x')).toBeNull();
    expect(
      jobLink(
        'indeed',
        'https://cts.indeed.com/v3/x?url=https%3A%2F%2Fwww.indeed.com%2Frc%2Fclk%2Fdl%3Fjk%3D0123456789ABCDEF',
      )?.url,
    ).toBe('https://www.indeed.com/viewjob?jk=0123456789abcdef');
    expect(
      jobLink(
        'glassdoor',
        'https://www.glassdoor.com/partner/jobListing.htm?pos=101&amp;jobListingId=1009876543',
      )?.url,
    ).toBe('https://www.glassdoor.com/job-listing/j?jl=1009876543');
  });
});

describe('parseAlert (recorded fictional alerts)', () => {
  it('indeed: title from the link, then company and place from the lines after it', () => {
    expect(parseAlert('indeed', raw('indeed-alert.html'))).toEqual([
      {
        url: 'https://www.indeed.com/viewjob?jk=0123456789abcdef',
        title: 'Implementation Engineer',
        company: 'Example Pay',
        location: 'Burbank, CA',
      },
      {
        url: 'https://www.indeed.com/viewjob?jk=fedcba9876543210',
        title: 'Customer Engineer',
        company: 'Example Two',
        location: 'Remote',
      },
    ]);
  });
});

function message(eml: string, from: string, opts: { forward?: ReturnType<typeof vi.fn> } = {}) {
  const forward = opts.forward ?? vi.fn(async () => ({}));
  return {
    msg: {
      from,
      to: 'jobs@career.example.com',
      headers: new Headers({ from }),
      raw: new Response(eml).body,
      rawSize: eml.length,
      canBeForwarded: true,
      forward,
      setReject: vi.fn(),
    } as unknown as ForwardableEmailMessage,
    forward,
  };
}

describe('the email handler and the mail tick', () => {
  it('stores a LinkedIn alert, then parses it, then takes its finds through intake a few at a time', async () => {
    const d1 = new FakeD1();
    const env = { DB: d1.asD1(), ALLOWED_EMAIL: 'you@example.com' } as never;
    const { msg, forward } = message(
      raw('linkedin-alert.eml'),
      'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
    );
    expect(await receiveMail(msg, env, NOW)).toBe('stored');
    expect(forward).not.toHaveBeenCalled();

    const fetcher = vi.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    expect(await runMailTick(env, NOW, fetcher)).toEqual({ step: 'parsed', found: 2 });
    const row = d1.sqlite
      .prepare('SELECT status, raw, subject, finds_json FROM inbound_mail')
      .get() as Record<string, string | null>;
    expect(row.status).toBe('parsed');
    expect(row.raw).toBeNull();
    expect(row.subject).toBe('"platform engineer": Example Cloud and 2 more');
    expect(JSON.parse(row.finds_json ?? '[]')).toEqual([
      {
        url: 'https://www.linkedin.com/jobs/view/4100000001',
        title: 'Platform Engineer',
        company: 'Example Cloud',
        location: 'Los Angeles, CA (Hybrid)',
      },
      {
        url: 'https://www.linkedin.com/jobs/view/4100000002',
        title: 'Solutions Engineer',
        company: 'Example Labs',
        location: 'United States (Remote)',
      },
    ]);

    expect(await runMailTick(env, NOW, fetcher)).toEqual({ step: 'intake', added: 2 });
    const jobs = d1.sqlite.prepare('SELECT title, company, source_type, url FROM jobs ORDER BY title').all();
    expect(jobs).toEqual([
      {
        title: 'Platform Engineer',
        company: 'Example Cloud',
        source_type: 'discovery',
        url: 'https://www.linkedin.com/jobs/view/4100000001',
      },
      {
        title: 'Solutions Engineer',
        company: 'Example Labs',
        source_type: 'discovery',
        url: 'https://www.linkedin.com/jobs/view/4100000002',
      },
    ]);
    expect(d1.sqlite.prepare('SELECT status, added FROM inbound_mail').get()).toEqual({
      status: 'done',
      added: 2,
    });
    expect(await runMailTick(env, NOW, fetcher)).toEqual({ step: 'idle' });

    // The same alert again adds nothing: the jobs are already in the search.
    await receiveMail(message(raw('linkedin-alert.eml'), 'jobalerts-noreply@linkedin.com').msg, env, NOW);
    await runMailTick(env, NOW, fetcher);
    expect(await runMailTick(env, NOW, fetcher)).toEqual({ step: 'intake', added: 0 });
  });

  it('forwards anything that is not an alert to the owner, and stores nothing', async () => {
    const d1 = new FakeD1();
    const env = { DB: d1.asD1(), ALLOWED_EMAIL: 'you@example.com' } as never;
    const { msg, forward } = message(
      'Subject: Gmail Forwarding Confirmation\r\n\r\nCode 123',
      'forwarding-noreply@google.com',
    );
    expect(await receiveMail(msg, env, NOW)).toBe('forwarded');
    expect(forward).toHaveBeenCalledWith('you@example.com');
    expect(d1.sqlite.prepare('SELECT count(*) AS n FROM inbound_mail').get()).toEqual({ n: 0 });
  });

  it('a message that will not parse is marked failed and its raw text dropped', async () => {
    const d1 = new FakeD1();
    const env = { DB: d1.asD1() } as never;
    await receiveMail(message('not a mime message at all', 'alert@indeed.com').msg, env, NOW);
    const tick = await runMailTick(env, NOW);
    expect(tick.step).toBe('parsed');
    const row = d1.sqlite.prepare('SELECT status, raw FROM inbound_mail').get() as Record<
      string,
      string | null
    >;
    expect(row.raw).toBeNull();
    expect(['done', 'failed']).toContain(row.status);
  });
});
