/* The foreman's hut, in WebGL: the painted interior (lit by its two lamps from Marigold normals, shifting with Marigold
   depth as you look around) in front of a living harbour seen through the window. Lettering shares the plate lighting. HTML keeps the hit targets.
   Camera: orthographic, 1 unit = 1 CSS pixel, y down; every element is placed in the interior painting's own pixels. */

import { createSurfaces } from './hut-surfaces.js';
import * as THREE from './vendor/three.module.js';

const roomLight = `
      uniform vec2 guide;
      vec3 guidePool(vec2 uv){
        vec2 d=(uv-guide)*vec2(1.777,1.);
        return vec3(.082,.043,.014)/(1.+55.*dot(d,d));
      }
      uniform sampler2D map, nrm, dep; uniform float time, day, trim; uniform vec2 look; uniform vec3 lamps[2]; uniform float flick[2];
      vec2 plateUV(vec2 uv){
        #if LIT
        // Marigold depth (1 = far): near things slide a little more than far ones as you look around
        float near = 1.0 - texture2D(dep, uv).r;
        uv += vec2(look.x * 0.010, look.y * 0.005) * (near - 0.35);
        #endif
        return uv;
      }
      vec3 illuminate(vec3 pigment, vec2 uv){
        vec3 col = pigment;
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
        col = pigment * (1.0 + dusk) + pigment * warm * 0.55 * (1.0 - day * 0.55);
        #endif
        // first light: lift and cool the room a little
        col = mix(col, col * vec3(1.16, 1.14, 1.08) + vec3(0.02, 0.03, 0.05), day);
        return col+guidePool(uv);
      }`;

const PW = 1672,
  PH = 941;
/* the window panes (keyed out of the painting) in painting pixels */
const WIN = { x0: 612, y0: 122, x1: 1087, y1: 530 };
/* the harbour painting seen through the window: which part of it fills the window, and how big it is */
const HARBOUR = {
  src: 'p/bellwatch-2.webp',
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
    defines: { RIPPLE: FLAT ? 0 : 1 },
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
        #if RIPPLE
        float swell = sin(v*62.0 + uv.x*13.0 - time*0.43);
        uv += w * vec2(0.0016,-0.0011)*swell;
        #endif
        vec4 a = texture2D(map, uv);
        vec4 b = texture2D(map2, uv);
        vec3 c = mix(a.rgb, b.rgb, day);
        float sp = pow(max(0.0, sin(uv.x * 420.0 + time * 2.0 + sin(v * 230.0)) * sin(v * 520.0 - time * 1.6)), 14.0);
        c += w * sp * 0.28 * vec3(1.0, 0.72, 0.38) * smoothstep(0.1, 0.6, a.r + a.g * 0.4) * (1.0 - day);
        #if RIPPLE
        float band = 1.0-smoothstep(0.0,0.068,abs(v-0.783-0.018*swell-0.032*sin(time*0.32)));
        c += vec3(0.034,0.032,0.027)*band*(0.55+0.45*sin(v*327.0+time+swell*3.0));
        #endif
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
  const flagColor = { value: new THREE.Color() };
  const pennant = quad(
    new THREE.ShaderMaterial({
      ...base,
      vertexShader: VERT,
      uniforms: { time: U.time, tint: flagColor },
      fragmentShader: `
      varying vec2 vUv;
      uniform vec3 tint;
      uniform float time;
      void main(){
        float x=vUv.x;
        float fold=sin(x*7.-time*3.1);
        float hem=abs(vUv.y-.5-x*(.09*fold-.10))-.34*(1.-x);
        float a=1.-smoothstep(-.025,.025,hem);
        vec3 cloth=tint*(.84+.16*fold);
        gl_FragColor=vec4(mix(cloth,vec3(.17,.084,.026),smoothstep(-.06,0.,hem)),a);
        #include <colorspace_fragment>
      }`,
    }),
    4,
  );
  const glow = (order) =>
    quad(new THREE.MeshBasicMaterial({ ...base, map: glowTex, blending: THREE.AdditiveBlending }), order);
  const lantern = glow(6);
  const arrivalLights = [glow(4), glow(4), glow(4)];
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
  const lit = !!(nrmTex && depTex);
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
      guide: { value: new THREE.Vector2(1445 / PW, 1 - 432 / PH) },
      flick: { value: [1, 1] },
    },
    vertexShader: VERT,
    fragmentShader: `
      ${roomLight}
      varying vec2 vUv;
      void main(){
        vec2 uv = plateUV(vUv);
        vec4 c = texture2D(map, uv);
        vec3 col = illuminate(c.rgb,uv);
        // on a wide screen the painting can be a little shorter than the window: its top and bottom edges melt into the room
        float edge = smoothstep(0.0, 0.05, vUv.y) * smoothstep(0.0, 0.05, 1.0 - vUv.y);
        gl_FragColor = vec4(col, c.a * mix(1.0, edge, trim));
        #include <colorspace_fragment>
      }`,
  });
  const plate = quad(plateMat, 10);
  let lettering;
  function flatText(error) {
    console.warn('Hut lettering unavailable', error);
    lettering?.dispose();
    lettering = null;
    opts.rig.classList.add('flat-text');
    invalidate();
  }
  function setText(data, force = false) {
    if (!lit || !opts.rig || renderer.getContext().isContextLost()) return;
    try {
      if (lettering === undefined) lettering = createSurfaces(scene, plateMat, roomLight, PW, PH);
      lettering?.update(data, force);
      if (lettering) opts.rig.classList.remove('flat-text');
      invalidate();
    } catch (error) {
      flatText(error);
    }
  }
  let shaderFailed = false;
  renderer.debug.onShaderError = (_gl, _program, vs, fs) => {
    console.warn(_gl.getShaderInfoLog(vs), _gl.getShaderInfoLog(fs));
    shaderFailed = true;
  };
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

  // Effects blend directly into the display buffer. No scene copy or offscreen pass.
  let glass, beam, cones, flame, dust, post, wakes;
  const edge = new THREE.Vector2();
  const edgeTarget = new THREE.Vector2();
  const spill = { value: new THREE.Vector2() };
  const grain = { value: 0 },
    pixels = { value: 1 };
  if (!FLAT) {
    const additive = { ...base, blending: THREE.AdditiveBlending };
    const effect = (order, fragmentShader, extra = additive) =>
      quad(
        new THREE.ShaderMaterial({
          ...extra,
          uniforms: U,
          vertexShader: VERT,
          fragmentShader: `varying vec2 vUv; uniform float time, day, storm, rain;
        ${fragmentShader}`,
        }),
        order,
      );

    glass = effect(
      6,
      `
      void main(){
        vec2 p = vUv;
        vec2 edge = min(p, 1.0-p);
        float mist = (1.0-smoothstep(0.01,0.14,min(edge.x,edge.y))) * (0.14+storm*0.06);
        float x = p.x - p.y*0.42;
        float shine = (0.048*(1.0-smoothstep(0.0,0.065,abs(x+0.09)))
                     + 0.026*(1.0-smoothstep(0.0,0.016,abs(x+0.18)))
                     + 0.034*(1.0-smoothstep(0.0,0.09,abs(x-0.61))))*(1.0-day*0.6);
        float drop = 0.0;
        if(rain > 0.001){
          float id = floor(p.x*21.0);
          float seed = fract(id*0.618+0.37);
          float fall = time*(0.086+seed*0.13)+id*3.71;
          vec2 d = vec2((fract(p.x*21.0)-0.23-seed*0.54)*10.0,
            (fract(p.y+fall+0.055*sin(fall*13.0))-0.5)*87.0);
          drop = (1.0-smoothstep(0.25,1.0,length(d))) * rain * step(0.45,seed)*0.26;
        }
        gl_FragColor = vec4(vec3(1.0,0.71,0.4)*shine + vec3(0.8,0.91,1.0)*drop, mist+shine+drop);
      }`,
      { ...base, premultipliedAlpha: true },
    );

    beam = effect(
      12,
      `
      void main(){
        float y = 1.0-vUv.y;
        float x = vUv.x - 0.315 - y*0.38;
        float shaft = (1.0-smoothstep(0.115,0.28+y*0.03,abs(x)))
          * smoothstep(0.0,0.35,y)*(1.0-smoothstep(0.47,1.0,y));
        shaft *= 0.72+0.28*smoothstep(0.005,0.06,abs(x));
        gl_FragColor = vec4(mix(vec3(0.46,0.69,0.91),vec3(1.0,0.92,0.76),day),
          shaft*(0.064+day*0.055)*(1.0-0.72*storm)*(1.0+0.06*sin(time*0.57)));
      }`,
    );
    // Both cones share a single quad across the lower wall.
    cones = effect(
      12,
      `
      float cone(vec2 d){
        return smoothstep(0.0,32.0,d.y)*(1.0-smoothstep(30.0,320.0,d.y))
          *(1.0-smoothstep(0.0,46.0+max(d.y,0.0)*0.44,abs(d.x)));
      }
      void main(){
        vec2 p = vec2(vUv.x,1.0-vUv.y)*vec2(1355.0,460.0);
        float light = cone(p-vec2(200,0))+cone(p-vec2(1155,140));
        gl_FragColor = vec4(1.0,0.58+day*0.05,0.32-day*0.08,
          light*(0.062+day*0.012)*(1.0-0.4*storm)*(1.0+0.06*sin(time*0.83)));
      }`,
    );
    flame = quad(new THREE.MeshBasicMaterial({ ...additive, map: glowTex }), 13);
    const soft = softTex([
      [0, 'white'],
      [0.35, 'rgba(255,255,255,.6)'],
      [1, 'rgba(255,255,255,0)'],
    ]);
    const seeds = new Float32Array(140 * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    dust = new THREE.Points(
      geometry,
      new THREE.ShaderMaterial({
        ...additive,
        uniforms: { ...U, pixels, spot: { value: soft } },
        vertexShader: `
        uniform float time,pixels,day,storm;
        varying vec3 tint;
        void main(){
          float z=position.z, phase=z*83.0;
          vec2 size=vec2(1672,941);
          vec2 p=mod(position.xy*size+time*vec2(3.0*z-1.0,-3.0-5.0*z)
            +vec2(12.0*sin(time*0.32+phase),5.0*cos(time*0.51+phase)),size);
          float warm=1.0-smoothstep(20.0,260.0,min(distance(p,vec2(490,292)),distance(p,vec2(1445,432))));
          float cool=(1.0-smoothstep(90.0,250.0,abs(p.x-780.0-p.y*0.4)))
            *smoothstep(120.0,350.0,p.y)*(1.0-smoothstep(525.0,880.0,p.y));
          tint=(vec3(0.017)+warm*vec3(1.0,0.69,0.34)+cool*vec3(0.62,0.81,1.0)*(0.64+day*0.36)*(1.0-storm*0.6))
              *(0.48+0.23*sin(time*(0.7+z)+phase));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p.x,-p.y,0.0,1.0);
          gl_PointSize=max(1.0,pixels*(1.6+4.6*z*z));
        }`,
        fragmentShader: `uniform sampler2D spot; varying vec3 tint;
        void main(){ gl_FragColor=vec4(tint,texture2D(spot,gl_PointCoord).a); }`,
      }),
    );
    dust.renderOrder = 14;
    dust.frustumCulled = false;
    scene.add(dust);

    post = quad(
      new THREE.ShaderMaterial({
        ...base,
        premultipliedAlpha: true,
        uniforms: { day: U.day, grain, spill },
        vertexShader: `
        varying vec2 screen, room;
        void main(){
          screen=position.xy*2.0;
          gl_Position=vec4(screen,0.0,1.0);
          // Invert the plate's orthogonal transform at the four corners only.
          vec2 d=(screen-projectionMatrix[3].xy)/vec2(projectionMatrix[0].x,projectionMatrix[1].y)-modelViewMatrix[3].xy;
          vec2 x=modelViewMatrix[0].xy,y=modelViewMatrix[1].xy;
          room=vec2(836,470.5)+vec2(1672,-941)*vec2(dot(d,x)/dot(x,x),dot(d,y)/dot(y,y));
        }`,
        fragmentShader: `
        varying vec2 screen,room;
        uniform float day,grain;
        uniform vec2 spill;
        float pool(vec2 p){p/=245.0; float f=max(0.0,1.0-dot(p,p));return f*f;}
        void main(){
          float shade=smoothstep(0.28,1.25,dot(screen*screen,vec2(0.78,1.08)))*0.52*(1.0-day*0.5);
          float glow=pool(room-vec2(490,292))+pool(room-vec2(1445,432));
          float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(0.06711,0.00584))+abs(grain)))*step(0.0,grain);
          // NDC spans two units. Add the spill before the vignette attenuates it.
          float side=step(0.0,screen.x);
          float light=mix(spill.x,spill.y,side)*pow(smoothstep(0.92,1.0,abs(screen.x)),2.6);
          light*=1.0-smoothstep(0.18,1.12,abs(screen.y));
          vec3 tint=mix(vec3(1.0,0.73,0.42),vec3(1.0,0.63,0.27),side);
          vec3 rgb=0.015*light*tint*(1.0-shade)+glow*vec3(0.048,0.024,0.008);
          gl_FragColor=vec4(rgb+noise*0.009,shade+step(0.0,grain)*0.009);
        }`,
      }),
      30,
    );
    wakes = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(),
      new THREE.MeshBasicMaterial({
        ...additive,
        map: soft,
        color: 0xc2e3ea,
        opacity: 0.23,
      }),
      3,
    );
    wakes.renderOrder = 2;
    wakes.frustumCulled = false;
    scene.add(wakes);
  }

  /* ---- placement ---- */
  let V = { s: 1, ox: 0, oy: 0, vw: 400, vh: 400 };
  let world = { boats: 0, ci: 'green', day: 0, cues: [], sound: false };
  const guideSpeed = new THREE.Vector2();
  const cueGlows = [];
  const pulseLevels = new Map();
  let glintStart = -Infinity;
  function drawCues(dt, reduced) {
    let count = 0;
    const shine = (x, y, w, h, opacity) => {
      cueGlows[count] ??= glow(15);
      const m = cueGlows[count];
      count++;
      place(m, x, y, w, h);
      m.visible = true;
      m.material.opacity = opacity;
    };
    if (lettering && !opts.rig.classList.contains('flat-text')) {
      for (const { kind, x, y, weight } of world.cues) {
        if (kind === 'guide') {
          const pos = plateMat.uniforms.guide.value;
          const target = new THREE.Vector2(x / PW, 1 - y / PH);
          if (reduced) {
            pos.copy(target);
            guideSpeed.set(0, 0);
          } else {
            // Critically damped spring, 98% settled after 1.67 seconds.
            const offset = pos.clone().sub(target),
              decay = Math.exp(-3.5 * dt);
            const c = guideSpeed.clone().addScaledVector(offset, 3.5);
            pos.copy(target).addScaledVector(offset.addScaledVector(c, dt), decay);
            guideSpeed.addScaledVector(c, -3.5 * dt).multiplyScalar(decay);
          }
          continue;
        }
        if (kind === 'blocker') continue;
        if (kind === 'fresh') {
          if (reduced) shine(x, y, 109, 65, 0.14 * weight);
          else
            for (let i = 0; i < 3; i++) {
              const p = ((t + x * 0.031 + y * 0.05 + i * 0.13) % 11) / 1.6;
              if (p < 1)
                shine(
                  x - 34 + p * 68,
                  y - 5 + 5 * Math.sin(p * 4 + i * 2),
                  6 + i,
                  9,
                  0.8 * Math.sin(Math.PI * p),
                );
            }
          continue;
        }
        if (kind === 'bell') {
          if (world.sound) shine(x + (reduced ? 0 : 3 * Math.sin(t * 2)), y + 6, 105, 99, 0.2);
          const p = (t - glintStart) / 0.8;
          if (reduced && p < 1) shine(x, y + 7, 22, 34, 0.65);
          else if (p < 1) shine(x - 19 + 38 * p, y + 10 - 6 * p, 17, 34, 0.95 * Math.sin(Math.PI * p));
        }
        const radius = { board: 320, window: 277, clip: 177, book: 208, lamp: 149, bell: 94, sign: 139 }[
          kind
        ];
        const pulse = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 1.3 + x);
        const previous = pulseLevels.get(kind) ?? weight;
        const level = reduced ? weight : weight + (previous - weight) * Math.exp(-6 * dt);
        pulseLevels.set(kind, level);
        if (level > 0.005) shine(x, y, radius, radius * 0.82, level * (0.01 + 0.02 * pulse));
      }
    }
    for (let i = count; i < cueGlows.length; i++) cueGlows[i].visible = false;
  }
  const place = (m, cxp, cyp, wp, hp) => {
    m.position.set(V.ox + cxp * V.s, V.vh - V.oy - cyp * V.s, m.renderOrder);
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
    invalidate();
  }
  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr());

  let last = performance.now(),
    t = 0,
    raf = 0;
  const lookT = new THREE.Vector2();
  const wakeMatrix = new THREE.Matrix4();
  function invalidate() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    raf = 0;
    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    const reduced = reducedMQ.matches;
    if (!reduced) {
      t += dt;
      invalidate();
    }
    opts.onFrame?.(dt, t, reduced || FLAT);
    const angle = V.angle || 0;
    // CSS rotates about the painting origin, WebGL uses a y-up viewport.
    const top = V.vh - V.oy;
    scene.rotation.z = -angle;
    scene.position.set(
      V.ox * (1 - Math.cos(angle)) - top * Math.sin(angle),
      top * (1 - Math.cos(angle)) + V.ox * Math.sin(angle),
      0,
    );
    U.time.value = reduced ? 0 : t;
    if (reduced) lookT.set(0, 0);
    U.look.value.lerp(lookT, reduced ? 1 : 0.08);
    const red = world.ci === 'red',
      amber = world.ci === 'amber',
      rate = reduced ? 1 : 0.03;
    U.fog.value += ((red ? 0.55 : amber ? 0.4 : 0.16) - U.fog.value) * rate;
    U.rain.value += ((red ? 1 : amber ? 0.35 : 0) - U.rain.value) * rate;
    U.storm.value += ((red ? 1 : amber ? 0.3 : 0) - U.storm.value) * rate;
    U.day.value += (world.day - U.day.value) * (reduced ? 1 : 0.06);

    place(harbour, hcx, hcy, hw, hh);
    // moored trawler, bobbing
    const bob = reduced
      ? 0
      : Math.sin(t * 0.8) * (FLAT ? 2.2 : 1.7) + (FLAT ? 0 : 0.8 * Math.sin(t * Math.SQRT2));
    const tw = 0.33 * hw;
    place(trawler, hx(0.5), hy(0.82) + bob, tw, tw * (886 / 1343));
    trawler.rotation.y = FLAT || reduced ? 0 : 0.105 * Math.sin(t * 0.39);
    trawler.rotation.z = reduced ? 0 : Math.sin(t * 0.65) * 0.012;
    trawler.material.uniforms.dim.value = 1 - U.storm.value * 0.25;
    // Mast finial (575,15) and bow light (1282,539) in the 1343 x 886 cutout.
    const point = (x, y) =>
      new THREE.Vector3((x - 671.5) / 1343, (443 - y) / 1343, 0)
        .applyQuaternion(trawler.quaternion)
        .multiplyScalar(tw);
    const mast = point(575, 15),
      bow = point(1282, 539);
    flagColor.value.setHex(red ? 0xe44432 : amber ? 0xffaf22 : 0x44ba68);
    place(pennant, hx(0.5) + mast.x + 19, hy(0.82) + bob - mast.y + 10, 38, 24);
    lantern.visible = world.boats > 0;
    place(lantern, hx(0.5) + bow.x, hy(0.82) + bob - bow.y, 36, 40);
    lantern.material.opacity = 0.94;
    // boats arriving: one per open job, sliding in along the far water
    if (wakes) wakes.count = 0;
    for (let j = 0; j < arrivals.length; j++) {
      const a = arrivals[j];
      const i = a.userData.i;
      a.visible = i < world.boats;
      const light = arrivalLights[j];
      light.visible = a.visible;
      if (!a.visible) continue;
      const p = reduced ? 0.34 + i * 0.15 : (t * 0.011 + i * 0.37 + 0.36) % 1;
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
      light.position.copy(a.position);
      light.position.x += sw * V.s * 0.455;
      light.position.y -= sw * V.s * 0.0715;
      light.scale.setScalar(sw * V.s * 0.21);
      light.material.opacity = a.material.uniforms.fade.value;
      if (wakes && !reduced) {
        const width = sw * V.s;
        wakeMatrix.makeScale(width * 0.93, width * 0.042 * a.material.uniforms.fade.value, 1);
        wakeMatrix.setPosition(a.position.x + width * 0.68, a.position.y - width * 0.22, 2);
        wakes.setMatrixAt(wakes.count++, wakeMatrix);
      }
    }
    if (wakes) wakes.instanceMatrix.needsUpdate = true;
    for (let j = 0; j < glows.length; j++) {
      const g = glows[j];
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
    const fl = plateMat.uniforms.flick.value;
    const dip = Math.max(0, Math.sin(t * 0.61) * Math.cos(t * 1.79) - 0.88);
    fl[0] = reduced
      ? 1
      : FLAT
        ? 0.9 + 0.07 * Math.sin(t * 4.1) + 0.03 * Math.sin(t * 11.3)
        : 0.94 + 0.048 * Math.sin(t * 1.37) + 0.021 * Math.sin(t * 7.31) - dip;
    fl[1] = reduced
      ? 1
      : FLAT
        ? 0.96 + 0.03 * Math.sin(t * 2.3)
        : 0.97 +
          0.026 * Math.sin(t * 0.93 + 2) -
          0.55 * Math.max(0, Math.sin(t * 0.47 + 1) * Math.cos(t * 2.1) - 0.89);
    lampVecs[1].z = LAMPS[1][2] * (1 + 1.6 * U.day.value);
    for (let k = 0; k < innerGlows.length; k++) {
      const g = innerGlows[k],
        d = g.userData;
      place(g, d.x, d.y, 360 * d.s, 360 * d.s);
      g.material.opacity = 0.34 * fl[k] * (1 + (k === 1 ? 0.42 : -0.8) * U.day.value);
    }
    if (!FLAT) {
      glass.position.copy(weather.position);
      glass.scale.copy(weather.scale);
      place(beam, 1000, 496, 850, 748);
      place(cones, 967.5, 522, 1355, 460);
      place(flame, 490, 285, 53, 76);
      flame.material.opacity =
        (reduced ? 0.44 : 0.44 + 0.08 * Math.sin(t * 5.61 + 1) + 0.045 * Math.sin(t * 12.3) - dip) *
        (1 - 0.62 * U.day.value);
      dust.visible = !reduced;
      place(dust, 0, 0, 1, 1);
      pixels.value = V.s * renderer.getPixelRatio();
      grain.value = reduced ? -1 : Math.random();
      if (reduced || edge.distanceToSquared(edgeTarget) < 1e-6) edge.copy(edgeTarget);
      else edge.lerp(edgeTarget, 1 - Math.exp(-2.2 * dt));
      spill.value.copy(edge).multiplyScalar(reduced ? 1 : 1 + 0.12 * Math.sin(t * 1.4));
      post.position.copy(plate.position);
      post.scale.copy(plate.scale);
    }
    try {
      drawCues(dt, reduced);
      lettering?.frame(
        place,
        dt,
        reduced,
        world.cues.some((c) => c.kind === 'blocker'),
      );
      renderer.render(scene, camera);
      if (shaderFailed && lettering) flatText('Shader compilation failed');
    } catch (error) {
      if (!lettering) throw error;
      flatText(error);
    }
  }
  invalidate();
  reducedMQ.addEventListener('change', invalidate);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else {
      last = performance.now();
      invalidate();
    }
  });

  return {
    invalidate,
    setView,
    setText,
    resize,
    get edge() {
      return { left: edge.x, right: edge.y };
    },
    setEdge(target) {
      if (FLAT) return;
      edgeTarget.set(target?.left ?? 0, target?.right ?? 0);
      if (!target || reducedMQ.matches) edge.copy(edgeTarget);
      invalidate();
    },
    setWorld(w) {
      if (w.glint) glintStart = t - (reducedMQ.matches ? 0.4 : 0);
      world = { ...world, ...w };
      invalidate();
    },
    setLook(x, y) {
      if (reducedMQ.matches) return;
      lookT.set(clamp(x, -1, 1), clamp(y, -1, 1));
    },
    lit,
    renderer,
  };
}
