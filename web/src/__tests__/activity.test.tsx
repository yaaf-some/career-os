import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jobDetailFromApi, type ApiJobDetailResponse } from '@/api/jobs';
import { ActivityTab } from '@/features/job/activity/ActivityTab';
import type { JobActivity } from '@/features/job/activity/api';
import {
  decodeEntities,
  inputToIso,
  isoToInput,
  mailtoHref,
  morningIn,
  telHref,
  webUrl,
} from '@/features/job/activity/format';
import { describeItem } from '@/features/job/activity/kinds';
import fixture from './fixtures/jobs.json';

const detail = jobDetailFromApi(fixture.detail as ApiJobDetailResponse);
const loose = {
  id: 'x',
  detail: null,
  occurredAt: '2026-11-20T09:00:00.000Z',
  url: null,
  fromValue: null,
  toValue: null,
  threadId: null,
  sender: null,
  needsReply: false,
};

const activity: JobActivity = {
  applicationId: 'app-1',
  nextFollowUpAt: null,
  notes: 'Referred by Sam',
  timeline: [
    {
      ...loose,
      id: 'a1',
      source: 'activity',
      kind: 'call',
      title: 'Intro call',
      detail: 'Went well',
    },
    {
      ...loose,
      id: 'e1',
      source: 'event',
      kind: 'stage',
      title: '',
      fromValue: 'shortlisted',
      toValue: 'applied',
    },
    {
      ...loose,
      id: 'g1',
      source: 'mail',
      kind: 'thread',
      title: 'About <b>next steps</b>',
      detail: 'It&#39;s <img src=x onerror=alert(1)>',
      threadId: 'abc/1',
    },
  ],
};

const contact = {
  id: 'c1',
  name: 'Sam Rivers',
  role: 'Recruiter',
  company: 'Example Co',
  email: 'sam@example.com',
  phone: '+1 555 010 0100 ext 4',
  profileUrl: 'javascript:alert(1)',
  notes: null,
  jobs: [{ id: detail.id, company: 'Example Co', title: 'Engineer' }],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function mockApi(data: JobActivity = activity) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/activity')) return json(data);
      if (url.endsWith('/activities')) return json(data);
      if (url.endsWith('/contacts')) return json({ contacts: [contact] });
      if (url.startsWith('/api/mail-threads/unlinked')) {
        return json({
          total: 1,
          threads: [
            {
              id: 'row-9',
              thread_id: 'g9',
              subject: 'Coffee chat',
              from_email: 'sam@example.com',
              snippet: 'Free Friday?',
              needs_reply: false,
              last_message_at: null,
            },
          ],
        });
      }
      if (url.endsWith('/application')) return json({});
      if (url.endsWith('/calendar-reminder')) return json(fixture.detail);
      if (url.includes('/calendar-events/')) return json({ deleted: 'evt-1' });
      if (url === '/api/tracker') return json({ entries: [] });
      return json({ error: 'not found', code: 'NOT_FOUND' }, 404);
    }),
  );
  return calls;
}

function renderTab(job = detail) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ActivityTab job={job} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('activity helpers', () => {
  it('builds safe contact and calendar links', () => {
    expect(mailtoHref('a&b@example.com')).toBe('mailto:a%26b@example.com');
    expect(telHref('+1 (555) 010-0100 ext. 4')).toBe('tel:+15550100100');
    expect(webUrl('javascript:alert(1)')).toBeNull();
    expect(webUrl('https://example.com')).toBe('https://example.com');
  });

  it('decodes Gmail entities once', () => {
    expect(decodeEntities('It&#39;s &amp;lt; fine')).toBe("It's &lt; fine");
  });

  it('round-trips local input times', () => {
    const iso = '2026-12-01T17:30:00.000Z';
    expect(inputToIso(isoToInput(iso))).toBe(iso);
    expect(inputToIso('')).toBeNull();
    expect(isoToInput('soon')).toBe('');
    expect(morningIn(1, new Date(2026, 11, 31, 22, 0))).toBe('2027-01-01T09:00');
  });

  it('words automatic events', () => {
    expect(describeItem(activity.timeline[1]).title).toBe('Moved to Applied');
    expect(
      describeItem({ ...activity.timeline[1], kind: 'triage', toValue: 'skipped' }).title,
    ).toBe('Skipped in New');
  });
});

describe('ActivityTab', () => {
  it('shows email text as plain text and drops unsafe profile links', async () => {
    mockApi();
    const { container } = renderTab();
    await screen.findByText('About <b>next steps</b>');
    expect(screen.getByText("It's <img src=x onerror=alert(1)>")).toBeTruthy();
    expect(container.querySelector('img, b')).toBeNull();
    await screen.findByText('Sam Rivers');
    expect(screen.queryByRole('link', { name: 'Profile of Sam Rivers' })).toBeNull();
    expect(screen.getByRole('link', { name: /sam@example\.com/ }).getAttribute('href')).toBe(
      'mailto:sam@example.com',
    );
  });

  it('sends chosen reminder kind and location without a Google confirm dialog', async () => {
    const calls = mockApi();
    renderTab({
      ...detail,
      calendarReminders: [
        {
          ...detail.calendarReminders[0],
          location: 'Zoom Room 7',
          source: 'caldav',
          syncState: 'pending_push',
        },
      ],
    });
    expect(screen.getByText(/also sets this job’s follow-up date/)).toBeTruthy();
    expect(screen.getByText('Pending sync')).toBeTruthy();
    expect(screen.getByText('Zoom Room 7')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Prep' }));
    expect(screen.getByText(/leaves the follow-up date as it is/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Location (optional)'), {
      target: { value: 'Conference Room B' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add calendar reminder' }));
    await waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/calendar-reminder'))?.body).toMatchObject({
        kind: 'prep',
        title: expect.stringContaining('Interview prep'),
        location: 'Conference Room B',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Example Co interview' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'DELETE' && c.url.endsWith('/calendar-events/evt-1'))).toBeTruthy(),
    );
  });

  it('editing the draft clears the review tick', async () => {
    mockApi();
    renderTab();
    const tick = screen.getByRole('checkbox') as HTMLInputElement;
    const send = screen.getByRole('button', {
      name: /Save to Apple Mail Drafts/,
    }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(tick);
    expect(send.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'New subject' } });
    expect(tick.checked).toBe(false);
    expect(send.disabled).toBe(true);
    // A contact's address fills the recipient.
    fireEvent.click(await screen.findByRole('button', { name: 'Write to Sam Rivers' }));
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('sam@example.com');
  });

  it('links a found thread to the application', async () => {
    const calls = mockApi();
    renderTab({ ...detail, inPipeline: true });
    const open = screen.getByRole('button', { name: 'Link a thread' }) as HTMLButtonElement;
    await waitFor(() => expect(open.disabled).toBe(false));
    fireEvent.click(open);
    fireEvent.click(await screen.findByRole('button', { name: 'Link Coffee chat' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')).toEqual({
        method: 'PUT',
        url: '/api/mail-threads/row-9/application',
        body: { applicationId: 'app-1' },
      }),
    );
  });

  it('offers to save a job that has no pipeline entry before linking', async () => {
    mockApi({ ...activity, applicationId: null });
    renderTab({ ...detail, inPipeline: false, mailThreads: [] });
    expect(screen.getByRole('button', { name: 'Save this job' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Link a thread' })).toBeNull();
  });

  it('sends only the next-step fields that changed', async () => {
    const calls = mockApi();
    renderTab();
    const notes = screen.getByLabelText('Application notes') as HTMLTextAreaElement;
    await waitFor(() => expect(notes.value).toBe('Referred by Sam'));
    fireEvent.change(notes, { target: { value: 'Ping on Friday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save next step' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        jobId: detail.id,
        notes: 'Ping on Friday',
      }),
    );
  });

  it('logs an activity, leaving the time to the server unless set', async () => {
    const calls = mockApi();
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Log activity' }));
    const form = within(screen.getByRole('form', { name: 'New entry' }));
    fireEvent.click(form.getByRole('radio', { name: 'Call' }));
    fireEvent.change(form.getByLabelText('What happened'), { target: { value: 'Rang Sam' } });
    fireEvent.click(form.getByRole('button', { name: 'Add to timeline' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        kind: 'call',
        title: 'Rang Sam',
        body: '',
      }),
    );
  });
});
