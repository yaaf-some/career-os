/** UI redesign: the accent picker and its pre-paint boot script. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccentPicker } from '@/features/settings/appearance/AccentPicker';
import { ACCENT_KEY, ACCENTS, readAccent } from '@/features/settings/appearance/prefs';

const root = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  delete root.dataset.accent;
});
afterEach(cleanup);

describe('accent picker', () => {
  it('offers the five presets as a radio group, Cobalt chosen by default', () => {
    render(<AccentPicker />);
    const group = screen.getByRole('radiogroup', { name: 'Accent colour' });
    expect(group).toBeTruthy();
    for (const { label } of ACCENTS) expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Cobalt' }).getAttribute('aria-checked')).toBe('true');
  });

  it('applies and stores a choice, and Cobalt clears the attribute', () => {
    render(<AccentPicker />);
    fireEvent.click(screen.getByRole('radio', { name: 'Sage' }));
    expect(root.dataset.accent).toBe('sage');
    expect(localStorage.getItem(ACCENT_KEY)).toBe('sage');
    fireEvent.click(screen.getByRole('radio', { name: 'Cobalt' }));
    expect(root.dataset.accent).toBeUndefined();
    expect(localStorage.getItem(ACCENT_KEY)).toBe('cobalt');
  });

  it('falls back to Cobalt for an unknown stored value', () => {
    localStorage.setItem(ACCENT_KEY, 'neon');
    expect(readAccent()).toBe('cobalt');
  });
});

describe('boot.js', () => {
  const boot = readFileSync(join(process.cwd(), 'public/boot.js'), 'utf8');
  const run = () => runInNewContext(boot, { localStorage, document });

  it('applies a stored preset before paint', () => {
    localStorage.setItem(ACCENT_KEY, 'plum');
    run();
    expect(root.dataset.accent).toBe('plum');
  });

  it('ignores Cobalt and unknown values', () => {
    for (const value of ['cobalt', 'neon', '"><script>']) {
      delete root.dataset.accent;
      localStorage.setItem(ACCENT_KEY, value);
      run();
      expect(root.dataset.accent).toBeUndefined();
    }
  });

  it('knows exactly the non-default presets in prefs.ts', () => {
    const inBoot = [...boot.matchAll(/accent === '([a-z]+)'/g)].map((m) => m[1]).sort();
    expect(inBoot).toEqual(ACCENTS.map((a) => a.value).filter((v) => v !== 'cobalt').sort());
  });
});
