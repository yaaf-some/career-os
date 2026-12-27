// Trusted, quiescent authoring snapshots only. No network, credentials, uploads, or
// execution of project-provided scripts. The reviewed lock digest is supplied by the reviewer.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA = /^[a-f0-9]{64}$/;
const ID = /^[a-z][a-z0-9-]{0,39}$/;
const validId = (value) => typeof value === 'string' && ID.test(value);
const SEGMENT = /^[a-zA-Z0-9_.-]+$/;
const MAX_LOCK = 128 * 1024;
const MAX_FILE = 128 * 1024 * 1024;
const MAX_TOTAL = 512 * 1024 * 1024;
export const BLENDER = { version: '5.3.1', build: '6dba84d904e6' };
export const UNITS = { length: 'game-unit', scaleLength: 1, sourceUp: 'Z', exportUp: 'Y', forward: '+X' };
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (message) => {
  throw new Error(message);
};
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function keys(value, wanted, label) {
  if (!isObject(value) || Object.keys(value).sort().join(',') !== wanted.slice().sort().join(',')) {
    fail(`invalid ${label} fields`);
  }
}
export function portablePath(path) {
  if (
    typeof path !== 'string' ||
    path.length > 200 ||
    path.split('/').some((part) => !SEGMENT.test(part) || part === '.' || part === '..' || part.endsWith('.'))
  )
    fail('invalid portable path');
  return path;
}
function privateRoot(path) {
  const root = resolve(path);
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('project must be a real directory');
  return realpathSync(root);
}
function checkedPath(root, rel) {
  let path = root;
  const parts = portablePath(rel).split('/');
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i]);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
      fail(`not a regular project file: ${rel}`);
    }
  }
  return path;
}
function receipt(root, rel) {
  const path = checkedPath(root, rel);
  const size = lstatSync(path).size;
  if (size < 1 || size > MAX_FILE) fail(`file size outside project tool limit: ${rel}`);
  const bytes = readFileSync(path);
  if (bytes.length !== size) fail(`changed while reading: ${rel}`);
  return { file: rel, bytes: size, sha256: sha256(bytes) };
}
function inventory(root) {
  const paths = [];
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      const path = rel ? `${rel}/${name}` : name;
      portablePath(path);
      const st = lstatSync(join(dir, name));
      if (st.isSymbolicLink()) fail(`symlink rejected: ${path}`);
      if (st.isDirectory()) walk(join(dir, name), path);
      else if (st.isFile()) {
        paths.push(path);
        if (paths.length > 1024) fail('too many project files');
      } else fail(`unsupported project entry: ${path}`);
    }
  };
  for (const sub of ['assets', 'shots', 'color', '.blender_project']) {
    const path = join(root, sub);
    if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink())
      fail(`missing source directory: ${sub}`);
    walk(path, sub);
  }
  for (const name of readdirSync(root)) {
    if (['assets', 'shots', 'color', '.blender_project', 'project.lock.json'].includes(name)) continue;
    const path = join(root, name);
    const st = lstatSync(path);
    if (st.isSymbolicLink()) fail(`symlink rejected: ${name}`);
    if (name === 'renders' && st.isDirectory()) continue; // generated output, never a source
    if (['references', 'dependencies'].includes(name) && st.isDirectory()) walk(path, name);
    else if (name === 'harbor.json' && st.isFile()) paths.push(name);
    else fail(`unknown project root entry: ${name}`);
  }
  if (new Set(paths.map((path) => path.toLowerCase())).size !== paths.length)
    fail('case-aliased portable paths');
  if (paths.length > 1024) fail('too many project files');
  return paths.sort();
}
function checkRoles(lock, fileSet) {
  if (!Array.isArray(lock.libraries) || !lock.libraries.length || lock.libraries.length > 32)
    fail('invalid libraries');
  const libraries = new Map();
  const owned = new Set();
  for (const role of lock.libraries) {
    keys(role, ['id', 'owner', 'file', 'collections'], 'library');
    if (
      !validId(role.id) ||
      !validId(role.owner) ||
      libraries.has(role.id) ||
      owned.has(role.file) ||
      !role.file.startsWith('assets/') ||
      !role.file.endsWith('.blend') ||
      !fileSet.has(role.file) ||
      !Array.isArray(role.collections) ||
      !role.collections.length ||
      role.collections.some((name) => typeof name !== 'string' || !name || name.length > 100) ||
      new Set(role.collections).size !== role.collections.length
    )
      fail('invalid library ownership');
    libraries.set(role.id, role);
    owned.add(role.file);
  }
  if (!Array.isArray(lock.scenes) || !lock.scenes.length || lock.scenes.length > 32) fail('invalid scenes');
  const names = new Set();
  for (const scene of lock.scenes) {
    keys(scene, ['id', 'file', 'links'], 'scene');
    if (
      !validId(scene.id) ||
      names.has(scene.id) ||
      owned.has(scene.file) ||
      !scene.file.startsWith('shots/') ||
      !scene.file.endsWith('.blend') ||
      !fileSet.has(scene.file) ||
      !Array.isArray(scene.links) ||
      !scene.links.length
    )
      fail('invalid scene');
    names.add(scene.id);
    owned.add(scene.file);
    const refs = new Set();
    for (const link of scene.links) {
      keys(link, ['library', 'collection'], 'link');
      const role = libraries.get(link.library);
      if (!role?.collections.includes(link.collection) || refs.has(link.library)) fail('invalid scene link');
      refs.add(link.library);
    }
  }
  for (const path of fileSet)
    if (path.endsWith('.blend') && !owned.has(path)) fail(`unowned blend file: ${path}`);
}
function checkLock(lock, root) {
  keys(lock, ['schema', 'blender', 'units', 'libraries', 'scenes', 'semantics', 'files'], 'lock');
  if (
    lock.schema !== 1 ||
    JSON.stringify(lock.blender) !== JSON.stringify(BLENDER) ||
    JSON.stringify(lock.units) !== JSON.stringify(UNITS) ||
    !Array.isArray(lock.files) ||
    lock.files.length > 1024
  )
    fail('invalid schema/toolchain/units');
  const fileSet = new Set();
  let total = 0;
  for (const item of lock.files) {
    keys(item, ['file', 'bytes', 'sha256'], 'file receipt');
    if (
      fileSet.has(item.file) ||
      !SHA.test(item.sha256) ||
      !Number.isSafeInteger(item.bytes) ||
      item.bytes > MAX_FILE ||
      item.bytes < 1
    )
      fail('invalid file receipt');
    portablePath(item.file);
    total += item.bytes;
    if (total > MAX_TOTAL) fail('project exceeds validation limit');
    fileSet.add(item.file);
  }
  for (const path of ['.blender_project/project.toml', 'color/config.ocio'])
    if (!fileSet.has(path)) fail(`missing ${path}`);
  if (lock.semantics !== 'dependencies/asset-semantics.json' || !fileSet.has(lock.semantics))
    fail('missing pinned asset semantics');
  checkRoles(lock, fileSet);
  const actual = inventory(root);
  if (actual.join('\n') !== [...fileSet].sort().join('\n')) fail('project file inventory differs');
  for (const item of lock.files) {
    const verified = receipt(root, item.file);
    if (item.sha256 !== verified.sha256 || item.bytes !== verified.bytes)
      fail(`project file pin mismatch: ${item.file}`);
  }
  return {
    files: lock.files.length,
    bytes: total,
    libraries: lock.libraries.length,
    scenes: lock.scenes.length,
  };
}
export function sealProject(path, declaration) {
  const root = privateRoot(path);
  keys(declaration, ['libraries', 'scenes', 'semantics'], 'declaration');
  let total = 0;
  const files = inventory(root).map((file) => {
    const size = lstatSync(checkedPath(root, file)).size;
    total += size;
    if (total > MAX_TOTAL || size > MAX_FILE) fail('project exceeds validation limit');
    return receipt(root, file);
  });
  const lock = { schema: 1, blender: BLENDER, units: UNITS, ...declaration, files };
  checkLock(lock, root);
  const bytes = Buffer.from(`${JSON.stringify(lock, null, 2)}\n`);
  if (bytes.length > MAX_LOCK) fail('lock too large');
  return bytes;
}
export function verifyProject(path, expectedSha) {
  const root = privateRoot(path);
  if (!SHA.test(expectedSha)) fail('reviewed lock sha256 required');
  const lockPath = checkedPath(root, 'project.lock.json');
  if (lstatSync(lockPath).size > MAX_LOCK) fail('lock too large');
  const bytes = readFileSync(lockPath);
  if (sha256(bytes) !== expectedSha) fail('project lock pin mismatch');
  const lock = JSON.parse(bytes.toString('utf8'));
  return { sha256: expectedSha, ...checkLock(lock, root) };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, root, arg, extra] = process.argv.slice(2);
  try {
    if (extra || !root || !arg)
      fail('usage: project-lock.mjs seal ROOT DECLARATION | verify ROOT LOCK_SHA256');
    if (mode === 'seal') {
      const stat = lstatSync(arg);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LOCK) fail('invalid declaration file');
      const bytes = sealProject(root, JSON.parse(readFileSync(arg, 'utf8')));
      // New lock only. Review the pin before use; sealed does not mean approved.
      writeFileSync(join(privateRoot(root), 'project.lock.json'), bytes, { flag: 'wx', mode: 0o600 });
      console.log(JSON.stringify({ sha256: sha256(bytes), state: 'unreviewed' }));
    } else if (mode === 'verify') console.log(JSON.stringify(verifyProject(root, arg)));
    else fail('unknown project-lock mode');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
