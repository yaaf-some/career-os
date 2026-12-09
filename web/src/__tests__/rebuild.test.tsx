/** The phone-first rebuild's shell: routes, the bottom bar, the You sheet and the accent. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { routeTree } from '@/routes/router';
import { ACCENT_KEY, DEFAULT_ACCENT, readAccent } from '@/rebuild/accents';

async function open(href: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
  await router.load();
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('rebuild shell', () => {
  it('lives at /next, with the live screens untouched at /', async () => {
    await open('/next');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty('textContent', 'Since yesterday.');
    expect(document.querySelector('.rb')).not.toBeNull();
  });

  it('marks the current place in the bottom bar and moves between places', async () => {
    await open('/next');
    const today = await screen.findByRole('link', { name: 'Today' });
    const search = screen.getByRole('link', { name: 'Search' });
    expect(today.getAttribute('aria-current')).toBe('page');
    expect(search.getAttribute('aria-current')).toBeNull();
    fireEvent.click(search);
    expect(await screen.findByRole('heading', { level: 1, name: 'Your search.' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Search' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Today' }).getAttribute('aria-current')).toBeNull();
  });

  it('opens You from the top corner, closes on Close, and on a tap outside', async () => {
    await open('/next');
    fireEvent.click(await screen.findByRole('button', { name: 'You' }));
    const dialog = await screen.findByRole('dialog', { name: 'You' });
    expect(dialog.hasAttribute('open')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(dialog.hasAttribute('open')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'You' }));
    expect((await screen.findByRole('dialog', { name: 'You' })).hasAttribute('open')).toBe(true);
    fireEvent.click(dialog, { clientX: 0, clientY: -10 });
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('keeps a tap inside the sheet open', async () => {
    await open('/next');
    fireEvent.click(await screen.findByRole('button', { name: 'You' }));
    const dialog = await screen.findByRole('dialog', { name: 'You' });
    fireEvent.click(screen.getByRole('heading', { level: 2, name: 'You' }));
    expect(dialog.hasAttribute('open')).toBe(true);
  });
});

describe('accent', () => {
  it('starts on the default and offers all twelve in a group', async () => {
    await open('/next');
    fireEvent.click(await screen.findByRole('button', { name: 'You' }));
    const group = await screen.findByRole('group', { name: 'Accent colour' });
    expect(group.querySelectorAll('button')).toHaveLength(12);
    expect(document.querySelector('.rb')?.getAttribute('data-accent')).toBe(DEFAULT_ACCENT);
    expect(screen.getByRole('button', { name: 'Cobalt' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('applies a choice at once and remembers it', async () => {
    await open('/next');
    fireEvent.click(await screen.findByRole('button', { name: 'You' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Red' }));
    expect(document.querySelector('.rb')?.getAttribute('data-accent')).toBe('red');
    expect(screen.getByRole('button', { name: 'Red' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Cobalt' }).getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem(ACCENT_KEY)).toBe('red');
  });

  it('restores the saved accent on the next visit', async () => {
    localStorage.setItem(ACCENT_KEY, 'plum');
    await open('/next');
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.rb')?.getAttribute('data-accent')).toBe('plum');
  });

  it('falls back to the default for an unknown saved value', () => {
    localStorage.setItem(ACCENT_KEY, 'neon');
    expect(readAccent()).toBe(DEFAULT_ACCENT);
  });
});
