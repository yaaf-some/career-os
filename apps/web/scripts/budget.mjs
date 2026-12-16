// The JavaScript budget, run after `vite build`.
//
// What a phone downloads before the app can draw is what index.html loads:
// its module scripts, the chunks they preload, and its stylesheets. That set
// has a gzip budget. Every other chunk (loaded later through import(), such as
// the PDF and Word export) has its own per-chunk cap, so a heavy library that
// slips into the first load, or a lazy chunk that keeps growing, fails the build.
//
// Usage: node scripts/budget.mjs [distDir]   (default: the client assets in `cf build`'s output)

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

// Gzipped kilobytes for JS/CSS and raw kilobytes for pre-compressed 3D binary assets
// (1 KB = 1,000 bytes, as Vite reports them). Raise a number only in a PR that says why.
const BUDGET_KB = {
  firstLoadJs: 160,
  firstLoadCss: 10,
  lazyChunkJs: 420,
  modelAssetRaw: 350,
  modelsTotalRaw: 2000,
};

const dist = process.argv[2] ?? '.cloudflare/output/v1/workers/default/assets';
const html = readFileSync(join(dist, 'index.html'), 'utf8');

const gz = (file) => gzipSync(readFileSync(join(dist, file))).length / 1000;
const assetPath = (href) => href.replace(/^\//, '');

// Only same-origin assets that index.html loads up front.
const firstJs = new Set();
const firstCss = new Set();
for (const m of html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)) {
  firstJs.add(assetPath(m[1]));
}
for (const m of html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g)) {
  firstJs.add(assetPath(m[1]));
}
for (const m of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)) {
  firstCss.add(assetPath(m[1]));
}

if (firstJs.size === 0) {
  console.error(`budget: no module script found in ${dist}/index.html`);
  process.exit(1);
}

const allJs = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => `assets/${f}`);

const sum = (files) => [...files].reduce((n, f) => n + gz(f), 0);
const firstJsKb = sum(firstJs);
const firstCssKb = sum(firstCss);
const lazy = allJs.filter((f) => !firstJs.has(f)).map((f) => ({ file: f, kb: gz(f) }));

const failures = [];
const line = (label, kb, cap) => {
  const ok = kb <= cap;
  if (!ok) failures.push(label);
  console.log(`${ok ? 'ok  ' : 'OVER'} ${label}: ${kb.toFixed(1)} KB gzip (budget ${cap} KB)`);
};

line('first-load JavaScript', firstJsKb, BUDGET_KB.firstLoadJs);
line('first-load CSS', firstCssKb, BUDGET_KB.firstLoadCss);
for (const { file, kb } of lazy) line(`lazy chunk ${file}`, kb, BUDGET_KB.lazyChunkJs);

// Separate binary budget for lazy 3D `.glb` / texture assets under `models/` (ADR-050).
const modelsDir = join(dist, 'models');
if (existsSync(modelsDir)) {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
      const full = join(dir, ent.name);
      return ent.isDirectory() ? walk(full) : [full];
    });
  const modelFiles = walk(modelsDir).filter((f) => /\.(glb|gltf|ktx2|webp|png|bin)$/i.test(f));
  let totalModelKb = 0;
  for (const full of modelFiles) {
    const kb = statSync(full).size / 1000;
    totalModelKb += kb;
    const rel = full.slice(dist.length + 1);
    line(`3D asset ${rel} (raw)`, kb, BUDGET_KB.modelAssetRaw);
  }
  if (modelFiles.length > 0) {
    line('3D assets total (raw)', totalModelKb, BUDGET_KB.modelsTotalRaw);
  }
}

if (failures.length > 0) {
  console.error(
    `budget: ${failures.length} over budget. Keep heavy libraries behind import(), ` +
      'or raise the number in apps/web/scripts/budget.mjs in a PR that says why.',
  );
  process.exit(1);
}
