/**
 * The owner's golden-set runner (docs/runbooks/golden-set.md, issue #440): runs one free-plan model
 * over a few golden postings through the Worker's own AI binding and returns the replies for
 * `pnpm golden:record` to save. The owner only: the operator's service token reaches no write
 * outside its own lane (access.ts). Audited with counts only.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { EXTRACT_MODEL, EXTRACT_REASONING_EFFORT } from '../extract/ai';
import { GOLDEN_MAX_POSTINGS, GOLDEN_MODELS, runGolden } from '../extract/golden';
import { MAX_POSTING_CHARS, REQUIREMENTS_TASK } from '../extract/requirements';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, parseBody } from '../lib/http';

const runSchema = z.object({
  model: z.enum(GOLDEN_MODELS).default(EXTRACT_MODEL),
  effort: z.enum(['low', 'medium', 'high']).optional(),
  postings: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
        text: z.string().min(1).max(MAX_POSTING_CHARS),
      }),
    )
    .min(1)
    .max(GOLDEN_MAX_POSTINGS),
});

export const golden = new Hono<AppBindings>().post('/golden/run', jsonBody(runSchema), async (c) => {
  const body = await parseBody(c, runSchema);
  if (!c.env.AI) throw new HttpError(503, 'no AI binding', 'NO_AI');
  // The reasoning models take an effort; the live reader's is the default for gpt-oss.
  const effort = body.effort ?? (body.model.startsWith('@cf/openai/') ? EXTRACT_REASONING_EFFORT : undefined);
  const run = await runGolden(c.env.DB, c.env.AI, body.postings, { model: body.model, effort });
  await auditStatement(c.env.DB, c.get('user'), 'golden.run', null, {
    model: body.model,
    postings: body.postings.length,
    recorded: run.replies.length,
    neurons: run.neurons,
    stopped: run.stopped,
  }).run();
  return c.json({ model: body.model, task: REQUIREMENTS_TASK, reasoningEffort: effort ?? null, ...run });
});
