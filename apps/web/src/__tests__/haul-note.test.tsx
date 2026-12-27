import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/api/api';
import { WetNote } from '@/app/world/Note';
import { job, mount } from './harness';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('only sends the exact held occurrence once during a same-batch duplicate decision', async () => {
  const b = job({ id: 'same-title-b', title: 'Platform Engineer', company: 'Fixture Lighthouse' });
  const occurrence = 'fixture-b-occurrence';
  type Reply = Awaited<ReturnType<typeof api.resolveCatch>>;
  let settle = (_: Reply) => {};
  const response = new Promise<Reply>((resolve) => {
    settle = resolve;
  });
  const resolve = vi.spyOn(api, 'resolveCatch').mockImplementation(() => response);
  const onDecided = vi.fn(),
    onClose = vi.fn(),
    onRead = vi.fn();
  mount(
    <WetNote
      job={b}
      catchOccurrence={occurrence}
      haulInspection
      onDecided={onDecided}
      onClose={onClose}
      onRead={onRead}
    />,
  );
  const button = await screen.findByRole('button', { name: 'Let it go' });
  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Read the posting' }));
  });
  await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
  expect(resolve).toHaveBeenCalledWith(b.id, occurrence, 'skip');
  expect(onRead).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () =>
    settle({
      ids: ['same-title-a'],
      catches: [{ jobId: 'same-title-a', occurrence: 'a1' }],
      status: 'skipped',
      currentStatus: 'skipped',
    }),
  );
  await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
  expect(onDecided).toHaveBeenCalledWith(b, 'back');
});

it('physical outcome starts once only after exact durable acknowledgement; failure and conflict do not animate', async () => {
  const b = job({ id: 'role-b', title: 'Platform Engineer', company: 'Fixture Lighthouse' });
  const occ = 'b-exact-occurrence';
  const acknowledge = vi.fn(),
    decided = vi.fn(),
    close = vi.fn();
  const resolve = vi
    .spyOn(api, 'resolveCatch')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      ids: [],
      catches: [],
      status: 'shortlisted',
      currentStatus: 'shortlisted',
    });
  mount(
    <WetNote
      job={b}
      catchOccurrence={occ}
      haulInspection
      onHeldAcknowledged={acknowledge}
      onDecided={decided}
      onClose={close}
      onRead={vi.fn()}
    />,
  );
  const keep = await screen.findByRole('button', { name: 'Keep it in the logbook' });
  fireEvent.click(keep);
  await screen.findByRole('alert');
  expect(acknowledge).not.toHaveBeenCalled();
  expect(decided).not.toHaveBeenCalled();
  fireEvent.click(keep);
  await waitFor(() => expect(acknowledge).toHaveBeenCalledTimes(1));
  expect(acknowledge).toHaveBeenCalledWith(b, occ, 'hold');
  expect(decided).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  expect(resolve).toHaveBeenNthCalledWith(1, b.id, occ, 'shortlist');
  expect(resolve).toHaveBeenNthCalledWith(2, b.id, occ, 'shortlist');
});

it('re-stowed generation in durable response cannot animate the stale note', async () => {
  const b = job({ id: 'role-b', title: 'Platform Engineer' });
  const ack = vi.fn(),
    close = vi.fn(),
    decided = vi.fn();
  vi.spyOn(api, 'resolveCatch').mockResolvedValueOnce({
    ids: [b.id],
    catches: [{ jobId: b.id, occurrence: 'new-B' }],
    status: 'skipped',
    currentStatus: 'pending_triage',
  });
  mount(
    <WetNote
      job={b}
      catchOccurrence="old-B"
      haulInspection
      onHeldAcknowledged={ack}
      onDecided={decided}
      onClose={close}
      onRead={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Let it go' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(ack).not.toHaveBeenCalled();
  expect(decided).not.toHaveBeenCalled();
});
