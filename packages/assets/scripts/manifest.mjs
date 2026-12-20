// The asset manifest (packages/assets/manifest.json): what each asset is, which version,
// where its source lives, and which game-ready files it exports. Shared by the CLI, CI
// and the apps (`import { exportUrl } from '@career-os/assets'`).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(PKG_DIR, '../..');
export const MANIFEST_PATH = join(PKG_DIR, 'manifest.json');
/** Local, git-ignored mirror of the R2 bucket (same keys), plus Blender scratch. */
export const WORK_DIR = join(PKG_DIR, '.work');
export const R2_MIRROR = join(WORK_DIR, 'r2');

export const HASH_LEN = 12;
export const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

const CONTENT_TYPES = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  blend: 'application/x-blender',
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  ktx2: 'image/ktx2',
  exr: 'image/x-exr',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  psd: 'image/vnd.adobe.photoshop',
  kra: 'application/x-krita',
};

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function contentType(name) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

/** Content-hashed export name: trawler.web.0123456789ab.glb — immutable, safe to cache forever. */
export function exportName(id, profile, hash, ext = 'glb') {
  return `${id}.${profile}.${hash.slice(0, HASH_LEN)}.${ext}`;
}

/** R2 key for a source master. Versioned, never overwritten. */
export function masterKey(id, version, fileName) {
  return `sources/${id}/v${version}/${fileName}`;
}

export function exportKey(id, name) {
  return `exports/${id}/${name}`;
}

export function loadManifest(path = MANIFEST_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Keys sorted so diffs stay small and the file is byte-stable between runs. */
export function saveManifest(manifest, path = MANIFEST_PATH) {
  writeFileSync(path, `${JSON.stringify(sortAssets(manifest), null, 2)}\n`);
}

function sortAssets(manifest) {
  const assets = {};
  for (const id of Object.keys(manifest.assets).sort()) assets[id] = manifest.assets[id];
  return { ...manifest, assets };
}

/**
 * Where an app finds an export. Repo exports resolve to a path inside the repo; R2
 * exports resolve to their bucket key (serve them through a Worker R2 binding).
 */
export function exportLocation(manifest, id, profile) {
  const entry = manifest.assets[id]?.exports?.[profile];
  if (!entry) throw new Error(`no ${profile} export for asset "${id}"`);
  return entry.store === 'repo'
    ? { store: 'repo', path: `packages/assets/${entry.file}`, sha256: entry.sha256 }
    : { store: 'r2', bucket: manifest.bucket, key: entry.key, sha256: entry.sha256 };
}
