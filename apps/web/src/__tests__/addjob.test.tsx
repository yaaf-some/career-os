/** Adding a job found anywhere, from the chart: paste, check the fields, add; a known or close job is reported. */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, useJobs } from '@/api/api';
import { ApiError } from '@/api/request';
import { AddJobSheet } from '@/app/AddJob';
import { detail, mount, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

/** Keeps the list of jobs on screen's behalf, so adding one can be seen to refresh it. */
function JobsWatcher() {
  useJobs();
  return null;
}

async function openForm() {
  const app = mount(
    <>
      <JobsWatcher />
      <AddJobSheet open onClose={() => {}} />
    </>,
  );
  await screen.findByRole('heading', { name: 'Add a job' });
  return app;
}

const fill = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Add job' }));
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe('add a job', () => {
  it('refuses a link that is not http(s) without calling the API', async () => {
    const add = vi.spyOn(api, 'addJob');
    await openForm();
    fill(/Link to the posting/, 'javascript:alert(1)');
    submit();
    expect((await screen.findByText(/does not look like a web link/)).getAttribute('class')).toBe('err');
    expect(screen.getByLabelText(/Link to the posting/).getAttribute('aria-invalid')).toBe('true');
    expect(add).not.toHaveBeenCalled();
  });

  it('refuses an empty add without calling the API', async () => {
    const add = vi.spyOn(api, 'addJob');
    await openForm();
    submit();
    expect(
      await screen.findByText('Paste a link or the posting, or fill in the role and company.'),
    ).toBeTruthy();
    expect(add).not.toHaveBeenCalled();
  });

  it('adds a job with the fields given, says so, and refreshes the board', async () => {
    const add = vi.spyOn(api, 'addJob').mockResolvedValue({
      job: detail({ id: 'n1', title: 'Platform Engineer', company: 'Example Cloud' }).job,
      duplicate: false,
      descriptionResult: null,
    });
    const { jobs } = await openForm();
    fill(/Link to the posting/, 'https://boards.example.com/jobs/1');
    fill('Role', 'Platform Engineer');
    fill('Company', 'Example Cloud');
    submit();
    expect(
      await screen.findByText('Added Platform Engineer at Example Cloud. It waits for you to decide.'),
    ).toBeTruthy();
    expect(add).toHaveBeenCalledWith({
      url: 'https://boards.example.com/jobs/1',
      title: 'Platform Engineer',
      company: 'Example Cloud',
      location: undefined,
      description: undefined,
    });
    await waitFor(() => expect(jobs.mock.calls.length).toBeGreaterThan(1));
  });

  it('a pasted LinkedIn posting fills the fields and is sent with its text', async () => {
    const add = vi.spyOn(api, 'addJob').mockResolvedValue({
      job: detail({ id: 'n2', title: 'Senior Solutions Engineer', company: 'Acme' }).job,
      duplicate: false,
      descriptionResult: 'saved',
      foundOn: { provider: 'lever', company: 'Acme', url: 'https://jobs.lever.co/acme/x', text: true },
      reading: true,
    });
    await openForm();
    fill('Link or posting', 'https://www.linkedin.com/jobs/view/4123456789');
    expect(screen.getByText(/LinkedIn can’t be read by the app/)).toBeTruthy();
    const posting = `Senior Solutions Engineer\nAcme · Los Angeles, CA · 1 week ago\nAbout the job\n${'Run demos for enterprise buyers. '.repeat(8)}`;
    fill('Link or posting', `https://www.linkedin.com/jobs/view/4123456789\n${posting}`);
    expect(value('Role')).toBe('Senior Solutions Engineer');
    expect(value('Company')).toBe('Acme');
    expect(value('Where')).toBe('Los Angeles, CA');
    fill('Role', 'Sr Solutions Engineer');
    submit();
    expect(
      await screen.findByText(
        'Added Senior Solutions Engineer at Acme. It is on Acme’s Lever board, so it was saved from there with the full posting. Reading it now: its match shows in a minute.',
      ),
    ).toBeTruthy();
    expect(add).toHaveBeenCalledWith({
      url: 'https://www.linkedin.com/jobs/view/4123456789',
      title: 'Sr Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles, CA',
      description: posting.trim(),
      via: 'linkedin',
    });
  });

  it('asks about a close job already there, and adds it anyway on request', async () => {
    const close = detail({ id: 's1', title: 'Solutions Engineer', company: 'Acme' }).job;
    const add = vi
      .spyOn(api, 'addJob')
      .mockResolvedValueOnce({
        job: null,
        duplicate: false,
        descriptionResult: null,
        match: { how: 'similar', score: 0.67, job: close },
      })
      .mockResolvedValueOnce({
        job: detail({ id: 'n3', title: 'Senior Solutions Engineer', company: 'Acme' }).job,
        duplicate: false,
        descriptionResult: null,
      });
    await openForm();
    fill('Role', 'Senior Solutions Engineer');
    fill('Company', 'Acme');
    submit();
    expect(await screen.findByText('Is this the job already in your search?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new job' }));
    expect(
      await screen.findByText('Added Senior Solutions Engineer at Acme. It waits for you to decide.'),
    ).toBeTruthy();
    expect(add.mock.calls[1]?.[0]).toMatchObject({
      title: 'Senior Solutions Engineer',
      company: 'Acme',
      addAnyway: true,
    });
  });

  it('reports a job already on the list', async () => {
    vi.spyOn(api, 'addJob').mockResolvedValue({
      job: detail({ title: 'SRE', company: 'Mock Networks' }).job,
      duplicate: true,
      descriptionResult: 'saved',
    });
    await openForm();
    fill(/Link to the posting/, 'https://boards.example.com/jobs/2');
    submit();
    expect(
      await screen.findByText('Already in your search: SRE at Mock Networks. Its posting text was added.'),
    ).toBeTruthy();
  });

  it('opens on the sea with what was shared to the app', async () => {
    window.history.replaceState(
      null,
      '',
      '/?title=Solutions%20Engineer%20at%20Acme&url=https%3A%2F%2Facme.example%2Fjobs%2F9',
    );
    await openApp('/');
    await screen.findByRole('heading', { name: 'Add a job' });
    // The sea is a lazy route: wait for it to open the sheet with what was shared.
    await waitFor(() => expect(value('Role')).toBe('Solutions Engineer'));
    expect(value('Company')).toBe('Acme');
    expect(value('Link to the posting')).toBe('https://acme.example/jobs/9');
    expect(window.location.search).toBe('');
  });

  it('shows the Worker’s error', async () => {
    vi.spyOn(api, 'addJob').mockRejectedValue(
      new ApiError('url must be a plain http(s) link', 400, 'INVALID_URL'),
    );
    await openForm();
    fill(/Link to the posting/, 'https://boards.example.com/jobs/3');
    submit();
    expect(await screen.findByText('url must be a plain http(s) link')).toBeTruthy();
  });
});
