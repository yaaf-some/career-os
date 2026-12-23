/** Nothing stray over the sea: no birds, and no flat lamp box painted on the 3D boat. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('draws no birds over the sea', () => {
  const src = readFileSync('src/app/world/stage/shaders/seaLife.ts', 'utf8');
  expect(src).not.toMatch(/gull/i);
});

it('keeps the flat cabin lamp off the live boat', () => {
  const css = readFileSync('src/app/world/stage/stage.css', 'utf8');
  expect(css).toContain('.app .wl[data-shown="live"] .wl-cabin-warm { display: none; }');
});
