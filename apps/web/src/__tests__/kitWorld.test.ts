import { describe, expect, it } from 'vitest';
import type { KitPart, KitPiece } from '@/app/world/stage/engine/glbKit';
import { checkKitBudget, planKitWorld, TOWN_BUDGET } from '@/app/world/stage/engine/kitWorld';

// A one-triangle piece with an anchor, enough to test placement, chunking and instancing.
function piece(name: string, triangles = 1): KitPiece {
  const n = triangles * 3;
  const part: KitPart = {
    position: new Float32Array(n * 3).map((_, i) => (i % 3 === 0 ? (i / 3) % 3 : 0)),
    normal: new Float32Array(n * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)),
    paint: new Float32Array(n * 3).fill(0.5),
    ao: new Float32Array(n).fill(1),
    index: new Uint32Array(Array.from({ length: n }, (_, i) => i)),
  } as KitPart;
  return { name, parts: { paint: part }, anchors: { top: [0, 2, 0] }, triangles };
}
const kit = (...names: string[]) => new Map(names.map((n) => [n, piece(n)]));
const at = (x: number, z = 0) => ({ piece: 'crate', at: [x, 0, z] });

describe('kit worlds', () => {
  it('merges a few placements into one chunk and scales them', () => {
    const plan = planKitWorld(kit('crate'), { pieces: [at(0), { ...at(10), scale: 2 }] });
    expect(plan.chunks).toHaveLength(1);
    expect(plan.instanced).toHaveLength(0);
    expect(plan.triangles).toBe(2);
    expect(plan.anchors.map((a) => a.at[1])).toEqual([2, 4]);
  });

  it('instances a piece placed often, merges the rest', () => {
    const many = Array.from({ length: 30 }, (_, i) => at(i));
    const plan = planKitWorld(kit('crate', 'hut'), { pieces: [...many, { piece: 'hut', at: [0, 0, 5] }] });
    expect(plan.instanced.map((i) => [i.piece, i.count])).toEqual([['crate', 30]]);
    expect(plan.instanced[0].matrices).toHaveLength(30 * 16);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0].triangles).toBe(1);
  });

  it('splits far-apart placements into chunks with their own culling sphere', () => {
    const plan = planKitWorld(kit('crate'), { pieces: [at(0), at(100)], cell: 20 });
    expect(plan.chunks).toHaveLength(2);
    for (const c of plan.chunks) expect(c.sphere[3]).toBeGreaterThan(0);
  });

  it('keeps skipped pieces as anchors only', () => {
    const plan = planKitWorld(kit('crate'), { pieces: [at(0)], skip: ['crate'] });
    expect(plan.chunks).toHaveLength(0);
    expect(plan.anchors).toHaveLength(1);
  });

  it('reports pieces and towns over budget', () => {
    const big = new Map([['crate', piece('crate', 4_000)]]);
    const problems = checkKitBudget(
      planKitWorld(big, { pieces: [at(0), at(1), at(2), at(3), at(4)] }),
      TOWN_BUDGET,
    );
    expect(problems.some((p) => p.startsWith('piece crate'))).toBe(true);
    expect(problems.some((p) => p.startsWith('placed'))).toBe(true);
    expect(checkKitBudget(planKitWorld(kit('crate'), { pieces: [at(0)] }))).toEqual([]);
  });

  it('builds chunk LOD meshes and drops culled pieces from LOD chunks', () => {
    const pieces = new Map([
      ['cliff', piece('cliff', 100)],
      ['cliff_lod1', piece('cliff_lod1', 30)],
      ['tuft', piece('tuft', 20)],
    ]);
    const plan = planKitWorld(pieces, {
      pieces: [
        { piece: 'cliff', at: [0, 0, 0] },
        { piece: 'tuft', at: [2, 0, 0] },
      ],
      lods: {
        cliff: { lodPiece: 'cliff_lod1', lodDistance: 40 },
        tuft: { cullDistance: 30 },
      },
    });
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0].triangles).toBe(120);
    expect(plan.chunks[0].lod?.distance).toBe(40);
    expect(plan.chunks[0].lod?.triangles).toBe(30);
    expect(plan.chunks[0].cullDistance).toBeUndefined();
    expect(plan.perPiece.cliff.lodPiece).toBe('cliff_lod1');
    expect(plan.perPiece.cliff.lodTriangles).toBe(30);
    expect(plan.lodTriangles).toBe(50);
  });

  it('attaches LOD meshes and centers to instanced pieces', () => {
    const pieces = new Map([
      ['pine', piece('pine', 72)],
      ['pine_lod1', piece('pine_lod1', 28)],
    ]);
    const many = Array.from({ length: 24 }, (_, i) => ({ piece: 'pine', at: [i, 1, 2] }));
    const plan = planKitWorld(pieces, {
      pieces: many,
      lods: { pine: { lodPiece: 'pine_lod1', lodDistance: 42, cullDistance: 120 } },
    });
    expect(plan.instanced).toHaveLength(1);
    expect(plan.instanced[0].lod?.distance).toBe(42);
    expect(plan.instanced[0].lod?.triangles).toBe(24 * 28);
    expect(plan.instanced[0].cullDistance).toBe(120);
    expect(plan.instanced[0].centers).toHaveLength(24 * 3);
    expect(plan.lodTriangles).toBe(24 * 28);
  });

  it('checks LOD ratio and LOD total triangle budgets', () => {
    const pieces = new Map([
      ['cliff', piece('cliff', 100)],
      ['cliff_lod1', piece('cliff_lod1', 80)],
    ]);
    const plan = planKitWorld(pieces, {
      pieces: [{ piece: 'cliff', at: [0, 0, 0] }],
      lods: { cliff: { lodPiece: 'cliff_lod1', lodDistance: 40 } },
    });
    const problems = checkKitBudget(plan, {
      ...TOWN_BUDGET,
      maxLodRatio: 0.65,
      maxLodTriangles: 50,
    });
    expect(problems.some((p) => p.includes('LOD (cliff_lod1)'))).toBe(true);
    expect(problems.some((p) => p.includes('placed LOD 80 triangles'))).toBe(true);
  });

  it('throws when a configured lodPiece is missing', () => {
    expect(() =>
      planKitWorld(kit('crate'), {
        pieces: [at(0)],
        lods: { crate: { lodPiece: 'missing_lod1', lodDistance: 40 } },
      }),
    ).toThrow(/no LOD piece "missing_lod1"/);
  });
});
