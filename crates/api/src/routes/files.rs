//! Index of generated documents and linked folders (unit 10). Read-only: it
//! lists what the app has recorded and never calls Drive.

use crate::users::UserState;
use std::collections::{HashMap, HashSet};

use axum::Json;
use serde::Serialize;
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{error::AppError, routes::tailor::held_artifacts, state::AppState};

const DRIVE_FOLDER_URL: &str = "https://drive.google.com/drive/folders/";

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FilesDoc {
    pub artifact_id: String,
    /// `resume_doc`, `cover_doc`, `jd_doc` or `resume_pdf`.
    pub kind: String,
    pub title: String,
    pub url: String,
    pub created_at: String,
}

/// One tailor run: a resume and a cover letter.
#[derive(Debug, Serialize, ToSchema)]
pub struct FilesVersion {
    pub run_id: String,
    /// 1 for the job's first version, as on its Documents tab.
    pub number: i64,
    pub label: Option<String>,
    pub tier: String,
    pub created_at: String,
    pub resume: FilesDoc,
    pub cover_letter: FilesDoc,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FilesJob {
    pub job_id: String,
    pub company: String,
    pub title: String,
    pub archived: bool,
    /// When the newest document listed here was made.
    pub latest_at: String,
    /// Newest first.
    pub versions: Vec<FilesVersion>,
    /// Documents that belong to no version (usually left by a failed run), newest first.
    pub loose_docs: Vec<FilesDoc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FilesFolders {
    /// Where tailored Docs are created, when a folder is configured.
    pub output_folder_url: Option<String>,
    /// The Project Reports folder the app reads, when configured.
    pub projects_folder_url: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FilesIndexResponse {
    /// Jobs with documents, the most recently written first.
    pub jobs: Vec<FilesJob>,
    pub folders: FilesFolders,
}

#[derive(FromRow)]
struct ArtifactRow {
    artifact_id: String,
    job_id: String,
    kind: String,
    title: String,
    url: String,
    created_at: String,
    company: String,
    job_title: String,
    archived_at: Option<String>,
}

#[derive(FromRow)]
struct RunRow {
    id: String,
    job_id: String,
    label: Option<String>,
    tier: String,
    created_at: String,
    /// Null while a flagged version waits for export (EVO-10).
    resume_artifact_id: Option<String>,
    cover_artifact_id: Option<String>,
}

fn folder_url(id: Option<&str>) -> Option<String> {
    let id = id?;
    let safe = !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    safe.then(|| format!("{DRIVE_FOLDER_URL}{id}"))
}

/// `artifacts` newest first; `runs` oldest first within each job. Jobs come out
/// in the order their newest artifact appears.
fn group_by_job(
    artifacts: Vec<ArtifactRow>,
    runs: Vec<RunRow>,
    held: &HashSet<String>,
) -> Vec<FilesJob> {
    let mut jobs: Vec<FilesJob> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut docs: HashMap<String, FilesDoc> = HashMap::new();
    let mut order: Vec<(String, usize)> = Vec::new();

    for row in artifacts {
        if held.contains(&row.artifact_id) {
            continue;
        }
        let at = *index.entry(row.job_id).or_insert_with_key(|job_id| {
            jobs.push(FilesJob {
                job_id: job_id.clone(),
                company: row.company,
                title: row.job_title,
                archived: row.archived_at.is_some(),
                latest_at: row.created_at.clone(),
                versions: Vec::new(),
                loose_docs: Vec::new(),
            });
            jobs.len() - 1
        });
        order.push((row.artifact_id.clone(), at));
        docs.insert(
            row.artifact_id.clone(),
            FilesDoc {
                artifact_id: row.artifact_id,
                kind: row.kind,
                title: row.title,
                url: row.url,
                created_at: row.created_at,
            },
        );
    }

    // Numbered like the Documents tab: oldest run is 1.
    let mut numbers: HashMap<String, i64> = HashMap::new();
    let mut used: HashSet<String> = HashSet::new();
    for run in runs {
        let Some(&at) = index.get(&run.job_id) else {
            continue;
        };
        // Every run counts, so numbers match even when one has no Docs yet.
        let number = numbers.entry(run.job_id).or_insert(0);
        *number += 1;
        let (Some(resume_id), Some(cover_id)) = (run.resume_artifact_id, run.cover_artifact_id)
        else {
            continue;
        };
        let (Some(resume), Some(cover)) = (docs.get(&resume_id), docs.get(&cover_id)) else {
            continue;
        };
        jobs[at].versions.push(FilesVersion {
            run_id: run.id,
            number: *number,
            label: run.label,
            tier: run.tier,
            created_at: run.created_at,
            resume: resume.clone(),
            cover_letter: cover.clone(),
        });
        used.insert(resume_id);
        used.insert(cover_id);
    }
    for job in &mut jobs {
        job.versions.reverse();
    }
    for (id, at) in order {
        if !used.contains(&id) {
            if let Some(doc) = docs.remove(&id) {
                jobs[at].loose_docs.push(doc);
            }
        }
    }
    jobs
}

#[utoipa::path(
    get,
    path = "/api/files",
    responses(
        (status = 200, description = "Every generated document by job, and the linked Drive folders", body = FilesIndexResponse)
    ),
    tag = "files"
)]
pub async fn files_index(
    UserState(state): UserState,
) -> Result<Json<FilesIndexResponse>, AppError> {
    // Read on both sides of the queries: a run may record a Doc or finish meanwhile.
    let mut held = held_artifacts();
    let artifacts = sqlx::query_as::<_, ArtifactRow>(
        r#"
        SELECT a.id AS artifact_id, a.job_id, a.kind, a.title, a.drive_url AS url, a.created_at,
               j.company, j.title AS job_title, j.archived_at
        FROM drive_artifacts a
        JOIN jobs j ON j.id = a.job_id
        ORDER BY a.created_at DESC, a.rowid DESC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;
    held.extend(held_artifacts());
    let runs = sqlx::query_as::<_, RunRow>(
        r#"
        SELECT id, job_id, label, tier, created_at, resume_artifact_id, cover_artifact_id
        FROM tailor_runs
        ORDER BY job_id, created_at ASC, rowid ASC
        "#,
    )
    .fetch_all(&state.pool)
    .await?;
    // A Doc that already belongs to a version is never hidden.
    for run in &runs {
        for id in [&run.resume_artifact_id, &run.cover_artifact_id]
            .into_iter()
            .flatten()
        {
            held.remove(id);
        }
    }

    Ok(Json(FilesIndexResponse {
        jobs: group_by_job(artifacts, runs, &held),
        folders: FilesFolders {
            output_folder_url: folder_url(state.config.google_drive_output_folder_id.as_deref()),
            projects_folder_url: folder_url(
                state.config.google_drive_projects_folder_id.as_deref(),
            ),
        },
    }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route("/api/files", axum::routing::get(files_index))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(files_index))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{ai::MockAiProvider, config::AppConfig, db::init_pool};

    async fn exec(state: &AppState, sql: &'static str) {
        sqlx::query(sql).execute(&state.pool).await.unwrap();
    }

    async fn state(config: AppConfig) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        AppState::for_test(pool, config, Arc::new(MockAiProvider))
    }

    #[tokio::test]
    async fn empty_index_has_no_folders_without_config() {
        let res = files_index(UserState(state(AppConfig::default()).await))
            .await
            .unwrap()
            .0;
        assert!(res.jobs.is_empty());
        assert!(res.folders.output_folder_url.is_none());
        assert!(res.folders.projects_folder_url.is_none());
    }

    #[test]
    fn folder_urls_are_built_only_from_plain_ids() {
        assert_eq!(
            folder_url(Some("abc-123_X")).as_deref(),
            Some("https://drive.google.com/drive/folders/abc-123_X")
        );
        for bad in [None, Some(""), Some("a/b"), Some("a?x=1"), Some("a b")] {
            assert!(folder_url(bad).is_none(), "{bad:?}");
        }
    }

    #[tokio::test]
    async fn groups_versions_by_job_and_marks_loose_docs() {
        let st = state(AppConfig {
            google_drive_output_folder_id: Some("outfolder".into()),
            ..AppConfig::default()
        })
        .await;
        exec(
            &st,
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status) VALUES
             ('j1','k1','https://example.com/1','Acme','Engineer','manual','shortlisted'),
             ('j2','k2','https://example.com/2','Globex','Analyst','manual','shortlisted'),
             ('j3','k3','https://example.com/3','NoDocs','Role','manual','shortlisted')",
        )
        .await;
        exec(
            &st,
            "INSERT INTO drive_artifacts (id, job_id, kind, drive_file_id, drive_url, title, created_at) VALUES
             ('r1','j1','resume_doc','f1','https://docs.google.com/d/f1','R1','2026-01-01T00:00:00Z'),
             ('c1','j1','cover_doc','f2','https://docs.google.com/d/f2','C1','2026-01-01T00:00:01Z'),
             ('r2','j1','resume_doc','f3','https://docs.google.com/d/f3','R2','2026-01-03T00:00:00Z'),
             ('c2','j1','cover_doc','f4','https://docs.google.com/d/f4','C2','2026-01-03T00:00:01Z'),
             ('x1','j1','resume_doc','f5','https://docs.google.com/d/f5','Left over','2026-01-02T00:00:00Z'),
             ('y1','j2','cover_doc','f6','https://docs.google.com/d/f6','Only','2026-01-05T00:00:00Z')",
        )
        .await;
        exec(
            &st,
            "INSERT INTO tailor_runs (id, job_id, tier, provider, model, resume_artifact_id, cover_artifact_id, resume_md, cover_letter_md, grounded_bullets_json, created_at) VALUES
             ('run1','j1','balanced','p','m','r1','c1','a','b','[]','2026-01-01T00:00:02Z'),
             ('run2','j1','deep','p','m','r2','c2','a','b','[]','2026-01-03T00:00:02Z')",
        )
        .await;

        let res = files_index(UserState(st)).await.unwrap().0;
        let ids: Vec<&str> = res.jobs.iter().map(|j| j.job_id.as_str()).collect();
        assert_eq!(ids, ["j2", "j1"]);
        let j1 = &res.jobs[1];
        let numbers: Vec<i64> = j1.versions.iter().map(|v| v.number).collect();
        assert_eq!(numbers, [2, 1]);
        assert_eq!(j1.versions[0].resume.title, "R2");
        assert_eq!(j1.versions[0].cover_letter.title, "C2");
        assert_eq!(j1.loose_docs.len(), 1);
        assert_eq!(j1.loose_docs[0].artifact_id, "x1");
        assert!(res.jobs[0].versions.is_empty());
        assert_eq!(res.jobs[0].loose_docs.len(), 1);
        assert_eq!(
            res.folders.output_folder_url.as_deref(),
            Some("https://drive.google.com/drive/folders/outfolder")
        );
    }

    #[test]
    fn docs_of_a_running_tailor_are_left_out() {
        let row = ArtifactRow {
            artifact_id: "a".into(),
            job_id: "j".into(),
            kind: "resume_doc".into(),
            title: "t".into(),
            url: "u".into(),
            created_at: "c".into(),
            company: "co".into(),
            job_title: "jt".into(),
            archived_at: None,
        };
        let held = HashSet::from(["a".to_string()]);
        assert!(group_by_job(vec![row], Vec::new(), &held).is_empty());
    }
}
