import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

type Listener = (event: Record<string, unknown>) => void;

/** Runs public/sw.js against a fake worker scope. */
function loadWorker() {
  const listeners = new Map<string, Listener>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  const scope = {
    location: { origin: 'https://app.example.com' },
    skipWaiting: vi.fn(async () => undefined),
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => [] as unknown[]),
      openWindow: vi.fn(async (url: string) => void opened.push(url)),
    },
    registration: {
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) =>
        void shown.push({ title, options }),
      ),
    },
    addEventListener: (name: string, fn: Listener) => void listeners.set(name, fn),
  };
  const source = readFileSync(join(__dirname, '../../public/sw.js'), 'utf8');
  runInNewContext(source, { self: scope, URL });
  const settle = async (event: { waited?: Promise<unknown> }) => {
    await event.waited;
  };
  const push = async (data: unknown) => {
    const event: { waited?: Promise<unknown>; data: unknown; waitUntil: (p: Promise<unknown>) => void } = {
      data: data === undefined ? null : { json: () => (data instanceof Error ? (() => { throw data; })() : data) },
      waitUntil: (p) => void (event.waited = p),
    };
    listeners.get('push')!(event);
    await settle(event);
  };
  const click = async (url: unknown, windows: unknown[] = []) => {
    scope.clients.matchAll.mockResolvedValue(windows);
    const closed = vi.fn();
    const event: { waited?: Promise<unknown>; notification: unknown; waitUntil: (p: Promise<unknown>) => void } = {
      notification: { close: closed, data: { url } },
      waitUntil: (p) => void (event.waited = p),
    };
    listeners.get('notificationclick')!(event);
    await settle(event);
    return closed;
  };
  return { scope, shown, opened, focused, push, click, listeners };
}

describe('public/sw.js', () => {
  it('shows a notification for every push, even an empty or broken one', async () => {
    const sw = loadWorker();
    await sw.push({ title: 'Reply needed', body: 'Example Co · Engineer', url: '/jobs/1?tab=activity' });
    await sw.push(undefined);
    await sw.push(new Error('not json'));
    expect(sw.shown).toHaveLength(3);
    expect(sw.shown[0]).toMatchObject({
      title: 'Reply needed',
      options: { body: 'Example Co · Engineer', data: { url: '/jobs/1?tab=activity' }, icon: '/icon-192.png' },
    });
    expect(sw.shown[1].title).toBe('Career OS');
    expect(sw.shown[2].title).toBe('Career OS');
  });

  it('only ever opens a same-origin path', async () => {
    const sw = loadWorker();
    for (const bad of ['https://evil.example/x', '//evil.example', 'javascript:alert(1)', '/a\\b', 42, undefined]) {
      sw.opened.length = 0;
      const closed = await sw.click(bad);
      expect(closed).toHaveBeenCalled();
      expect(sw.opened).toEqual(['/']);
    }
    sw.opened.length = 0;
    await sw.click('/jobs/2?tab=activity');
    expect(sw.opened).toEqual(['/jobs/2?tab=activity']);
  });

  it('focuses and steers an open Career OS window instead of opening another', async () => {
    const sw = loadWorker();
    const focus = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => undefined);
    await sw.click('/jobs/3', [{ url: 'https://app.example.com/today', focus, navigate }]);
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/jobs/3');
    expect(sw.opened).toEqual([]);
  });

  it('has no fetch handler, so it caches nothing', () => {
    expect([...loadWorker().listeners.keys()].sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
  });
});
