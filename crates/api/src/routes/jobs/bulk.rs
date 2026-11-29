//! Changing several jobs at once. Each job goes through the same handler as a
//! single change, so events and side effects match. Save, Skip and restore use
//! `POST /api/triage/batch`. There is deliberately no bulk delete.

use crate::users::UserState;
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    error::AppError,
    routes::{
        job_edit::{self, ArchiveJobRequest, TagRequest},
        tracker::{self, UpdateTrackerRequest},
    },
    state::AppState,
};

const MAX_BULK_JOBS: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum BulkAction {
    Archive,
    Unarchive,
    /// Needs `stage`.
    Stage,
    /// Needs `tag`.
    Tag,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct BulkJobsRequest {
    pub job_ids: Vec<String>,
    pub action: BulkAction,
    pub stage: Option<String>,
    pub tag: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BulkJobFailure {
    pub job_id: String,
    pub error: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BulkJobsResponse {
    pub updated: Vec<String>,
    /// Jobs that were not changed, each with the reason.
    pub failed: Vec<BulkJobFailure>,
}

/// A checked action, so a bad value fails the request once, before any change.
enum Change {
    Archive(bool),
    Stage(String),
    Tag(String),
}

fn checked(req: &BulkJobsRequest) -> Result<Change, AppError> {
    let missing = |field: &str| AppError::BadRequest(format!("{field} is required"));
    Ok(match req.action {
        BulkAction::Archive => Change::Archive(true),
        BulkAction::Unarchive => Change::Archive(false),
        BulkAction::Stage => {
            let stage = req.stage.as_deref().ok_or_else(|| missing("stage"))?;
            if !tracker::VALID_STAGES.contains(&stage) {
                return Err(AppError::BadRequest(format!("invalid stage: {stage}")));
            }
            Change::Stage(stage.to_string())
        }
        BulkAction::Tag => {
            let tag = req.tag.as_deref().ok_or_else(|| missing("tag"))?;
            Change::Tag(job_edit::tag_name(tag)?)
        }
    })
}

async fn apply(state: &AppState, job_id: &str, change: &Change) -> Result<(), AppError> {
    let state = UserState(state.clone());
    let path = Path(job_id.to_string());
    match change {
        Change::Archive(archived) => {
            let req = ArchiveJobRequest {
                archived: *archived,
            };
            let _ = job_edit::set_job_archived(state, path, Json(req)).await?;
        }
        Change::Stage(stage) => {
            let req = UpdateTrackerRequest {
                job_id: job_id.to_string(),
                stage: Some(stage.clone()),
                next_follow_up_at: None,
                notes: None,
            };
            let _ = tracker::patch_tracker(state, Json(req)).await?;
        }
        Change::Tag(tag) => {
            let req = TagRequest { tag: tag.clone() };
            let _ = job_edit::add_tag(state, path, Json(req)).await?;
        }
    }
    Ok(())
}

#[utoipa::path(
    post,
    path = "/api/jobs/bulk",
    request_body = BulkJobsRequest,
    responses(
        (status = 200, description = "Which jobs changed and which did not", body = BulkJobsResponse),
        (status = 400, description = "Invalid batch, stage or tag", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn bulk_jobs(
    UserState(state): UserState,
    Json(req): Json<BulkJobsRequest>,
) -> Result<Json<BulkJobsResponse>, AppError> {
    if req.job_ids.is_empty() || req.job_ids.len() > MAX_BULK_JOBS {
        return Err(AppError::BadRequest(format!(
            "choose between 1 and {MAX_BULK_JOBS} jobs"
        )));
    }
    let change = checked(&req)?;
    let mut ids = req.job_ids.clone();
    ids.sort();
    ids.dedup();

    let mut updated = Vec::new();
    let mut failed = Vec::new();
    for job_id in ids {
        match apply(&state, &job_id, &change).await {
            Ok(()) => updated.push(job_id),
            Err(err) => {
                let error = match &err {
                    AppError::NotFound(m) | AppError::BadRequest(m) | AppError::Conflict(m) => {
                        m.clone()
                    }
                    other => {
                        tracing::warn!(error = %other, job_id, "bulk change failed");
                        "could not update this job".to_string()
                    }
                };
                failed.push(BulkJobFailure { job_id, error });
            }
        }
    }
    Ok(Json(BulkJobsResponse { updated, failed }))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{ai::MockAiProvider, config::AppConfig, db::init_pool};

    async fn state() -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES \
             ('a','k1','https://jobs.example.com/1','Example Co','Platform Engineer','manual'), \
             ('b','k2','https://jobs.example.com/2','Example Co','Data Engineer','manual')",
        )
        .execute(&pool)
        .await
        .unwrap();
        AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider))
    }

    async fn bulk(
        state: &AppState,
        ids: &[&str],
        action: BulkAction,
        stage: Option<&str>,
        tag: Option<&str>,
    ) -> Result<BulkJobsResponse, AppError> {
        bulk_jobs(
            UserState(state.clone()),
            Json(BulkJobsRequest {
                job_ids: ids.iter().map(|s| s.to_string()).collect(),
                action,
                stage: stage.map(str::to_string),
                tag: tag.map(str::to_string),
            }),
        )
        .await
        .map(|j| j.0)
    }

    async fn count(state: &AppState, sql: &'static str) -> i64 {
        sqlx::query_scalar(sql)
            .fetch_one(&state.pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn stage_moves_record_events_and_report_missing_jobs() {
        let state = state().await;
        let out = bulk(
            &state,
            &["a", "b", "a", "gone"],
            BulkAction::Stage,
            Some("recruiter"),
            None,
        )
        .await
        .unwrap();
        assert_eq!(out.updated, ["a", "b"]);
        assert_eq!(out.failed.len(), 1);
        assert_eq!(out.failed[0].job_id, "gone");
        assert_eq!(out.failed[0].error, "job gone not found");
        let events =
            "SELECT COUNT(*) FROM job_events WHERE kind = 'stage' AND to_value = 'recruiter'";
        assert_eq!(count(&state, events).await, 2);
    }

    #[tokio::test]
    async fn archive_tag_and_restore() {
        let state = state().await;
        bulk(&state, &["a", "b"], BulkAction::Archive, None, None)
            .await
            .unwrap();
        let archived = "SELECT COUNT(*) FROM jobs WHERE archived_at IS NOT NULL";
        assert_eq!(count(&state, archived).await, 2);
        bulk(&state, &["a"], BulkAction::Unarchive, None, None)
            .await
            .unwrap();
        assert_eq!(count(&state, archived).await, 1);
        let out = bulk(
            &state,
            &["a", "gone"],
            BulkAction::Tag,
            None,
            Some(" dream  job "),
        )
        .await
        .unwrap();
        assert_eq!(out.updated, ["a"]);
        assert_eq!(out.failed.len(), 1);
        let tagged = "SELECT COUNT(*) FROM job_tags WHERE tag = 'dream job'";
        assert_eq!(count(&state, tagged).await, 1);
    }

    #[tokio::test]
    async fn bad_values_change_nothing() {
        let state = state().await;
        for (ids, action, stage, tag) in [
            (vec!["a"], BulkAction::Stage, Some("hired"), None),
            (vec!["a"], BulkAction::Stage, None, None),
            (vec!["a"], BulkAction::Tag, None, Some("  ")),
            (vec![], BulkAction::Archive, None, None),
            (vec!["a"; 101], BulkAction::Archive, None, None),
        ] {
            assert!(bulk(&state, &ids, action, stage, tag).await.is_err());
        }
        assert_eq!(count(&state, "SELECT COUNT(*) FROM applications").await, 0);
    }
}
