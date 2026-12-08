//! Index of tailored and manual job documents (live docs editor).
//! Lists saved `tailor_runs` grouped by job with effective Markdown and edit state.

use std::collections::HashMap;

use axum::Json;
use serde::Serialize;
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{
    ai::grounding::GroundingFlag,
    error::AppError,
    state::{AppState, UserState},
};

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FilesVersion {
    pub run_id: String,
    /// 1 for the job's first version, matching the job's Documents tab.
    pub number: i64,
    pub label: Option<String>,
    pub tier: String,
    pub provider: String,
    pub model: String,
    pub resume_title: String,
    pub cover_letter_title: String,
    /// Effective resume Markdown (`edited_resume_md ?? resume_md`).
    pub resume_markdown: String,
    /// Effective cover letter Markdown (`edited_cover_letter_md ?? cover_letter_md`).
    pub cover_letter_markdown: String,
    pub has_resume_edits: bool,
    pub has_cover_letter_edits: bool,
    pub grounding_flags: Vec<GroundingFlag>,
    pub created_at: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FilesJob {
    pub job_id: String,
    pub company: String,
    pub title: String,
    pub archived: bool,
    /// Timestamp of the most recently created or edited document for this job.
    pub latest_at: String,
    /// Newest first.
    pub versions: Vec<FilesVersion>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FilesIndexResponse {
    /// Jobs with tailored or manual document versions, most recently updated first.
    pub jobs: Vec<FilesJob>,
}

#[derive(FromRow)]
struct FileRunRow {
    run_id: String,
    job_id: String,
    company: String,
    job_title: String,
    archived_at: Option<String>,
    label: Option<String>,
    tier: String,
    provider: String,
    model: String,
    resume_title: String,
    cover_letter_title: String,
    resume_markdown: String,
    cover_letter_markdown: String,
    has_resume_edits: bool,
    has_cover_letter_edits: bool,
    grounding_flags_json: Option<String>,
    created_at: String,
    updated_at: Option<String>,
}

fn group_runs_by_job(rows: Vec<FileRunRow>) -> Vec<FilesJob> {
    let mut jobs: Vec<FilesJob> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();

    // Rows arrive oldest-first per job so numbering matches the job's Documents tab.
    for row in rows {
        let activity_at = row
            .updated_at
            .clone()
            .unwrap_or_else(|| row.created_at.clone());
        let at = *index.entry(row.job_id.clone()).or_insert_with(|| {
            jobs.push(FilesJob {
                job_id: row.job_id.clone(),
                company: row.company.clone(),
                title: row.job_title.clone(),
                archived: row.archived_at.is_some(),
                latest_at: activity_at.clone(),
                versions: Vec::new(),
            });
            jobs.len() - 1
        });
        let job = &mut jobs[at];
        if activity_at > job.latest_at {
            job.latest_at = activity_at;
        }
        let number = (job.versions.len() + 1) as i64;
        let grounding_flags = row
            .grounding_flags_json
            .as_deref()
            .and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default();
        job.versions.push(FilesVersion {
            run_id: row.run_id,
            number,
            label: row.label,
            tier: row.tier,
            provider: row.provider,
            model: row.model,
            resume_title: row.resume_title,
            cover_letter_title: row.cover_letter_title,
            resume_markdown: row.resume_markdown,
            cover_letter_markdown: row.cover_letter_markdown,
            has_resume_edits: row.has_resume_edits,
            has_cover_letter_edits: row.has_cover_letter_edits,
            grounding_flags,
            created_at: row.created_at,
            updated_at: row.updated_at,
        });
    }

    for job in &mut jobs {
        job.versions.reverse();
    }
    jobs.sort_by(|a, b| b.latest_at.cmp(&a.latest_at));
    jobs
}

#[utoipa::path(
    get,
    path = "/api/files",
    responses(
        (status = 200, description = "Tailored and manual document versions grouped by job", body = FilesIndexResponse)
    ),
    tag = "jobs"
)]
pub async fn get_files(UserState(state): UserState) -> Result<Json<FilesIndexResponse>, AppError> {
    let rows = sqlx::query_as::<_, FileRunRow>(
        r#"
        SELECT r.id AS run_id,
               r.job_id,
               j.company,
               j.title AS job_title,
               j.archived_at,
               r.label,
               r.tier,
               r.provider,
               r.model,
               COALESCE(r.resume_title, ra.title, 'Resume') AS resume_title,
               COALESCE(r.cover_letter_title, ca.title, 'Cover Letter') AS cover_letter_title,
               COALESCE(r.edited_resume_md, r.resume_md) AS resume_markdown,
               COALESCE(r.edited_cover_letter_md, r.cover_letter_md) AS cover_letter_markdown,
               (r.edited_resume_md IS NOT NULL) AS has_resume_edits,
               (r.edited_cover_letter_md IS NOT NULL) AS has_cover_letter_edits,
               r.grounding_flags_json,
               r.created_at,
               r.updated_at
        FROM tailor_runs r
        JOIN jobs j ON j.id = r.job_id
        LEFT JOIN drive_artifacts ra ON ra.id = r.resume_artifact_id
        LEFT JOIN drive_artifacts ca ON ca.id = r.cover_artifact_id
        ORDER BY r.created_at ASC, r.rowid ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(FilesIndexResponse {
        jobs: group_runs_by_job(rows),
    }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route("/api/files", axum::routing::get(get_files))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_files))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{ai::MockAiProvider, config::AppConfig, db::init_pool};

    #[tokio::test]
    async fn files_groups_versions_newest_first_with_effective_markdown() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, archived_at) VALUES
             ('j1', 'k1', 'https://jobs.example.com/1', 'Example Co', 'Staff Engineer', 'manual', NULL),
             ('j2', 'k2', 'https://jobs.example.com/2', 'Archive Co', 'Engineer', 'manual', '2026-01-01T00:00:00Z')",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            r#"
            INSERT INTO tailor_runs (
                id, job_id, tier, provider, model, resume_md, cover_letter_md,
                edited_resume_md, edited_cover_letter_md, grounded_bullets_json,
                created_at, updated_at, resume_title, cover_letter_title, label
            ) VALUES
            ('r1', 'j1', 'local', 'mock', 'mock', 'AI r1', 'AI c1', 'Edited r1', NULL, '[]', '2026-01-01T00:00:00Z', '2026-01-05T00:00:00Z', 'Resume v1', 'Letter v1', 'Draft'),
            ('r2', 'j1', 'local', 'manual', 'manual', 'Manual r2', 'Manual c2', NULL, NULL, '[]', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z', 'Resume v2', 'Letter v2', NULL),
            ('r3', 'j2', 'local', 'mock', 'mock', 'Archive r3', 'Archive c3', NULL, NULL, '[]', '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z', 'Old Resume', 'Old Letter', NULL)
            "#,
        )
        .execute(&pool)
        .await
        .unwrap();

        let state = AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider));
        let res = get_files(UserState(state)).await.unwrap().0;

        // j1 has activity at 2026-01-05 (from edited r1), newer than j2's 2026-01-03.
        assert_eq!(res.jobs.len(), 2);
        assert_eq!(res.jobs[0].job_id, "j1");
        assert!(!res.jobs[0].archived);
        assert_eq!(res.jobs[0].versions.len(), 2);
        assert_eq!(res.jobs[0].versions[0].run_id, "r2");
        assert_eq!(res.jobs[0].versions[0].number, 2);
        assert_eq!(res.jobs[0].versions[1].run_id, "r1");
        assert_eq!(res.jobs[0].versions[1].number, 1);
        assert!(res.jobs[0].versions[1].has_resume_edits);
        assert!(!res.jobs[0].versions[1].has_cover_letter_edits);
        assert_eq!(res.jobs[0].versions[1].resume_markdown, "Edited r1");
        assert_eq!(res.jobs[0].versions[1].cover_letter_markdown, "AI c1");

        assert_eq!(res.jobs[1].job_id, "j2");
        assert!(res.jobs[1].archived);
    }
}
