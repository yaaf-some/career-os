// Copies repo exports to the places that load them (manifest `consumers`).
//
// A consumer is { profile, to, format? }. `to` is relative to the repo root and may hold
// `[name]`, replaced by the content-hashed export name (e.g. apps/web/public/models/[name]),
// so a served file never changes under the same URL. format "esm-base64" writes
// `export default "<base64>"` for hosts that can't serve .glb (the Claude artifact host).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function encodeEsmBase64(bytes) {
  return `export default "${Buffer.from(bytes).toString('base64')}";\n`;
}

/** Repo-relative target path for a consumer of this export. */
export function consumerTarget(consumer, entry) {
  return consumer.to.replace('[name]', basename(entry.file ?? entry.key));
}

/** The app folder a consumer belongs to (first two path segments, e.g. apps/web). */
export function consumerApp(consumer) {
  return consumer.to.split('/').slice(0, 2).join('/');
}

/** Earlier hashed copies of the same asset and profile beside a `[name]` target. */
export function staleSiblings(repoRoot, id, consumer, target) {
  if (!consumer.to.includes('[name]')) return [];
  const dir = join(repoRoot, dirname(target));
  if (!existsSync(dir)) return [];
  const prefix = `${id}.${consumer.profile}.`;
  return readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f !== basename(target))
    .map((f) => join(dir, f));
}

export function syncConsumers(manifest, { pkgDir, repoRoot }, log = console.log) {
  let written = 0;
  for (const [id, asset] of Object.entries(manifest.assets)) {
    for (const c of asset.consumers ?? []) {
      const e = asset.exports?.[c.profile];
      if (!existsSync(join(repoRoot, consumerApp(c)))) {
        log(`skip ${id} -> ${c.to} (${consumerApp(c)} is not on this branch)`);
        continue;
      }
      if (!e || e.store !== 'repo') {
        log(`skip ${id} -> ${c.to} (${c.profile} export is in R2; load it by key, see README)`);
        continue;
      }
      const bytes = readFileSync(join(pkgDir, e.file));
      const target = consumerTarget(c, e);
      for (const old of staleSiblings(repoRoot, id, c, target)) rmSync(old);
      const full = join(repoRoot, target);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, c.format === 'esm-base64' ? encodeEsmBase64(bytes) : bytes);
      written++;
      log(`${id} ${c.profile} -> ${target}`);
    }
  }
  return written;
}
