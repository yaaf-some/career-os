/**
 * The Boat by night, drawn live with three.js (ADR-044, W2). Loaded with `import()` from `Stage.tsx`
 * only, so three.js stays out of the first load and in its own chunk.
 *
 * The scene is study 2's night frame split into five painted layers (`frame.ts`), each a flat
 * plane under an orthographic camera, with the light that makes it live added in TSL: the water
 * shimmers, the surface rolls where the sea is seen from below, the boat bobs and rolls, the
 * lantern flickers and throws its reflection (the one the split lost), the lighthouse breathes, and
 * a band of mist drifts along the horizon. Every layer sways a little by its depth.
 *
 * `WebGPURenderer` picks WebGPU where the browser has it and falls back to WebGL 2 by itself;
 * `forceWebGL` asks for WebGL 2 straight away, so the fallback can be tried on a phone that has
 * WebGPU.
 */

import {
  clamp,
  exp,
  float,
  mx_noise_float,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  AdditiveBlending,
  type Blending,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NormalBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  WebGPURenderer,
} from 'three/webgpu';
import belowUrl from '../art/boat-night-below.webp';
import boatUrl from '../art/boat-night-boat.webp';
import farUrl from '../art/boat-night-far.webp';
import seaUrl from '../art/boat-night-sea.webp';
import skyUrl from '../art/boat-night-sky.webp';
import { bob, LAYERS, type LayerName, type Rect, SPOTS, sway, view } from './frame';

const URLS: Record<LayerName, string> = {
  sky: skyUrl,
  sea: seaUrl,
  far: farUrl,
  below: belowUrl,
  boat: boatUrl,
};

export type Backend = 'webgpu' | 'webgl2';

export type SceneOptions = {
  /** Reduce Motion: draw one still frame, then only again when the screen changes size. */
  still: boolean;
  /** Skip WebGPU and use the WebGL 2 fallback. */
  forceWebGL: boolean;
  /** Initial lamp RGB colour (0..1), defaults to amber. */
  lamp?: readonly [number, number, number];
  /** The first frame is on the screen: the poster can go. */
  onShown: () => void;
  /** The GPU dropped the scene (a lost device or context): show the poster again. */
  onLost: () => void;
  /** About once a second while running: frames drawn in the last second. */
  onFps?: (fps: number) => void;
};

export type BoatScene = {
  backend: Backend;
  resize: (width: number, height: number) => void;
  setLamp: (rgb: readonly [number, number, number]) => void;
  flare: () => void;
  dispose: () => void;
};

/** Frame pixels (y down) to scene units (y up): the scene works in frame pixels. */
const at = (x: number, y: number) => ({ x, y: -y });

function plane(rect: Rect, material: MeshBasicNodeMaterial, order: number) {
  const mesh = new Mesh(new PlaneGeometry(rect.w, rect.h), material);
  const c = at(rect.x + rect.w / 2, rect.y + rect.h / 2);
  mesh.position.set(c.x, c.y, 0);
  mesh.renderOrder = order;
  return mesh;
}

function flat(material: MeshBasicNodeMaterial, blending: Blending = NormalBlending) {
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = blending;
  return material;
}

async function loadTextures(): Promise<Record<LayerName, Texture>> {
  const loader = new TextureLoader();
  const entries = await Promise.all(
    LAYERS.map(async ({ name }) => {
      const tex = await loader.loadAsync(URLS[name]);
      tex.colorSpace = SRGBColorSpace;
      // Drawn near 1:1 or larger, so no mipmaps: a third less GPU memory and no blur.
      tex.generateMipmaps = false;
      tex.minFilter = LinearFilter;
      tex.magFilter = LinearFilter;
      return [name, tex] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<LayerName, Texture>;
}

/** Starts the scene in `host`. Throws if neither WebGPU nor WebGL 2 can run; the poster stays. */
export async function startBoatScene(host: HTMLElement, opts: SceneOptions): Promise<BoatScene> {
  const renderer = new WebGPURenderer({ antialias: false, alpha: false, forceWebGL: opts.forceWebGL });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  let lost = false;
  renderer.onDeviceLost = () => {
    lost = true;
    renderer.setAnimationLoop(null);
    opts.onLost();
  };
  const [textures] = await Promise.all([loadTextures(), renderer.init()]);
  const backend: Backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

  const scene = new Scene();
  const camera = new OrthographicCamera(0, 1, 0, -1, -10, 10);
  const t = uniform(0);
  const flicker = uniform(1);
  const initialLamp = opts.lamp ?? [1, 0.62, 0.24];
  const lampColor = uniform(vec3(initialLamp[0], initialLamp[1], initialLamp[2]));
  const flareMul = uniform(1);

  const rect = (name: LayerName) => (LAYERS.find((l) => l.name === name) as (typeof LAYERS)[number]).rect;
  const swayGroups: { group: Group; depth: number }[] = [];
  const swayed = (depth: number) => {
    const group = new Group();
    scene.add(group);
    swayGroups.push({ group, depth });
    return group;
  };
  const depthOf = (name: LayerName) => (LAYERS.find((l) => l.name === name) as (typeof LAYERS)[number]).depth;

  // 1. Sky with the moon: opaque, still.
  const skyMat = new MeshBasicNodeMaterial({ colorNode: texture(textures.sky) });
  skyMat.depthTest = false;
  skyMat.depthWrite = false;
  swayed(depthOf('sky')).add(plane(rect('sky'), skyMat, 0));

  // 2. The sea seen from above. Under the horizon the reflections shimmer: thin rows slide sideways,
  // more toward the viewer. The near mist above the horizon stays put.
  {
    const r = rect('sea');
    const horizonV = 1 - (SPOTS.horizon - r.y) / r.h;
    const v = uv().y;
    const water = smoothstep(float(horizonV - 0.01), float(horizonV - 0.07), v);
    const near = clamp(float(1).sub(v.div(horizonV)), 0, 1);
    const dx = sin(v.mul(310).add(t.mul(1.7)))
      .mul(0.0007)
      .add(sin(v.mul(97).sub(t.mul(0.6))).mul(0.0009))
      .mul(near.mul(1.6).add(0.25))
      .mul(water);
    const mat = flat(new MeshBasicNodeMaterial());
    const tex = texture(textures.sea, uv().add(vec2(dx, 0)));
    mat.colorNode = tex.rgb;
    mat.opacityNode = tex.a;
    swayed(depthOf('sea')).add(plane(r, mat, 1));
  }

  // 3. Far mist banks, the headland, the lighthouse and the rocks, then the lighthouse lamp.
  {
    const far = swayed(depthOf('far'));
    const mat = flat(new MeshBasicNodeMaterial());
    const tex = texture(textures.far);
    mat.colorNode = tex.rgb;
    mat.opacityNode = tex.a;
    far.add(plane(rect('far'), mat, 2));

    const lamp = flat(new MeshBasicNodeMaterial(), AdditiveBlending);
    const d = uv().sub(0.5).mul(2);
    const breathe = sin(t.mul(0.9)).mul(0.25).add(0.75);
    lamp.colorNode = vec3(1, 0.66, 0.32);
    lamp.opacityNode = exp(d.dot(d).mul(-5)).mul(breathe).mul(0.45);
    far.add(plane({ x: SPOTS.lighthouse.x - 40, y: SPOTS.lighthouse.y - 40, w: 80, h: 80 }, lamp, 3));
  }

  // 4. A band of mist that drifts slowly along the horizon, in front of the headland's foot.
  {
    const band = { x: -40, y: SPOTS.horizon - 150, w: 2000, h: 250 };
    const mat = flat(new MeshBasicNodeMaterial());
    const p = uv()
      .mul(vec2(3.2, 1.4))
      .add(vec2(t.mul(0.008), t.mul(0.003)));
    const n = mx_noise_float(p).mul(0.5).add(0.5);
    const n2 = mx_noise_float(p.mul(2.3).add(vec2(t.mul(0.011), 0)))
      .mul(0.5)
      .add(0.5);
    const v = uv().y;
    const fall = smoothstep(0, 0.35, v).mul(smoothstep(1, 0.55, v));
    mat.colorNode = vec3(0.66, 0.76, 0.77);
    mat.opacityNode = smoothstep(0.35, 0.85, n.mul(0.7).add(n2.mul(0.3)))
      .mul(fall)
      .mul(0.28);
    swayed(0.3).add(plane(band, mat, 4));
  }

  // 5. Below the surface: the top edge rolls, and the light shafts under the boat breathe.
  {
    const r = rect('below');
    const u = uv().x;
    const v = uv().y;
    const edgeV = 1 - (SPOTS.waterline - r.y) / r.h;
    const band = smoothstep(float(edgeV - 0.12), float(edgeV - 0.01), v);
    const dy = sin(u.mul(31).add(t.mul(0.9)))
      .mul(0.0055)
      .add(sin(u.mul(13).sub(t.mul(0.55))).mul(0.004))
      .mul(band);
    const tex = texture(textures.below, uv().add(vec2(0, dy)));
    const shaft = smoothstep(0.32, 0.45, u)
      .mul(smoothstep(0.62, 0.5, u))
      .mul(smoothstep(0.35, 0.95, v));
    const glow = sin(u.mul(42).sub(t.mul(0.45)))
      .mul(0.5)
      .add(0.5)
      .mul(shaft)
      .mul(0.07);
    const mat = flat(new MeshBasicNodeMaterial());
    mat.colorNode = tex.rgb.mul(float(1).add(glow));
    mat.opacityNode = tex.a;
    swayed(depthOf('below')).add(plane(r, mat, 5));
  }

  // 6. The boat rocks about its keel, with its lantern; its reflection rides the water below it.
  const boatSway = swayed(depthOf('boat'));
  const boat = new Group();
  const pivot = at(SPOTS.pivot.x, SPOTS.pivot.y);
  boat.position.set(pivot.x, pivot.y, 0);
  boatSway.add(boat);
  {
    const r = rect('boat');
    const mat = flat(new MeshBasicNodeMaterial());
    const tex = texture(textures.boat);
    mat.colorNode = tex.rgb;
    mat.opacityNode = tex.a;
    const hull = plane(r, mat, 7);
    hull.position.x -= pivot.x;
    hull.position.y -= pivot.y;
    boat.add(hull);

    const glow = flat(new MeshBasicNodeMaterial(), AdditiveBlending);
    const d = uv().sub(0.5).mul(2);
    glow.colorNode = lampColor;
    glow.opacityNode = exp(d.dot(d).mul(-4.2)).mul(flicker).mul(flareMul).mul(0.32);
    const lantern = plane({ x: SPOTS.lantern.x - 120, y: SPOTS.lantern.y - 120, w: 240, h: 240 }, glow, 8);
    lantern.position.x -= pivot.x;
    lantern.position.y -= pivot.y;
    boat.add(lantern);
  }
  const reflection = new Group();
  boatSway.add(reflection);
  {
    const w = 84;
    const h = 64;
    const mat = flat(new MeshBasicNodeMaterial(), AdditiveBlending);
    const p = uv().sub(0.5).mul(vec2(2, 2));
    // Broken warm streaks: an ellipse cut into rows that wobble and drift down.
    const rows = sin(
      uv()
        .y.mul(26)
        .add(t.mul(2.1))
        .add(sin(uv().x.mul(9).add(t.mul(1.3))).mul(1.4)),
    );
    const streak = smoothstep(0.35, 0.95, rows);
    const fade = exp(p.x.mul(p.x).mul(-6).sub(p.y.mul(p.y).mul(2.2)));
    mat.colorNode = lampColor;
    mat.opacityNode = streak.mul(fade).mul(flicker).mul(flareMul).mul(0.55);
    reflection.add(plane({ x: SPOTS.reflection.x - w / 2, y: SPOTS.reflection.y - h / 2, w, h }, mat, 6));
  }

  // Under the opaque sky nothing shows, but a resize can draw one frame before the camera moves.
  renderer.setClearColor(0x253851, 1);

  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');

  let width = 0;
  let height = 0;
  const resize = (w: number, h: number) => {
    if (w <= 0 || h <= 0 || (w === width && h === height)) return;
    width = w;
    height = h;
    renderer.setSize(w, h, true);
    const v = view(w, h);
    camera.left = v.x;
    camera.right = v.x + v.w;
    camera.top = -v.y;
    camera.bottom = -(v.y + v.h);
    camera.updateProjectionMatrix();
    if (opts.still) draw(0);
  };

  let flareStart = -1;
  const pose = (s: number) => {
    t.value = s;
    const k = sway(s);
    for (const { group, depth } of swayGroups) group.position.set(k.x * depth, -k.y * depth, 0);
    const b = bob(s);
    boat.position.y = pivot.y - b.y;
    boat.rotation.z = b.roll;
    reflection.position.y = -b.y * 0.6;
    flicker.value =
      0.86 + 0.08 * Math.sin(s * 7.3) * Math.sin(s * 2.9 + 1.1) + 0.06 * Math.sin(s * 17.1 + Math.sin(s * 3));
    if (flareStart >= 0) {
      const dt = s - flareStart;
      if (dt >= 0 && dt < 1.8) {
        flareMul.value = 1 + 1.2 * Math.sin((dt / 1.8) * Math.PI);
      } else {
        flareStart = -1;
        flareMul.value = 1;
      }
    }
  };

  let shown = false;
  let lastSeconds = 0;
  const draw = (s: number) => {
    if (lost) return;
    lastSeconds = s;
    pose(s);
    renderer.render(scene, camera);
    if (!shown) {
      shown = true;
      opts.onShown();
    }
  };

  resize(host.clientWidth, host.clientHeight);

  let frames = 0;
  let since = performance.now();
  if (opts.still) {
    draw(0);
  } else {
    const start = performance.now();
    renderer.setAnimationLoop((now: number) => {
      draw((now - start) / 1000);
      frames++;
      if (now - since >= 1000) {
        opts.onFps?.(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
    });
  }

  return {
    backend,
    resize,
    setLamp: (rgb) => {
      lampColor.value.set(rgb[0], rgb[1], rgb[2]);
      if (opts.still) draw(0);
    },
    flare: () => {
      if (opts.still) return;
      flareStart = lastSeconds;
    },
    dispose: () => {
      renderer.setAnimationLoop(null);
      scene.traverse((o) => {
        if (o instanceof Mesh) {
          o.geometry.dispose();
          (o.material as MeshBasicNodeMaterial).dispose();
        }
      });
      for (const tex of Object.values(textures)) tex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
