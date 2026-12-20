// Size report for the built pages: what each engine page loads up front (its entry chunk plus the
// static imports it pulls in), and the lazy chunks it can fetch later, raw / gzip -9 / brotli q11.
// Usage: node tools/size.mjs dist [--md]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const dir = process.argv[2] ?? 'dist';
const md = process.argv.includes('--md');
const assets = join(dir, 'assets');

const sizes = (buf) => ({
  raw: buf.length,
  gzip: gzipSync(buf, { level: 9 }).length,
  brotli: brotliCompressSync(buf, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length },
  }).length,
});
const add = (a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip, brotli: a.brotli + b.brotli });
const zero = { raw: 0, gzip: 0, brotli: 0 };
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

// Static import graph from the built JS (Vite emits `import ... from "./x.js"` for static deps and
// `import("./x.js")` for lazy ones).
const graph = new Map();
for (const f of readdirSync(assets)) {
  if (!f.endsWith('.js')) continue;
  const src = readFileSync(join(assets, f), 'utf8');
  const stat = new Set();
  for (const m of src.matchAll(/(?:^|[;\s}])import\s*(?:[\w*{}\s,$]+from\s*)?["']\.\/([^"']+\.js)["']/g))
    stat.add(m[1]);
  const lazy = new Set();
  for (const m of src.matchAll(/import\(\s*["']\.\/([^"']+\.js)["']\s*\)/g)) lazy.add(m[1]);
  graph.set(f, { stat, lazy });
}
const closure = (entry) => {
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f) || !graph.has(f)) return;
    seen.add(f);
    for (const d of graph.get(f).stat) walk(d);
  };
  walk(entry);
  return seen;
};

const rows = [];
for (const page of ['three', 'babylon', 'lite']) {
  const html = readFileSync(join(dir, `${page}.html`), 'utf8');
  const entry = html.match(/assets\/([^"']+\.js)/)?.[1];
  if (!entry) continue;
  const upfront = closure(entry);
  let js = zero;
  for (const f of upfront) js = add(js, sizes(readFileSync(join(assets, f))));
  const css = [...html.matchAll(/assets\/([^"']+\.css)/g)].map((m) => m[1]);
  let cssS = zero;
  for (const f of css) cssS = add(cssS, sizes(readFileSync(join(assets, f))));
  const glbs = readdirSync(assets).filter((f) => f.endsWith('.glb'));
  let glb = zero;
  for (const f of glbs) glb = add(glb, sizes(readFileSync(join(assets, f))));
  rows.push({ page, part: 'JS loaded at start', files: upfront.size, ...js });
  rows.push({ page, part: 'trawler GLB', files: glbs.length, ...glb });
  rows.push({
    page,
    part: 'total at start',
    files: upfront.size + glbs.length + css.length,
    ...add(add(js, glb), cssS),
  });
}
let lazyAll = zero;
let lazyN = 0;
for (const f of readdirSync(assets)) {
  if (!f.endsWith('.js')) continue;
  lazyN++;
  lazyAll = add(lazyAll, sizes(readFileSync(join(assets, f))));
}
// What the browser actually fetched (from shoot.mjs results.json): entry + lazy chunks + GLB.
const fi = process.argv.indexOf('--fetched');
if (fi > 0) {
  const res = JSON.parse(readFileSync(process.argv[fi + 1], 'utf8'));
  for (const page of ['three', 'babylon', 'lite']) {
    const files = new Set(res.filter((r) => r.engine === page).flatMap((r) => r.fetched ?? []));
    let s = zero;
    for (const f of files) {
      try {
        s = add(s, sizes(readFileSync(join(assets, f))));
      } catch {}
    }
    if (files.size) rows.push({ page, part: 'fetched in a real run', files: files.size, ...s });
  }
}
const total = readdirSync(assets).reduce((a, f) => a + statSync(join(assets, f)).size, 0);

if (md) {
  console.log('| Page | Part | Files | Raw | gzip -9 | brotli 11 |');
  console.log('| --- | --- | ---: | ---: | ---: | ---: |');
  for (const r of rows)
    console.log(`| ${r.page} | ${r.part} | ${r.files} | ${kb(r.raw)} | ${kb(r.gzip)} | ${kb(r.brotli)} |`);
  console.log(
    `\nAll emitted JS (incl. lazy chunks neither page fetches for this scene): ${lazyN} files, ${kb(lazyAll.raw)} raw. dist/assets total ${kb(total)}.`,
  );
} else {
  console.log(JSON.stringify({ rows, allJs: { files: lazyN, ...lazyAll } }, null, 2));
}
