/**
 * What the `?measure` speed test turns off in the live scene. Scenery is marked with
 * `userData.measure` where it is built; a hidden part moves to a layer the camera does not draw, so
 * code that toggles `visible` each frame cannot bring it back.
 */
import {
  type DirectionalLight,
  type Material,
  type Mesh,
  MeshBasicNodeMaterial,
  type Node,
  type Object3D,
  type Scene,
} from 'three/webgpu';
import type { MeasureSwitch } from '../measure';
import type { BayRenderPipeline } from './shaders/renderPipeline';

const DRAWN = 0;
const HIDDEN = 1;

export function createMeasureSwitches(parts: {
  scene: Scene;
  sea: Mesh;
  sun: DirectionalLight;
  pipeline: BayRenderPipeline;
}) {
  const { scene, sea, sun, pipeline } = parts;
  const fogged = scene as Scene & { fogNode?: Node | null };
  const hidden = new Set<Object3D>();
  let flatSea: MeshBasicNodeMaterial | null = null;
  let original: { sea: Material | Material[]; fog: Node | null | undefined; shadows: boolean } | null = null;

  function restore() {
    for (const o of hidden) o.layers.set(DRAWN);
    hidden.clear();
    if (!original) return;
    sea.material = original.sea;
    fogged.fogNode = original.fog;
    sun.castShadow = original.shadows;
    original = null;
    pipeline.setFeatures({ smoothing: true, glow: true });
  }

  return {
    supports(off: MeasureSwitch) {
      if (off === 'shadows') return sun.castShadow || original?.shadows === true;
      if (off === 'smoothing' || off === 'glow') return pipeline.pipeline !== null;
      return true;
    },
    /** Turns one part off with all the others on; `null` puts everything back. */
    apply(off: MeasureSwitch | null) {
      restore();
      if (!off) return;
      original = { sea: sea.material, fog: fogged.fogNode, shadows: sun.castShadow };
      if (off === 'sea') {
        flatSea ??= new MeshBasicNodeMaterial({ color: 0x0b2a33 });
        sea.material = flatSea;
      }
      if (off === 'sky') fogged.fogNode = null;
      if (off === 'shadows') sun.castShadow = false;
      if (off === 'smoothing') pipeline.setFeatures({ smoothing: false, glow: true });
      if (off === 'glow') pipeline.setFeatures({ smoothing: true, glow: false });
      if (off === 'sky' || off === 'far' || off === 'cliffs') {
        const marked: Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.measure === off) marked.push(o);
        });
        for (const root of marked) {
          root.traverse((o) => {
            o.layers.set(HIDDEN);
            hidden.add(o);
          });
        }
      }
    },
    dispose() {
      flatSea?.dispose();
    },
  };
}
