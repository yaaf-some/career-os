// Babylon's WebGPU engine wants WGSL; its WebGL2 engine wants GLSL. Using GLSL on WebGPU would make
// Babylon fetch ~1 MB of glslang/twgsl WASM from its CDN, so every custom shader here is written once
// in a tiny shared dialect and emitted in both languages.
//
//   F/V2/V3/V4 name = expr;   typed variable (float / vec2 / vec3 / vec4)
//   U.name                    uniform
//   IN.name                   varying in a fragment shader
//   TEX(name, uv)             sample a texture (explicit LOD 0, safe in loops; TEX calls must not nest)
//   LOOP(i, N) { ... }        counted loop; FLT(i) converts the counter
//   OUT(expr)                 fragment output; POS(expr) vertex clip position; VARY(name, expr)
//   ATTR(name)                vertex attribute

export type Lang = 'glsl' | 'wgsl';
export type T = 'f' | 'v2' | 'v3' | 'v4' | 'm4';

const GL: Record<T, string> = { f: 'float', v2: 'vec2', v3: 'vec3', v4: 'vec4', m4: 'mat4' };
const WG: Record<T, string> = { f: 'f32', v2: 'vec2f', v3: 'vec3f', v4: 'vec4f', m4: 'mat4x4f' };

export interface ShaderSpec {
  uniforms: [string, T, number?][];
  samplers?: string[];
  attributes?: [string, T][];
  varyings?: [string, T][];
  functions?: string; // helper functions written with FN(name, ret, args) ... see fn()
  body: string;
}

/** Replace NAME(args) calls, matching nested parentheses. */
function replaceCalls(src: string, name: string, fn: (args: string) => string): string {
  let out = '';
  let i = 0;
  const re = new RegExp(`\\b${name}\\(`, 'g');
  for (;;) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) break;
    let depth = 1;
    let j = m.index + m[0].length;
    while (j < src.length && depth > 0) {
      if (src[j] === '(') depth++;
      else if (src[j] === ')') depth--;
      j++;
    }
    out += src.slice(i, m.index) + fn(src.slice(m.index + m[0].length, j - 1));
    i = j;
  }
  return out + src.slice(i);
}

/** Declare a helper: FN name(a: F, b: V2) -> F { ... } */
function translateBody(src: string, lang: Lang, stage: 'vertex' | 'fragment'): string {
  let s = src;
  const ty = lang === 'glsl' ? GL : WG;
  // typed declarations
  s = s.replace(/\b(F|V2|V3|V4)\s+([a-zA-Z_]\w*)\s*=/g, (_m, t: string, n: string) => {
    const k = (t === 'F' ? 'f' : t.toLowerCase()) as T;
    return lang === 'glsl' ? `${GL[k]} ${n} =` : `var ${n}: ${WG[k]} =`;
  });
  s = s.replace(/\bLOOP\((\w+),\s*(\w+)\)/g, (_m, i: string, n: string) =>
    lang === 'glsl'
      ? `for (int ${i} = 0; ${i} < ${n}; ${i}++)`
      : `for (var ${i}: i32 = 0; ${i} < ${n}; ${i}++)`,
  );
  s = s.replace(/\bFLT\(/g, lang === 'glsl' ? 'float(' : 'f32(');
  s = replaceCalls(s, 'TEX', (args) => {
    const comma = args.indexOf(',');
    const n = args.slice(0, comma).trim();
    const uvExpr = args.slice(comma + 1).trim();
    return lang === 'glsl'
      ? `texture2D(${n}, ${uvExpr})`
      : `textureSampleLevel(${n}, ${n}Sampler, ${uvExpr}, 0.0)`;
  });
  s = s.replace(/\bU\.(\w+)/g, lang === 'glsl' ? '$1' : 'uniforms.$1');
  s = s.replace(
    /\bIN\.(\w+)/g,
    lang === 'glsl' ? '$1' : stage === 'vertex' ? 'vertexInputs.$1' : 'fragmentInputs.$1',
  );
  s = s.replace(/\bATTR\((\w+)\)/g, lang === 'glsl' ? '$1' : 'vertexInputs.$1');
  s = s.replace(/\bVARY\((\w+),/g, (_m, n: string) =>
    lang === 'glsl' ? `${n} = (` : `vertexOutputs.${n} = (`,
  );
  s = s.replace(/\bPOS\(/g, lang === 'glsl' ? 'gl_Position = (' : 'vertexOutputs.position = (');
  s = s.replace(/\bOUT\(/g, lang === 'glsl' ? 'gl_FragColor = (' : 'fragmentOutputs.color = (');
  // helper functions: FN name(a: F, b: V3) -> V3 {
  s = s.replace(
    /\bFN\s+(\w+)\(([^)]*)\)\s*->\s*(F|V2|V3|V4)\s*\{/g,
    (_m, n: string, args: string, r: string) => {
      const k = (x: string) => (x === 'F' ? 'f' : x.toLowerCase()) as T;
      const list = args
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean)
        .map((a) => {
          const [an, at] = a.split(':').map((x) => x.trim());
          return lang === 'glsl' ? `${GL[k(at)]} ${an}` : `${an}: ${WG[k(at)]}`;
        })
        .join(', ');
      return lang === 'glsl' ? `${GL[k(r)]} ${n}(${list}) {` : `fn ${n}(${list}) -> ${WG[k(r)]} {`;
    },
  );
  void ty;
  return s;
}

export function emit(spec: ShaderSpec, lang: Lang, stage: 'vertex' | 'fragment'): string {
  const lines: string[] = [];
  if (lang === 'glsl') {
    lines.push('precision highp float;');
    for (const [n, t, c] of spec.uniforms) lines.push(`uniform ${GL[t]} ${n}${c ? `[${c}]` : ''};`);
    for (const n of spec.samplers ?? []) lines.push(`uniform sampler2D ${n};`);
    if (stage === 'vertex')
      for (const [n, t] of spec.attributes ?? []) lines.push(`attribute ${GL[t]} ${n};`);
    for (const [n, t] of spec.varyings ?? []) lines.push(`varying ${GL[t]} ${n};`);
    lines.push(translateBody(spec.functions ?? '', lang, stage));
    lines.push('void main(void) {', translateBody(spec.body, lang, stage), '}');
  } else {
    for (const [n, t, c] of spec.uniforms)
      lines.push(`uniform ${n}: ${c ? `array<${WG[t]}, ${c}>` : WG[t]};`);
    for (const n of spec.samplers ?? [])
      lines.push(`var ${n}Sampler: sampler;`, `var ${n}: texture_2d<f32>;`);
    if (stage === 'vertex')
      for (const [n, t] of spec.attributes ?? []) lines.push(`attribute ${n}: ${WG[t]};`);
    for (const [n, t] of spec.varyings ?? []) lines.push(`varying ${n}: ${WG[t]};`);
    lines.push(translateBody(spec.functions ?? '', lang, stage));
    if (stage === 'vertex') lines.push('@vertex', 'fn main(input: VertexInputs) -> FragmentInputs {');
    else lines.push('@fragment', 'fn main(input: FragmentInputs) -> FragmentOutputs {');
    lines.push(translateBody(spec.body, lang, stage), '}');
  }
  return lines.join('\n');
}

/** A float literal both languages accept. */
export const f = (v: number) => {
  const s = v.toFixed(6);
  return s.includes('.') ? s : `${s}.0`;
};
