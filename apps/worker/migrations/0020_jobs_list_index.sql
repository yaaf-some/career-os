-- The jobs list in index order (issue #574). Backward compatible: adds one index.
--
-- `GET /api/jobs` sorted every listed row in a temporary B-tree. This index holds them in the list's
-- own order (the expression is SCORE_ORDER in src/scoring/run.ts), so D1 reads them once and stops
-- at the scan cap. Measured on a local D1 with made-up jobs: 44% fewer rows read at 100 and 1,000
-- jobs, 71% fewer at 10,000, with the same IDs on every page. It costs one more written row when a
-- job is inserted or its score changes.
CREATE INDEX idx_jobs_list ON jobs (
    (CASE WHEN fit_score IS NULL THEN 1 WHEN fit_score = 0 THEN 2 ELSE 0 END),
    fit_score DESC,
    created_at DESC,
    id
) WHERE removed_reason IS NULL;
