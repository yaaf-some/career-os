# Data and storage

SQLite, the data volume, profile files and migrations.

> Code facts here were checked against `crates/api`, `web/` and `scanner/` when this file was split out of `docs/architecture.md`. Index: [README.md](README.md).

Migration `0013_live_docs_editor.sql` adds `edited_resume_md`, `edited_cover_letter_md`, and `updated_at` to `tailor_runs`, plus `project_doc_digests` for SHA-256-keyed local project doc digests.

- **Profile & project docs (live docs editor):** `crates/api/src/profile/store.rs` reads and atomically writes `identity.md`, `experience.md`, `psych-and-vibe.md`, and `projects/<slug>.md` inside `{DATA_DIR}/profile` with symlink rejection, YAML frontmatter preservation, and SHA-256 optimistic concurrency (`409 DOC_CONFLICT`), while surfacing any SQLite `profile_docs` override left over from before the live docs editor for user promotion or dismissal.

- **Private data & local project digests (JOB-8 / live docs editor):** private candidate data is mounted at `/data` (`DATA_DIR`, read/written under strict allowlist + symlink checks by `crates/api/src/profile/store.rs`, UID `65532:65532`). `crates/api/src/profile/` reads `profile/` (`targeting.yml`, `skills.yml`, `identity.md`, `psych-and-vibe.md`, `experience.md`, `projects/*.md`), strips `tbd` sections from factual claims, forwards `targeting.yml` `scanner_filters` inside `portalsConfig` to `scanner`, attaches SHA-256-matched digests from SQLite `project_doc_digests` (`POST /api/profile/projects/{slug}/digest`, falling back to raw prose when absent or un-digested), and compiles a Triage Scoring Digest (`job-score`) and Deep Analysis Dossier (`job-eval`).

- **Persistence:** Application state resides in the named Docker volume `career_os_db` (`/var/lib/career-os`) using SQLite WAL mode. Candidate source files live in `${DATA_DIR}` mounted at `/data`.
