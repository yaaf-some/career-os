// node --test 'scripts/*.test.mjs'  (scripts/check.sh runs this)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { board, check, next, parse, prStates, resolveTasks, statusMarkdown } from './roadmap.mjs';

const SAMPLE = `# Roadmap

## S0 · Run the studio (active)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S0-01 | ⚑ Approve the loop | owner | - | todo | PR merged |
| S0-02 | Tidy docs | cloud | S0-01 | todo | Docs merged |
| S0-03 | Measure on the Mac | mac | - | todo | Note merged |

## S1 · First voyage (active)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S1-01 | Jobs one tap away | cloud | - | todo | Acceptance test passes |
| S1-02 | Catch loop | cloud | S1-01 | todo | E2e catch passes |

## S2 · Landmarks (blocked by S1)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S2-01 | Pilings | cloud | - | todo | Shots match |
`;

const pr = (title, state = 'open', merged = false) => ({
  title,
  state,
  merged_at: merged ? '2026-12-20T00:00:00Z' : null,
});

test('parses stages, states and task rows', () => {
  const stages = parse(SAMPLE);
  assert.deepEqual(
    stages.map((s) => [s.id, s.state, s.tasks.length]),
    [
      ['S0', 'active', 3],
      ['S1', 'active', 2],
      ['S2', 'blocked', 1],
    ],
  );
  const first = stages[0].tasks[0];
  assert.equal(first.owner, true);
  assert.deepEqual(stages[0].tasks[1].needs, ['S0-01']);
  assert.deepEqual(check(stages), []);
});

test('check reports bad ids, pools, missing checks and unknown needs', () => {
  const good = '| S1-02 | Catch loop | cloud | S1-01 | todo | E2e catch passes |';
  const bad = SAMPLE.replace(good, '| S1-2 | Catch loop | robot | S9-09 | soon |  |');
  const problems = check(parse(bad)).join('\n');
  assert.match(problems, /id must look like S1-03/);
  assert.match(problems, /pool must be one of/);
  assert.match(problems, /status must be one of/);
  assert.match(problems, /every task needs a check/);
  assert.match(problems, /needs unknown task S9-09/);
});

test('merged PR titles finish tasks and open ones put them in flight', () => {
  const pulls = [pr('[S1-01] Jobs', 'closed', true), pr('[S0-02] docs'), pr('[S0-03] gone', 'closed')];
  const states = prStates(pulls);
  assert.equal(states.get('S1-01'), 'merged');
  assert.equal(states.get('S0-02'), 'open');
  assert.equal(states.has('S0-03'), false);
});

test('next skips owner tasks, unmet needs, inactive stages and other pools', () => {
  const stages = parse(SAMPLE);
  assert.equal(next(stages, [], 'cloud').id, 'S1-01');
  assert.equal(next(stages, [], 'mac').id, 'S0-03');
  const afterJobs = [pr('[S1-01] Jobs', 'closed', true)];
  assert.equal(next(stages, afterJobs, 'cloud').id, 'S1-02');
  const states = Object.fromEntries(resolveTasks(stages, afterJobs).map((t) => [t.id, t.state]));
  assert.equal(states['S0-01'], 'owner');
  assert.equal(states['S0-02'], 'waiting');
  assert.equal(states['S2-01'], 'waiting');
});

test('next stops at three PRs in flight', () => {
  const stages = parse(SAMPLE);
  const busy = [pr('[S0-02] a'), pr('[S0-03] b'), pr('[S1-02] c')];
  assert.equal(next(stages, busy, 'cloud'), null);
});

test('board lists the active stages and what waits on the owner', () => {
  const b = board(parse(SAMPLE), []);
  assert.equal(b.stage, 'S0 · Run the studio + S1 · First voyage');
  assert.deepEqual(b.blocked, ['S0-01 Approve the loop']);
  assert.equal(b.jobs.length, 5);
  assert.equal(b.jobs[0].title, 'Approve the loop');
});

test('next takes several pools, so one Mac runner can work cloud and mac rows', () => {
  const stages = parse(SAMPLE);
  assert.equal(next(stages, [], 'mac,cloud').id, 'S0-03');
  assert.equal(next(stages, [pr('[S0-03] b')], 'mac, cloud').id, 'S1-01');
});

test('status shows what waits on the owner, what is in flight and the board data', () => {
  const body = statusMarkdown(parse(SAMPLE), [pr('[S1-01] Jobs')], '2027-01-02T09:30:00Z');
  assert.match(body, /### Waiting on you\n\n- \*\*S0-01\*\* Approve the loop \(owner\)/);
  assert.match(body, /### In flight\n\n- \*\*S1-01\*\* Jobs one tap away/);
  assert.match(body, /Updated 2027-01-02 09:30 UTC/);
  const json = body.match(/```json\n(.+)\n```/)[1];
  assert.equal(JSON.parse(json).jobs.length, 5);
});

test('the real roadmap is valid', () => {
  const real = parse(readFileSync(new URL('../docs/studio/ROADMAP.md', import.meta.url), 'utf8'));
  assert.deepEqual(check(real), []);
  assert.ok(real.some((s) => s.state === 'active'));
});
