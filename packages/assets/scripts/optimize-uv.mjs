// The optimize step for blender/uv_wear.py: the shared one, keeping the UVs it just made.
//   node optimize-uv.mjs <raw.glb> <out.glb>
import { readFileSync, writeFileSync } from 'node:fs';
import { optimize } from './optimize.mjs';

const [raw, out] = process.argv.slice(2);
if (!raw || !out) throw new Error('usage: node optimize-uv.mjs <raw.glb> <out.glb>');
const { glb } = await optimize(new Uint8Array(readFileSync(raw)), { keepUvs: true });
writeFileSync(out, glb);
