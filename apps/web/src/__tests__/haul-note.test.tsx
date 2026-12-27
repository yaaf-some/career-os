import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/api/api';
import { WetNote } from '@/app/world/Note';
import { job, mount } from './harness';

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
