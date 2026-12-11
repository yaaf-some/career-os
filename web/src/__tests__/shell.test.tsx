/** The shell: one place with no tabs, and the You sheet. */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openApp } from './harness';

const open = async (href: string) => (await openApp(href)).router;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('shell', () => {
  it('is the app at /, with its own root', async () => {
    await open('/');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Still water\./));
    expect(document.querySelector('.app')).not.toBeNull();
  });

  it('has no tabs: the water is the one place, and the old Search address lands on it', async () => {
    const router = await open('/search');
    expect(router.state.location.pathname).toBe('/');
    await screen.findByRole('separator', { name: /Your line/ });
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Search' })).toBeNull();
  });

  it('opens You from the top corner, closes on Close, and on a tap outside', async () => {
    await open('/');
    fireEvent.click(await screen.findByRole('button', { name: 'You' }));
    const dialog = await screen.findByRole('dialog', { name: 'You' });
    expect(dialog.hasAttribute('open')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    // The dialog slides away first and is closed after the slide.
    await waitFor(() => expect(dialog.hasAttribute('open')).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: 'You' }));
    expect((await screen.findByRole('dialog', { name: 'You' })).hasAttribute('open')).toBe(true);
    fireEvent.click(dialog, { clientX: 0, clientY: -10 });
    await waitFor(() => expect(dialog.hasAttribute('open')).toBe(false));
  });

  it('keeps a tap inside the sheet open', async () => {
    await open('/');
    fireEvent.click(await screen.findByRole('button', { name: 'You' }));
    const dialog = await screen.findByRole('dialog', { name: 'You' });
    fireEvent.click(screen.getByRole('heading', { level: 2, name: 'You' }));
    expect(dialog.hasAttribute('open')).toBe(true);
  });
});
