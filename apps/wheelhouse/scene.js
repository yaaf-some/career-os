/* WaterLine Wheelhouse — the WebGL world.
   Painted plates cut into depth layers (sky / back / subject), a rippling water shader, lamp glows,
   steam, fog, and a hand-painted trawler. All text and interaction stays in HTML (app.js).
   Camera: orthographic, 1 world unit = 1 CSS pixel, so DOM hotspots on the subject layer line up exactly. */
import * as THREE from './vendor/three.module.js';

const WL = window.WL,
  G = window.WLG;
const ids = WL.stops.map((s) => s.id);
const N = ids.length;
const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reducedMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

function main() {
  const canvas = $('#gl');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (_e) {
    document.documentElement.classList.add('no-gl');
    return;
  }
  renderer.setClearColor(0x0b1a2a, 1);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-200, 200, 200, -200, -2000, 2000);
  camera.position.z = 1000;

  const U = { time: { value: 0 }, theme: { value: 0 }, look: { value: new THREE.Vector2(0, 0) } };
  const loader = new THREE.TextureLoader();
  const loadTex = (url) =>
    new Promise((res, rej) =>
      loader.load(
        url,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          res(t);
        },
        undefined,
        rej,
      ),
    );

  /* ---------- shaders ---------- */
  const VERT =
    'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
  const GRADE = `
    uniform float uTheme;
    vec3 grade(vec3 c){
      // blue hour -> first light: lift, cool the shadows, warm the highlights
      vec3 day = c * vec3(1.22,1.2,1.12) + vec3(0.035,0.05,0.07);
      return mix(c, day, uTheme);
    }`;
  const backMat = (tex, hy) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        map: { value: tex },
        time: U.time,
        uTheme: U.theme,
        opacity: { value: 1 },
        hy: { value: hy },
        side: { value: 0.07 },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform sampler2D map; uniform float time, opacity, hy, side; varying vec2 vUv;
      void main(){
        vec2 uv = vUv; float v = 1.0 - uv.y;
        float w = smoothstep(hy - 0.005, hy + 0.04, v);
        float d = max(v - hy, 0.0);
        uv.x += w * (0.0014 + d * 0.0045) * sin(v * 150.0 + time * 1.25 + uv.x * 26.0);
        uv.y += w * 0.0016 * sin(v * 95.0 - time * 0.85 + uv.x * 21.0);
        vec4 c = texture2D(map, uv);
        // lamp-glint shimmer on the water
        float sp = pow(max(0.0, sin(uv.x * 420.0 + time * 2.0 + sin(v * 230.0)) * sin(v * 520.0 - time * 1.6)), 14.0);
        c.rgb += w * sp * 0.30 * vec3(1.0, 0.72, 0.38) * smoothstep(0.1, 0.6, c.r + c.g * 0.4);
        // let the water base show through at the bottom edge, fade the top into the shared sky, soften the sides
        float a = smoothstep(0.0, 0.16, v) * (1.0 - smoothstep(0.94, 1.0, v)) * smoothstep(0.0, side, vUv.x) * (1.0 - smoothstep(1.0 - side, 1.0, vUv.x));
        gl_FragColor = vec4(grade(c.rgb), c.a * a * opacity);
        #include <colorspace_fragment>
      }`,
    });
  const FLAT = location.search.includes('flat'); // ?flat=1: plain painted cut-outs, for comparison
  const loadData = (url) =>
    new Promise((res, rej) =>
      loader.load(
        url,
        (t) => {
          t.colorSpace = THREE.NoColorSpace;
          res(t);
        },
        undefined,
        rej,
      ),
    );
  const midMat = (tex, nrm, dep, lampsUv) => {
    const lit = !!(nrm && !FLAT);
    return new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      defines: { LIT: lit ? 1 : 0 },
      uniforms: {
        map: { value: tex },
        nrm: { value: nrm },
        dep: { value: dep },
        uTheme: U.theme,
        time: U.time,
        look: U.look,
        fade: { value: 1 },
        aspect: { value: 1.5 },
        lamps: {
          value: Array.from({ length: 6 }, (_, k) =>
            lampsUv?.[k] ? new THREE.Vector3(...lampsUv[k], 1) : new THREE.Vector3(0, 0, 0),
          ),
        },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
        uniform sampler2D map, nrm, dep; uniform float time, aspect, fade; uniform vec2 look; uniform vec3 lamps[6]; varying vec2 vUv;
        void main(){
          vec2 uv = vUv;
          #if LIT
          // Marigold depth (1 = far): near parts slide more as you look or drag, a gentle Myst-style parallax
          float near = 1.0 - texture2D(dep, uv).r;
          uv += vec2(look.x * 0.011, look.y * 0.005) * (near - 0.35);
          #endif
          vec4 c = texture2D(map, uv);
          vec3 col = c.rgb;
          #if LIT
          // Marigold normals: lamps warm what faces them, the dusk key rolls with where you look.
          // Only the change from a flat surface is added, so the painted light stays the painter's.
          vec3 n = normalize(texture2D(nrm, uv).rgb * 2.0 - 1.0);
          vec3 key = normalize(vec3(-0.55 - look.x * 0.35, 0.55 + look.y * 0.2, 0.62));
          float dusk = (dot(n, key) - key.z) * 0.34 * (1.0 - uTheme * 0.6);
          vec3 warm = vec3(0.0);
          for (int i = 0; i < 6; i++) {
            vec3 d = vec3((lamps[i].x - uv.x) * aspect, lamps[i].y - uv.y, 0.07);
            float r = length(d.xy);
            warm += vec3(1.0, 0.62, 0.28) * max(dot(n, normalize(d)), 0.0) * lamps[i].z / (1.0 + r * r * 30.0);
          }
          col = c.rgb * (1.0 + dusk) + c.rgb * warm * 0.5 * (1.0 - uTheme * 0.5);
          #endif
          gl_FragColor = vec4(grade(col), c.a * fade);
          #include <colorspace_fragment>
        }`,
    });
  };
  /* the sky above the plates: the plates' own top-row colour, deepening upward, with a faint drifting haze */
  /* mirrored, rippled, fading copy of the subject under the waterline */
  const reflMat = (tex, fa) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        map: { value: tex },
        uTheme: U.theme,
        time: U.time,
        fa: { value: fa },
        span: { value: 0.3 },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform sampler2D map; uniform float time, fa, span; varying vec2 vUv;
      void main(){
        float q = 1.0 - vUv.y;                                  // 0 at the waterline, 1 at the far end of the reflection
        float rip = sin(q * 70.0 - time * 1.3) * 0.012 * (0.3 + q) + sin(q * 160.0 + time * 0.8) * 0.004;
        float ty = fa - q * span * fa * 0.0 - q * span;         // texture t (0 = top of subject), walking up from the waterline
        vec2 uv = vec2(vUv.x + rip, 1.0 - ty);
        vec4 c = texture2D(map, uv);
        float a = c.a * 0.5 * pow(1.0 - q, 1.6) * step(0.0, ty);
        vec3 tint = vec3(0.62, 0.8, 0.86);
        gl_FragColor = vec4(grade(c.rgb * tint), a);
        #include <colorspace_fragment>
      }`,
    });
  const skyMat = () =>
    new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        cA: { value: new THREE.Color(0x30406a) },
        cB: { value: new THREE.Color(0x30406a) },
        mixv: { value: 0 },
        uTheme: U.theme,
        time: U.time,
        cam: { value: 0 },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform vec3 cA, cB; uniform float mixv, time, cam; varying vec2 vUv;
      void main(){
        vec3 c = mix(cA, cB, mixv);
        float up = vUv.y;                                   // 1 at the top of the screen, 0 at the plates
        c *= mix(1.0, 0.62, smoothstep(0.0, 1.0, up));
        float h = sin(vUv.x * 9.0 + cam * 0.0016 + time * 0.03) * sin(up * 14.0 - time * 0.02);
        c += 0.02 * h * vec3(1.0, 0.8, 0.9);
        gl_FragColor = vec4(grade(c), 1.0);
        #include <colorspace_fragment>
      }`,
    });
  const baseMat = () =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        cA: { value: new THREE.Color(0x14323c) },
        cB: { value: new THREE.Color(0x14323c) },
        mixv: { value: 0 },
        time: U.time,
        uTheme: U.theme,
        cam: { value: 0 },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform vec3 cA, cB; uniform float mixv, time, cam; varying vec2 vUv;
      void main(){
        vec3 c = mix(cA, cB, mixv);
        float v = 1.0 - vUv.y;                    // 0 at the top of the plane
        c *= mix(1.0, 0.55, smoothstep(0.2, 1.0, v));
        float x = vUv.x * 40.0 + cam * 0.02;
        float r = sin(v * 70.0 + x * 0.04 + time * 0.9) * sin(v * 130.0 - time * 0.6 + x * 0.2);
        c += 0.035 * smoothstep(0.55, 1.0, r) * (1.0 - v * 0.6) * vec3(0.9, 0.95, 1.0);
        gl_FragColor = vec4(grade(c), smoothstep(0.0, 0.05, v));
        #include <colorspace_fragment>
      }`,
    });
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
  const puffTex = softTex([
    [0, 'rgba(225,228,232,.9)'],
    [0.5, 'rgba(205,210,218,.45)'],
    [1, 'rgba(200,205,214,0)'],
  ]);
  const fogTex = (() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const x = c.getContext('2d');
    for (let i = 0; i < 46; i++) {
      const cx = (i * 233.7) % 1024,
        cy = 100 + ((i * 97.3) % 56),
        r = 40 + ((i * 53) % 60);
      for (const off of [-1024, 0, 1024]) {
        const g = x.createRadialGradient(cx + off, cy, 0, cx + off, cy, r);
        g.addColorStop(0, 'rgba(190,205,220,.22)');
        g.addColorStop(1, 'rgba(190,205,220,0)');
        x.fillStyle = g;
        x.fillRect(cx + off - r, cy - r, r * 2, r * 2);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    return t;
  })();

  /* ---------- state ---------- */
  let vw = 390,
    vh = 800,
    geo = null,
    dpr = 1;
  const layers = []; // { obj, p, i, dx, cy }  screen x = vw/2 + p*(i*S - cam) + dx
  const glows = [],
    puffs = [],
    fogs = [];
  let sky = null,
    base = null,
    trawler = null;
  const steam = [],
    wcols = [],
    tcols = [];
  const group = new THREE.Group();
  scene.add(group);
  const tmpC = new THREE.Color(0x14323c);

  function plane(mat, order) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.renderOrder = order;
    m.frustumCulled = false;
    group.add(m);
    return m;
  }
  function samplePlate(tex, y0, y1) {
    const img = tex.image,
      c = document.createElement('canvas');
    c.width = 8;
    c.height = 4;
    const x = c.getContext('2d');
    x.drawImage(img, 0, img.height * y0, img.width, img.height * (y1 - y0), 0, 0, 8, 4);
    const d = x.getImageData(0, 0, 8, 4).data;
    let r = 0,
      g = 0,
      b = 0;
    for (let k = 0; k < d.length; k += 4) {
      r += d[k];
      g += d[k + 1];
      b += d[k + 2];
    }
    const n = d.length / 4;
    return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
  }

  /* ---------- build the layers ---------- */
  const meta = {};
  async function build() {
    try {
      const r = await fetch('L/layers.json');
      Object.assign(meta, await r.json());
    } catch (_e) {
      /* sizes fall back to geo */
    }
    sky = plane(skyMat(), 0);
    const cleanP = loadTex('L/clean-back.webp');
    base = plane(baseMat(), 1);
    for (let i = 0; i < N; i++) {
      const id = ids[i],
        st = G.stops[id],
        Lm = meta[st.L];
      let bt, mt;
      const isNew = st.art === 'new';
      try {
        [bt, mt] = await Promise.all([
          isNew ? cleanP : loadTex(`L/${st.L}-back.webp`),
          loadTex(`L/${st.L}-mid.webp`),
        ]);
      } catch (_e) {
        continue;
      }
      wcols[i] = samplePlate(bt, 0.9, 1);
      tcols[i] = samplePlate(bt, 0, 0.04);
      const bm = plane(backMat(bt, st.hy || 0.63), 2);
      if (isNew && i % 2) {
        bm.material.side = THREE.DoubleSide;
        bm.userData.flip = -1;
      }
      const bbox = Lm ? Lm.bbox : [0.3, 0.1, 0.87, 0.86];
      let nrm = null,
        dep = null;
      if (!FLAT) {
        try {
          [nrm, dep] = await Promise.all([loadData(`L/${st.L}-nrm.webp`), loadData(`L/${st.L}-dep.webp`)]);
        } catch (_e) {
          nrm = dep = null;
        }
      }
      /* lamp positions inside the cut-out, in its own uv (v up), for the normal-map lighting */
      const lampsUv = (st.glow || [])
        .slice(0, 6)
        .map((g) => [(g[0] - bbox[0]) / (bbox[2] - bbox[0]), 1 - (g[1] - bbox[1]) / (bbox[3] - bbox[1])]);
      const mm = plane(midMat(mt, nrm, dep, lampsUv), 10);
      mm.userData.lit = !!nrm;
      mm.userData.stop = i;
      /* approved plates keep their town and shore in the back layer (a clean backdrop would erase them), so back and
         subject move together: the blur-filled hole behind the cut-out is never exposed between stops */
      layers.push({ obj: bm, p: isNew ? 0.55 : 1, i, kind: 'back' });
      layers.push({ obj: mm, p: 1, i, kind: 'mid', bbox });
      if (isNew) {
        /* the pier's reflection, mirrored about its waterline and rippled */
        const axis = 0.84,
          fa = (axis - bbox[1]) / (bbox[3] - bbox[1]);
        const rm = plane(reflMat(mt, fa), 9);
        layers.push({ obj: rm, p: 1, i, kind: 'refl', bbox, axis });
      }
      (st.glow || []).forEach((g, k) => {
        const mat = new THREE.SpriteMaterial({
          map: glowTex,
          blending: THREE.AdditiveBlending,
          depthTest: false,
          depthWrite: false,
          transparent: true,
        });
        const s = new THREE.Sprite(mat);
        s.renderOrder = 20;
        group.add(s);
        glows.push({ s, i, fx: g[0], fy: g[1], size: g[2], ph: i * 1.7 + k * 2.3 });
      });
      (st.puff || []).forEach((q, k) => {
        for (let n = 0; n < 7; n++) {
          const mat = new THREE.SpriteMaterial({
            map: puffTex,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            opacity: 0,
          });
          const s = new THREE.Sprite(mat);
          s.renderOrder = 25;
          group.add(s);
          puffs.push({ s, i, fx: q[0], fy: q[1], rate: q[2], ph: n / 7, seed: n * 1.37 + k });
        }
      });
    }
    /* fog: one drifting band behind the subjects, one in front */
    [
      [0.7, 4, 0.55],
      [1.35, 30, 0.38],
    ].forEach(([p, order, a], k) => {
      const mat = new THREE.MeshBasicMaterial({
        map: fogTex,
        transparent: true,
        opacity: a,
        depthTest: false,
        depthWrite: false,
      });
      const tiles = [];
      for (let t = 0; t < 4; t++) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        m.renderOrder = order;
        m.frustumCulled = false;
        group.add(m);
        tiles.push(m);
      }
      fogs.push({ tiles, p, mat, k, a });
    });
    await loadTrawler();
    await loadProps();
    place();
    document.documentElement.classList.add('gl-ready');
  }

  /* The trawler is a hand-painted cut-out (Codex painting, rembg cut), not a CG model: it holds up beside the plates.
     It rocks about its waterline, its rigging sways in the shader, lamps flicker, steam leaves the funnel,
     a foam wake runs along the hull and its reflection ripples underneath. */
  const TWL = {
    glow: [
      [0.954, 0.607, 1.3],
      [0.794, 0.647, 1.2],
      [0.66, 0.658, 0.9],
    ],
    funnel: [0.57, 0.438],
    wl: 0.969,
  };
  const swayMat = (tex) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { map: { value: tex }, uTheme: U.theme, time: U.time },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform sampler2D map; uniform float time; varying vec2 vUv;
      void main(){
        vec2 uv = vUv; float h = clamp((uv.y - 0.3) / 0.7, 0.0, 1.0);   // 0 at the rail, 1 at the mast head
        uv.x += sin(time * 1.1 + uv.y * 3.0) * 0.0035 * h * h + sin(time * 2.3) * 0.0015 * h;
        vec4 c = texture2D(map, uv);
        gl_FragColor = vec4(grade(c.rgb), c.a);
        #include <colorspace_fragment>
      }`,
    });
  /* Normal-lit trawler: a Marigold normal map (prs-eth/marigold-normals-v1-1) lets the three lamps and the dusk light
     shade the painted hull as it rocks. The painting already carries its own light, so only the change from a flat
     surface is added: lamps warm what faces them, the dusk key rolls across the cabin with the swell. */
  const litMat = (tex, nrm) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        map: { value: tex },
        nrm: { value: nrm },
        uTheme: U.theme,
        time: U.time,
        aspect: { value: 1.5 },
        rock: { value: 0 },
        lamps: { value: TWL.glow.map(([fx, fy]) => new THREE.Vector3(fx, 1 - fy, 1)) },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform sampler2D map, nrm; uniform float time, aspect, rock; uniform vec3 lamps[3]; varying vec2 vUv;
      void main(){
        vec2 uv = vUv; float h = clamp((uv.y - 0.3) / 0.7, 0.0, 1.0);
        uv.x += sin(time * 1.1 + uv.y * 3.0) * 0.0035 * h * h + sin(time * 2.3) * 0.0015 * h;
        vec4 c = texture2D(map, uv);
        vec3 n = normalize(texture2D(nrm, uv).rgb * 2.0 - 1.0);
        vec3 key = normalize(vec3(-0.55 - rock * 9.0, 0.55, 0.62));          // dusk key from upper left, swings with the rock
        float dusk = (dot(n, key) - key.z) * 0.32 * (1.0 - uTheme * 0.6);
        vec3 warm = vec3(0.0);
        for (int i = 0; i < 3; i++) {
          vec3 d = vec3((lamps[i].x - uv.x) * aspect, lamps[i].y - uv.y, 0.07);
          float r = length(d.xy);
          warm += vec3(1.0, 0.62, 0.28) * max(dot(n, normalize(d)), 0.0) * lamps[i].z / (1.0 + r * r * 38.0);
        }
        vec3 col = c.rgb * (1.0 + dusk) + c.rgb * warm * 0.55 * (1.0 - uTheme * 0.5);
        gl_FragColor = vec4(grade(col), c.a);
        #include <colorspace_fragment>
      }`,
    });
  const foamTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 32;
    const x = c.getContext('2d');
    for (let i = 0; i < 38; i++) {
      const cx = 20 + ((i * 53.7) % 216),
        cy = 16 + Math.sin(i * 1.7) * 6,
        r = 6 + ((i * 7) % 10);
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, 'rgba(235,245,250,.55)');
      g.addColorStop(1, 'rgba(235,245,250,0)');
      x.fillStyle = g;
      x.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  async function loadTrawler() {
    try {
      const tex = await loadTex('L/trawler-mid.webp');
      const g = new THREE.Group(); // origin: the waterline, centre of the hull
      const mk = (mat, order) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        m.renderOrder = order;
        m.frustumCulled = false;
        g.add(m);
        return m;
      };
      let nrm = null;
      try {
        nrm = await loadTex('L/trawler-nrm.webp');
        nrm.colorSpace = THREE.NoColorSpace;
      } catch (_e) {
        nrm = null;
      }
      const refl = mk(reflMat(tex, TWL.wl), 5),
        body = mk(nrm && !location.search.includes('flat') ? litMat(tex, nrm) : swayMat(tex), 6);
      const lamps = TWL.glow.map(([fx, fy, size]) => {
        const s = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTex,
            blending: THREE.AdditiveBlending,
            depthTest: false,
            depthWrite: false,
            transparent: true,
          }),
        );
        s.renderOrder = 7;
        s.userData = { fx, fy, size };
        g.add(s);
        return s;
      });
      const foam = [0.2, 0.8].map((fx) => {
        const f = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({
            map: foamTex,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            opacity: 0.3,
          }),
        );
        f.renderOrder = 8;
        f.userData = { fx, w: 100 };
        f.frustumCulled = false;
        g.add(f);
        return f;
      });
      g.userData = { body, refl, lamps, foam };
      group.add(g);
      trawler = g;
      for (let n = 0; n < 8; n++) {
        const mat = new THREE.SpriteMaterial({
          map: puffTex,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0,
        });
        const s = new THREE.Sprite(mat);
        s.renderOrder = 26;
        group.add(s);
        steam.push({ s, ph: n / 8 });
      }
    } catch (e) {
      console.warn('trawler', e);
      trawler = null;
    }
  }

  /* Walk props: painted sprites (Codex painting, rembg cut) standing in the gaps between stops, nearer than the
     subjects so they slide past a little faster. Life: nets and rope ends sway in the shader, lantern flickers,
     the bell swings. Positions are in stop units (i + 0.5 = halfway between stops). */
  const PROPS = [
    { f: 'crates', at: 0.5, h: 0.2, flip: 1 },
    { f: 'post', at: 1.5, h: 0.3, lamp: [0.13, 0.29], rope: [0.6, 0.55, 0.012] },
    { f: 'nets', at: 4.5, h: 0.3, rope: [0.2, 0.85, 0.011] },
    { f: 'crates', at: 3.5, h: 0.17, flip: -1 },
    { f: 'post', at: 6.5, h: 0.28, lamp: [0.13, 0.29], rope: [0.6, 0.55, 0.012] },
  ];
  const propMat = (tex, rope, nrm, lamp) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      defines: { LIT: nrm && !FLAT ? 1 : 0 },
      uniforms: {
        map: { value: tex },
        nrm: { value: nrm },
        uTheme: U.theme,
        time: U.time,
        look: U.look,
        aspect: { value: 1 },
        flick: { value: 1 },
        lamp: { value: new THREE.Vector3(...(lamp ? [lamp[0], 1 - lamp[1], 1] : [0, 0, 0])) },
        rope: { value: new THREE.Vector3(...(rope || [0, 1, 0])) },
        ph: { value: 0 },
      },
      vertexShader: VERT,
      fragmentShader: `${GRADE}
      uniform sampler2D map, nrm; uniform float time, aspect, flick; uniform vec2 look; uniform vec3 rope, lamp; uniform float ph; varying vec2 vUv;
      void main(){
        vec2 uv = vUv;
        float h = clamp((rope.y - uv.y) / rope.y, 0.0, 1.0) * step(rope.x, uv.x);   // hangs from rope.y, free below it
        uv.x += (sin(time * 1.3 + ph + uv.y * 4.0) * 0.6 + sin(time * 2.7 + ph * 2.0) * 0.4) * rope.z * h * h;
        vec4 c = texture2D(map, uv);
        vec3 col = c.rgb;
        #if LIT
        vec3 n = normalize(texture2D(nrm, uv).rgb * 2.0 - 1.0);
        vec3 key = normalize(vec3(-0.55 - look.x * 0.35, 0.55 + look.y * 0.2, 0.62));
        float dusk = (dot(n, key) - key.z) * 0.36 * (1.0 - uTheme * 0.6);
        vec3 d = vec3((lamp.x - uv.x) * aspect, lamp.y - uv.y, 0.07);
        float r = length(d.xy);
        vec3 warm = vec3(1.0, 0.62, 0.28) * max(dot(n, normalize(d)), 0.0) * lamp.z * flick / (1.0 + r * r * 24.0);
        col = c.rgb * (1.0 + dusk) + c.rgb * warm * 0.55 * (1.0 - uTheme * 0.5);
        #endif
        gl_FragColor = vec4(grade(col), c.a);
        #include <colorspace_fragment>
      }`,
    });
  const props = [];
  async function loadProps() {
    try {
      const pm = await (await fetch('L/props.json')).json();
      const tex = {};
      const nrmT = {};
      for (const f of new Set(PROPS.map((p) => p.f))) {
        tex[f] = await loadTex(`L/${f}.webp`);
        if (!FLAT) {
          try {
            nrmT[f] = await loadData(`L/${f}-nrm.webp`);
          } catch (_e) {
            nrmT[f] = null;
          }
        }
      }
      PROPS.forEach((p, k) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), propMat(tex[p.f], p.rope, nrmT[p.f], p.lamp));
        m.material.side = THREE.DoubleSide;
        m.renderOrder = 16;
        m.frustumCulled = false;
        m.material.uniforms.ph.value = k * 1.9;
        group.add(m);
        const refl = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), reflMat(tex[p.f], 0.97));
        refl.renderOrder = 15;
        refl.frustumCulled = false;
        group.add(refl);
        const o = { ...p, m, refl, ar: pm[p.f][0] / pm[p.f][1], k };
        if (p.lamp) {
          o.glow = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: glowTex,
              blending: THREE.AdditiveBlending,
              depthTest: false,
              depthWrite: false,
              transparent: true,
            }),
          );
          o.glow.renderOrder = 17;
          group.add(o.glow);
        }
        props.push(o);
      });
    } catch (e) {
      console.warn('props', e);
    }
  }

  /* ---------- placement (runs on resize) ---------- */
  function place() {
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(vw, vh, false);
    camera.left = -vw / 2;
    camera.right = vw / 2;
    camera.top = vh / 2;
    camera.bottom = -vh / 2;
    camera.updateProjectionMatrix();
    geo = G.layout(vw, vh, ids);
    const R = (i) => geo.rects[i];
    /* sky cap: from above the screen down to a little inside the lowest plate top (plates fade into it) */
    const r0 = R(0),
      yEnd = Math.max(...geo.rects.map((r) => r.top + 0.26 * r.Hp));
    sky.scale.set(vw + 40, yEnd + 60, 1);
    sky.userData = { cy: (yEnd - 60) / 2 };
    /* water base: from above the plates' lower edge to the bottom of the screen */
    const top = geo.bottom - 0.3 * r0.Hp;
    base.scale.set(vw + 40, vh - top + 20, 1);
    base.userData = { cy: top + (vh - top + 20) / 2 };
    layers.forEach((L) => {
      const r = R(L.i);
      if (L.kind === 'back') {
        L.obj.material.uniforms.side.value = geo.wide ? 0.012 : 0.07;
        L.obj.scale.set(r.Wp * (L.obj.userData.flip || 1), r.Hp, 1);
        L.dx = L.obj.userData.flip ? 0 : r.off;
        L.cy = r.top + r.Hp / 2;
      } else if (L.kind === 'refl') {
        const [x0, y0, x1, y1] = L.bbox,
          Hm = (y1 - y0) * r.Hp,
          span = L.obj.material.uniforms.span.value;
        L.obj.scale.set((x1 - x0) * r.Wp, span * Hm, 1);
        L.dx = ((x0 + x1) / 2 - 0.5) * r.Wp + r.off;
        L.cy = r.top + L.axis * r.Hp + (span * Hm) / 2;
      } else {
        const [x0, y0, x1, y1] = L.bbox;
        L.obj.scale.set((x1 - x0) * r.Wp, (y1 - y0) * r.Hp, 1);
        if (L.obj.material.uniforms.aspect)
          L.obj.material.uniforms.aspect.value = L.obj.scale.x / L.obj.scale.y;
        L.dx = ((x0 + x1) / 2 - 0.5) * r.Wp + r.off;
        L.cy = r.top + ((y0 + y1) / 2) * r.Hp;
      }
    });
    fogs.forEach((f) => {
      const h = vh * 0.32;
      f.tw = 1024 * (h / 256);
      for (const t of f.tiles) t.scale.set(f.tw, h, 1);
      f.cy = f.k ? geo.bottom - R(0).Hp * 0.18 : R(0).top + R(0).Hp * 0.6;
    });
    if (trawler) {
      const u = trawler.userData,
        bb = meta.trawler.bbox;
      u.W = clamp(vw * 0.66, 240, 520);
      u.H = (u.W * (bb[3] - bb[1]) * 941) / ((bb[2] - bb[0]) * 1672);
      u.X = 2.55;
      u.cy = R(2).top + R(2).Hp * 0.7;
      /* wide screens: the buildings grow, so the boat comes forward as a moored boat in the foreground water */
      if (geo.wide) {
        u.W = clamp(vw * 0.34, 400, 760);
        u.H = (u.W * (bb[3] - bb[1]) * 941) / ((bb[2] - bb[0]) * 1672);
        u.cy = geo.bottom - vh * 0.1;
      }
      const o = geo.wide ? [11, 12, 13, 13] : [5, 6, 7, 8];
      u.refl.renderOrder = o[0];
      u.body.renderOrder = o[1];
      u.lamps.forEach((l) => {
        l.renderOrder = o[2];
      });
      u.foam.forEach((f) => {
        f.renderOrder = o[3];
      });
      u.body.scale.set(u.W, u.H, 1);
      u.body.position.y = (TWL.wl - 0.5) * u.H;
      u.refl.scale.set(u.W, u.refl.material.uniforms.span.value * u.H, 1);
      u.refl.position.y = -(u.refl.material.uniforms.span.value * u.H) / 2;
      u.lamps.forEach((l) => {
        l.scale.setScalar(u.W * 0.11 * l.userData.size);
        l.position.set((l.userData.fx - 0.5) * u.W, (TWL.wl - l.userData.fy) * u.H, 0);
      });
      u.foam.forEach((f) => {
        f.userData.w = u.W * 0.5;
        f.scale.set(f.userData.w, u.H * 0.07, 1);
        f.position.set((f.userData.fx - 0.5) * u.W, -u.H * 0.01, 0);
      });
    }
    props.forEach((o) => {
      o.H = vh * o.h * (geo.wide ? 1.25 : 1);
      o.W = o.H * o.ar;
      o.m.scale.set(o.W * o.flip || o.W, o.H, 1);
      o.m.material.uniforms.aspect.value = o.ar;
      o.refl.scale.set(o.W * o.flip || o.W, o.refl.material.uniforms.span.value * o.H, 1);
      if (o.glow) o.glow.scale.setScalar(o.H * 0.55);
    });
    glows.forEach((g) => {
      const r = R(g.i);
      g.r = r;
      g.s.scale.setScalar(r.Wp * 0.13 * g.size);
    });
    puffs.forEach((q) => {
      q.r = R(q.i);
    });
  }

  /* ---------- frame ---------- */
  const SX = (x) => x - vw / 2; // screen px -> world x
  const SY = (y) => vh / 2 - y; // screen px -> world y (up)
  let lastT = performance.now(),
    tAcc = 0,
    lastCam = -1,
    lastDraw = 0,
    moving = 0,
    prevCam = 0,
    lookSettled = true;
  const ptr = { x: 0, y: 0 };
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') {
      ptr.x = (e.clientX / vw - 0.5) * 2;
      ptr.y = -(e.clientY / vh - 0.5) * 2;
      moving = 12;
    }
  });
  function frame(now) {
    requestAnimationFrame(frame);
    if (!geo || !sky || document.hidden) return;
    const wl = window.__wl || { cam: 0 };
    const cam = wl.cam || 0,
      S = geo.S;
    const reduced = reducedMQ.matches;
    if (cam !== lastCam) {
      moving = 12;
      lastCam = cam;
    }
    const idle = moving <= 0 && lookSettled;
    if (moving > 0) moving--;
    if (reduced && idle && lastDraw) return; // a still image unless the walk moves it
    if (!reduced && idle && now - lastDraw < 33) return; // 30 fps while standing still
    lastDraw = now;
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    if (!reduced) tAcc += dt;
    const t = tAcc;
    U.time.value = t;
    U.theme.value += ((document.documentElement.dataset.theme === 'light' ? 1 : 0) - U.theme.value) * 0.12;
    const ti = cam / S;
    sky.position.set(0, SY(sky.userData.cy), 0);
    base.position.set(0, SY(base.userData.cy), 0);
    const f = clamp(ti, 0, N - 1),
      i0 = Math.floor(f),
      i1 = Math.min(N - 1, i0 + 1),
      fr = f - i0;
    const c0 = wcols[i0] || tmpC,
      c1 = wcols[i1] || c0;
    const su = sky.material.uniforms;
    su.cA.value.copy(tcols[i0] || tmpC);
    su.cB.value.copy(tcols[i1] || tcols[i0] || tmpC);
    su.mixv.value = fr;
    su.cam.value = cam;
    const bu = base.material.uniforms;
    bu.cA.value.copy(c0);
    bu.cB.value.copy(c1);
    bu.mixv.value = fr;
    bu.cam.value = cam;
    /* where you are looking: dragging the walk and (on desktop) moving the mouse lean the view; eased, and still when reduced motion is on */
    const camV = dt > 0 ? (cam - prevCam) / Math.max(dt, 0.008) : 0;
    prevCam = cam;
    const lx = reduced ? 0 : clamp(-camV / 1100 + ptr.x * 0.9, -1, 1),
      ly = reduced ? 0 : clamp(ptr.y * 0.9, -1, 1);
    U.look.value.x += (lx - U.look.value.x) * 0.07;
    U.look.value.y += (ly - U.look.value.y) * 0.07;
    lookSettled = Math.abs(lx - U.look.value.x) + Math.abs(ly - U.look.value.y) < 0.01;
    layers.forEach((L) => {
      if (L.kind === 'mid' && L.obj.userData.lit) {
        const lu = L.obj.material.uniforms.lamps.value,
          st = G.stops[ids[L.i]];
        lu.forEach((v, k) => {
          if (v.z > 0 || k < (st.glow || []).length)
            v.z = reduced
              ? 1
              : 0.84 +
                0.1 * Math.sin(t * 5.3 + L.i * 1.7 + k * 2.3) +
                0.06 * Math.sin(t * 13.1 + (L.i * 1.7 + k * 2.3) * 2.1);
        });
      }
      const sx = vw / 2 + L.p * (L.i * S - cam) + L.dx;
      const bob = reduced || L.kind !== 'back' ? 0 : Math.sin(t * 0.7 + L.i) * 1.2;
      L.obj.position.set(SX(sx), SY(L.cy + bob), 0);
      if (L.kind === 'back') {
        /* cross-fade: the farther of the two neighbouring backs stays whole underneath, the nearer one is drawn on top and
           fades in as you approach (50/50 halfway), so the middle of a transition never shows a back with its subject missing */
        const d = Math.abs(ti - L.i),
          k = clamp((0.85 - d) / 0.7, 0, 1);
        L.obj.material.uniforms.opacity.value = d < 0.5 ? k * k * (3 - 2 * k) : d < 1 ? 1 : 0;
        L.obj.renderOrder = 2 + (1 - Math.min(d, 1));
        /* once a plate has slid off its stop its side edge is on screen: widen the soft edge so it never shows as a seam */
        L.obj.material.uniforms.side.value = (geo.wide ? 0.012 : 0.07) + 0.2 * clamp(d * 4, 0, 1);
      } else if (L.kind === 'mid') {
        /* a stop's subject leaves with its back: gone by the halfway point, so it never floats over the next stop's back */
        const d = Math.abs(ti - L.i);
        L.obj.material.uniforms.fade.value = 1 - clamp((d - 0.3) / 0.25, 0, 1);
      }
    });
    glows.forEach((g) => {
      const sx = vw / 2 + (g.i * S - cam) + (g.fx - 0.5) * g.r.Wp + g.r.off,
        sy = g.r.top + g.fy * g.r.Hp;
      const fl = reduced ? 1 : 0.84 + 0.1 * Math.sin(t * 5.3 + g.ph) + 0.06 * Math.sin(t * 13.1 + g.ph * 2.1);
      g.s.position.set(SX(sx), SY(sy), 0);
      g.s.material.opacity = 0.62 * fl * (1 - 0.65 * U.theme.value);
    });
    puffs.forEach((q) => {
      const life = reduced ? 0.35 : (t * 0.08 * q.rate + q.ph) % 1,
        r = q.r;
      const sx =
        vw / 2 +
        (q.i * S - cam) +
        (q.fx - 0.5) * r.Wp +
        r.off +
        life * r.Wp * 0.09 +
        Math.sin(life * 6 + q.seed) * r.Wp * 0.01;
      const sy = r.top + q.fy * r.Hp - life * r.Hp * 0.22;
      q.s.position.set(SX(sx), SY(sy), 0);
      q.s.scale.setScalar(r.Wp * (0.025 + life * 0.08));
      q.s.material.opacity = Math.sin(life * Math.PI) * 0.5;
    });
    fogs.forEach((fg) => {
      const o = (((-fg.p * cam + t * (fg.k ? 5 : 3)) % fg.tw) + fg.tw) % fg.tw;
      fg.tiles.forEach((m, k) => {
        m.position.set(SX(o + (k - 1) * fg.tw + fg.tw / 2), SY(fg.cy), 0);
      });
      fg.mat.opacity = fg.a * (1 - 0.35 * U.theme.value);
    });
    props.forEach((o) => {
      const sx = vw / 2 + 1.12 * (o.at * S - cam);
      const foot =
        geo.bottom +
        vh * (geo.wide ? -0.1 : 0.03) +
        (reduced || o.f !== 'crates' ? 0 : Math.sin(t * 0.9 + o.k) * 2.2); // the crate raft bobs
      o.m.position.set(SX(sx), SY(foot - o.H / 2), 0);
      o.m.rotation.z = reduced || o.f !== 'crates' ? 0 : Math.sin(t * 0.7 + o.k * 1.3) * 0.012;
      o.refl.position.set(SX(sx), SY(foot + o.refl.scale.y / 2 - 0.03 * o.H), 0);
      if (o.glow) {
        const fl = reduced ? 1 : 0.82 + 0.12 * Math.sin(t * 5.7 + o.k * 2) + 0.06 * Math.sin(t * 13.3 + o.k);
        o.glow.position.set(SX(sx + (o.lamp[0] - 0.5) * o.W), SY(foot - o.H * (1 - o.lamp[1])), 0);
        o.glow.material.opacity = 0.75 * fl * (1 - 0.6 * U.theme.value);
        o.m.material.uniforms.flick.value = fl;
      }
    });
    if (trawler) {
      const u = trawler.userData,
        sx = vw / 2 + 0.8 * (u.X * S - cam),
        W = u.W,
        H = u.H;
      const bob = reduced ? 0 : Math.sin(t * 1.1) * 1.6 + Math.sin(t * 0.43 + 1.3) * 0.9;
      trawler.position.set(SX(sx), SY(u.cy + bob), 0);
      trawler.rotation.z = reduced ? 0 : Math.sin(t * 0.8) * 0.018 + Math.sin(t * 0.31 + 0.6) * 0.012;
      const bu2 = u.body.material.uniforms;
      if (bu2.rock) {
        bu2.rock.value = trawler.rotation.z;
        bu2.aspect.value = W / H;
        u.lamps.forEach((l, k) => {
          bu2.lamps.value[k].z = (l.material.opacity / 0.7) * (1 - 0.6 * U.theme.value);
        });
      }
      u.lamps.forEach((l, k) => {
        l.material.opacity =
          0.7 *
          (reduced ? 1 : 0.82 + 0.12 * Math.sin(t * 6.1 + k * 2.1) + 0.06 * Math.sin(t * 14.3 + k)) *
          (1 - 0.6 * U.theme.value);
      });
      u.foam.forEach((f, k) => {
        f.material.opacity =
          (reduced ? 0.35 : 0.3 + 0.12 * Math.sin(t * 1.3 + k * 2)) * (1 - 0.3 * U.theme.value);
        f.scale.x = f.userData.w * (reduced ? 1 : 1 + 0.04 * Math.sin(t * 0.9 + k));
      });
      steam.forEach((q) => {
        const life = reduced ? 0.3 : (t * 0.1 + q.ph) % 1;
        q.s.position.set(
          SX(sx + (TWL.funnel[0] - 0.5) * W + life * W * 0.22 + Math.sin(life * 5 + q.ph * 9) * W * 0.012),
          SY(u.cy - (TWL.wl - TWL.funnel[1]) * H - life * H * 0.55 + bob),
          0,
        );
        q.s.scale.setScalar(W * (0.05 + life * 0.14));
        q.s.material.opacity = Math.sin(life * Math.PI) * 0.5;
      });
    }
    renderer.render(scene, camera);
  }

  window.addEventListener('resize', () => {
    if (geo) place();
    lastCam = -2;
    moving = 12;
  });
  window.__wlScene = {
    layers,
    parts: () => ({ sky, base, fogs, scene }),
    ready: build().catch((e) => {
      console.error(e);
      document.documentElement.classList.add('no-gl');
    }),
  };
  requestAnimationFrame(frame);
}
main();
