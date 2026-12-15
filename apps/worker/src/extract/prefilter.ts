/**
 * The title pre-filter's mark, shared by every path that saves a posting. A posting whose title
 * the owner's gates drop (an excluded field, or a seniority word) is marked read when it is
 * saved: an extraction run completed with no requirements and the model `prefilter:<gate>`. The
 * model never reads it, and the scoring run drops it with the gate's reason. "The filter was
 * wrong" (`/jobs/:id/unfilter`) clears the mark and puts it back in line.
 *
 * Feeds are the one exception: they skip such a title before saving (discovery/feedProcess.ts),
 * which writes less, so there is nothing to mark.
 */
import { type ProfileConfig, parseProfileConfig, titlePrefilter } from '../scoring/adapter';
import { EXTRACT_ENGINE_VERSION } from './signals';

/** Marks a run that the title pre-filter completed without a model call. */
export const PREFILTER_PREFIX = 'prefilter:';

/** The owner's latest scoring config, for the title gates. Null when none is loaded: nothing is marked. */
export async function loadTitleConfig(db: D1Database): Promise<ProfileConfig | null> {
  return configFromRow(await latestConfig(db).first<{ body: string }>());
}

/** The newest config's body, as a statement that can join a batch. */
export function latestConfig(db: D1Database): D1PreparedStatement {
  return db.prepare('SELECT body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1');
}

/** A `latestConfig` row to the config, or null when there is none or it does not parse. */
export function configFromRow(row: { body: string } | null | undefined): ProfileConfig | null {
  return row ? parseProfileConfig(row.body) : null;
}

/**
 * The statement that marks a just-saved posting, or none when its title passes (or no config is
 * loaded). Run it in the same batch as the job's insert, so a job is never saved unmarked.
 */
export function arrivalMark(
  db: D1Database,
  job: { id: string; title: string },
  config: ProfileConfig | null,
  now: string,
): D1PreparedStatement[] {
  const gate = config ? titlePrefilter(job.title, config) : null;
  if (!gate) return [];
  return [
    db
      .prepare(
        `INSERT INTO extraction_runs (job_id, engine_version, status, model, created_at, updated_at)
         VALUES (?, ?, 'complete', ?, ?, ?)`,
      )
      .bind(job.id, EXTRACT_ENGINE_VERSION, `${PREFILTER_PREFIX}${gate}`, now, now),
  ];
}
