// Studio build: <id>.studio.mjs -> Sculta geometry -> Hullyeah conditioning (weld, LOD chain, collision
// hulls) -> finish (flat paint, baked AO, anchors) -> raw GLB for the optimizer.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkContacts } from './contact.mjs';
import { finish } from './finish.mjs';

function findTool(name, flag, env) {
  for (const c of [flag, process.env[env], name].filter(Boolean)) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return { bin: c, version: (r.stdout || r.stderr).trim().split('\n')[0] };
  }
  throw new Error(
    `${name} not found: install it from its GitHub release (check the sha256), then set ${env} or pass --${name}`,
  );
}

function run(tool, args, what) {
  const r = spawnSync(tool.bin, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${what} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout + r.stderr;
}

export async function buildWithStudio(source, rawPath, work, id, values = {}) {
  mkdirSync(work, { recursive: true });
  const sculta = findTool('sculta', values.sculta, 'SCULTA');
  const mod = await import(`${pathToFileURL(resolve(source)).href}?t=${Date.now()}`);
  const made = mod.default();
  const pieces = Array.isArray(made) ? made : [made];
  const scriptPath = join(work, `${id}.sculta`);
  const partsPath = join(work, `${id}.parts.glb`);
  writeFileSync(scriptPath, pieces.map((p) => p.sculta()).join('\n'));
  const log = run(sculta, ['eval', '--scene', '--no-strict', '-o', partsPath, scriptPath], 'Sculta');
  if (!existsSync(partsPath)) throw new Error(`Sculta wrote nothing for ${id}`);
  const parts = /parts=(\d+)/.exec(log)?.[1];

  // nothing may float: every primitive has to touch the rest of the model or the water line
  // (each piece of a kit is checked on its own: pieces are placed apart in the game)
  const contact = { primitives: 0, floating: [] };
  for (const p of pieces) {
    const r = await checkContacts(partsPath, { piece: p.name });
    contact.primitives += r.primitives;
    contact.floating.push(...r.floating.map((f) => ({ ...f, piece: p.name })));
  }
  if (contact.floating.length && !values['allow-floating']) {
    const list = contact.floating
      .map(
        (f) =>
          `  ${f.piece}: ${f.primitives} primitive(s) of ${f.part} at (${f.center.join(', ')}), ${f.nearest} from the nearest part, near (${(f.near ?? []).join(', ')})`,
      )
      .join('\n');
    throw new Error(
      `${id}: ${contact.floating.length} floating group(s) (game units, Y up):\n${list}\nSeat them, or pass --allow-floating if the gap is meant.`,
    );
  }

  let hy = '';
  if (!values['no-hullyeah']) {
    // Hullyeah: weld check, LOD chain and collision hulls on the same parts. Sidecars stay in the work dir.
    const hullyeah = findTool('hullyeah', values.hullyeah, 'HULLYEAH');
    const lodPath = join(work, `${id}.lod.glb`);
    const out = run(
      hullyeah,
      [
        'eval',
        '--in',
        partsPath,
        '-e',
        'm = load("' +
          partsPath +
          '") | weld(preserve_parts=true) | lod(0.5, 0.25) | decompose(max_hulls=8, per_part=false)',
        '--glb',
        lodPath,
      ],
      'Hullyeah',
    );
    hy =
      (/(WT=\S+).*?\n/.exec(out)?.[1] ?? '') +
      ' ' +
      (/lods: (.*)/.exec(out)?.[1] ?? '') +
      ' ' +
      (/hulls?:? ?(.*)/.exec(out)?.[0] ?? '');
    hy = `${hullyeah.version}; ${hy.trim()}`;
  }

  if (mod.texture) {
    // an atlas-textured model: a Blender script unwraps each paint region into the atlas and bakes the AO
    const script = resolve(dirname(resolve(source)), mod.texture);
    const cli = process.env.BLENDER_CLI ?? values['blender-cli'];
    const blender = process.env.BLENDER ?? values.blender;
    const env = { ...process.env, SEAPROPS_IN: resolve(partsPath), SEAPROPS_OUT: resolve(rawPath) };
    const r = cli
      ? spawnSync(cli, ['run', script, '--factory-startup'], { encoding: 'utf8', env, maxBuffer: 1 << 28 })
      : spawnSync(blender ?? 'blender', ['-b', '--factory-startup', '-P', script], {
          encoding: 'utf8',
          env,
          maxBuffer: 1 << 28,
        });
    if (r.status !== 0 || !existsSync(rawPath)) {
      throw new Error(`texture step failed (set BLENDER_CLI or BLENDER):\n${r.stdout}\n${r.stderr}`);
    }
    console.log(
      `${id}: Sculta ${parts} parts, ${contact.primitives} primitives all touching, textured by ${basename(script)} (${cli ? 'blender-cli' : 'Blender'})`,
    );
    return `Sculta ${sculta.version} + ${cli ? 'blender-cli' : 'Blender'} atlas texture`;
  }

  const stats = await finish(partsPath, rawPath, {
    name: id,
    pieces: pieces.map((p) => ({
      name: p.name,
      seed: p.seed,
      anchors: p.anchors,
      origin: p.origin,
      pivot: p.pivot,
    })),
    fields: mod.fields ?? {},
    ...(mod.finishOptions ?? {}), // e.g. { normals: false, levels: 48 } for a model the game shades flat
  });
  console.log(
    `${id}: Sculta ${parts} parts, ${contact.primitives} primitives all touching, ${stats.tris} tris (${stats.glow} glow); ${hy || 'no Hullyeah'}`,
  );
  return `Sculta ${sculta.version}${hy ? ` + Hullyeah` : ''} + studio finish`;
}
