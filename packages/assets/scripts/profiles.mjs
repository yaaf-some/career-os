// Export profiles: one raw Blender master becomes one game-ready file per engine.
// An asset picks its profiles in manifest.json and may override any field per profile.

export const PROFILES = {
  // Three.js in apps/web. Quantized (KHR_mesh_quantization) and meshopt-compressed
  // (EXT_meshopt_compression). three's MeshoptDecoder compiles its Wasm on the main thread,
  // which the site CSP allows through 'wasm-unsafe-eval' (ADR-051); never call useWorkers(),
  // since worker-src stays 'none'. Textures: WebP, decoded by the browser itself.
  web: {
    quantize: true,
    reorder: true,
    join: false,
    meshopt: true,
    textures: 'webp',
    maxTextureSize: 2048,
  },
  // Three.js pages whose host may block WebAssembly (the wheelhouse Claude artifact).
  // Quantized only: GLTFLoader reads it with no decoder at all.
  embed: {
    quantize: true,
    reorder: true,
    join: false,
    meshopt: false,
    textures: 'webp',
    maxTextureSize: 2048,
  },
  // Godot 4.8 (godot/). Its glTF importer reads KTX2 and WebP textures but not meshopt,
  // Draco or KHR_mesh_quantization, and it re-imports everything into its own resources
  // with its own VRAM compression. So geometry stays plain and lossless.
  godot: {
    quantize: false,
    reorder: false,
    join: false,
    meshopt: false,
    textures: 'webp',
    maxTextureSize: 4096,
  },
};

// KTX2 is held for now (docs/studio/toolchain.md): it needs a worker-src change and pays
// off in GPU memory only once textures pass about 30 MB decoded on the iPhone.
export const TEXTURE_FORMATS = ['webp', 'png', 'keep'];

export function profileFor(name, overrides = {}) {
  const base = PROFILES[name];
  if (!base) throw new Error(`unknown profile "${name}" (known: ${Object.keys(PROFILES).join(', ')})`);
  const merged = { ...base, ...overrides };
  if (!TEXTURE_FORMATS.includes(merged.textures)) {
    throw new Error(
      `profile ${name}: textures "${merged.textures}" is not supported yet (use ${TEXTURE_FORMATS.join(', ')}; ` +
        'KTX2 is held, see README "Why these tools")',
    );
  }
  return merged;
}
