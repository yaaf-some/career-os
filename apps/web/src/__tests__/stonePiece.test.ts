import { expect, it } from 'vitest';
import { type KitPart, type KitPiece, mergeKit } from '../app/world/stage/engine/glbKit';

const part: KitPart = {
  position: new Float32Array(9),
  normal: new Float32Array(9),
  paint: new Float32Array(9),
  ao: new Float32Array(3),
  index: new Uint32Array([0, 1, 2]),
};
const piece = (name: string): [string, KitPiece] => [
  name,
  { name, parts: { paint: part }, anchors: {}, triangles: 1 },
];

it('marks rock and beach pieces as stone and leaves timber alone', () => {
  const names = ['ls:rock_a', 'ls:sea_stack_b', 'ls:cliff_corner', 'ls:wreck_hull', 'bw:cottage'];
  const merged = mergeKit(
    new Map(names.map(piece)),
    names.map((name) => ({ piece: name, at: [0, 0, 0] })),
  );
  expect([...(merged.parts.paint.stone ?? [])].filter((_, i) => i % 3 === 0)).toEqual([1, 1, 1, 0, 0]);
});
