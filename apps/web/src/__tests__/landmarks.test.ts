import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { describe, expect, it, vi } from 'vitest';
import village from '@/app/world/stage/models/sunken-layout.json';
import {
  BELLWATCH_LAYOUT,
  buildLandmarks,
  loadLandmarks,
  MILLHAVEN_LAYOUT,
} from '@/app/world/stage/shaders/landmarks';

// The painted Bellwatch and Millhaven models (docs/design/model-style.md).
const MODELS = resolve(__dirname, '../../public/models');
const glb = (id: 'bellwatch' | 'millhaven') =>
  new Uint8Array(readFileSync(resolve(MODELS, manifest.assets[id].export.file.split('/').pop() as string)));

describe('landmark models', () => {
  it('rejects a valid same-length landmark asset whose bytes do not match its manifest binding', async () => {
    const bw = glb('bellwatch');
    // Alter ignored generator metadata, not the envelope or geometry. The old loader still builds it.
    const marker = new TextEncoder().encode('career-os assets');
    const at = bw.findIndex((_, i) => marker.every((byte, j) => bw[i + j] === byte));
    expect(at).toBeGreaterThan(20);
    bw[at] = 'C'.charCodeAt(0);
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(Uint8Array.from(url.includes('bellwatch') ? bw : glb('millhaven')).buffer),
      ),
    );
    try {
      await expect(loadLandmarks()).rejects.toThrow(/digest mismatch/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('builds both towns from the exports the asset manifest names', async () => {
    const m = await buildLandmarks(glb('bellwatch'), glb('millhaven'));

    // Budgets from the style note: one draw per material, a landmark town up to 18k triangles.
    expect(m.bellwatch.triangles).toBeGreaterThan(4000);
    expect(m.bellwatch.triangles).toBeLessThanOrEqual(18_000);
    expect(m.millhaven.triangles).toBeGreaterThan(4000);
    expect(m.millhaven.triangles).toBeLessThanOrEqual(18_000);
    // The per-piece and per-town budget (kitWorld TOWN_BUDGET) replaces the old combined-bytes cap;
    // file size is gated per model by scripts/budget.mjs.
    expect(m.problems).toEqual([]);

    for (const g of [m.bellwatch.paint, m.millhaven.paint, m.millhaven.wheel]) {
      for (const name of ['position', 'normal', 'aPaint', 'aAo']) expect(g.getAttribute(name)).toBeDefined();
      const ao = g.getAttribute('aAo').array as Float32Array;
      expect(Math.min(...ao)).toBeGreaterThanOrEqual(0.2);
      expect(Math.max(...ao)).toBeLessThanOrEqual(1.001);
    }
    expect(m.bellwatch.glow).not.toBeNull();
    expect(m.millhaven.glow).not.toBeNull();

    // The game moves the lighthouse beam, the hearth smoke and the mill stack smoke to these.
    const bw = m.bellwatch.anchors.map((a) => a.key);
    expect(bw).toEqual(expect.arrayContaining(['beacon', 'chimney_0']));
    const beacon = m.bellwatch.anchors.find((a) => a.key === 'beacon')?.at ?? [0, 0, 0];
    expect(beacon[1]).toBeGreaterThan(3);
    expect(m.millhaven.anchors.map((a) => a.key)).toContain('stack:stack_smoke');
  });

  it('still draws props that cross the default instancing threshold', async () => {
    const layout = BELLWATCH_LAYOUT as (typeof BELLWATCH_LAYOUT)[number][];
    const original = layout.length;
    try {
      layout.push(...Array(24).fill(layout[0]));
      const { bellwatch } = await buildLandmarks(glb('bellwatch'), glb('millhaven'));
      expect(((bellwatch.paint.index?.count ?? 0) + (bellwatch.glow?.index?.count ?? 0)) / 3).toBe(
        bellwatch.triangles,
      );
    } finally {
      layout.length = original;
    }
  });

  it('keeps every Millhaven layout piece in the kit and near the town', async () => {
    const m = await buildLandmarks(glb('bellwatch'), glb('millhaven'));
    m.millhaven.paint.computeBoundingBox();
    const box = m.millhaven.paint.boundingBox;
    expect(box).not.toBeNull();
    if (!box) return;
    // CONTENT_TOWN-relative; the yard runs onto the mill-grove plateau behind it.
    expect(box.min.x).toBeGreaterThan(-8);
    expect(box.max.x).toBeLessThan(9);
    expect(box.min.z).toBeGreaterThan(-7);
    expect(box.max.z).toBeLessThan(6);
    expect(box.min.y).toBeGreaterThan(-0.6);
    expect(new Set(MILLHAVEN_LAYOUT.map((e) => e.piece)).size).toBeGreaterThanOrEqual(12);
  });
});

describe('Sunken Sun model', () => {
  it('builds the village with its lantern glow and a bounded size', async () => {
    const { buildSunken } = await import('@/app/world/stage/shaders/sunkenGlb');
    const file = manifest.assets.sunken.export.file.split('/').pop() as string;
    const m = await buildSunken(new Uint8Array(readFileSync(resolve(MODELS, file))));
    expect(m.paint.getAttribute('aPaint')).toBeDefined();
    expect(m.glow).not.toBeNull();
    expect(m.triangles).toBeLessThanOrEqual(7000);
    expect(m.perPiece.villa.count).toBe(5);
    expect(m.far.perPiece.distant_house.count).toBe(7);
    expect(m.perPiece.turn_stairs.count).toBe(2);
    expect(m.far.perPiece.turn_stairs_slope.count).toBe(2);
    expect(m.far.perPiece.flight_slope.count).toBe(1);
    expect(m.far.perPiece.quay_stairs_slope.count).toBe(1);
    const homes = village.pieces.filter((p) => p.piece === 'villa' || p.piece === 'high_house');
    const floors = homes.map((p) => p.at[1]);
    expect(Math.max(...floors) - Math.min(...floors)).toBeGreaterThan(1.5);
    expect(m.far.triangles).toBeLessThan(m.triangles);
    expect(m.beacon?.[1]).toBeCloseTo(3.95);
    expect(m.far.beacon).toEqual(m.beacon);
  });
});

describe('Last Watch model', () => {
  it('builds the lighthouse with its lantern glow and beacon anchor', async () => {
    const { buildLastWatch } = await import('@/app/world/stage/shaders/landmarks');
    const file = manifest.assets.lastwatch.export.file.split('/').pop() as string;
    const m = await buildLastWatch(new Uint8Array(readFileSync(resolve(MODELS, file))));
    expect(m.paint.getAttribute('aPaint')).toBeDefined();
    expect(m.glow).not.toBeNull();
    expect(m.beacon?.[1]).toBeCloseTo(5.53);
    expect(m.far.beacon).toEqual(m.beacon);
    expect(m.triangles).toBeLessThanOrEqual(8000);
    expect(m.far.triangles).toBeLessThan(m.triangles);
    expect(m.far.perPiece.climb_far.count).toBe(1);
    expect(m.far.perPiece.distant_tower.count).toBe(1);
    for (const level of [m, m.far]) {
      expect((level.paint.index?.count ?? 0) + (level.glow.index?.count ?? 0)).toBe(level.triangles * 3);
    }
  });

  it('steps a hamlet down the rise to two sheds on a wharf beside the stair landing', async () => {
    const layout = (await import('@/app/world/stage/models/lastwatch-layout.json')).default.pieces;
    const homes = layout.filter((p) => p.piece.startsWith('cottage_'));
    expect(homes.length).toBeGreaterThanOrEqual(4);
    expect(new Set(homes.map((p) => p.at[1])).size).toBeGreaterThanOrEqual(3);
    const sheds = layout.filter((p) => p.piece.startsWith('shed_'));
    expect(sheds).toHaveLength(2);
    const landing = layout.find((p) => p.piece === 'landing');
    const wharf = layout.find((p) => p.piece === 'wharf');
    if (!landing || !wharf) throw new Error('no landing or wharf');
    // The wharf deck runs 4 units left of its origin and 0.66 either side, level with the landing.
    expect(wharf.at[1]).toBe(landing.at[1]);
    expect(Math.abs(wharf.at[0] - (landing.at[0] - 0.47))).toBeLessThan(0.05);
    expect(wharf.at[2] - 0.66).toBeLessThan(landing.at[2] + 0.56);
    for (const shed of sheds) {
      expect(shed.at[1]).toBe(wharf.at[1]);
      expect(shed.at[0]).toBeGreaterThan(wharf.at[0] - 4);
      expect(shed.at[0]).toBeLessThan(wharf.at[0]);
      expect(Math.abs(shed.at[2] - wharf.at[2])).toBeLessThan(0.3);
    }
  });
});

describe('Millhaven working shore (S8-05)', () => {
  const at = (piece: string) => MILLHAVEN_LAYOUT.filter((p) => p.piece === piece);

  it('has two arched sheds and a longer quay', () => {
    expect(at('boatshed')).toHaveLength(1);
    expect(at('netshed')).toHaveLength(1);
    const quay = at('pier_edge').map((p) => p.at[0]);
    // The old shore ran from -3.6 to 4.0 around the berth; this one is nearly twice as long.
    const wheelBay = at('wheelhouse')[0].at[0] + 1.5;
    expect(Math.min(...quay) - 1).toBeLessThanOrEqual(-6);
    expect(wheelBay).toBeGreaterThan(8);
  });

  it('stands the wheel clear of the quay deck and in front of the plateau', () => {
    const [wheel] = at('wheel');
    const deckEnd = Math.max(...at('pier_edge').map((p) => p.at[0] + 1));
    expect(wheel.at[0] - 1.5).toBeGreaterThanOrEqual(deckEnd - 0.3);
    expect(wheel.at[2]).toBeGreaterThanOrEqual(2.5);
  });

  it('smokes from both shed chimneys', async () => {
    const m = await buildLandmarks(glb('bellwatch'), glb('millhaven'));
    const smoke = m.millhaven.anchors.filter((a) => a.key === 'stack:stack_smoke');
    expect(smoke.length).toBeGreaterThanOrEqual(2);
    for (const stack of smoke.slice(0, 2)) expect(stack.at[1]).toBeLessThan(4);
  });
});
