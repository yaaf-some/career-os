import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { compare, readDatabase } from './compare.mjs';

const a = '00000000-0000-4000-8000-000000000001',
  b = '00000000-0000-4000-8000-000000000002',
  c = '00000000-0000-4000-8000-000000000003',
  d = '00000000-0000-4000-8000-000000000004';
const time = '2026-12-27T12:00:00.000Z',
  next = '2026-12-27T12:00:01.000Z',
  window = { start: Date.parse(time), end: Date.parse(next) };
const l = {
  id: a,
  draftId: b,
  record_json: JSON.stringify({ jobId: a, id: b }),
  createdAt: time,
  score: 83,
  updated_at: '2026-12-01T00:00:00.000Z',
};
const r = { ...l, id: c, draftId: d, record_json: JSON.stringify({ id: d, jobId: c }), createdAt: next };
test('strict identity bijection, known nested JSON and measured wall clock only', () => {
  const receipt = compare(l, r, window);
  assert.equal(receipt.identityCount, 2);
  assert.deepEqual(receipt.timestampPaths, ['/createdAt']);
});
test('breakage: inconsistent identity relation', () =>
  assert.throws(
    () => compare(l, { ...r, record_json: JSON.stringify({ id: c, jobId: c }) }, window),
    /identity changed/,
  ));
test('breakage: identity alias', () =>
  assert.throws(() => compare(l, { ...r, draftId: c }, window), /identity alias/));
test('breakage: UUID in prose cannot be normalized', () =>
  assert.throws(() => compare({ ...l, text: a }, { ...r, text: c }, window), /unknown field/));
test('breakage: ID suffix differs', () =>
  assert.throws(
    () => compare({ ...l, requirementId: `${a}-linux` }, { ...r, requirementId: `${c}-go` }, window),
    /identity string/,
  ));
test('breakage: fixed extraction timestamp differs', () =>
  assert.throws(() => compare(l, { ...r, updated_at: '2026-12-02T00:00:00.000Z' }, window), /value/));
test('breakage: unexpected score drift', () =>
  assert.throws(() => compare(l, { ...r, score: 84 }, window), /value/));
test('breakage: missing field or row', () => {
  assert.throws(() => compare(l, { id: c }, window), /fields/);
  assert.throws(() => compare([l], [r, r], window), /array length/);
});
test('reads actual sqlite rowid and WITHOUT ROWID tables, not only reported HTTP state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-workerd-compare-'));
  try {
    const db = new DatabaseSync(join(dir, 'fixture.sqlite'));
    db.exec(
      "CREATE TABLE jobs(id TEXT PRIMARY KEY); INSERT INTO jobs VALUES ('a'); CREATE TABLE usage_daily(day TEXT,metric TEXT,PRIMARY KEY(day,metric)) WITHOUT ROWID; INSERT INTO usage_daily VALUES ('b','x'),('a','x');",
    );
    db.close();
    assert.deepEqual(readDatabase(dir), {
      jobs: [{ id: 'a' }],
      usage_daily: [
        { day: 'a', metric: 'x' },
        { day: 'b', metric: 'x' },
      ],
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
});
