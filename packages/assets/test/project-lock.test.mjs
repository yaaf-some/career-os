import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sealProject, sha256, verifyProject } from '../studio/projects/project-lock.mjs';

const declaration = {
  semantics: 'dependencies/asset-semantics.json',
  libraries: [{ id: 'boat', owner: 'vessels', file: 'assets/boat.blend', collections: ['Trawler'] }],
  scenes: [{ id: 'berth', file: 'shots/berth.blend', links: [{ library: 'boat', collection: 'Trawler' }] }],
};
function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'waterline-project-lock-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, 'project');
  for (const sub of ['assets', 'shots', 'color', '.blender_project', 'dependencies'])
    mkdirSync(join(root, sub), { recursive: true });
  for (const file of [
    'assets/boat.blend',
    'shots/berth.blend',
    'color/config.ocio',
    '.blender_project/project.toml',
    'dependencies/asset-semantics.json',
  ])
    writeFileSync(join(root, file), `synthetic:${file}`);
  const bytes = sealProject(root, declaration);
  writeFileSync(join(root, 'project.lock.json'), bytes);
  return { root, temp, digest: sha256(bytes), bytes };
}
test('pinned project survives relocation, no hard-coded absolute source path', (t) => {
  const { root, temp, digest } = fixture(t);
  const before = verifyProject(root, digest);
  const relocated = join(temp, 'moved');
  renameSync(root, relocated);
  assert.deepEqual(verifyProject(relocated, digest), before);
});
test('wrong file or self-updating lock cannot inherit approval', (t) => {
  const { root, digest } = fixture(t);
  writeFileSync(join(root, 'assets/boat.blend'), 'mutant');
  assert.throws(() => verifyProject(root, digest), /pin mismatch/);
  writeFileSync(join(root, 'project.lock.json'), sealProject(root, declaration));
  assert.throws(() => verifyProject(root, digest), /lock pin mismatch/);
});
test('missing links, unowned files and symlinks fail closed', (t) => {
  const { root, temp, digest } = fixture(t);
  rmSync(join(root, 'assets/boat.blend'));
  assert.throws(() => verifyProject(root, digest), /inventory differs/);
  const outside = join(temp, 'outside.blend');
  writeFileSync(outside, 'not an approved source');
  symlinkSync(outside, join(root, 'assets/boat.blend'));
  assert.throws(() => verifyProject(root, digest), /symlink rejected/);
});
test('unknown ownership, duplicate files, missing scene references and traversal denied', (t) => {
  const { root } = fixture(t);
  const d = structuredClone(declaration);
  d.libraries[0].file = 'assets/../boat.blend';
  assert.throws(() => sealProject(root, d), /ownership/);
  d.libraries[0].file = declaration.libraries[0].file;
  d.scenes[0].links[0].collection = 'Unknown';
  assert.throws(() => sealProject(root, d), /scene link/);
  d.scenes[0].links[0].collection = 'Trawler';
  writeFileSync(join(root, 'assets/unowned.blend'), readFileSync(join(root, 'assets/boat.blend')));
  assert.throws(() => sealProject(root, d), /unowned blend/);
});
test('asset semantic manifest is an independently pinned dependency', (t) => {
  const { root, digest } = fixture(t);
  const semantic = join(root, declaration.semantics);
  writeFileSync(semantic, 'changed semantic metadata');
  assert.throws(() => verifyProject(root, digest), /pin mismatch/);
  rmSync(semantic);
  assert.throws(() => sealProject(root, declaration), /missing pinned asset semantics/);
});

test('sealing cannot emit a lock larger than verifier bound', (t) => {
  const { root } = fixture(t);
  for (let i = 0; i < 785; i++) {
    writeFileSync(join(root, 'dependencies', `${i}-${'a'.repeat(100)}.txt`), 'x');
  }
  assert.throws(() => sealProject(root, declaration), /lock too large/);
});
