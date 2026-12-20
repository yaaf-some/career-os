// Reads docs/studio/ROADMAP.md, the owner-approved list of stages and tasks that agents work through.
//
//   node scripts/roadmap.mjs check                 validate the file (CI runs this)
//   node scripts/roadmap.mjs next [--pool mac,cloud]   print the next ready task; PR list JSON on stdin
//   node scripts/roadmap.mjs board                 print Wheelhouse board JSON; PR list JSON on stdin
//   node scripts/roadmap.mjs status                print the "Studio status" issue body; PR list on stdin
//
// The PR list is what `gh api 'repos/OWNER/REPO/pulls?state=all&per_page=100'` returns. A PR whose
// title carries `[S1-03]` puts that task in flight while open and finishes it once merged, so nobody
// has to remember to tick a box. Exit codes: 0 ok, 1 invalid roadmap, 3 nothing ready.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const POOLS = ['cloud', 'mac', 'codex', 'owner'];
export const STAGE_STATES = ['active', 'blocked', 'backlog', 'done'];
export const TASK_STATES = ['todo', 'done', 'dropped'];
export const MAX_IN_FLIGHT = 3;
export const OWNER_MARK = '⚑';

const STAGE_RE = /^## (S\d+) · (.+?) \((active|blocked|backlog|done)(?: by [^)]*)?\)\s*$/;
const ID_RE = /^S\d+-\d{2}$/;
const PR_ID_RE = /\[(S\d+-\d{2})\]/g;

/** Parses the roadmap markdown into stages with their tasks. */
export function parse(text) {
  const stages = [];
  let stage = null;
  let header = null;
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    const s = line.match(STAGE_RE);
    if (s) {
      stage = { id: s[1], title: s[2], state: s[3], line: i + 1, tasks: [] };
      stages.push(stage);
      header = null;
      continue;
    }
    if (line.startsWith('## ')) {
      stage = null;
      continue;
    }
    if (!stage || !line.startsWith('|')) continue;
    const cells = line
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
    if (!header) {
      header = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const row = Object.fromEntries(header.map((h, j) => [h, cells[j] ?? '']));
    const needs = row.needs && row.needs !== '-' ? row.needs.split(',').map((n) => n.trim()) : [];
    stage.tasks.push({
      id: row.id,
      task: row.task,
      pool: row.pool,
      needs,
      status: row.status,
      doneWhen: row['done when'],
      owner: row.task.includes(OWNER_MARK) || row.pool === 'owner',
      stage: stage.id,
      line: i + 1,
    });
  }
  return stages;
}

/** Returns a list of problems; empty means the roadmap is valid. */
export function check(stages) {
  const problems = [];
  const ids = new Set();
  if (stages.length === 0) problems.push('no stages found (expected "## S0 · Title (active)")');
  for (const stage of stages) {
    if (stage.tasks.length === 0) problems.push(`${stage.id}: has no task table`);
    for (const t of stage.tasks) {
      const at = `line ${t.line} (${t.id || 'no id'})`;
      if (!ID_RE.test(t.id ?? '')) problems.push(`${at}: id must look like S1-03`);
      else if (!t.id.startsWith(`${stage.id}-`)) problems.push(`${at}: id is not in stage ${stage.id}`);
      if (ids.has(t.id)) problems.push(`${at}: duplicate id`);
      ids.add(t.id);
      if (!POOLS.includes(t.pool)) problems.push(`${at}: pool must be one of ${POOLS.join(', ')}`);
      if (!TASK_STATES.includes(t.status)) problems.push(`${at}: status must be one of ${TASK_STATES}`);
      if (!t.task) problems.push(`${at}: task is empty`);
      if (!t.doneWhen) problems.push(`${at}: "Done when" is empty; every task needs a check`);
    }
  }
  for (const stage of stages) {
    for (const t of stage.tasks) {
      for (const n of t.needs) {
        if (!ids.has(n)) problems.push(`line ${t.line} (${t.id}): needs unknown task ${n}`);
      }
    }
  }
  return problems;
}

/** Maps task id to 'open' or 'merged' from a GitHub pulls list. Merged wins over open. */
export function prStates(pulls) {
  const states = new Map();
  for (const pr of pulls ?? []) {
    const merged = Boolean(pr.merged_at);
    if (!merged && pr.state !== 'open') continue;
    for (const m of String(pr.title ?? '').matchAll(PR_ID_RE)) {
      if (merged) states.set(m[1], 'merged');
      else if (states.get(m[1]) !== 'merged') states.set(m[1], 'open');
    }
  }
  return states;
}

/** Resolves every task's effective state: done, dropped, in-flight, ready, waiting or owner. */
export function resolveTasks(stages, pulls) {
  const prs = prStates(pulls);
  const all = stages.flatMap((s) => s.tasks.map((t) => ({ ...t, stageState: s.state })));
  const finished = (t) => t.status === 'done' || t.status === 'dropped' || prs.get(t.id) === 'merged';
  const done = new Set(all.filter(finished).map((t) => t.id));
  return all.map((t) => {
    let state;
    if (t.status === 'dropped') state = 'dropped';
    else if (done.has(t.id)) state = 'done';
    else if (prs.get(t.id) === 'open') state = 'in-flight';
    else if (t.stageState !== 'active') state = 'waiting';
    else if (!t.needs.every((n) => done.has(n))) state = 'waiting';
    else if (t.owner) state = 'owner';
    else state = 'ready';
    return { ...t, state };
  });
}

/** The next task for `pool` (one pool, or several as "mac,cloud"), or null. Respects the in-flight cap. */
export function next(stages, pulls, pool) {
  const tasks = resolveTasks(stages, pulls);
  if (tasks.filter((t) => t.state === 'in-flight').length >= MAX_IN_FLIGHT) return null;
  const pools = pool ? pool.split(',').map((p) => p.trim()) : null;
  return tasks.find((t) => t.state === 'ready' && (!pools || pools.includes(t.pool))) ?? null;
}

/** Board fields the Wheelhouse hut reads: stage, blocked and jobs. */
export function board(stages, pulls) {
  const tasks = resolveTasks(stages, pulls);
  const active = stages.filter((s) => s.state === 'active');
  const shown = tasks.filter((t) => active.some((s) => s.id === t.stage));
  const title = (t) => t.task.replace(OWNER_MARK, '').trim();
  return {
    stage: active.map((s) => `${s.id} · ${s.title}`).join(' + '),
    blocked: shown.filter((t) => t.state === 'owner').map((t) => `${t.id} ${title(t)}`),
    jobs: shown.map((t) => ({
      id: t.id,
      tag: t.pool,
      title: title(t),
      state: t.state,
      done: t.state === 'done' || t.state === 'dropped',
      body: [`Done when: ${t.doneWhen}`],
    })),
  };
}

/**
 * The body of the "Studio status" GitHub issue, which the studio-status workflow keeps current.
 * The owner reads it on his phone; the Wheelhouse reads the board JSON at the end.
 */
export function statusMarkdown(stages, pulls, updatedAt = new Date().toISOString()) {
  const b = board(stages, pulls);
  const jobs = (state) => b.jobs.filter((j) => j.state === state);
  const line = (j) => `- **${j.id}** ${j.title} (${j.tag})`;
  const section = (heading, list, empty) =>
    [`### ${heading}`, '', ...(list.length ? list.map(line) : [empty]), ''].join('\n');
  const done = b.jobs.filter((j) => j.done).length;
  return [
    `## ${b.stage || 'No active stage'}`,
    '',
    `${done} of ${b.jobs.length} tasks done. Updated ${updatedAt.slice(0, 16).replace('T', ' ')} UTC.`,
    '',
    section('Waiting on you', jobs('owner'), 'Nothing.'),
    'Answer a decision with a comment here, or by approving its PR.',
    '',
    section('In flight', jobs('in-flight'), 'No open PRs.'),
    section('Ready next', jobs('ready').slice(0, 5), 'Nothing ready.'),
    '<details><summary>Board data (read by the Wheelhouse)</summary>',
    '',
    '```json',
    JSON.stringify(b),
    '```',
    '',
    '</details>',
    '',
  ].join('\n');
}

function readStdinJson() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    return [];
  }
  return raw.trim() ? JSON.parse(raw) : [];
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const fileIdx = rest.indexOf('--file');
  const file = fileIdx >= 0 ? rest[fileIdx + 1] : 'docs/studio/ROADMAP.md';
  const poolIdx = rest.indexOf('--pool');
  const pool = poolIdx >= 0 ? rest[poolIdx + 1] : undefined;
  const stages = parse(readFileSync(resolve(file), 'utf8'));
  const problems = check(stages);
  if (cmd === 'check') {
    for (const p of problems) process.stderr.write(`roadmap: ${p}\n`);
    if (problems.length) return 1;
    const count = stages.reduce((n, s) => n + s.tasks.length, 0);
    process.stdout.write(`roadmap: ok, ${stages.length} stages, ${count} tasks\n`);
    return 0;
  }
  if (problems.length) {
    process.stderr.write('roadmap: invalid, run "node scripts/roadmap.mjs check"\n');
    return 1;
  }
  if (cmd === 'next') {
    const task = next(stages, readStdinJson(), pool);
    if (!task) {
      process.stderr.write('roadmap: nothing ready (stage done, waiting on the owner, or 3 PRs in flight)\n');
      return 3;
    }
    process.stdout.write(`${JSON.stringify(task, null, 2)}\n`);
    return 0;
  }
  if (cmd === 'board') {
    process.stdout.write(`${JSON.stringify(board(stages, readStdinJson()), null, 2)}\n`);
    return 0;
  }
  if (cmd === 'status') {
    process.stdout.write(statusMarkdown(stages, readStdinJson()));
    return 0;
  }
  process.stderr.write(
    'usage: node scripts/roadmap.mjs check | next [--pool P[,P]] | board | status [--file F]\n',
  );
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
