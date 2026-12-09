/** Adding a job by hand from Search: a bad link stays local, a new one is added, a known one is reported. */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/api';
import { ApiError } from '@/api/request';
import { detail, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openForm() {
  const app = await openApp('/search');
  fireEvent.click(await screen.findByRole('button', { name: 'Add a job' }));
  await screen.findByRole('heading', { name: 'Add a job' });
  return app;
}

const fill = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Add job' }));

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
    expect(await screen.findByText('Added Platform Engineer at Example Cloud. It waits for you to decide.')).toBeTruthy();
    expect(add).toHaveBeenCalledWith({
      url: 'https://boards.example.com/jobs/1',
      title: 'Platform Engineer',
      company: 'Example Cloud',
      location: undefined,
      description: undefined,
    });
    await waitFor(() => expect(jobs.mock.calls.length).toBeGreaterThan(1));
  });

  it('reports a job already in the search', async () => {
    vi.spyOn(api, 'addJob').mockResolvedValue({
      job: detail({ title: 'SRE', company: 'Mock Networks' }).job,
      duplicate: true,
      descriptionResult: 'saved',
    });
    await openForm();
    fill(/Link to the posting/, 'https://boards.example.com/jobs/2');
    submit();
    expect(await screen.findByText('Already in your search: SRE at Mock Networks. Its posting text was added.')).toBeTruthy();
  });

  it('shows the Worker’s error', async () => {
    vi.spyOn(api, 'addJob').mockRejectedValue(new ApiError('url must be a plain http(s) link', 400, 'INVALID_URL'));
    await openForm();
    fill(/Link to the posting/, 'https://boards.example.com/jobs/3');
    submit();
    expect(await screen.findByText('url must be a plain http(s) link')).toBeTruthy();
  });
});
