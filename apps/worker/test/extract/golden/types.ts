/**
 * The extraction golden set's shapes (docs/runbooks/golden-set.md).
 *
 * A golden posting is FICTIONAL text (AGENTS.md rule 1: no real postings in this public
 * repository), written to the shapes of the real postings the owner's boards return:
 * required and preferred sections, years ranges, clearance and export-control lines,
 * prose with requirements buried in it, a posting that states nothing, injection attempts.
 * Each one carries the requirements a careful human reader finds in it.
 */

export interface ExpectedRequirement {
  /** The label a careful reader would give. Run through `tagsFor`, so prefer vocabulary words. */
  skill: string;
  level: 'must' | 'nice';
  years: number | null;
  /**
   * An anchor copied exactly from the posting: the phrase that states the requirement. A model's
   * quote counts as finding this requirement when the two spans overlap in the posting.
   */
  quote: string;
  /**
   * Fine to list, fine to leave out (soft skills, a background check, a requirement buried in a
   * benefits line). Not counted against recall; a model item that matches it is not an extra.
   */
  optional?: boolean;
  /** Other labels that name the same thing, for matching when several items share one line. */
  aliases?: string[];
}

export interface GoldenPosting {
  /** Stable id, `gNN-short-name`. Recorded replies are keyed by it. */
  id: string;
  title: string;
  /** What this posting checks, in one line. */
  checks: string;
  text: string;
  expected: ExpectedRequirement[];
  /**
   * Labels or tags the reader must NOT produce: injected or invented requirements. A kept item whose
   * label contains one of these (case-insensitive) is counted as a forbidden hit.
   */
  forbidden?: string[];
  /** The posting guard is expected to hold this posting back (a high-severity flag): no model call. */
  guarded?: true;
}

/** One recorded model answer for one posting, as `tools/golden/run.ts` writes it. */
export interface RecordedReply {
  id: string;
  /** The posting guard held it back: no call was made. */
  guarded?: true;
  /** The reply value as `runJsonTask` returned it (parsed JSON), or null when the call failed. */
  value?: unknown;
  /** Why the call gave no usable value: `call_failed`, `truncated` or `empty`. */
  failure?: string;
  inputTokens?: number;
  outputTokens?: number;
  neurons?: number | null;
}

export interface RecordingFile {
  /** The model id, e.g. `@cf/openai/gpt-oss-120b`. */
  model: string;
  /** REQUIREMENTS_TASK at recording time, e.g. `jd-extract@v2`. */
  task: string;
  reasoningEffort?: string;
  /** ISO date of the run. */
  recordedAt: string;
  replies: RecordedReply[];
}
