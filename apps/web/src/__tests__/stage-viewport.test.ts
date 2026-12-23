/** The installed iPhone app must not show a light strip under the sea. Only a device proves the fill. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync('src/app/world/stage/stage.css', 'utf8');

it('fills the large viewport when installed and keeps the page behind it dark', () => {
  expect(css).toMatch(/@media \(display-mode: standalone\) \{\s*\.app \.wl \{[^}]*height: 100lvh;/);
  expect(css).toMatch(/html:has\(\.app \.wl\) \{ background: oklch\(0\.1/);
});

it('does the same for the wait screen, which shows before the stage styles load', () => {
  const app = readFileSync('src/app/app.css', 'utf8');
  expect(app).toContain(
    '@media (display-mode: standalone) { .world-wait { bottom: auto; height: 100lvh; } }',
  );
  expect(app).toContain('html:has(.world-wait) { background: var(--w-wait); }');
});
