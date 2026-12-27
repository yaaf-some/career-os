// Fail closed unless Playwright actually passed the one required voyage.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const TITLE = 'moving physical voyage: real cast-off, miss/retry/catch, durable stow and return';
const PROJECT = 'iPhone CI 402';

function list(value) {
  assert(Array.isArray(value));
  return value;
}

function only(value) {
  assert.equal(list(value).length, 1);
  return value[0];
}

function* specifications(suites) {
  for (const suite of list(suites)) {
    yield* list(suite.specs === undefined ? [] : suite.specs);
    yield* specifications(suite.suites === undefined ? [] : suite.suites);
  }
}

try {
  assert.equal(process.argv.length, 3);
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  assert.deepEqual(report.errors, []);
  for (const [name, expected] of Object.entries({ expected: 1, skipped: 0, unexpected: 0, flaky: 0 })) {
    assert.equal(report.stats[name], expected);
  }
  const spec = only([...specifications(report.suites)]);
  assert.equal(spec.title, TITLE);
  assert.equal(spec.ok, true);
  const test = only(spec.tests);
  assert.equal(test.projectName, PROJECT);
  assert.equal(test.expectedStatus, 'passed');
  assert.equal(test.status, 'expected');
  const result = only(test.results);
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.errors, []);
  assert.equal(result.retry, 0);
  console.log('ok   stateful voyage receipt: one actual pass');
} catch {
  // Never emit report contents (including stdout/stderr, errors or attachments).
  console.error('FAIL stateful voyage receipt: expected one actual pass');
  process.exitCode = 1;
}
