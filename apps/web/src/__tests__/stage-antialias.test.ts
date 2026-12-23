/** Phones draw without MSAA and are upscaled to a 3x screen, so they must not skip FXAA. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('smooths edges wherever there is no hardware MSAA, whatever the render scale', () => {
  const src = readFileSync('src/app/world/stage/shaders/renderPipeline.ts', 'utf8');
  expect(src).toMatch(/const antialiased = samples === 0 \? \(fxaa\(tonemapped\)/);
});
