import { mulberry32, renderInk } from './hut-ink.js';
import * as THREE from './vendor/three.module.js';

// Invert the unit square -> page mapping. Local painting pixels, y down.
// First corner is (0,0), followed by top right, bottom left, bottom right.
function projection(w, h, [a, b, c, d, e, f] = [w, 0, 0, h, w, h]) {
  const det = (a - e) * (d - f) - (c - e) * (b - f);
  const g = ((e - a - c) * (d - f) - (f - b - d) * (c - e)) / det;
  const k = ((a - e) * (f - b - d) - (b - f) * (e - a - c)) / det;
  return new THREE.Matrix3().set(a * (1 + g), c * (1 + k), 0, b * (1 + g), d * (1 + k), 0, g, k, 1).invert();
}

function slip({ key, tag, title, done }, dpr) {
  const rand = mulberry32(key);
  const words = title.split(' ');
  let split = 1;
  for (let i = 2; i < words.length; i++) {
    const longest = (n) => Math.max(words.slice(0, n).join(' ').length, words.slice(n).join(' ').length);
    if (longest(i) < longest(split)) split = i;
  }
  const rows = title.length <= 8 ? [title] : [words.slice(0, split).join(' '), words.slice(split).join(' ')];
  const canvas = renderInk({
    width: 96,
    height: 78,
    dpr,
    seed: key,
    solid: true,
    background: (ctx) => drawPaper(ctx, dpr, done, rand),
    lines: [
      {
        text: tag,
        x: 10,
        y: 21,
        size: 15,
        medium: 'typed',
        maxWidth: 49,
        color: done ? '#795538' : '#542e19',
      },
      ...rows.map((text, i) => ({
        text,
        x: 9,
        y: (rows.length === 1 ? 54 : 44) + 20 * i,
        size: 28,
        xHeight: 8.6,
        color: done ? '#56504b' : '#26243a',
        weight: 700,
        maxWidth: 78,
      })),
    ],
  });
  const ctx = canvas.getContext('2d');
  drawPin(ctx, done);
  return canvas;
}

// Paint source-over so the opaque sheet covers the interior of its own shadow.
function drawPaper(ctx, dpr, done, rand) {
  ctx.save();
  ctx.shadowColor = '#090602ce';
  ctx.shadowOffsetX = 2 * dpr;
  ctx.shadowOffsetY = 3 * dpr;
  ctx.shadowBlur = 2.5 * dpr;
  const wash = ctx.createLinearGradient(5, 5, 40, 73);
  wash.addColorStop(0, done ? '#e5dbbd' : '#f2e7c6');
  wash.addColorStop(1, done ? '#d4c8a9' : '#ded1aa');
  ctx.fillStyle = wash;
  ctx.beginPath();
  ctx.moveTo(5, 7 + rand() * 3);
  ctx.lineTo(7 + rand() * 4, 5);
  ctx.lineTo(90, 6);
  ctx.lineTo(91, 69 - rand() * 4);
  for (let x = 88; x >= 6; x -= 3) ctx.lineTo(x, 73 - rand() * 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPin(ctx, done) {
  const pin = ctx.createRadialGradient(63, 10, 0, 64, 11, 5);
  pin.addColorStop(0, '#ffd296');
  pin.addColorStop(0.48, '#a0331c');
  pin.addColorStop(1, '#361917');
  ctx.fillStyle = pin;
  ctx.beginPath();
  ctx.arc(64, 11, 4, 0, Math.PI * 2);
  ctx.fill();
  if (done) {
    ctx.lineCap = 'round';
    for (const [color, width] of [
      ['#305345', 4],
      ['#f2f3db', 2],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(71, 16);
      ctx.lineTo(76, 22);
      ctx.quadraticCurveTo(80, 13, 88, 9);
      ctx.stroke();
    }
  }
}

export function createSurfaces(scene, plate, light, pw, ph) {
  const items = new Map();
  const geometry = new THREE.PlaneGeometry(1, 1);
  const fragmentShader = `
    ${light}
    uniform sampler2D marks;
    uniform vec2 origin, centre, extent;
    uniform mat3 inversePage;
    uniform float feedback;
    uniform int kind;
    varying vec2 vUv;
    void main(){
      vec2 size=vec2(${pw}.0,${ph}.0);
      vec2 px=origin+centre+(vUv-0.5)*vec2(1.,-1.)*extent;
      vec2 uv=plateUV(vec2(px.x,size.y-px.y)/size);
      vec3 q=inversePage*vec3(vec2(uv.x,1.-uv.y)*size-origin,1.);
      vec2 st=q.xy/q.z;
      vec4 paint=texture2D(marks,vec2(st.x,1.-st.y));
      if(any(lessThan(st,vec2(0.))) || any(greaterThan(st,vec2(1.))) || paint.a<0.002) discard;
      vec3 col;
      if(kind==2){
        // Flat paper has its own ambient light, independent of the slate normals.
        vec3 lightLevel=vec3(0.78+0.18*day);
        for(int i=0;i<2;i++){
          vec2 d=(lamps[i].xy-uv)*vec2(1.777,1.);
          lightLevel+=vec3(0.48,0.28,0.09)*lamps[i].z*flick[i]*(1.-0.55*day)/(1.+24.*dot(d,d));
        }
        col=paint.rgb*max(vec3(0.75),lightLevel*(1.+0.12*feedback));
      } else {
        vec3 base=texture2D(map,uv).rgb;
        vec3 pigment=kind==0 ? paint.rgb*(base*0.8+0.38)
                             : base+paint.rgb*(0.50+0.12*texture2D(nrm,uv).g);
        col=illuminate(pigment,uv)*(1.+0.22*feedback);
      }
      gl_FragColor=vec4(col,paint.a);
      #include <colorspace_fragment>
    }`;
  function make(s) {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      defines: plate.defines,
      vertexShader: plate.vertexShader,
      fragmentShader,
      uniforms: {
        ...plate.uniforms,
        marks: { value: null },
        origin: { value: new THREE.Vector2(s.x, s.y) },
        centre: { value: new THREE.Vector2() },
        extent: { value: new THREE.Vector2() },
        inversePage: { value: null },
        feedback: { value: 0 },
        kind: { value: s.tag != null ? 2 : s.chalk ? 1 : 0 },
      },
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 10.5;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { mesh, u: material.uniforms };
  }
  function remove(key, item) {
    scene.remove(item.mesh);
    item.mesh.material.dispose();
    item.u.marks.value?.dispose();
    if (item.spec?.tag != null) item.spec.hit.style.transform = '';
    items.delete(key);
  }
  function update(specs, force) {
    for (const [key, item] of items) if (!specs.some((s) => s.key === key)) remove(key, item);
    // RGBA8 plus mip chain, including up to 24 slips.
    const area = specs.reduce((sum, s) => sum + (s.tag != null ? 96 * 78 : s.w * s.h), 0);
    const dpr = Math.min(Math.max(1.5, window.devicePixelRatio || 1), 2.5, Math.sqrt(1400000 / area));
    for (const s of specs) {
      const item = items.get(s.key) ?? make(s);
      items.set(s.key, item);
      item.spec = s;
      const { u } = item;
      u.inversePage.value = projection(s.w, s.h, s.page);
      // Pad for the maximum Marigold shift and the splayed page corners.
      u.centre.value.set(s.w / 2, s.h / 2);
      u.extent.value.set(s.w + (s.page ? 56 : 26), s.h + 18);
      const signature = JSON.stringify([dpr, s.lines, s.tag, s.title, s.done]);
      if (!force && signature === item.signature) continue;
      const canvas =
        s.tag != null
          ? slip(s, dpr)
          : renderInk({ lines: s.lines, width: s.w, height: s.h, dpr, seed: s.key });
      u.marks.value?.dispose();
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      u.marks.value = tex;
      item.signature = signature;
    }
  }
  function frame(place, dt, reduced) {
    for (const { mesh, spec: s, u } of items.values()) {
      const pos = u.origin.value;
      const active = s.hit?.matches(':active') ? -1 : s.hit?.matches(':hover,:focus-visible') ? 1 : 0;
      u.feedback.value = active;
      const lift = reduced ? 0 : active * 3;
      const decay = reduced ? 0 : Math.exp(-10 * dt);
      const approach = (v, target) => (Math.abs(v - target) < 0.1 ? target : target + (v - target) * decay);
      pos.set(approach(pos.x, s.x), approach(pos.y, s.y - lift));
      if (s.tag != null) {
        const moving = pos.x !== s.x || pos.y !== s.y;
        const transform = moving ? `translate(${pos.x - s.x}px,${pos.y - s.y}px)` : '';
        if (s.hit.style.transform !== transform) s.hit.style.transform = transform;
      }
      const size = u.extent.value;
      place(mesh, pos.x + u.centre.value.x, pos.y + u.centre.value.y, size.x, size.y);
    }
  }
  return {
    update,
    frame,
    dispose() {
      for (const [key, item] of items) remove(key, item);
      geometry.dispose();
    },
  };
}
