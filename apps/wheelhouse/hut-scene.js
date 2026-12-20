/* The foreman's hut, in WebGL: the painted interior (lit by its two lamps from Marigold normals, shifting with Marigold
   depth as you look around) in front of a living harbour seen through the window. All text and touch targets are HTML (hut.js).
   Camera: orthographic, 1 unit = 1 CSS pixel, y down; every element is placed in the interior painting's own pixels. */
import * as THREE from './vendor/three.module.js';

const PW = 1672,
  PH = 941;
/* the window panes (keyed out of the painting) in painting pixels */
const WIN = { x0: 612, y0: 122, x1: 1087, y1: 530 };
/* the harbour painting seen through the window: which part of it fills the window, and how big it is */
const HARBOUR = {
  src: 'p/bellwatch-inbound.webp',
  dayStar: 'p/bay-first-light.webp',
  fx: 0.62,
  fy: 0.5,
  scale: 0.56,
};
/* lamps inside the hut, in painting pixels, with strength */
const LAMPS = [
  [490, 292, 1.0],
  [1445, 432, 1.15],
];
/* lamps in the harbour (fractions of its painting): x, y, size */
const GLOWS = [
  [0.71, 0.16, 1.0],
  [0.53, 0.55, 0.7],
  [0.71, 0.55, 0.7],
  [0.867, 0.526, 0.8],
  [0.15, 0.5, 1.1],
];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reducedMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

export async function startHarbour(canvas, opts = {}) {
  const FLAT = /[?&]flat=/.test(location.search);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (_e) {
    return null;
  }
  renderer.setClearColor(0x0d1417, 1);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 400, 400, 0, -2000, 2000);
  camera.position.z = 1000;
  const U = {
    time: { value: 0 },
    day: { value: 0 },
    look: { value: new THREE.Vector2(0, 0) },
    fog: { value: 0.18 },
    rain: { value: 0 },
    storm: { value: 0 },
  };
  const loader = new THREE.TextureLoader();
  const load = (url, color = true) =>
    new Promise((res, rej) =>
      loader.load(
        url,
        (t) => {
          t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.anisotropy = 4;
          res(t);
        },
        undefined,
        rej,
      ),
    );
  const VERT =
    'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
  const base = { transparent: true, depthTest: false, depthWrite: false };
  const quad = (mat, order) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.renderOrder = order;
    m.frustumCulled = false;
    scene.add(m);
    return m;
  };
  const softTex = (stops) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [o, col] of stops) g.addColorStop(o, col);
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const glowTex = softTex([
    [0, 'rgba(255,226,170,1)'],
    [0.18, 'rgba(255,190,100,.7)'],
    [0.5, 'rgba(255,150,60,.2)'],
    [1, 'rgba(255,130,40,0)'],
  ]);

  const [harbourTex, dayTex, trawlerTex, plateTex, nrmTex, depTex] = await Promise.all([
    load(HARBOUR.src),
    load(HARBOUR.dayStar),
    load('L/trawler-mid.webp'),
    load('H/foreman.webp'),
    FLAT ? null : load('H/foreman-nrm.webp', false).catch(() => null),
    FLAT ? null : load('H/foreman-dep.webp', false).catch(() => null),
  ]);

  /* ---- the harbour through the window: dusk painting rippled in the water, first-light painting crossfades in by day ---- */
  const harbourMat = new THREE.ShaderMaterial({
    ...base,
    uniforms: {
      map: { value: harbourTex },
      map2: { value: dayTex },
      time: U.time,
      day: U.day,
      storm: U.storm,
    },
    vertexShader: VERT,
    fragmentShader: `
      uniform sampler2D map, map2; uniform float time, day, storm; varying vec2 vUv;
      void main(){
        vec2 uv = vUv; float v = 1.0 - uv.y;
        float w = smoothstep(0.60, 0.68, v);
        float d = max(v - 0.62, 0.0);
        uv.x += w * (0.0012 + d * 0.004) * sin(v * 150.0 + time * 1.25 + uv.x * 26.0);
        uv.y += w * 0.0014 * sin(v * 95.0 - time * 0.85 + uv.x * 21.0);
        vec4 a = texture2D(map, uv);
        vec4 b = texture2D(map2, uv);
        vec3 c = mix(a.rgb, b.rgb, day);
        float sp = pow(max(0.0, sin(uv.x * 420.0 + time * 2.0 + sin(v * 230.0)) * sin(v * 520.0 - time * 1.6)), 14.0);
        c += w * sp * 0.28 * vec3(1.0, 0.72, 0.38) * smoothstep(0.1, 0.6, a.r + a.g * 0.4) * (1.0 - day);
        // a storm greys and darkens the whole view
        float g = dot(c, vec3(0.3, 0.55, 0.15));
        c = mix(c, vec3(g) * vec3(0.78, 0.86, 0.95) * 0.82, storm * 0.7);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const harbour = quad(harbourMat, 1);

  /* ---- sprites in the harbour: the moored trawler, boats arriving, lamp glows ---- */
  const spriteMat = (tex) =>
    new THREE.ShaderMaterial({
      ...base,
      uniforms: { map: { value: tex }, fade: { value: 1 }, dim: { value: 1 }, day: U.day },
      vertexShader: VERT,
      fragmentShader: `
        uniform sampler2D map; uniform float fade, dim, day; varying vec2 vUv;
        void main(){
          vec4 c = texture2D(map, vUv);
          c.rgb *= dim * (1.0 + day * 0.18);
          gl_FragColor = vec4(c.rgb, c.a * fade);
          #include <colorspace_fragment>
        }`,
    });
  const trawler = quad(spriteMat(trawlerTex), 3);
  const arrivals = [0, 1, 2].map((i) => {
    const m = quad(spriteMat(trawlerTex), 2);
    m.userData.i = i;
    m.visible = false;
    return m;
  });
  const glows = GLOWS.map(([fx, fy, size]) => {
    const m = quad(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      4,
    );
    m.userData = { fx, fy, size, ph: fx * 17 + fy * 5 };
    return m;
  });

  /* ---- weather over the window: drifting fog, rain when CI is red ---- */
  const weatherMat = new THREE.ShaderMaterial({
    ...base,
    uniforms: { time: U.time, fog: U.fog, rain: U.rain, storm: U.storm, day: U.day },
    vertexShader: VERT,
    fragmentShader: `
      uniform float time, fog, rain, storm, day; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ return 0.55 * n(p) + 0.3 * n(p * 2.1 + 7.0) + 0.15 * n(p * 4.3 + 3.0); }
      void main(){
        vec2 uv = vUv;
        float f = fbm(uv * vec2(3.0, 2.0) + vec2(time * 0.012, 0.0));
        float low = smoothstep(0.25, 1.0, 1.0 - uv.y) * 0.5 + 0.5;
        float a = fog * (0.45 + f * 0.85) * low;
        vec3 col = mix(vec3(0.42, 0.52, 0.62), vec3(0.82, 0.86, 0.9), day);
        col = mix(col, vec3(0.30, 0.34, 0.40), storm * 0.7);
        // rain: slanted falling streaks
        vec2 p = vec2(uv.x * 70.0 + uv.y * 9.0, uv.y * 6.0);
        float id = floor(p.x);
        float col2 = fract(p.x);
        float yy = fract(p.y + time * (1.1 + h(vec2(id, 1.0))) + h(vec2(id, 2.0)) * 9.0);
        float streak = smoothstep(0.0, 0.03, col2 - 0.42) * smoothstep(0.58, 0.45, col2) * smoothstep(0.0, 0.5, yy) * smoothstep(0.9, 0.5, yy);
        float r = streak * rain * step(0.55, h(vec2(id, 3.0)));
        gl_FragColor = vec4(mix(col, vec3(0.78, 0.84, 0.9), r), clamp(a + r * 0.5, 0.0, 0.92));
        #include <colorspace_fragment>
      }`,
  });
  const weather = quad(weatherMat, 5);

  /* ---- the interior: painted, keyed at the panes, lit by its own lamps from Marigold normals ---- */
  const lit = !!nrmTex;
  const lampVecs = LAMPS.map(([x, y, s]) => new THREE.Vector3(x / PW, 1 - y / PH, s));
  const plateMat = new THREE.ShaderMaterial({
    ...base,
    defines: { LIT: lit ? 1 : 0 },
    uniforms: {
      map: { value: plateTex },
      nrm: { value: nrmTex },
      dep: { value: depTex },
      time: U.time,
      day: U.day,
      trim: { value: 0 },
      look: U.look,
      lamps: { value: lampVecs },
      flick: { value: [1, 1] },
    },
    vertexShader: VERT,
    fragmentShader: `
      uniform sampler2D map, nrm, dep; uniform float time, day, trim; uniform vec2 look; uniform vec3 lamps[2]; uniform float flick[2];
      varying vec2 vUv;
      void main(){
        vec2 uv = vUv;
        #if LIT
        // Marigold depth (1 = far): near things slide a little more than far ones as you look around
        float near = 1.0 - texture2D(dep, uv).r;
        uv += vec2(look.x * 0.010, look.y * 0.005) * (near - 0.35);
        #endif
        vec4 c = texture2D(map, uv);
        vec3 col = c.rgb;
        #if LIT
        vec3 n = normalize(texture2D(nrm, uv).rgb * 2.0 - 1.0);
        vec3 key = normalize(vec3(0.5 + look.x * 0.3, 0.45 + look.y * 0.2, 0.62));
        float dusk = (dot(n, key) - key.z) * 0.30 * (1.0 - day * 0.5);
        vec3 warm = vec3(0.0);
        for (int i = 0; i < 2; i++) {
          vec3 d = vec3((lamps[i].x - uv.x) * 1.777, lamps[i].y - uv.y, 0.09);
          float r = length(d.xy);
          warm += vec3(1.0, 0.64, 0.3) * max(dot(n, normalize(d)), 0.0) * lamps[i].z * flick[i] / (1.0 + r * r * 14.0);
        }
        col = c.rgb * (1.0 + dusk) + c.rgb * warm * 0.55 * (1.0 - day * 0.55);
        #endif
        // first light: lift and cool the room a little
        col = mix(col, col * vec3(1.16, 1.14, 1.08) + vec3(0.02, 0.03, 0.05), day);
        // on a wide screen the painting can be a little shorter than the window: its top and bottom edges melt into the room
        float edge = smoothstep(0.0, 0.05, vUv.y) * smoothstep(0.0, 0.05, 1.0 - vUv.y);
        gl_FragColor = vec4(col, c.a * mix(1.0, edge, trim));
        #include <colorspace_fragment>
      }`,
  });
  const plate = quad(plateMat, 10);
  /* warm lamp pools: soft additive glows over the two lamps inside */
  const innerGlows = LAMPS.map(([x, y, s]) => {
    const m = quad(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      11,
    );
    m.userData = { x, y, s, ph: x * 0.013 };
    return m;
  });

  /* ---- placement ---- */
  let V = { s: 1, ox: 0, oy: 0, vw: 400, vh: 400 };
  let world = { boats: 0, ci: 'green', day: 0 };
  const P = (px, py) => [V.ox + px * V.s, V.oy + py * V.s]; // painting px -> screen
  const place = (m, cxp, cyp, wp, hp) => {
    const [x, y] = P(cxp, cyp);
    m.position.set(x, V.vh - y, m.renderOrder);
    m.scale.set(wp * V.s, hp * V.s, 1);
  };
  /* harbour painting: size and where it sits behind the window, in painting px */
  const hw = PW * HARBOUR.scale * 1.0,
    hh = PH * HARBOUR.scale;
  const hcx = (WIN.x0 + WIN.x1) / 2 + (0.5 - HARBOUR.fx) * hw,
    hcy = (WIN.y0 + WIN.y1) / 2 + (0.5 - HARBOUR.fy) * hh;
  const hx = (f) => hcx - hw / 2 + f * hw,
    hy = (f) => hcy - hh / 2 + f * hh;

  /* hut.js keeps one view object ({s, ox, oy, vw, vh}) and changes it as you look around; resize() follows the window */
  function setView(v) {
    V = v;
    resize();
  }
  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(V.vw, V.vh, false);
    camera.right = V.vw;
    camera.top = V.vh;
    camera.updateProjectionMatrix();
  }
  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr());

  let dirty = true,
    last = performance.now(),
    t = 0,
    raf = 0,
    still = false;
  const lookT = new THREE.Vector2(0, 0);
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const reduced = reducedMQ.matches;
    if (!reduced) t += dt;
    U.time.value = t;
    U.look.value.x += (lookT.x - U.look.value.x) * 0.08;
    U.look.value.y += (lookT.y - U.look.value.y) * 0.08;
    // weather from CI health
    const target =
      world.ci === 'red'
        ? { fog: 0.55, rain: 1, storm: 1 }
        : world.ci === 'amber'
          ? { fog: 0.4, rain: 0.35, storm: 0.3 }
          : { fog: 0.16, rain: 0, storm: 0 };
    U.fog.value += (target.fog - U.fog.value) * 0.03;
    U.rain.value += (target.rain - U.rain.value) * 0.03;
    U.storm.value += (target.storm - U.storm.value) * 0.03;
    U.day.value += (world.day - U.day.value) * 0.06;

    place(harbour, hcx, hcy, hw, hh);
    // moored trawler, bobbing
    const bob = reduced ? 0 : Math.sin(t * 0.8) * 2.2 * 1;
    const tw = 0.33 * hw;
    place(trawler, hx(0.5), hy(0.82) + bob, tw, tw * (886 / 1343));
    trawler.rotation.z = reduced ? 0 : Math.sin(t * 0.65) * 0.012;
    trawler.material.uniforms.dim.value = 1 - U.storm.value * 0.25;
    // boats arriving: one per open job, sliding in along the far water
    for (const a of arrivals) {
      const i = a.userData.i;
      a.visible = i < world.boats;
      if (!a.visible) continue;
      const p = reduced ? 0.55 : (t * 0.011 + i * 0.37) % 1;
      const fx = 1.05 - p * 0.95,
        sw = 0.15 * hw * (1 - i * 0.12);
      place(
        a,
        hx(fx),
        hy(0.66 - i * 0.015) + (reduced ? 0 : Math.sin(t * 0.7 + i) * 1.4),
        sw,
        sw * (886 / 1343),
      );
      a.material.uniforms.fade.value = Math.min(1, p * 8, (1 - p) * 8) * 0.95;
      a.material.uniforms.dim.value = 0.62;
    }
    for (const g of glows) {
      const d = g.userData;
      const fl = reduced ? 1 : 0.84 + 0.1 * Math.sin(t * 5.3 + d.ph) + 0.06 * Math.sin(t * 13.1 + d.ph * 2.1);
      place(g, hx(d.fx), hy(d.fy), hw * 0.085 * d.size, hw * 0.085 * d.size);
      g.material.opacity = 0.62 * fl * (1 - 0.7 * U.day.value) * (1 - 0.5 * U.storm.value);
    }
    // weather overlay covers the window
    place(weather, (WIN.x0 + WIN.x1) / 2, (WIN.y0 + WIN.y1) / 2, WIN.x1 - WIN.x0 + 16, WIN.y1 - WIN.y0 + 16);
    // the room
    place(plate, PW / 2, PH / 2, PW, PH);
    plateMat.uniforms.trim.value = V.s * PH < V.vh - 2 ? 1 : 0;
    const fl = reduced
      ? [1, 1]
      : [0.9 + 0.07 * Math.sin(t * 4.1) + 0.03 * Math.sin(t * 11.3), 0.96 + 0.03 * Math.sin(t * 2.3)];
    plateMat.uniforms.flick.value = fl;
    innerGlows.forEach((g, k) => {
      const d = g.userData;
      place(g, d.x, d.y, 360 * d.s, 360 * d.s);
      g.material.opacity =
        (0.34 + (k === 0 ? 0.04 : 0.02) * Math.sin(t * 4.1 + k)) * fl[k] * (1 - 0.8 * U.day.value);
    });
    renderer.render(scene, camera);
    opts.onFrame?.(dt);
  }
  raf = requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  });
  void dirty;
  void still;

  return {
    setView,
    resize,
    setWorld(w) {
      world = { ...world, ...w };
    },
    setLook(x, y) {
      lookT.set(clamp(x, -1, 1), clamp(y, -1, 1));
    },
    lit,
    renderer,
  };
}
