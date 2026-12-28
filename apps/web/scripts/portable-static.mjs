/** Serve only independently verified synthetic static files, never execute a build. */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

// Read the same source CSP included in the source/fixture manifest. Refuse unexpected format;
// do not eval TypeScript or silently use a weaker header.
export function sourceCsp(source) {
  const body = source.match(/export const CSP = \[([\s\S]*?)\]\.join\('; '\);/)?.[1];
  if (!body) throw new Error('CSP source format changed');
  const directives = body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'));
  if (!directives.every((line) => /^"[^"]+",?$/.test(line))) throw new Error('unexpected CSP directive');
  return directives.map((line) => line.match(/^"([^"]+)"/)[1]).join('; ');
}

export async function servePortable(root, csp, manifestSha256) {
  const canonical = realpathSync(root);
  const manifestBytes = readFileSync(join(canonical, 'manifest.json'));
  if (createHash('sha256').update(manifestBytes).digest('hex') !== manifestSha256)
    throw new Error('portable manifest changed before serve');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  // Verified directory is task-owned and exclusively held by caller. Pin every byte in memory so
  // no late path replacement can change what the browser receives from this process.
  const files = new Map();
  for (const row of manifest.files) {
    const path = resolve(canonical, 'dist-demo', row.path);
    if (!path.startsWith(join(canonical, 'dist-demo') + '/') || realpathSync(path) !== path) {
      throw new Error('portable path escaped or symlinked');
    }
    const body = readFileSync(path);
    // Consumer revalidation after the independent Python extraction.
    if (body.length !== row.size || createHash('sha256').update(body).digest('hex') !== row.sha256) {
      throw new Error('portable asset changed before serve');
    }
    files.set('/' + row.path, { body, type: MIME[extname(path)] ?? 'application/octet-stream' });
  }
  const server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    let path;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    // Strict root/static scope, no silent SPA/asset fallback.
    const item = files.get(path === '/' ? '/index.html' : path);
    if (!item) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': item.type,
      'Content-Length': item.body.length,
      'Content-Security-Policy': csp,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : item.body);
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  };
}
