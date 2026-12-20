// Checks that manifest.json and the files in the repo agree. Runs in CI (`pnpm --filter
// @career-os/assets verify`) and needs no network or credentials.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { consumerApp, consumerTarget, encodeEsmBase64, staleSiblings } from './consumers.mjs';
import { HASH_LEN, ID_RE, sha256 } from './manifest.mjs';
import { PROFILES } from './profiles.mjs';

/**
 * @param {object} manifest
 * @param {{ pkgDir: string, repoRoot: string }} dirs
 * @returns {string[]} problems; empty means the manifest is consistent
 */
export function verifyManifest(manifest, { pkgDir, repoRoot }) {
  const problems = [];
  const fail = (msg) => problems.push(msg);

  if (manifest.schema !== 1) fail('manifest.schema must be 1');
  if (typeof manifest.bucket !== 'string' || !manifest.bucket) fail('manifest.bucket is missing');
  if (!Number.isInteger(manifest.repoMaxBytes)) fail('manifest.repoMaxBytes must be an integer');
  if (typeof manifest.assets !== 'object' || manifest.assets === null) {
    fail('manifest.assets must be an object');
    return problems;
  }

  const referenced = new Set();
  const checkRepoFile = (label, file, entry) => {
    const full = join(pkgDir, file);
    referenced.add(full);
    if (!existsSync(full)) return fail(`${label}: ${file} is missing`);
    const bytes = readFileSync(full);
    if (entry.sha256 && sha256(bytes) !== entry.sha256) {
      fail(`${label}: ${file} changed since the manifest was written (run: pnpm assets build <id>)`);
    }
    if (entry.bytes !== undefined && bytes.length !== entry.bytes) fail(`${label}: ${file} size mismatch`);
  };

  for (const [id, asset] of Object.entries(manifest.assets)) {
    const at = `asset ${id}`;
    if (!ID_RE.test(id)) fail(`${at}: id must match ${ID_RE}`);
    if (!Number.isInteger(asset.version) || asset.version < 1) fail(`${at}: version must be an integer >= 1`);

    const masters = asset.masters ?? [];
    for (const m of masters) {
      if (!m.key?.startsWith(`sources/${id}/v`)) fail(`${at}: master key ${m.key} is outside sources/${id}/`);
      if (!/^[0-9a-f]{64}$/.test(m.sha256 ?? '')) fail(`${at}: master ${m.key} has no sha256`);
      if (m.uploaded !== true)
        fail(`${at}: master ${m.key} is not uploaded to R2 yet (run: pnpm assets upload)`);
    }

    const src = asset.source ?? {};
    if (src.file) checkRepoFile(`${at} source`, src.file, src);
    else if (src.master) {
      if (!masters.some((m) => m.key === src.master))
        fail(`${at}: source master ${src.master} is not listed`);
    } else fail(`${at}: source needs "file" (in repo) or "master" (R2 key)`);

    const profiles = Object.keys(asset.profiles ?? {});
    if (profiles.length === 0) fail(`${at}: no profiles`);
    for (const p of profiles) {
      if (!PROFILES[p]) fail(`${at}: unknown profile ${p}`);
      const e = asset.exports?.[p];
      if (!e) {
        fail(`${at}: profile ${p} has no export (run: pnpm assets build ${id})`);
        continue;
      }
      const name = e.store === 'repo' ? e.file : e.key;
      if (!name?.includes(`.${e.sha256?.slice(0, HASH_LEN)}.`))
        fail(`${at}: ${p} export name is not content-hashed`);
      if (e.store === 'repo') {
        checkRepoFile(`${at} ${p} export`, e.file, e);
        if (e.bytes > manifest.repoMaxBytes)
          fail(`${at}: ${p} export is over repoMaxBytes, it belongs in R2`);
      } else if (e.store === 'r2') {
        if (!e.key?.startsWith(`exports/${id}/`)) fail(`${at}: ${p} export key is outside exports/${id}/`);
        if (e.uploaded !== true)
          fail(`${at}: ${p} export is not uploaded to R2 yet (run: pnpm assets upload)`);
      } else fail(`${at}: ${p} export store must be "repo" or "r2"`);
    }

    for (const c of asset.consumers ?? []) {
      const e = asset.exports?.[c.profile];
      if (!e) {
        fail(`${at}: consumer ${c.to} uses missing profile ${c.profile}`);
        continue;
      }
      if (!existsSync(join(repoRoot, consumerApp(c)))) continue; // that app is not on this branch yet
      if (e.store !== 'repo') continue; // R2 exports are fetched by key, not copied in
      const rel = consumerTarget(c, e);
      const target = join(repoRoot, rel);
      for (const old of staleSiblings(repoRoot, id, c, rel)) {
        fail(`${at}: ${relative(repoRoot, old)} is an old export copy (run: pnpm assets sync)`);
      }
      if (!existsSync(target)) {
        fail(`${at}: ${rel} is missing (run: pnpm assets sync)`);
        continue;
      }
      const expected = readFileSync(join(pkgDir, e.file));
      const want = c.format === 'esm-base64' ? Buffer.from(encodeEsmBase64(expected)) : expected;
      if (!want.equals(readFileSync(target))) {
        fail(`${at}: ${rel} differs from the ${c.profile} export (run: pnpm assets sync)`);
      }
    }
  }

  const exportsDir = join(pkgDir, 'exports');
  if (existsSync(exportsDir)) {
    for (const full of walk(exportsDir)) {
      if (!referenced.has(full))
        fail(`${relative(pkgDir, full)} is not in the manifest (delete it or rebuild)`);
    }
  }
  return problems;
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
