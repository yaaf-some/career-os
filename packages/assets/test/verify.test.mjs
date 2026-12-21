import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { syncConsumers } from '../scripts/consumers.mjs';
import {
  exportName,
  loadManifest,
  MANIFEST_PATH,
  masterKey,
  PKG_DIR,
  REPO_ROOT,
} from '../scripts/manifest.mjs';
import { verifyManifest } from '../scripts/verify.mjs';

const quiet = () => {};

/** A throwaway repo with this package's manifest, sources and exports copied in. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'assets-'));
  const pkgDir = join(root, 'packages/assets');
  mkdirSync(pkgDir, { recursive: true });
  for (const part of ['manifest.json', 'src', 'exports'])
    cpSync(join(PKG_DIR, part), join(pkgDir, part), { recursive: true });
  return { root, pkgDir, manifest: loadManifest(join(pkgDir, 'manifest.json')) };
}

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe('manifest', () => {
  it('agrees with the files in this repo', () => {
    assert.deepEqual(
      verifyManifest(loadManifest(MANIFEST_PATH), { pkgDir: PKG_DIR, repoRoot: REPO_ROOT }),
      [],
    );
  });

  it('names exports by content and masters by version', () => {
    assert.equal(exportName('trawler', 'a4c8c9465cec0000'), 'trawler.a4c8c9465cec.glb');
    assert.equal(masterKey('trawler', 3, 'trawler.blend'), 'sources/trawler/v3/trawler.blend');
  });
});

describe('verify catches drift', () => {
  it('flags an export edited by hand', () => {
    const f = fixture();
    made.push(f.root);
    const file = join(f.pkgDir, f.manifest.assets.trawler.export.file);
    writeFileSync(file, 'not a model');
    const problems = verifyManifest(f.manifest, { pkgDir: f.pkgDir, repoRoot: f.root });
    assert.ok(problems.some((p) => p.includes('changed since the manifest was written')));
  });

  it('flags a source edited without a rebuild', () => {
    const f = fixture();
    made.push(f.root);
    writeFileSync(join(f.pkgDir, f.manifest.assets.trawler.source.file), '# edited\n');
    const problems = verifyManifest(f.manifest, { pkgDir: f.pkgDir, repoRoot: f.root });
    assert.ok(problems.some((p) => p.includes('trawler source')));
  });

  it('flags a stray export and an upload that never happened', () => {
    const f = fixture();
    made.push(f.root);
    writeFileSync(join(f.pkgDir, 'exports/trawler/old.glb'), 'x');
    f.manifest.assets.trawler.masters.push({
      key: 'sources/trawler/v1/trawler.blend',
      version: 1,
      sha256: 'a'.repeat(64),
      bytes: 1,
      uploaded: false,
    });
    const problems = verifyManifest(f.manifest, { pkgDir: f.pkgDir, repoRoot: f.root });
    assert.ok(problems.some((p) => p.includes('old.glb is not in the manifest')));
    assert.ok(problems.some((p) => p.includes('not uploaded to R2 yet')));
  });

  it('skips consumers whose app is not on the branch, then checks them once it is', () => {
    const f = fixture();
    made.push(f.root);
    const dirs = { pkgDir: f.pkgDir, repoRoot: f.root };
    // No apps at all in the fixture: every consumer is skipped.
    assert.deepEqual(verifyManifest(f.manifest, dirs), []);

    mkdirSync(join(f.root, 'apps/web'), { recursive: true });
    assert.ok(verifyManifest(f.manifest, dirs).some((p) => p.includes('is missing (run: pnpm assets sync)')));

    syncConsumers(f.manifest, dirs, quiet);
    assert.deepEqual(verifyManifest(f.manifest, dirs), []);

    const copy = join(f.root, 'apps/web/public/models', basename(f.manifest.assets.trawler.export.file));
    writeFileSync(copy, 'old');
    assert.ok(verifyManifest(f.manifest, dirs).some((p) => p.includes('differs from the export')));
  });

  it('replaces an older hashed copy in a [name] folder', () => {
    const f = fixture();
    made.push(f.root);
    const dirs = { pkgDir: f.pkgDir, repoRoot: f.root };
    const models = join(f.root, 'apps/web/public/models');
    mkdirSync(models, { recursive: true });
    writeFileSync(join(models, 'trawler.000000000000.glb'), 'old');
    assert.ok(verifyManifest(f.manifest, dirs).some((p) => p.includes('old export copy')));
    syncConsumers(f.manifest, dirs, quiet);
    assert.deepEqual(verifyManifest(f.manifest, dirs), []);
  });
});
