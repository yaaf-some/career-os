# JOB-14 Plan

- [x] Groundwork API: router and API-doc split, migration 0008, shared job columns, job list extras, job history, profile seams.
- [x] Groundwork web: design system, feature folders, job page and routes, Jobs and Files screens, shared request helper, dev proxy.
- [x] ADR-004, unit table and conventions.
- [x] Merge, back up, deploy.
- [x] Ten units (`units.md`), each its own PR (#42–#51).
- [x] Merge units, deploy, sync docs, archive.
- [x] Integration fixes for gaps found between units (#52).

## Execution Notes / Deviations

- The owner asked to finish without further approvals, so the "approve the look" gate was replaced by sending screenshots.
- `profile/mod.rs` belongs to unit 6 and `routes/profile.rs` to unit 7.
- Units run two at a time, not ten: the account's Pro 5-hour limit and the Mac's free disk cannot take ten parallel builds.
- Left out by units (see `notes/`): links to Linear issues, a resume-only or letter-only run, undo for a finished follow-up, reordering saved searches.
