// One-tab iPhone frame timing. Serves a VITE_DEMO_MODE build (apps/web/dist-demo), opens Safari on
// the phone ONCE with `?lookdev=<first>&live=1&queue=<rest>`, and the page walks the queue by
// replacing itself in that same tab, POSTing each result to /__perf. Prints a table when done.
//
//   VITE_DEMO_MODE=true pnpm --filter @career-os/web exec vite build --outDir dist-demo
//   node scripts/phone-timing.mjs --device <udid> --host <mac-wifi-ip> cove-day,cove-night,storm
//
// Extra live params (day, swell, scale, fog) can be passed with --params "day=0.22&swell=1".
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    device: { type: 'string' },
    host: { type: 'string' },
    port: { type: 'string', default: '8123' },
    dir: { type: 'string', default: 'apps/web/dist-demo' },
    params: { type: 'string', default: '' },
    timeout: { type: 'string', default: '40' },
  },
});
const ids = (positionals[0] ?? '').split(',').filter(Boolean);
if (!values.device || !values.host || ids.length === 0) {
  console.error('usage: phone-timing.mjs --device <udid> --host <ip> [--params "day=0.22"] id1,id2,...');
  process.exit(2);
}

const root = resolve(values.dir);
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};
const reports = [];
let finish = () => {};
const done = new Promise((res) => {
  finish = res;
});

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (req.method === 'POST' && url.pathname === '/__perf') {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      try {
        reports.push(JSON.parse(body));
      } catch {}
      res.writeHead(204).end();
      if (reports.length >= ids.length) finish();
    });
    return;
  }
  let file = normalize(join(root, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

server.listen(Number(values.port), '0.0.0.0', () => {
  const extra = values.params ? `&${values.params}` : '';
  const queue = ids.length > 1 ? `&queue=${ids.slice(1).join(',')}` : '';
  const url = `http://${values.host}:${values.port}/?lookdev=${ids[0]}&live=1${queue}${extra}`;
  const r = spawnSync(
    'xcrun',
    [
      'devicectl',
      'device',
      'process',
      'launch',
      '--device',
      values.device,
      '--payload-url',
      url,
      'com.apple.mobilesafari',
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) {
    console.error(r.stderr || r.stdout);
    console.error('Could not open Safari: unlock the phone and keep it connected, then retry.');
    server.close();
    process.exit(1);
  }
});

const limit = Number(values.timeout) * ids.length * 1000;
const timer = setTimeout(finish, limit);
await done;
clearTimeout(timer);
server.close();
console.log('preset\tavgMs\tp95Ms\tworstMs\tdpr\tdraws\ttris');
for (const r of reports) {
  console.log([r.preset, r.avgMs.toFixed(2), r.p95Ms, r.worstMs, r.dpr, r.drawCalls, r.triangles].join('\t'));
}
if (reports.length < ids.length) {
  console.error(`only ${reports.length}/${ids.length} presets reported`);
  process.exit(1);
}
process.exit(0);
