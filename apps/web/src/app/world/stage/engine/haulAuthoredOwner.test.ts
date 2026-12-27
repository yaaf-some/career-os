import { readFileSync } from 'node:fs';
import { uniform } from 'three/tsl';
import {
  Color,
  Group,
  type Mesh,
  PerspectiveCamera,
  Raycaster,
  Texture,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHaulSession } from '../../haulSession';
import { readKit } from '../pipelineGlb';
import { createAuthoredHaul, type HaulPresentation } from '../shaders/haulAuthored';
import { pickDockFish } from './dockFishPick';

const record = (jobId: string, occurrence: string, band: HaulPresentation['band']): HaulPresentation => ({
  jobId,
  occurrence,
  band,
  title: 'Identical role',
  company: 'Fixture',
});
const A = record('A', 'old-A', 90),
  B = record('B', 'held-B', 80),
  C = record('C', 'new-C', 60),
  A2 = record('A', 're-stowed-A', 70);
afterEach(() => vi.restoreAllMocks());

async function rigFixture() {
  const real = await readKit(
    Uint8Array.from(readFileSync('public/models/receiving.2c163ddef3af.glb')).buffer,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: () => Promise.resolve([]) },
  });
  const atlas = new Texture({ close: vi.fn() });
  const brush = new Texture();
  const group = new Group();
  const rig = createAuthoredHaul(
    {
      uLampColor: uniform(new Color(0xffffff)),
      uLampPower: uniform(1),
      uDay: uniform(0.5),
      uSunDir: uniform(new Vector3(0, 1, 0)),
      uSkyHor: uniform(new Color(0x668899)),
      brushTex: brush,
    },
    { kit: real, atlas, dispose: () => atlas.dispose() },
    group,
  );
  const session = createHaulSession();
  const sync = () => {
    const v = session.snapshot();
    const records = [A, B, C, A2];
    rig.setSlots(
      v.slots.map(Boolean),
      v.selection?.slot ?? null,
      v.slots.map((slot) =>
        slot
          ? (records.find((r) => r.jobId === slot.jobId && r.occurrence === slot.occurrence) ?? null)
          : null,
      ),
    );
  };
  const step = (dt = 0.016, still = false) => {
    rig.update(dt, still);
    group.updateMatrixWorld(true);
  };
  const fish = rig.fishMeshes[0];
  const ray = new Raycaster(),
    camera = new PerspectiveCamera(55, 1, 0.01, 10);
  const solids: Mesh[] = [];
  group.traverse((o) => {
    if ('isMesh' in o) solids.push(o as Mesh);
  });
  const centre = () => fish.localToWorld(fish.geometry.boundingBox!.getCenter(new Vector3()));
  const rayAt = (point: Vector3) => {
    camera.position.copy(point).add(new Vector3(0, 0.56, 0.2));
    camera.lookAt(point);
    camera.updateMatrixWorld();
    return pickDockFish(ray, new Vector2(0, 0), camera, solids);
  };
  const dispose = () => {
    rig.dispose();
    brush.dispose();
  };
  return { session, sync, step, fish, centre, rayAt, dispose, rig, group };
}
describe('actual decoded receiving mesh exact occurrence owner', () => {
  it('retires old inspected A before a newly assigned slot can be selected, then seats C', async () => {
    const f = await rigFixture();
    try {
      f.session.reconcile([A, B]);
      f.session.open();
      f.sync();
      f.step();
      expect(f.fish.geometry.name).toBe('haul_grade_90');
      expect(f.rayAt(f.centre())).toBe(0);
      expect(f.session.select(0, f.session.snapshot().revision)).toBe(true);
      f.sync();
      f.step(0.5);
      const oldPoint = f.centre();
      expect(f.rayAt(oldPoint)).toBe(0);
      f.session.reconcile([B, C]);
      f.sync();
      // No old visible shape or current-revision pick, even before the next animation frame.
      expect(f.fish.visible).toBe(false);
      expect(f.rayAt(oldPoint)).not.toBe(0);
      f.step();
      expect(f.fish.visible).toBe(false);
      expect(f.rayAt(f.centre())).not.toBe(0);
      f.step(0.5);
      expect(f.fish.visible).toBe(true);
      expect(f.fish.geometry.name).toBe('haul_grade_60');
      expect(f.rayAt(f.centre())).toBe(0);
      expect(f.session.begin(0, f.session.snapshot().revision, 3)).toBe(true);
      expect(f.session.snapshot().selection?.catch).toEqual({ jobId: 'C', occurrence: 'new-C' });
    } finally {
      f.dispose();
    }
  });
  it('external turnover while returning and reentry keeps new slot hidden until actual seat', async () => {
    const f = await rigFixture();
    try {
      f.session.reconcile([A, B]);
      f.session.open();
      f.sync();
      f.step();
      f.session.select(0, f.session.snapshot().revision);
      f.sync();
      f.step(0.5);
      f.session.putBack();
      f.sync();
      f.step(0.016);
      const oldPoint = f.centre();
      f.session.reconcile([B, C]);
      f.sync();
      f.session.close();
      f.sync();
      f.session.open();
      f.sync();
      expect(f.fish.visible).toBe(false);
      expect(f.rayAt(oldPoint)).not.toBe(0);
      f.step(0.5);
      expect(f.fish.visible).toBe(true);
      expect(f.fish.geometry.name).toBe('haul_grade_60');
      expect(f.rayAt(f.centre())).toBe(0);
    } finally {
      f.dispose();
    }
  });
  it('same job re-stow generation is a different visual owner, keyboard intent waits for the empty cradle', async () => {
    const f = await rigFixture();
    try {
      f.session.reconcile([A, B]);
      f.session.open();
      f.sync();
      f.step();
      f.session.select(0, f.session.snapshot().revision);
      f.sync();
      f.step(0.5);
      f.session.reconcile([B, A2]);
      f.sync();
      expect(f.fish.visible).toBe(false);
      expect(f.session.select(0, f.session.snapshot().revision)).toBe(true);
      f.sync();
      f.step(0.016);
      expect(f.fish.visible).toBe(false);
      expect(f.rayAt(f.centre())).not.toBe(0);
      // Reduced-motion still returns the retired empty cradle before the new identity is moved.
      f.step(0.016, true);
      expect(f.fish.visible).toBe(true);
      expect(f.fish.geometry.name).toBe('haul_grade_70');
      expect(f.fish.parent?.position.toArray().map((v) => Math.round(v * 1000))).toEqual([500, 1132, -2599]);
      f.step(0.016, true);
      expect(f.fish.parent?.position.toArray().map((v) => Math.round(v * 1000))).toEqual([780, 1186, -2145]);
      expect(f.session.snapshot().selection?.catch).toEqual({ jobId: 'A', occurrence: 're-stowed-A' });
    } finally {
      f.dispose();
    }
  });
  it('only exact acknowledged generation starts nonpickable outcome; stale projection cannot revive it', async () => {
    const f = await rigFixture();
    try {
      f.session.reconcile([A, B]);
      f.session.open();
      f.sync();
      f.step();
      f.session.select(0, f.session.snapshot().revision);
      f.sync();
      f.step(0.5);
      expect(f.rig.beginOutcome({ jobId: 'A', occurrence: 'other' }, 'hold')).toBe(false);
      expect(f.group.getObjectByName('haul-resolved-fish')).toBeUndefined();
      expect(f.rig.beginOutcome(A, 'hold')).toBe(true);
      expect(f.fish.visible).toBe(false);
      const resolving = f.group.getObjectByName('haul-resolved-fish');
      expect(resolving).toBeTruthy();
      expect(f.rig.beginOutcome(A, 'back')).toBe(false);
      // Old cache notification cannot re-expose the exact durable retired occurrence.
      f.sync();
      f.step(0.1);
      expect(f.fish.visible).toBe(false);
      expect(f.rayAt(f.centre())).not.toBe(0);
      f.session.reconcile([B, C]);
      f.sync();
      f.step(0.3);
      expect(f.fish.visible).toBe(false);
      f.step(2);
      expect(f.group.getObjectByName('haul-resolved-fish')).toBeUndefined();
      f.step(0.5);
      expect(f.fish.geometry.name).toBe('haul_grade_60');
      expect(f.fish.visible).toBe(true);
    } finally {
      f.dispose();
    }
  });
});
