import { describe, expect, it } from 'vitest';
import { createFolioProjectionSignal, FOLIO_HEIGHT, FOLIO_WIDTH, paperTransform } from './folioProjection';

describe('authored paper projection', () => {
  it('maps all four source corners to uneven perspective paper exactly', () => {
    const q = [
      { x: 31, y: 315 },
      { x: 351, y: 317 },
      { x: 369, y: 665 },
      { x: 15, y: 661 },
    ] as const;
    const m = paperTransform(q);
    expect(m).not.toBeNull();
    const v = m?.slice(9, -1).split(',').map(Number) ?? [];
    const points = [
      [0, 0],
      [FOLIO_WIDTH, 0],
      [FOLIO_WIDTH, FOLIO_HEIGHT],
      [0, FOLIO_HEIGHT],
    ];
    points.forEach(([x, y], i) => {
      const z = v[3] * x + v[7] * y + v[15];
      expect((v[0] * x + v[4] * y + v[12]) / z).toBeCloseTo(q[i].x, 6);
      expect((v[1] * x + v[5] * y + v[13]) / z).toBeCloseTo(q[i].y, 6);
    });
  });
  it('rejects inverted, degenerate or nonfinite projection; immediate subscription reentry', () => {
    const a = { x: 0, y: 0 },
      b = { x: 1, y: 0 },
      c = { x: 1, y: 1 },
      d = { x: 0, y: 1 };
    expect(paperTransform([a, c, b, d])).toBeNull();
    expect(paperTransform([a, a, a, a])).toBeNull();
    expect(paperTransform([a, b, { x: NaN, y: 1 }, d])).toBeNull();
    const signal = createFolioProjectionSignal();
    const seen: unknown[] = [];
    const p = { paper: [a, b, c, d] as const, keep: a, release: b, putBack: c };
    signal.publish(p);
    const off = signal.subscribe((x) => seen.push(x));
    signal.publish(null);
    off();
    signal.publish(p);
    expect(seen).toEqual([p, null]);
  });
});
