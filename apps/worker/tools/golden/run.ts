/**
 * Builds the requests for, and saves the answers of, a model run over the extraction golden set
 * (docs/runbooks/golden-set.md). The model calls happen in the Worker, through its own AI binding,
 * on the owner's route `POST /api/golden/run`; nothing here holds or needs a Cloudflare token (ADR-046).
 *
 * Usage (from apps/worker/):
 *   pnpm golden:record requests [--only g01-…,g02-…] [--model @cf/…] [--effort low] [--dir dist/golden]
 *     Writes one request body per GOLDEN_MAX_POSTINGS postings: dist/golden/request-1.json, -2, …
 *     Each is POSTed to /api/golden/run from the owner's signed-in browser (the runbook has the snippet).
 *   pnpm golden:record save <response.json>… [--out test/extract/golden/recordings/<name>.json]
 *     Merges the route's answers into the recording for that model, prompt and effort.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EXTRACT_MODEL } from '../../src/extract/ai';
import { GOLDEN_MAX_POSTINGS, GOLDEN_MODELS, type GoldenRunResult } from '../../src/extract/golden';
import { REQUIREMENTS_TASK } from '../../src/extract/requirements';
import { GOLDEN_POSTINGS } from '../../test/extract/golden/postings';
import type { RecordedReply, RecordingFile } from '../../test/extract/golden/types';

/** The arguments after the script, without the `--` a package script may pass on. */
const argv: string[] = process.argv.slice(2).filter((a: string) => a !== '--');

function arg(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

const command = argv[0];

/** The route's answer, as saved from the browser. */
type RouteAnswer = GoldenRunResult & { model: string; task: string; reasoningEffort: string | null };

const slug = (model: string, effort: string | null) =>
  [model.replace(/^@cf\//, ''), REQUIREMENTS_TASK, effort]
    .filter(Boolean)
    .map((s) => String(s).replace(/[^a-z0-9.-]+/gi, '-'))
    .join('.');

if (command === 'requests') {
  const model = arg('model') ?? EXTRACT_MODEL;
  if (!(GOLDEN_MODELS as readonly string[]).includes(model)) {
    console.error(`--model must be one of ${GOLDEN_MODELS.join(', ')}.`);
    process.exit(2);
  }
  const effort = arg('effort');
  const only = arg('only')?.split(',').filter(Boolean);
  const unknown = (only ?? []).filter((id) => !GOLDEN_POSTINGS.some((p) => p.id === id));
  if (unknown.length) {
    console.error(`No golden posting is called ${unknown.join(', ')}.`);
    process.exit(2);
  }
  const dir = arg('dir') ?? 'dist/golden';
  const postings = GOLDEN_POSTINGS.filter((p) => !only || only.includes(p.id)).map((p) => ({
    id: p.id,
    text: p.text,
  }));
  mkdirSync(dir, { recursive: true });
  let n = 0;
  for (let i = 0; i < postings.length; i += GOLDEN_MAX_POSTINGS) {
    n++;
    const body = {
      model,
      ...(effort ? { effort } : {}),
      postings: postings.slice(i, i + GOLDEN_MAX_POSTINGS),
    };
    writeFileSync(join(dir, `request-${n}.json`), JSON.stringify(body));
  }
  console.log(
    `${postings.length} postings for ${model} in ${n} requests: ${dir}/request-1.json to -${n}.json`,
  );
} else if (command === 'save') {
  const rest = argv.slice(1);
  const files = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--out');
  if (files.length === 0) {
    console.error('Name at least one saved answer of /api/golden/run.');
    process.exit(2);
  }
  const answers = files.map((f) => JSON.parse(readFileSync(f, 'utf8')) as RouteAnswer);
  const { model, task, reasoningEffort } = answers[0] as RouteAnswer;
  if (answers.some((a) => a.model !== model || a.task !== task || a.reasoningEffort !== reasoningEffort)) {
    console.error('The answers are from different models, prompts or efforts; save each run on its own.');
    process.exit(2);
  }
  if (task !== REQUIREMENTS_TASK) {
    console.error(`The answers are for ${task}, but the prompt is now ${REQUIREMENTS_TASK}.`);
    process.exit(2);
  }
  const out = arg('out') ?? `test/extract/golden/recordings/${slug(model, reasoningEffort)}.json`;
  const replies: RecordedReply[] = answers.flatMap((a) => a.replies);
  // A partial run updates those postings in an existing recording of the same model, prompt and
  // effort, and keeps the rest.
  let kept: RecordedReply[] = [];
  if (existsSync(out)) {
    const prev = JSON.parse(readFileSync(out, 'utf8')) as RecordingFile;
    if (prev.model === model && prev.task === task && (prev.reasoningEffort ?? null) === reasoningEffort) {
      const fresh = new Set(replies.map((r) => r.id));
      kept = prev.replies.filter((r) => !fresh.has(r.id));
    }
  }
  const order = new Map(GOLDEN_POSTINGS.map((p, i) => [p.id, i]));
  const recording: RecordingFile = {
    model,
    task,
    ...(reasoningEffort ? { reasoningEffort } : {}),
    recordedAt: new Date().toISOString().slice(0, 10),
    replies: [...kept, ...replies].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(recording, null, 2)}\n`);
  const neurons = answers.reduce((s, a) => s + a.neurons, 0);
  const stopped = answers.find((a) => a.stopped)?.stopped;
  console.log(
    `${replies.length} replies saved (${recording.replies.length}/${GOLDEN_POSTINGS.length} in the recording), ${neurons} Neurons, to ${out}`,
  );
  if (stopped) console.log(`A run stopped early (${stopped}); record the rest later with --only.`);
  console.log('Score it: npx vitest run test/extract/golden.test.ts');
} else {
  console.error(
    'Usage: pnpm golden:record requests [--only …] [--model …] [--effort …] | save <answer.json>…',
  );
  process.exit(2);
}
