import { NoColorSpace, RepeatWrapping, type Texture, TextureLoader } from 'three/webgpu';

/**
 * The shared wear texture (CC0, packed by `packages/assets/studio/wear-atlas.py`, sources in
 * `docs/studio/wear-textures.md`): R rust mottling, G weathered grain, B moss, A grime and chipping.
 * Loaded once before the first material is built; without it the painted materials simply stay clean.
 */
export const WEAR_URL = '/textures/wear.png';

let wear: Texture | null = null;

export const getWearTexture = (): Texture | null => wear;

export async function loadWearTexture(url = WEAR_URL): Promise<Texture | null> {
  try {
    const tex = await new TextureLoader().loadAsync(url);
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
    tex.colorSpace = NoColorSpace; // data, not colour
    tex.needsUpdate = true;
    wear = tex;
    return tex;
  } catch (err) {
    console.warn('wear texture did not load', err);
    return null;
  }
}

export function disposeWearTexture(): void {
  wear?.dispose();
  wear = null;
}
