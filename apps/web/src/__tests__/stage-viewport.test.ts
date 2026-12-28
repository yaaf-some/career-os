/** The installed iPhone app must fill the whole screen. Only a device proves the fill. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const app = readFileSync('src/app/app.css', 'utf8');
const stage = readFileSync('src/app/world/stage/stage.css', 'utf8');
const loading = readFileSync('public/entry/loading.css', 'utf8');

it('grows the installed page to the whole screen, so every full-screen layer can reach it', () => {
  expect(app).toContain(
    '@media (display-mode: standalone) { html { min-height: min(100lvh, calc(100% + env(safe-area-inset-top, 0px))); } }',
  );
});

it('leaves the sea and the wait screen on the viewport edges, never taller than what iOS draws', () => {
  expect(`${app}\n${stage}\n${loading}`).not.toMatch(/\.(wl|waterline-entry) \{[^}]*height: 100lvh/);
  expect(loading).toMatch(/\.waterline-entry \{[^}]*position: fixed;[^}]*inset: 0;/);
});

it('keeps the page behind them dark', () => {
  expect(stage).toMatch(/html:has\(\.app \.wl\) \{ background: oklch\(0\.1/);
  expect(loading).toMatch(/html[^\n]*background: #071c25;/);
});
