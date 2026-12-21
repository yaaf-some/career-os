// Clay previews with Jolteon: four views of a raw GLB, rendered in about 0.1 s each, with the framing
// and clipping report Jolteon prints. It shows the silhouette, proportion, framing and the baked vertex
// colour under plain studio light; the look under the game's light and sea is still checked in the game
// with `pnpm lookdev:snap`. See docs/studio/asset-pipeline.md.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const VIEWS = [
  { name: 'side', az: 90, el: 12 },
  { name: 'three-quarter', az: 35, el: 25 },
  { name: 'stern', az: 160, el: 25 },
  { name: 'top', az: 90, el: 70 },
];

/** The Jolteon-Pipe script for one view: import, frame, light, render. */
export function joltScript(glbPath, { az, el }, size = 900) {
  return [
    `hero = import("${resolve(glbPath)}", as="hero")`,
    'rig = env("studio_soft", ev=0) + sun_light("sun", az=40, el=45, power=4)',
    `cam = camera(fov=35) | frame(hero, fill=0.8, az=${az}, el=${el})`,
    `render(engine="fast", res=(${size},${Math.round(size * 0.65)}), strict=false)`,
    '',
  ].join('\n');
}

/**
 * Renders every view into outDir and returns one line per view: the file and Jolteon's clipping and
 * visibility report. Returns null when Jolteon is not installed (the preview is optional).
 */
export function previewGlb(glbPath, outDir, { jolteon = process.env.JOLTEON || 'jolteon' } = {}) {
  if (spawnSync(jolteon, ['--version'], { encoding: 'utf8' }).error) return null;
  mkdirSync(outDir, { recursive: true });
  const lines = [];
  for (const v of VIEWS) {
    const script = join(outDir, `${v.name}.jolt`);
    const png = join(outDir, `${v.name}.png`);
    writeFileSync(script, joltScript(glbPath, v));
    rmSync(png, { force: true });
    // Jolteon exits 1 when its strict oracle objects (a part hidden behind another is normal in a model
    // built from many parts), but still writes the picture: only a missing picture is a failure
    const r = spawnSync(jolteon, ['eval', script, '--no-strict', '--out', png], { encoding: 'utf8' });
    if (!existsSync(png)) throw new Error(`Jolteon failed for ${v.name}:\n${r.stdout}\n${r.stderr}`);
    const clip = /clip=(\d+)/.exec(r.stdout + r.stderr)?.[1];
    lines.push(`${png}${clip && clip !== '0' ? ` (CLIPPED: clip=${clip})` : ''}`);
  }
  return lines;
}

if (process.argv[1]?.endsWith('preview.mjs')) {
  const [glb, out = 'preview'] = process.argv.slice(2);
  const lines = previewGlb(glb, out);
  console.log(lines ? lines.join('\n') : 'jolteon not found: set JOLTEON or put it on the PATH');
}
