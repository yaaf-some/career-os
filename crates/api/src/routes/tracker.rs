use crate::state::UserState;
use axum::{
    extract::{Path, Query},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::{IntoParams, ToSchema};

use crate::{
    config::FitMode,
    db::{new_id, now_iso},
    error::AppError,
    routes::jobs::rank_column,
    state::AppState,
};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListApplicationsQuery {
    pub stage: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct ApplicationWithJob {
    pub id: String,
    pub job_id: String,
    pub stage: String,
    pub applied_at: Option<String>,
    pub next_followup_at: Option<String>,
    pub followup_count: i64,
    pub notes: Option<String>,
    pub gmail_thread_id: Option<String>,
    pub linear_issue_id: Option<String>,
    pub updated_at: String,
    pub company: String,
    pub title: String,
    pub url: String,
    pub location: Option<String>,
    pub tier1_score: Option<f64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListApplicationsResponse {
    pub applications: Vec<ApplicationWithJob>,
    pub total: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateApplicationRequest {
    pub stage: Option<String>,
    pub applied_at: Option<String>,
    pub next_followup_at: Option<String>,
    pub followup_count: Option<i64>,
    pub notes: Option<String>,
    pub gmail_thread_id: Option<String>,
    pub linear_issue_id: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StageCount {
    pub key: String,
    pub count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TrackerStatsResponse {
    pub by_triage_status: Vec<StageCount>,
    pub by_application_stage: Vec<StageCount>,
    pub mail_needs_reply: i64,
    pub pending_followups: i64,
}

pub(crate) const VALID_STAGES: &[&str] = &[
    "shortlisted",
    "applied",
    "recruiter",
    "interviewing",
    "offer",
    "closed",
];

#[utoipa::path(
    get,
    path = "/api/applications",
    params(ListApplicationsQuery),
    responses(
        (status = 200, description = "List tracked applications", body = ListApplicationsResponse)
    ),
    tag = "tracker"
)]
pub async fn list_applications(
    UserState(state): UserState,
    Query(query): Query<ListApplicationsQuery>,
) -> Result<Json<ListApplicationsResponse>, AppError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0).max(0);

    let total = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM applications a INNER JOIN jobs j ON j.id = a.job_id \
         WHERE (?1 IS NULL OR a.stage = ?1) AND j.archived_at IS NULL",
    )
    .bind(&query.stage)
    .fetch_one(&state.pool)
    .await?;

    let applications = sqlx::query_as::<_, ApplicationWithJob>(
        r#"
        SELECT a.id, a.job_id, a.stage, a.applied_at, a.next_followup_at,
               a.followup_count, a.notes, a.gmail_thread_id, a.linear_issue_id,
               a.updated_at, j.company, j.title, j.url, j.location, j.tier1_score
        FROM applications a
        INNER JOIN jobs j ON j.id = a.job_id
        WHERE (?1 IS NULL OR a.stage = ?1) AND j.archived_at IS NULL
        ORDER BY a.updated_at DESC
        LIMIT ?2 OFFSET ?3
        "#,
    )
    .bind(&query.stage)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(ListApplicationsResponse {
        applications,
        total,
    }))
}

#[utoipa::path(
    patch,
    path = "/api/applications/{id}",
    params(
        ("id" = String, Path, description = "Application UUID")
    ),
    request_body = UpdateApplicationRequest,
    responses(
        (status = 200, description = "Application updated", body = ApplicationWithJob),
        (status = 400, description = "Invalid stage", body = crate::error::ErrorResponse),
        (status = 404, description = "Application not found", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn update_application(
    UserState(state): UserState,
    Path(id): Path<String>,
    Json(req): Json<UpdateApplicationRequest>,
) -> Result<Json<ApplicationWithJob>, AppError> {
    if let Some(stage) = &req.stage {
        if !VALID_STAGES.contains(&stage.as_str()) {
            return Err(AppError::BadRequest(format!("invalid stage: {stage}")));
        }
    }

    let now = now_iso();
    let previous: Option<String> =
        sqlx::query_scalar("SELECT stage FROM applications WHERE id = ?1")
            .bind(&id)
            .fetch_optional(&state.pool)
            .await?;
    let res = sqlx::query(
        r#"
        UPDATE applications
        SET stage = COALESCE(?1, stage),
            applied_at = COALESCE(?2, applied_at),
            next_followup_at = COALESCE(?3, next_followup_at),
            followup_count = COALESCE(?4, followup_count),
            notes = COALESCE(?5, notes),
            gmail_thread_id = COALESCE(?6, gmail_thread_id),
            linear_issue_id = COALESCE(?7, linear_issue_id),
            updated_at = ?8
        WHERE id = ?9
        "#,
    )
    .bind(&req.stage)
    .bind(&req.applied_at)
    .bind(&req.next_followup_at)
    .bind(req.followup_count)
    .bind(&req.notes)
    .bind(&req.gmail_thread_id)
    .bind(&req.linear_issue_id)
    .bind(&now)
    .bind(&id)
    .execute(&state.pool)
    .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("application {id} not found")));
    }

    let updated = sqlx::query_as::<_, ApplicationWithJob>(
        r#"
        SELECT a.id, a.job_id, a.stage, a.applied_at, a.next_followup_at,
               a.followup_count, a.notes, a.gmail_thread_id, a.linear_issue_id,
               a.updated_at, j.company, j.title, j.url, j.location, j.tier1_score
        FROM applications a
        INNER JOIN jobs j ON j.id = a.job_id
        WHERE a.id = ?1
        "#,
    )
    .bind(&id)
    .fetch_one(&state.pool)
    .await?;

    if previous.as_deref() != Some(updated.stage.as_str()) {
        state
            .record_job_event(
                &updated.job_id,
                "stage",
                previous.as_deref(),
                &updated.stage,
            )
            .await?;
    }

    Ok(Json(updated))
}

#[utoipa::path(
    get,
    path = "/api/tracker/stats",
    responses(
        (status = 200, description = "Pipeline and tracker funnel counts", body = TrackerStatsResponse)
    ),
    tag = "tracker"
)]
pub async fn tracker_stats(
    UserState(state): UserState,
) -> Result<Json<TrackerStatsResponse>, AppError> {
    #[derive(FromRow)]
    struct GroupRow {
        key: String,
        count: i64,
    }

    let triage_rows = sqlx::query_as::<_, GroupRow>(
        "SELECT triage_status AS key, COUNT(*) AS count FROM jobs \
         WHERE archived_at IS NULL GROUP BY triage_status",
    )
    .fetch_all(&state.pool)
    .await?;

    let stage_rows = sqlx::query_as::<_, GroupRow>(
        "SELECT a.stage AS key, COUNT(*) AS count FROM applications a \
         INNER JOIN jobs j ON j.id = a.job_id WHERE j.archived_at IS NULL GROUP BY a.stage",
    )
    .fetch_all(&state.pool)
    .await?;

    // A thread with no application still counts; one for an archived job does not.
    let mail_needs_reply = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM mail_threads t WHERE t.needs_reply = 1 AND NOT EXISTS \
         (SELECT 1 FROM applications a INNER JOIN jobs j ON j.id = a.job_id \
          WHERE a.id = t.application_id AND j.archived_at IS NOT NULL)",
    )
    .fetch_one(&state.pool)
    .await?;

    let now = now_iso();
    let pending_followups = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM applications a INNER JOIN jobs j ON j.id = a.job_id \
         WHERE a.next_followup_at IS NOT NULL AND a.next_followup_at <= ?1 \
           AND a.stage != 'closed' AND j.archived_at IS NULL",
    )
    .bind(now)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(TrackerStatsResponse {
        by_triage_status: triage_rows
            .into_iter()
            .map(|r| StageCount {
                key: r.key,
                count: r.count,
            })
            .collect(),
        by_application_stage: stage_rows
            .into_iter()
            .map(|r| StageCount {
                key: r.key,
                count: r.count,
            })
            .collect(),
        mail_needs_reply,
        pending_followups,
    }))
}

// ---- JOB-6: web Tracker view (`GET` / `PATCH /api/tracker`) ----

/// One tracker row: an application with its job and latest linked thread.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackerEntry {
    pub application_id: String,
    pub job_id: String,
    pub company: String,
    pub title: String,
    /// DB stage (`shortlisted|applied|recruiter|interviewing|offer|closed`).
    pub stage: String,
    pub match_score: Option<f64>,
    pub thread_subject: Option<String>,
    pub thread_count: i64,
    pub threads_need_reply: bool,
    pub last_activity_at: String,
    pub next_follow_up_at: Option<String>,
    pub notes: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TrackerResponse {
    pub entries: Vec<TrackerEntry>,
}

/// `nextFollowUpAt`: absent = unchanged, `null` = clear, string = set.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTrackerRequest {
    pub job_id: String,
    pub stage: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<String>)]
    pub next_follow_up_at: Option<Option<String>>,
    pub notes: Option<String>,
}

fn double_option<'de, D>(de: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(de).map(Some)
}

pub async fn list_tracker_entries(
    pool: &sqlx::SqlitePool,
    mode: FitMode,
) -> Result<Vec<TrackerEntry>, AppError> {
    let rank = rank_column(mode);
    Ok(
        sqlx::query_as::<_, TrackerEntry>(sqlx::AssertSqlSafe(format!(
            r#"
        SELECT a.id AS application_id, j.id AS job_id, j.company, j.title, a.stage,
               j.{rank} AS match_score,
               (SELECT t.subject FROM mail_threads t WHERE t.application_id = a.id
                ORDER BY t.last_message_at DESC LIMIT 1) AS thread_subject,
               (SELECT COUNT(*) FROM mail_threads t WHERE t.application_id = a.id) AS thread_count,
               EXISTS (SELECT 1 FROM mail_threads t
                       WHERE t.application_id = a.id AND t.needs_reply = 1) AS threads_need_reply,
               MAX(a.updated_at, COALESCE((SELECT MAX(t.last_message_at) FROM mail_threads t
                                           WHERE t.application_id = a.id), '')) AS last_activity_at,
               a.next_followup_at AS next_follow_up_at,
               COALESCE(a.notes, '') AS notes
        FROM applications a JOIN jobs j ON j.id = a.job_id
        WHERE j.archived_at IS NULL
        ORDER BY last_activity_at DESC
        "#
        )))
        .fetch_all(pool)
        .await?,
    )
}

#[utoipa::path(
    get,
    path = "/api/tracker",
    responses((status = 200, description = "Applications with job and mail activity", body = TrackerResponse)),
    tag = "tracker"
)]
pub async fn get_tracker(UserState(state): UserState) -> Result<Json<TrackerResponse>, AppError> {
    Ok(Json(TrackerResponse {
        entries: list_tracker_entries(&state.pool, state.config.fit.mode).await?,
    }))
}

#[utoipa::path(
    patch,
    path = "/api/tracker",
    request_body = UpdateTrackerRequest,
    responses(
        (status = 200, description = "Updated (creates the application if missing); full tracker list", body = TrackerResponse),
        (status = 400, description = "Invalid stage", body = crate::error::ErrorResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn patch_tracker(
    UserState(state): UserState,
    Json(req): Json<UpdateTrackerRequest>,
) -> Result<Json<TrackerResponse>, AppError> {
    if let Some(stage) = &req.stage {
        if !VALID_STAGES.contains(&stage.as_str()) {
            return Err(AppError::BadRequest(format!("invalid stage: {stage}")));
        }
    }
    let job: Option<String> = sqlx::query_scalar("SELECT id FROM jobs WHERE id = ?1")
        .bind(&req.job_id)
        .fetch_optional(&state.pool)
        .await?;
    if job.is_none() {
        return Err(AppError::NotFound(format!("job {} not found", req.job_id)));
    }

    let now = now_iso();
    let mut tx = state.pool.begin().await?;
    let previous: Option<String> =
        sqlx::query_scalar("SELECT stage FROM applications WHERE job_id = ?1")
            .bind(&req.job_id)
            .fetch_optional(&mut *tx)
            .await?;
    sqlx::query(
        r#"
        INSERT INTO applications (id, job_id, stage, updated_at)
        VALUES (?1, ?2, 'shortlisted', ?3)
        ON CONFLICT(job_id) DO NOTHING
        "#,
    )
    .bind(crate::db::new_id())
    .bind(&req.job_id)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    let (set_follow_up, follow_up) = match &req.next_follow_up_at {
        None => (0_i64, None),
        Some(v) => (1_i64, v.clone()),
    };
    sqlx::query(
        r#"
        UPDATE applications
        SET stage = COALESCE(?1, stage),
            applied_at = CASE WHEN ?1 = 'applied' AND applied_at IS NULL THEN ?5 ELSE applied_at END,
            next_followup_at = CASE WHEN ?2 = 1 THEN ?3 ELSE next_followup_at END,
            notes = COALESCE(?4, notes),
            updated_at = ?5
        WHERE job_id = ?6
        "#,
    )
    .bind(&req.stage)
    .bind(set_follow_up)
    .bind(follow_up)
    .bind(&req.notes)
    .bind(&now)
    .bind(&req.job_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    // A patch with no stage can still add the job to the pipeline.
    let added = previous.is_none().then_some("shortlisted");
    if let Some(stage) = req.stage.as_deref().or(added) {
        if previous.as_deref() != Some(stage) {
            state
                .record_job_event(&req.job_id, "stage", previous.as_deref(), stage)
                .await?;
        }
    }

    if let Some(ref maybe_due) = req.next_follow_up_at {
        let app_id: String = sqlx::query_scalar("SELECT id FROM applications WHERE job_id = ?1")
            .bind(&req.job_id)
            .fetch_one(&state.pool)
            .await?;
        if let Some(todo_id) = crate::sync::caldav::upsert_open_todo_for_followup(
            &state.pool,
            &app_id,
            maybe_due.as_deref(),
            None,
            None,
        )
        .await?
        {
            crate::sync::caldav::push_or_delete_todo_best_effort(&state, &todo_id).await;
        }
    }

    Ok(Json(TrackerResponse {
        entries: list_tracker_entries(&state.pool, state.config.fit.mode).await?,
    }))
}

pub(crate) async fn ensure_job(state: &AppState, job_id: &str) -> Result<(), AppError> {
    let exists: Option<String> = sqlx::query_scalar("SELECT id FROM jobs WHERE id = ?1")
        .bind(job_id)
        .fetch_optional(&state.pool)
        .await?;
    if exists.is_none() {
        return Err(AppError::NotFound(format!("job {job_id} not found")));
    }
    Ok(())
}

/// The application for a job, created at `shortlisted` if missing.
pub(crate) async fn ensure_application(state: &AppState, job_id: &str) -> Result<String, AppError> {
    ensure_job(state, job_id).await?;
    let inserted = sqlx::query(
        "INSERT INTO applications (id, job_id, stage, updated_at) VALUES (?1, ?2, 'shortlisted', ?3)
         ON CONFLICT(job_id) DO NOTHING",
    )
    .bind(new_id())
    .bind(job_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    if inserted.rows_affected() > 0 {
        state
            .record_job_event(job_id, "stage", None, "shortlisted")
            .await?;
    }
    Ok(
        sqlx::query_scalar("SELECT id FROM applications WHERE job_id = ?1")
            .bind(job_id)
            .fetch_one(&state.pool)
            .await?,
    )
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/applications", axum::routing::get(list_applications))
        .route(
            "/api/applications/{id}",
            axum::routing::patch(update_application),
        )
        .route("/api/tracker/stats", axum::routing::get(tracker_stats))
        .route(
            "/api/tracker",
            axum::routing::get(get_tracker).patch(patch_tracker),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_applications,
    update_application,
    tracker_stats,
    get_tracker,
    patch_tracker
))]
pub struct Doc;

#[cfg(test)]
mod tracker_tests {
    use std::sync::Arc;

    use super::*;
    use crate::{ai::MockAiProvider, config::AppConfig, db::init_pool};

    async fn state() -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query("INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('job-1','k1','https://jobs.example.com/1','Example Co','Engineer','manual')")
            .execute(&pool)
            .await
            .unwrap();
        AppState::for_test(
            pool,
            AppConfig {
                scheduler_enabled: false,
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        )
    }

    fn patch(stage: &str) -> Json<UpdateTrackerRequest> {
        Json(UpdateTrackerRequest {
            job_id: "job-1".into(),
            stage: Some(stage.into()),
            next_follow_up_at: None,
            notes: None,
        })
    }

    #[tokio::test]
    async fn archived_jobs_leave_the_tracker_and_its_stats() {
        let st = state().await;
        let _ = patch_tracker(UserState(st.clone()), patch("applied"))
            .await
            .unwrap();
        for sql in [
            "UPDATE applications SET next_followup_at = '2020-01-01T00:00:00Z'",
            "INSERT INTO mail_threads (id, thread_id, application_id, needs_reply) \
             SELECT 't1', 'g1', id, 1 FROM applications",
            "INSERT INTO mail_threads (id, thread_id, application_id, needs_reply) \
             VALUES ('t2', 'g2', NULL, 1)",
        ] {
            sqlx::query(sql).execute(&st.pool).await.unwrap();
        }
        let before = tracker_stats(UserState(st.clone())).await.unwrap().0;
        assert_eq!((before.mail_needs_reply, before.pending_followups), (2, 1));

        sqlx::query("UPDATE jobs SET archived_at = '2026-11-01T00:00:00Z'")
            .execute(&st.pool)
            .await
            .unwrap();
        assert!(list_tracker_entries(&st.pool, FitMode::Shadow)
            .await
            .unwrap()
            .is_empty());
        let query = ListApplicationsQuery {
            stage: None,
            limit: None,
            offset: None,
        };
        let listed = list_applications(UserState(st.clone()), Query(query))
            .await
            .unwrap()
            .0;
        assert_eq!((listed.total, listed.applications.len()), (0, 0));
        let after = tracker_stats(UserState(st.clone())).await.unwrap().0;
        assert!(after.by_triage_status.is_empty());
        assert!(after.by_application_stage.is_empty());
        assert_eq!((after.mail_needs_reply, after.pending_followups), (1, 0));
    }

    #[tokio::test]
    async fn patch_tracker_followup_queues_and_deletes_caldav_todo() {
        let st = state().await;
        let _ = patch_tracker(
            UserState(st.clone()),
            Json(UpdateTrackerRequest {
                job_id: "job-1".into(),
                stage: None,
                next_follow_up_at: Some(Some("2026-12-10T17:00:00Z".into())),
                notes: None,
            }),
        )
        .await
        .unwrap();

        let (due_at, sync_state): (Option<String>, String) =
            sqlx::query_as("SELECT due_at, sync_state FROM caldav_todos")
                .fetch_one(&st.pool)
                .await
                .unwrap();
        assert_eq!(due_at.as_deref(), Some("2026-12-10T17:00:00Z"));
        assert_eq!(sync_state, "pending_push");

        // Clearing an unpushed todo removes it; clearing a pushed one queues pending_delete.
        sqlx::query(
            "UPDATE caldav_todos SET caldav_href = '/u/followups/t1.ics', sync_state = 'synced'",
        )
        .execute(&st.pool)
        .await
        .unwrap();
        let _ = patch_tracker(
            UserState(st.clone()),
            Json(UpdateTrackerRequest {
                job_id: "job-1".into(),
                stage: None,
                next_follow_up_at: Some(None),
                notes: None,
            }),
        )
        .await
        .unwrap();
        let state_after: String = sqlx::query_scalar("SELECT sync_state FROM caldav_todos")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(state_after, "pending_delete");
    }
}
