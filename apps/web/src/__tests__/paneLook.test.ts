import { describe, expect, it } from 'vitest';
import { burningCorners, paneLook } from '@/app/world/stage/engine/paneLook';

/** A box as the kit ships it: 12 triangles with their own corners (flat shading). */
function box(centre: number[], size: number[]) {
  const corner = (i: number) => [0, 1, 2].map((k) => centre[k] + (((i >> k) & 1) - 0.5) * size[k]);
  const quads = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
  ];
  return quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap(corner));
}

function glow(...boxes: number[][]) {
  const position = new Float32Array(boxes.flat());
  const index = new Uint32Array(position.length / 3).map((_, i) => i);
  return { position, index };
}

const windows = Array.from({ length: 5 }, (_, i) => box([i, 1, 0], [0.2, 0.2, 0.02]));
const lantern = box([9, 1, 0], [0.08, 0.1, 0.08]);

describe('paneLook', () => {
  it('leaves every window dark where nobody is home, and the lamp burning', () => {
    const { position, index } = glow(...windows, lantern);
    const { lit } = paneLook(position, index, { panes: 0, level: 1 });
    expect([...lit.slice(0, 180)].every((v) => v === 0)).toBe(true);
    expect([...lit.slice(180)].every((v) => v === 1)).toBe(true);
    expect(burningCorners(position, index, lit)).toHaveLength(36 * 3);
  });

  it('lights at least one window for any share, unevenly for more', () => {
    const { position, index } = glow(...windows);
    const burning = (panes: number) => {
      const { lit } = paneLook(position, index, { panes, level: 1 });
      return Array.from({ length: 5 }, (_, i) => lit[i * 36]).filter((v) => v > 0);
    };
    expect(burning(0.01)).toHaveLength(1);
    const most = burning(0.6);
    expect(most).toHaveLength(3);
    expect(new Set(most).size).toBe(3);
  });

  it('keeps door lanterns and lanterns above the ceiling dark', () => {
    const door = box([1, 1, 0], [0.06, 0.063, 0.06]);
    const high = box([2, 2, 0], [0.08, 0.1, 0.08]);
    const { position, index } = glow(door, high, lantern);
    const { lit } = paneLook(position, index, { panes: 0, level: 1, lampCeiling: 1.5 });
    expect([lit[0], lit[36], lit[72]]).toEqual([0, 0, 1]);
  });

  it('spreads each pane across -1 to 1, and keeps lanterns off the glazing bars', () => {
    const { position, index } = glow(windows[0], lantern);
    const { pane } = paneLook(position, index, { panes: 1, level: 1 });
    const across = Array.from({ length: 36 }, (_, i) => pane[i * 2]);
    expect(Math.min(...across)).toBeCloseTo(-1);
    expect(Math.max(...across)).toBeCloseTo(1);
    expect([pane[72], pane[73]]).toEqual([0.5, -0.5]);
  });
});
