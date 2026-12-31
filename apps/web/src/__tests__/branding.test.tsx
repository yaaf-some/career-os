import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { WorldLoading } from '@/app/world/WorldLoading';

it('uses the same Waterline name before hydration, after hydration and on the installed app', () => {
  const initial = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  expect(initial.title).toBe('Waterline');
  expect(initial.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute('content')).toBe(
    'Waterline',
  );
  expect(initial.querySelector('#waterline-entry-initial')?.getAttribute('aria-label')).toBe(
    'Waterline loading',
  );
  expect(initial.querySelector('#waterline-entry-initial h1')?.textContent).toBe('Waterline');

  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  expect(manifest).toMatchObject({ name: 'Waterline', short_name: 'Waterline', id: '/', start_url: '/' });
  expect(manifest.share_target).toEqual({
    action: '/',
    method: 'GET',
    params: { title: 'title', text: 'text', url: 'url' },
  });

  const icon = new DOMParser().parseFromString(readFileSync('public/icon.svg', 'utf8'), 'image/svg+xml');
  expect(icon.querySelector('title')?.textContent).toBe('Waterline');

  render(<WorldLoading phase="loading" />);
  expect(screen.getByRole('region', { name: 'Waterline loading' })).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1, name: 'Waterline' })).toBeTruthy();
});
