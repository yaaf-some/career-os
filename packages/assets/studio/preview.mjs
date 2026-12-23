// Model previews: one picture sheet from plain background Blender, lit roughly like the game by day and
// at dusk, with the game's wear texture. For looking while you model; a look is still judged in the game
// (`pnpm lookdev:snap`, docs/runbooks/shots.md). preview.py does the rendering.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEAR = resolve(HERE, '../../../apps/web/public/textures/wear.png');

/** Blender's importer reads neither meshopt nor quantized geometry reliably, so write a plain copy. */
export async function decodeGlb(bytes, outPath) {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(bytes);
  await doc.transform(dequantize());
  for (const ext of doc.getRoot().listExtensionsUsed()) {
    if (ext.extensionName === 'EXT_meshopt_compression' || ext.extensionName === 'KHR_mesh_quantization') {
      ext.dispose();
    }
  }
  writeFileSync(outPath, await io.writeBinary(doc));
  return outPath;
}

/** The job preview.py reads. `glbs` are plain GLBs, oldest first. */
export function previewJob(glbs, out, { pieces = null, whole = false, size = 360 } = {}) {
  return {
    models: glbs.map((glb) => ({ glb: resolve(glb) })),
    pieces,
    whole,
    size,
    wear: existsSync(WEAR) ? WEAR : null,
    out: resolve(out),
  };
}

/**
 * Renders the sheet and returns the lines to print: its path and what each row is.
 * Returns null when Blender is not installed (the preview is optional).
 */
export async function previewGlb(glbs, outDir, options = {}) {
  const candidates = [
    options.blender,
    process.env.BLENDER,
    'blender',
    '/Applications/Blender.app/Contents/MacOS/Blender',
  ];
  const blender = candidates.filter(Boolean).find((c) => spawnSync(c, ['--version']).status === 0);
  if (!blender) return null;
  mkdirSync(outDir, { recursive: true });
  const plain = [];
  for (const [i, { bytes, label }] of glbs.entries()) {
    plain.push(await decodeGlb(bytes, join(outDir, `${i}-${basename(label, '.glb')}.glb`)));
  }
  const out = join(outDir, 'sheet.png');
  rmSync(out, { force: true });
  const job = JSON.stringify(previewJob(plain, out, options));
  const args = ['-b', '--factory-startup', '-P', join(HERE, 'preview.py'), '--', job];
  const r = spawnSync(blender, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0 || !existsSync(out)) {
    throw new Error(`preview failed:\n${`${r.stdout}\n${r.stderr}`.slice(-3000)}`);
  }
  const rows = /PREVIEW rows: (.*)/.exec(r.stdout)?.[1];
  return [
    out,
    'columns: three angles by day, then the same three at dusk',
    `rows: ${rows}${glbs.length > 1 ? ` (each ${glbs.map((g) => g.label).join(' above ')})` : ''}`,
  ];
}
