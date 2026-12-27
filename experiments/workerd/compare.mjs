import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ids = new Set([
  'id',
  'target',
  'jobId',
  'job_id',
  'draftId',
  'templateId',
  'template_id',
  'versionId',
  'requirementId',
  'picked',
  'other',
]);
const times = new Set(['createdAt', 'created_at', 'updated_at', 'first_seen_at', 'last_seen_at']);
const jsonFields = new Set([
  'detail_json',
  'record_json',
  'tags_json',
  'allowed_uses_json',
  'body',
  'requirements_json',
  'reasons_json',
  'result_json',
  'evidence_json',
  'skills_json',
  'sources_json',
  'value_json',
  'components_json',
  'source_json',
  'sections_json',
  'config_json',
  'raw_json',
  'score_json',
  'data_json',
]);
function files(root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(root, e.name))
      : e.isFile() && e.name.endsWith('.sqlite')
        ? [join(root, e.name)]
        : [],
  );
}
export function readDatabase(root) {
  const matches = [];
  for (const path of files(root)) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const schema = db
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all();
      const names = schema.map((r) => r.name);
      if (!names.includes('jobs')) continue;
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      const tables = {};
      for (const { name, sql: definition } of schema) {
        assert(/^[A-Za-z_][A-Za-z0-9_]*$/.test(name), 'unsafe table name');
        const sql = `SELECT * FROM "${name}"`;
        // Preserve row insertion order; actual WITHOUT ROWID tables use their primary key.
        let order = 'rowid';
        if (/\bWITHOUT\s+ROWID\b/i.test(definition)) {
          const primary = db
            .prepare(`PRAGMA table_info("${name}")`)
            .all()
            .filter((c) => c.pk > 0)
            .sort((a, b) => a.pk - b.pk);
          assert(primary.length && primary.every((c) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(c.name)));
          order = primary.map((c) => `"${c.name}"`).join(',');
        }
        tables[name] = db
          .prepare(`${sql} ORDER BY ${order}`)
          .all()
          .map((row) => ({ ...row }));
      }
      matches.push(tables);
    } finally {
      db.close();
    }
  }
  assert.equal(matches.length, 1, 'expected exactly one synthetic application database');
  return matches[0];
}
// Only generated UUIDs in known identity fields are bijectively normalized. Only explicitly
// listed timestamp fields within the measured run interval are normalized; other values exact.
export function compare(left, right, { start, end }) {
  const forward = new Map(),
    backward = new Map(),
    identityPaths = new Set(),
    timestampPaths = new Set();
  function visit(a, b, path = '') {
    const key = path.split('/').at(-1);
    assert.equal(typeof a, typeof b, `type ${path}`);
    if (a === null || b === null) {
      assert.equal(a, b, `null ${path}`);
      return a;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
      assert(Array.isArray(a) && Array.isArray(b));
      assert.equal(a.length, b.length, `array length ${path}`);
      return a.map((v, i) => visit(v, b[i], `${path}/#`));
    }
    if (typeof a === 'object') {
      assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), `fields ${path}`);
      return Object.fromEntries(
        Object.keys(a)
          .sort()
          .map((k) => [k, visit(a[k], b[k], `${path}/${k}`)]),
      );
    }
    if (typeof a === 'string') {
      if (jsonFields.has(key) && /^[{[]/.test(a) && /^[{[]/.test(b))
        return visit(JSON.parse(a), JSON.parse(b), `${path}!`);
      const aa = a.match(UUID) ?? [],
        bb = b.match(UUID) ?? [];
      if (aa.length || bb.length) {
        assert(ids.has(key), `UUID in unknown field ${path}`);
        assert.equal(aa.length, bb.length, `UUID shape ${path}`);
        assert.equal(a.replace(UUID, '<id>'), b.replace(UUID, '<id>'), `identity string ${path}`);
        for (let i = 0; i < aa.length; i++) {
          const x = aa[i],
            y = bb[i];
          assert(!forward.has(x) || forward.get(x).right === y, `identity changed ${path}`);
          assert(!backward.has(y) || backward.get(y) === x, `identity alias ${path}`);
          if (!forward.has(x)) {
            forward.set(x, { right: y, canonical: `id${forward.size + 1}` });
            backward.set(y, x);
          }
        }
        identityPaths.add(path);
        return a.replace(UUID, (x) => forward.get(x).canonical);
      }
      const ta = Date.parse(a),
        tb = Date.parse(b);
      if (
        ISO.test(a) &&
        ISO.test(b) &&
        times.has(key) &&
        ta >= start &&
        ta <= end &&
        tb >= start &&
        tb <= end
      ) {
        timestampPaths.add(path);
        return '<time>';
      }
    }
    assert.equal(a, b, `value ${path}`);
    return a;
  }
  const canonical = visit(left, right);
  return {
    digest: createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),
    identityCount: forward.size,
    identityPaths: [...identityPaths].sort(),
    timestampPaths: [...timestampPaths].sort(),
  };
}
