#!/usr/bin/env node
// WaterLine asset pipeline CLI. Run from the repo root: `pnpm assets <command>`.
// See packages/assets/README.md for the layout and the why.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildWithStudio } from '../studio/build.mjs';
import { previewGlb } from '../studio/preview.mjs';
import { syncConsumers } from './consumers.mjs';
import {
  exportKey,
  exportName,
  ID_RE,
  loadManifest,
  MANIFEST_PATH,
  masterKey,
  PKG_DIR,
  R2_MIRROR,
  REPO_ROOT,
  saveManifest,
  sha256,
  WORK_DIR,
} from './manifest.mjs';
import { optimize, requiredExtensions } from './optimize.mjs';
import { getObject, putObject } from './r2.mjs';
import { verifyManifest } from './verify.mjs';

const HELP = `usage: pnpm assets <command>

  list                              assets, versions and export size
  add <id> --source <file> [--title <t>]
                                    register an asset; a builder .py is copied into src/<id>/,
                                    a .blend (or other binary) is staged for R2 as its source master
  add-master <id> <file>            stage another master (texture painting, sculpt) for R2
  build <id> [--raw <file.glb>] [--blender <path>] [--res <px>] [--save-blend] [--lock-positions]
                                    Blender (.py source) -> raw GLB
                                    -> optimized export, manifest updated; lock shoreline positions
  upload [<id>]                     push staged masters and big exports to R2 (needs \`cf login\`)
  fetch <id>                        pull an asset's masters from R2 into .work/r2/
  preview <id|file.glb> [--piece <glob,...>] [--before <git ref|file.glb>] [--whole] [--size <px>]
                                    day and dusk pictures of a model (needs Blender); with --before,
                                    old above new
  sync                              copy repo exports to the apps that load them
  verify                            check manifest, files and consumers agree (CI runs this)
`;

const dirs = { pkgDir: PKG_DIR, repoRoot: REPO_ROOT };
const say = (msg) => process.stdout.write(`${msg}\n`);
const die = (msg) => {
  process.stderr.write(`assets: ${msg}\n`);
  process.exit(1);
};
const mirrorPath = (key) => join(R2_MIRROR, key);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

function getAsset(manifest, id) {
  const asset = manifest.assets[id];
  if (!asset) die(`no asset "${id}" (known: ${Object.keys(manifest.assets).join(', ') || 'none'})`);
  return asset;
}

function stageMaster(manifest, id, file) {
  const asset = getAsset(manifest, id);
  const bytes = readFileSync(file);
  const hash = sha256(bytes);
  const name = basename(file);
  const masters = asset.masters ?? [];
  const same = masters.find((m) => basename(m.key) === name && m.version === asset.version);
  if (same?.sha256 === hash) return same;
  if (same) asset.version += 1; // a changed master never overwrites: it gets a new version
  const entry = {
    key: masterKey(id, asset.version, name),
    version: asset.version,
    sha256: hash,
    bytes: bytes.length,
    uploaded: false,
  };
  mkdirSync(dirname(mirrorPath(entry.key)), { recursive: true });
  copyFileSync(file, mirrorPath(entry.key));
  asset.masters = [...masters, entry];
  return entry;
}

function cmdList(manifest) {
  for (const [id, a] of Object.entries(manifest.assets)) {
    const e = a.export;
    say(`${id} v${a.version}  ${a.title ?? ''}\n  ${e ? `${kb(e.bytes)} (${e.store})` : 'not built'}`);
  }
}

function cmdAdd(manifest, id, values) {
  if (!ID_RE.test(id ?? '')) die(`asset id must match ${ID_RE}`);
  if (manifest.assets[id]) die(`asset "${id}" exists; use build or add-master`);
  if (!values.source) die('add needs --source <file>');
  const src = resolve(values.source);
  manifest.assets[id] = {
    title: values.title ?? id,
    version: 1,
    source: {},
    masters: [],
    consumers: ['apps/web/public/models/[name]'],
  };
  if (src.endsWith('.py') || src.endsWith('.studio.mjs')) {
    const rel = `src/${id}/${basename(src)}`;
    mkdirSync(join(PKG_DIR, 'src', id), { recursive: true });
    copyFileSync(src, join(PKG_DIR, rel));
    manifest.assets[id].source = { file: rel, sha256: sha256(readFileSync(src)) };
  } else {
    const m = stageMaster(manifest, id, src);
    manifest.assets[id].source = { master: m.key };
  }
  saveManifest(manifest);
  say(`added ${id}; next: pnpm assets build ${id}`);
}

function findBlender(flag) {
  const candidates = [
    flag,
    process.env.BLENDER,
    'blender',
    '/Applications/Blender.app/Contents/MacOS/Blender',
  ];
  for (const c of candidates.filter(Boolean)) {
    const res = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (res.status === 0) return { bin: c, version: /Blender (\S+)/.exec(res.stdout)?.[1] ?? 'unknown' };
  }
  return die('Blender not found: install it (brew install --cask blender) or pass --blender <path>');
}

function resolveSource(manifest, id, asset) {
  if (asset.source.file) {
    const full = join(PKG_DIR, asset.source.file);
    const hash = sha256(readFileSync(full));
    if (hash !== asset.source.sha256) {
      asset.version += 1;
      asset.source.sha256 = hash;
      say(`${id}: source changed, now v${asset.version}`);
    }
    return full;
  }
  const local = mirrorPath(asset.source.master);
  const m = asset.masters.find((x) => x.key === asset.source.master);
  if (!existsSync(local)) getObject(manifest.bucket, m.key, local);
  if (sha256(readFileSync(local)) !== m.sha256) die(`${local} does not match the manifest hash`);
  return local;
}

/** A registered asset's export, or a GLB file; `ref` reads the export as it was at that git ref. */
function previewSource(manifest, target, ref) {
  if (target.endsWith('.glb')) return { bytes: readFileSync(resolve(target)), label: basename(target) };
  if (!ref) {
    const exported = getAsset(manifest, target).export?.file;
    if (!exported) die(`${target} has no export in the repo: build it first, or pass a GLB file`);
    const file = join(PKG_DIR, exported);
    return { bytes: readFileSync(file), label: 'new.glb' };
  }
  const git = (path) => {
    const r = spawnSync('git', ['show', `${ref}:packages/assets/${path}`], {
      cwd: REPO_ROOT,
      maxBuffer: 1 << 28,
    });
    if (r.status !== 0) die(`git show failed for ${ref}: ${r.stderr}`);
    return r.stdout;
  };
  const old = JSON.parse(git('manifest.json')).assets[target];
  if (!old) die(`no asset "${target}" at ${ref}`);
  return { bytes: git(old.export.file), label: 'old.glb' };
}

async function cmdPreview(manifest, target, values) {
  if (!target) die('usage: preview <id|file.glb>');
  if (values.before && target.endsWith('.glb') && !values.before.endsWith('.glb')) {
    die('--before with a git ref needs an asset id; for a GLB file give the old GLB');
  }
  if (values.size && !/^[1-9]\d*$/.test(values.size)) die('--size takes a number of pixels');
  const glbs = [previewSource(manifest, target)];
  if (values.before) {
    const old = values.before.endsWith('.glb')
      ? previewSource(manifest, values.before)
      : previewSource(manifest, target, values.before);
    glbs.unshift(old);
  }
  const outDir = join(WORK_DIR, 'preview', basename(target, '.glb'));
  const lines = await previewGlb(glbs, outDir, {
    blender: values.blender,
    pieces: values.piece?.split(',') ?? null,
    whole: values.whole,
    size: values.size ? Number(values.size) : undefined,
  });
  if (!lines) die('preview needs Blender: set BLENDER or pass --blender <path>');
  say(lines.join('\n'));
}

async function cmdBuild(manifest, id, values) {
  const asset = getAsset(manifest, id);
  const source = resolveSource(manifest, id, asset);
  const work = join(WORK_DIR, id);
  mkdirSync(work, { recursive: true });

  let rawPath = values.raw ? resolve(values.raw) : join(work, 'raw.glb');
  let builtWith = 'imported raw GLB';
  if (!values.raw && source.endsWith('.studio.mjs')) {
    rawPath = join(work, 'raw.glb');
    builtWith = await buildWithStudio(source, rawPath, work, id, values);
    if (!values['no-preview']) {
      // day and dusk pictures of the raw model (needs Blender): look before the game sees it
      const glbs = [{ bytes: readFileSync(rawPath), label: 'raw.glb' }];
      try {
        const shots = await previewGlb(glbs, join(work, 'preview'), { blender: values.blender });
        console.log(
          shots ? `${id}: preview\n  ${shots.join('\n  ')}` : `${id}: no Blender, skipped the preview`,
        );
      } catch (err) {
        console.warn(`${id}: preview failed, building anyway: ${err.message}`);
      }
    }
  } else if (!values.raw) {
    const blender = findBlender(values.blender);
    const blendOut = values['save-blend'] ? join(work, `${id}.blend`) : null;
    const args = ['-b', '--factory-startup', '-P', join(PKG_DIR, 'blender/export_gltf.py'), '--'];
    args.push('--source', source, '--out', rawPath, ...(blendOut ? ['--blend', blendOut] : []));
    rmSync(rawPath, { force: true });
    const res = spawnSync(blender.bin, args, { stdio: 'inherit' });
    if (res.status !== 0 || !existsSync(rawPath)) die(`Blender export failed for ${id}`);
    builtWith = `Blender ${blender.version}`;
    if (blendOut) stageMaster(manifest, id, blendOut);
  }
  rawPath = resolve(rawPath);
  const raw = new Uint8Array(readFileSync(rawPath));
  // Once a shoreline opts in, do not silently quantize it on the next rebuild.
  const lockPositions = values['lock-positions'] === true || asset.built?.lockPositions === true;
  asset.built = {
    with: builtWith,
    rawSha256: sha256(raw),
    ...(lockPositions ? { lockPositions: true } : {}),
  };

  const { glb, stats } = await optimize(raw, { lockPositions });
  const hash = sha256(glb);
  const name = exportName(id, hash);
  const old = asset.export;
  if (old?.store === 'repo' && old.sha256 !== hash) rmSync(join(PKG_DIR, old.file), { force: true });

  let entry;
  if (glb.length <= manifest.repoMaxBytes) {
    const file = `exports/${id}/${name}`;
    mkdirSync(join(PKG_DIR, 'exports', id), { recursive: true });
    writeFileSync(join(PKG_DIR, file), glb);
    entry = { store: 'repo', file };
  } else {
    const key = exportKey(id, name);
    mkdirSync(dirname(mirrorPath(key)), { recursive: true });
    writeFileSync(mirrorPath(key), glb);
    entry = { store: 'r2', key, uploaded: old?.sha256 === hash ? old.uploaded : false };
  }
  asset.export = {
    ...entry,
    sha256: hash,
    bytes: glb.length,
    extensionsRequired: await requiredExtensions(glb),
    ...stats,
  };
  say(`${id}: ${kb(raw.length)} -> ${kb(glb.length)} (${entry.store})`);
  saveManifest(manifest);
  const n = syncConsumers(manifest, dirs, say);
  say(`manifest updated${n ? `, ${n} consumer file(s) synced` : ''}`);
}

function cmdUpload(manifest, only) {
  let sent = 0;
  for (const [id, asset] of Object.entries(manifest.assets)) {
    if (only && id !== only) continue;
    const pending = [
      ...(asset.masters ?? []).filter((m) => !m.uploaded),
      ...[asset.export].filter((e) => e?.store === 'r2' && !e.uploaded),
    ];
    for (const item of pending) {
      const local = mirrorPath(item.key);
      if (sha256(readFileSync(local)) !== item.sha256) die(`${local} changed after staging; rebuild ${id}`);
      putObject(manifest.bucket, item.key, local);
      item.uploaded = true;
      saveManifest(manifest); // after each object, so an interrupted run resumes cleanly
      sent++;
      say(`uploaded ${item.key}`);
    }
  }
  say(sent ? `${sent} object(s) uploaded to ${manifest.bucket}` : 'nothing to upload');
}

function cmdFetch(manifest, id) {
  const asset = getAsset(manifest, id);
  for (const m of asset.masters ?? []) {
    const local = mirrorPath(m.key);
    if (existsSync(local) && sha256(readFileSync(local)) === m.sha256) continue;
    const bytes = getObject(manifest.bucket, m.key, local);
    if (sha256(bytes) !== m.sha256) die(`${m.key} from R2 does not match the manifest hash`);
    say(`fetched ${m.key} -> ${relative(REPO_ROOT, local)}`);
  }
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    source: { type: 'string' },
    title: { type: 'string' },
    raw: { type: 'string' },
    blender: { type: 'string' },
    sculta: { type: 'string' },
    hullyeah: { type: 'string' },
    'no-hullyeah': { type: 'boolean' },
    'allow-floating': { type: 'boolean' },
    'no-preview': { type: 'boolean' },
    res: { type: 'string' },
    piece: { type: 'string' },
    before: { type: 'string' },
    whole: { type: 'boolean' },
    size: { type: 'string' },
    'save-blend': { type: 'boolean' },
    'lock-positions': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
const [cmd, arg, arg2] = positionals;
if (!cmd || values.help) {
  say(HELP);
  process.exit(cmd ? 0 : 1);
}
const manifest = loadManifest(MANIFEST_PATH);

switch (cmd) {
  case 'list':
    cmdList(manifest);
    break;
  case 'add':
    cmdAdd(manifest, arg, values);
    break;
  case 'add-master':
    if (!arg2) die('usage: add-master <id> <file>');
    say(`staged ${stageMaster(manifest, arg, resolve(arg2)).key}`);
    saveManifest(manifest);
    break;
  case 'build':
    await cmdBuild(manifest, arg, values);
    break;
  case 'preview':
    await cmdPreview(manifest, arg, values);
    break;
  case 'upload':
    cmdUpload(manifest, arg);
    break;
  case 'fetch':
    cmdFetch(manifest, arg);
    break;
  case 'sync':
    syncConsumers(manifest, dirs, say);
    break;
  case 'verify': {
    const problems = verifyManifest(manifest, dirs);
    for (const p of problems) process.stderr.write(`- ${p}\n`);
    if (problems.length) die(`${problems.length} problem(s)`);
    say(`manifest ok: ${Object.keys(manifest.assets).length} asset(s)`);
    break;
  }
  default:
    die(`unknown command "${cmd}"\n\n${HELP}`);
}
