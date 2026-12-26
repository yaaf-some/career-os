import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Object3D } from 'three/webgpu';
import {
  AmbientLight,
  Box3,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  LoadingManager,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PointLight,
  Raycaster,
  Scene,
  type Texture,
  TextureLoader,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { SLOTS, type SlotId, type WorkCatch } from '../workbenchState';
import { bootRenderer } from './engine/boot';

const ease = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
type FishRig = {
  root: Group;
  shadow: Mesh;
  target: Vector3;
  slot: SlotId;
  velocity: Vector3;
  phase: number;
  size: number;
};
export type BenchScene = {
  setItems(items: readonly WorkCatch[]): void;
  setSelected(id: string | null): void;
  begin(id: string, x: number, y: number): boolean;
  pick(x: number, y: number): string | null;
  move(x: number, y: number): SlotId | null;
  end(): void;
  dispose(): void;
  project(): Record<string, { x: number; y: number }>;
};
type Options = {
  host: HTMLElement;
  items: readonly WorkCatch[];
  still: boolean;
  forceWebGL: boolean;
  stub: boolean;
  signal: AbortSignal;
  onFailure: (reason: string) => void;
  onFrame: (data: {
    backend: string;
    p95: number;
    draws: number;
    triangles: number;
    frames: number;
    project: Record<string, { x: number; y: number }>;
  }) => void;
};

const makeStub = () => {
  const root = new Group();
  root.name = 'CatchWorkbench';
  const mat = new MeshStandardMaterial({ color: 0x70503a });
  const deck = new Mesh(new BoxGeometry(3, 0.13, 1.7), mat);
  deck.position.y = 1;
  root.add(deck);
  for (let i = 0; i < SLOTS.length; i++) {
    const anchor = new Group();
    anchor.name = SLOTS[i];
    if (i < 3) anchor.position.set((i - 1) * 0.82, 1.09, 0.5);
    else if (i < 5) anchor.position.set((i - 3) * 0.8 - 0.55, 1.17, -0.17);
    else anchor.position.set((i - 6) * 0.78, 1.13, -0.62);
    root.add(anchor);
    const tray = new Mesh(
      new BoxGeometry(0.68, 0.1, 0.33),
      new MeshStandardMaterial({ color: i < 3 ? 0x9a7a4b : i < 5 ? 0x456d63 : 0x6a5c47 }),
    );
    tray.position.copy(anchor.position);
    tray.position.y -= 0.06;
    root.add(tray);
  }
  const floor = new Mesh(new BoxGeometry(10, 0.1, 10), mat);
  floor.position.y = -0.05;
  root.add(floor);
  const camera = new Group();
  camera.name = 'camera_hint';
  camera.position.set(0, 2.7, 3.7);
  root.add(camera);
  return root;
};
function contactTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  gradient.addColorStop(0, 'rgba(13,20,18,.48)');
  gradient.addColorStop(1, 'rgba(13,20,18,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}
export async function startWorkbenchScene(opts: Options): Promise<BenchScene> {
  const boot = await bootRenderer({
    forceWebGL: opts.forceWebGL,
    onLost: () => opts.onFailure('Workbench graphics interrupted'),
  });
  const { renderer, backend } = boot;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.7));
  renderer.setClearColor(0x233633, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.domElement.className = 'wb-canvas';
  opts.host.appendChild(renderer.domElement);
  const scene = new Scene();
  scene.background = new Color(0x263b38);
  scene.add(new HemisphereLight(0xd4dad7, 0x29342d, 0.85), new AmbientLight(0xbfa178, 0.22));
  const key = new DirectionalLight(0xfad2a0, 2.3);
  key.position.set(-2.6, 4, 2.1);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -2.4;
  key.shadow.camera.right = 2.4;
  key.shadow.camera.top = 2.4;
  key.shadow.camera.bottom = -2.4;
  key.shadow.bias = -0.0005;
  const lamp = new PointLight(0xffbd66, 5.5, 2.65, 2);
  lamp.position.set(-1.5, 1.6, -0.35);
  scene.add(lamp);
  scene.add(key);
  const fill = new DirectionalLight(0x9ec6de, 0.8);
  fill.position.set(3, 4, -5);
  scene.add(fill);
  const camera = new PerspectiveCamera(44, 1, 0.08, 60),
    target = new Vector3(0, 1, 0);
  if (opts.signal.aborted) {
    boot.dispose();
    renderer.domElement.remove();
    throw Error('Workbench closed');
  }
  const manager = new LoadingManager();
  let resourceFailed = false;
  manager.onError = () => {
    resourceFailed = true;
  };
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
  const ownedRoots = new Set<Object3D>();
  const releasedGeometry = new Set<BufferGeometry>();
  const releasedMaterial = new Set<Material>();
  const releasedTexture = new Set<Texture>();
  const ownedTextures = new Set<Texture>();
  let releasedCount = 0;
  opts.host.dataset.textureOwned = '0';
  opts.host.dataset.textureReleased = '0';
  const releaseTexture = (t: Texture) => {
    if (!releasedTexture.has(t)) {
      releasedTexture.add(t);
      t.dispose();
      opts.host.dataset.textureReleased = String(++releasedCount);
    }
  };

  let abandoned = false;
  const releaseRoot = (r: Object3D) =>
    r.traverse((n) => {
      if (!(n instanceof Mesh)) return;
      if (!releasedGeometry.has(n.geometry)) {
        releasedGeometry.add(n.geometry);
        n.geometry.dispose();
      }
      for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
        if (releasedMaterial.has(m)) continue;
        releasedMaterial.add(m);
        for (const v of Object.values(m))
          if (v && typeof v === 'object' && 'isTexture' in v) releaseTexture(v as Texture);
        m.dispose();
      }
    });
  const loadRoot = async (url: string) => {
    const r = (await loader.loadAsync(url)).scene;
    if (abandoned) releaseRoot(r);
    else ownedRoots.add(r);
    return r;
  };
  const stop = () => {
    if (abandoned) return;
    abandoned = true;
    for (const r of ownedRoots) releaseRoot(r);
    ownedRoots.clear();
    for (const texture of ownedTextures) releaseTexture(texture);
    ownedTextures.clear();
    opts.host.dataset.textureOwned = '0';
    boot.dispose();
    renderer.domElement.remove();
  };
  const textureLoader = new TextureLoader(manager);
  const originalLoad = textureLoader.load.bind(textureLoader);
  textureLoader.load = (url, onLoad, onProgress, onError) => {
    const tex = originalLoad(url, onLoad, onProgress, onError);
    if (abandoned) releaseTexture(tex);
    else {
      ownedTextures.add(tex);
      opts.host.dataset.textureOwned = String(ownedTextures.size);
    }
    return tex;
  };
  manager.addHandler(/(?:workbench(?:-context)?|catch-fish)-pilot-texture-\d+\.jpg$/, textureLoader);
  let failLoad: (reason: Error) => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    failLoad = reject;
  });
  const closeWhileLoading = () => {
    stop();
    failLoad(Error('Workbench closed'));
  };
  opts.signal.addEventListener('abort', closeWhileLoading, { once: true });
  const watchdog = window.setTimeout(() => {
    stop();
    failLoad(Error('Workbench assets unavailable'));
  }, 7000);
  let root: Group;
  let fishSource: Group;
  let context: Group | null;
  try {
    [root, fishSource, context] = await Promise.race([
      Promise.all([
        opts.stub ? Promise.resolve(makeStub()) : loadRoot('/models/workbench-pilot.glb'),
        loadRoot('/models/catch-fish-pilot.glb'),
        opts.stub ? Promise.resolve(null) : loadRoot('/models/workbench-context-pilot.glb'),
      ]),
      cancelled,
    ]);
    if (resourceFailed) throw Error('Workbench textures unavailable');
  } catch (e) {
    stop();
    throw e;
  } finally {
    window.clearTimeout(watchdog);
    opts.signal.removeEventListener('abort', closeWhileLoading);
  }
  if (context) scene.add(context);
  scene.add(root);
  for (const obj of [root, context])
    obj?.traverse((o) => {
      if (o instanceof Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });

  root.updateMatrixWorld(true);
  const anchors = new Map<SlotId, Vector3>();
  for (const id of SLOTS) {
    const node = root.getObjectByName(id);
    if (!node) {
      stop();
      throw Error('Missing workbench support ' + id);
    }
    anchors.set(id, node.getWorldPosition(new Vector3()));
  }
  const hint = root.getObjectByName('camera_hint');
  const hintPos = hint?.getWorldPosition(new Vector3()) ?? new Vector3(0, 2.8, 4);
  target.set(0, [...anchors.values()].reduce((s, p) => s + p.y, 0) / anchors.size, 0.04);
  const direction = hintPos.clone().sub(target).normalize();
  const close = new Vector3(),
    far = new Vector3();
  const positions = [...anchors.values()];
  const fitCamera = () => {
    const w = Math.max(1, opts.host.clientWidth),
      h = Math.max(1, opts.host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const portrait = w / h < 0.8;
    direction.copy(
      portrait ? new Vector3(-2.6, 2.7, 1.45).normalize() : new Vector3(-0.9, 2.6, 2.9).normalize(),
    );
    let dist = 2.1;
    for (let i = 0; i < 80; i++) {
      close.copy(target).addScaledVector(direction, dist);
      camera.position.copy(close);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      if (
        positions.every((p) =>
          [-0.34, 0.34].every((dx) =>
            [-0.16, 0.16].every((dz) => {
              const q = p
                .clone()
                .add(new Vector3(dx, 0.22, dz))
                .project(camera);
              return Math.abs(q.x) < 0.91 && Math.abs(q.y) < 0.83;
            }),
          ),
        )
      )
        break;
      dist *= 1.055;
    }
    far
      .copy(close)
      .addScaledVector(direction, Math.min(2.2, dist * 0.44))
      .add(new Vector3(0.36, 0.12, 0));
  };
  fitCamera();
  const resize = new ResizeObserver(fitCamera);
  resize.observe(opts.host);
  const shadowTexture = contactTexture(),
    rigs = new Map<string, FishRig>();
  const raycaster = new Raycaster(),
    ndc = new Vector2();
  const boardHighlight = new Mesh(
    new PlaneGeometry(0.62, 0.34),
    new MeshBasicMaterial({ color: 0xe9bd69, transparent: true, opacity: 0.16, depthWrite: false }),
  );
  boardHighlight.rotation.x = -Math.PI / 2;
  boardHighlight.visible = false;
  scene.add(boardHighlight);
  const box = new Box3().setFromObject(fishSource);
  const fishSize = box.getSize(new Vector3()),
    fishCenter = box.getCenter(new Vector3());
  const sizeFor = (score: number | null | undefined) =>
    Math.min(0.7, Math.max(0.48, 0.48 + ((score ?? 65) - 60) * 0.0068));
  const setItems = (items: readonly WorkCatch[]) => {
    for (const [id, rig] of rigs)
      if (!items.some((i) => i.job.id === id)) {
        scene.remove(rig.root, rig.shadow);
        rigs.delete(id);
        rig.shadow.geometry.dispose();
        (rig.shadow.material as MeshBasicMaterial).dispose();
      }
    for (const item of items) {
      const anchor = anchors.get(item.slot)!;
      let rig = rigs.get(item.job.id);
      if (!rig) {
        const mesh = fishSource.clone(true),
          size = sizeFor(item.job.matchScore),
          scale = size / Math.max(fishSize.x, 0.001);
        mesh.scale.setScalar(scale);
        mesh.position.set(-fishCenter.x * scale, -box.min.y * scale, -fishCenter.z * scale);
        const holder = new Group();
        holder.userData.jobId = item.job.id;
        mesh.rotation.y = -0.32;
        holder.add(mesh);
        mesh.traverse((o) => {
          if (o instanceof Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        holder.position.copy(anchor);
        holder.position.y += opts.still ? 0 : 0.27;
        const shadow = new Mesh(
          new PlaneGeometry(size * 1.15, size * 0.69),
          new MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
        );
        shadow.rotation.x = -Math.PI / 2;
        scene.add(holder, shadow);
        rig = {
          root: holder,
          shadow,
          target: anchor.clone(),
          slot: item.slot,
          velocity: new Vector3(),
          phase: 0,
          size,
        };
        rigs.set(item.job.id, rig);
      }
      if (rig.slot !== item.slot) {
        rig.slot = item.slot;
        rig.target.copy(anchor);
        rig.phase = 0;
      }
    }
  };
  setItems(opts.items);
  let carrying: string | null = null,
    selected: string | null = null,
    hover: SlotId | null = null;
  let dragPlane = new Plane(new Vector3(0, 1, 0), -1.35);
  const inputRay = (x: number, y: number) => {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((x - rect.left) / rect.width) * 2 - 1, (-(y - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  };
  const pick = (x: number, y: number) => {
    inputRay(x, y);
    const hits = raycaster.intersectObjects(
      [...rigs.values()].map((r) => r.root),
      true,
    );
    for (const hit of hits) {
      let node: Object3D | null = hit.object;
      while (node) {
        if (typeof node.userData.jobId === 'string') return node.userData.jobId;
        node = node.parent;
      }
    }
    return null;
  };
  const project = () => {
    const rect = renderer.domElement.getBoundingClientRect(),
      out: Record<string, { x: number; y: number }> = {};
    const add = (id: string, p: Vector3) => {
      const q = p.clone().project(camera);
      out[id] = {
        x: rect.left + (q.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-q.y * 0.5 + 0.5) * rect.height,
      };
    };
    for (const [id, p] of anchors) add(id, p);
    for (const [id, r] of rigs) add(id, r.root.position.clone().add(new Vector3(0, 0.09, 0)));
    return out;
  };
  const begin = (id: string, x: number, y: number) => {
    const r = rigs.get(id);
    if (!r || carrying) return false;
    carrying = id;
    selected = id;
    dragPlane = new Plane(new Vector3(0, 1, 0), -(anchors.get(r.slot)!.y + 0.34));
    r.target.copy(r.root.position);
    r.target.y = anchors.get(r.slot)!.y + 0.34;
    inputRay(x, y);
    return true;
  };
  const move = (x: number, y: number) => {
    if (!carrying) return null;
    const r = rigs.get(carrying)!;
    inputRay(x, y);
    const hit = raycaster.ray.intersectPlane(dragPlane, new Vector3());
    if (hit) {
      r.target.set(clamp(hit.x, -1.65, 1.65), hit.y, clamp(hit.z, -1.05, 1.15));
    }
    const pts = project();
    let best: SlotId | null = null,
      dist = Infinity;
    for (const id of SLOTS) {
      const p = pts[id];
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < dist) {
        dist = d;
        best = id;
      }
    }
    const threshold = clamp(renderer.domElement.clientWidth * 0.09, 27, 65);
    hover = dist <= threshold ? best : null;
    boardHighlight.visible = hover !== null;
    if (hover) {
      boardHighlight.position.copy(anchors.get(hover)!);
      boardHighlight.position.y += 0.015;
    }
    return hover;
  };
  const end = () => {
    if (carrying) {
      const rig = rigs.get(carrying);
      if (rig) rig.target.copy(anchors.get(rig.slot)!);
    }
    carrying = null;
    hover = null;
    boardHighlight.visible = false;
  };
  let began = performance.now(),
    last = began,
    lastEmit = began,
    frameCount = 0,
    frameMs: number[] = [];
  boot.startLoop((now) => {
    const rawMs = Math.max(0, now - last);
    const dt = clamp(rawMs / 1000, 0, 0.05);
    last = now;
    const travel = opts.still ? 1 : ease(clamp((now - began) / 1150, 0, 1));
    camera.position.copy(far).lerp(close, travel);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    for (const [id, r] of rigs) {
      // Critically damped spring. The held fish lags slightly and tilts with
      // movement; on drop gravity-like settle keeps its support datum exact.
      const displacement = r.target.clone().sub(r.root.position);
      if (opts.still) {
        r.root.position.copy(r.target);
        r.velocity.set(0, 0, 0);
      } else {
        const stiffness = carrying === id ? 90 : 65,
          damping = carrying === id ? 16 : 17;
        r.velocity.addScaledVector(displacement, stiffness * dt).multiplyScalar(Math.exp(-damping * dt));
        r.root.position.addScaledVector(r.velocity, dt);
        if (displacement.length() < 0.002 && r.velocity.length() < 0.015) {
          r.root.position.copy(r.target);
          r.velocity.set(0, 0, 0);
        }
      }
      const held = carrying === id;
      r.root.rotation.z = opts.still ? 0 : clamp(-r.velocity.x * 0.09, -0.23, 0.23);
      r.root.rotation.x = opts.still ? 0 : clamp(r.velocity.z * 0.09, -0.17, 0.17);
      if (!held && r.root.position.distanceTo(r.target) < 0.01) r.root.rotation.set(0, 0, 0);
      const tail = r.root.getObjectByName('tail_pivot');
      if (tail)
        tail.rotation.y = opts.still ? 0 : Math.sin(now * 0.016) * Math.min(0.2, r.velocity.length() * 0.08);
      const anchor = anchors.get(r.slot)!;
      r.shadow.position.set(r.root.position.x, anchor.y + 0.006, r.root.position.z);
      (r.shadow.material as MeshBasicMaterial).opacity = Math.max(
        0.15,
        (id === selected ? 1 : 0.85) - (r.root.position.y - anchor.y) * 1.8,
      );
    }
    renderer.render(scene, camera);
    frameCount++;
    if (rawMs > 0) frameMs.push(rawMs);
    if (frameMs.length > 180) frameMs.shift();
    if (now - lastEmit > 300) {
      lastEmit = now;
      const sorted = [...frameMs].sort((a, b) => a - b);
      opts.onFrame({
        backend,
        p95: sorted[Math.floor((sorted.length - 1) * 0.95)] ?? 0,
        draws: renderer.info?.render?.drawCalls ?? 0,
        triangles: renderer.info?.render?.triangles ?? 0,
        frames: frameCount,
        project: project(),
      });
    }
  });
  return {
    setItems,
    setSelected: (id) => {
      selected = id;
    },
    begin,
    pick,
    move,
    end,
    project,
    dispose: () => {
      resize.disconnect();
      releaseRoot(scene);
      stop();
      if (!releasedTexture.has(shadowTexture)) shadowTexture.dispose();
    },
  };
}
