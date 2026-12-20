// Copies each asset's export to the places that load it (manifest `consumers`).
//
// A consumer is a path relative to the repo root holding `[name]`, replaced by the
// content-hashed export name (e.g. apps/web/public/models/[name]), so a served file never
// changes under the same URL. Older hashed copies beside it are removed.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { HASH_LEN } from './manifest.mjs';

/** Repo-relative target path for a consumer of this export. */
export function consumerTarget(consumer, entry) {
  return consumer.replace('[name]', basename(entry.file ?? entry.key));
}

/** The app folder a consumer belongs to (first two path segments, e.g. apps/web). */
export function consumerApp(consumer) {
  return consumer.split('/').slice(0, 2).join('/');
}

/** Earlier hashed copies of the same asset beside the target. */
export function staleSiblings(repoRoot, id, target) {
  const dir = join(repoRoot, dirname(target));
  if (!existsSync(dir)) return [];
  const hashed = new RegExp(`^${id}\\.[0-9a-f]{${HASH_LEN}}\\.glb$`);
  return readdirSync(dir)
    .filter((f) => hashed.test(f) && f !== basename(target))
    .map((f) => join(dir, f));
}

export function syncConsumers(manifest, { pkgDir, repoRoot }, log = console.log) {
  let written = 0;
  for (const [id, asset] of Object.entries(manifest.assets)) {
    const e = asset.export;
    for (const c of asset.consumers ?? []) {
      if (!existsSync(join(repoRoot, consumerApp(c)))) {
        log(`skip ${id} -> ${c} (${consumerApp(c)} is not on this branch)`);
        continue;
      }
      if (!e || e.store !== 'repo') {
        log(`skip ${id} -> ${c} (the export is in R2; load it by key, see README)`);
        continue;
      }
      const target = consumerTarget(c, e);
      for (const old of staleSiblings(repoRoot, id, target)) rmSync(old);
      const full = join(repoRoot, target);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, readFileSync(join(pkgDir, e.file)));
      written++;
      log(`${id} -> ${target}`);
    }
  }
  return written;
}
