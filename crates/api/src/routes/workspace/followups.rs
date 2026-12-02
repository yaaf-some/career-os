//! Marking a follow-up done. Snoozing is `PATCH /api/tracker` with a new date.
//! Both update the linked Radicale CalDAV `VTODO` (Apple Reminders).

use crate::state::UserState;
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::{AppError, ErrorResponse},
    state::AppState,
    sync::caldav::{complete_open_todo_for_followup, push_or_delete_todo_best_effort},
};

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CompleteFollowUpRequest {
    /// The follow-up date being completed, exactly as the API returned it.
    pub due_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CompleteFollowUpResponse {
    pub job_id: String,
    pub followup_count: i64,
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/follow-up/done",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = CompleteFollowUpRequest,
    responses(
        (status = 200, description = "Follow-up cleared, counted and recorded", body = CompleteFollowUpResponse),
        (status = 409, description = "FOLLOWUP_CHANGED: already done or moved", body = ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn complete_follow_up(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    Json(req): Json<CompleteFollowUpRequest>,
) -> Result<Json<CompleteFollowUpResponse>, AppError> {
    let now = now_iso();
    let mut tx = state.pool.begin().await?;
    // Matching the date makes a double tap or a stale screen count nothing.
    let updated: Option<(String, i64)> = sqlx::query_as(
        "UPDATE applications \
         SET next_followup_at = NULL, followup_count = followup_count + 1, updated_at = ?1 \
         WHERE job_id = ?2 AND next_followup_at = ?3 \
           AND job_id IN (SELECT id FROM jobs WHERE archived_at IS NULL) \
         RETURNING id, followup_count",
    )
    .bind(&now)
    .bind(&job_id)
    .bind(&req.due_at)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((app_id, followup_count)) = updated else {
        return Err(AppError::ConflictCode(
            "FOLLOWUP_CHANGED",
            "This follow-up was already done or moved".into(),
        ));
    };
    sqlx::query(
        "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) \
         VALUES (?1, ?2, 'followup', ?3, 'done', ?4)",
    )
    .bind(new_id())
    .bind(&job_id)
    .bind(&req.due_at)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let todo_ids = complete_open_todo_for_followup(&state.pool, &app_id, &now).await?;
    for todo_id in todo_ids {
        push_or_delete_todo_best_effort(&state, &todo_id).await;
    }

    Ok(Json(CompleteFollowUpResponse {
        job_id,
        followup_count,
    }))
}

pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new().route(
        "/api/jobs/{id}/follow-up/done",
        axum::routing::post(complete_follow_up),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::workspace::tests::{seeded_pool, test_state};

    async fn done(state: &AppState, due_at: &str) -> Result<i64, AppError> {
        complete_follow_up(
            UserState(state.clone()),
            Path("job-1".into()),
            Json(CompleteFollowUpRequest {
                due_at: due_at.into(),
            }),
        )
        .await
        .map(|r| r.0.followup_count)
    }

    #[tokio::test]
    async fn done_counts_once_and_records_an_event() {
        let state = test_state(seeded_pool().await);
        assert!(done(&state, "2026-01-01T00:00:00Z").await.is_err());
        assert_eq!(done(&state, "2026-11-27T09:00:00Z").await.unwrap(), 1);
        assert!(matches!(
            done(&state, "2026-11-27T09:00:00Z").await,
            Err(AppError::ConflictCode("FOLLOWUP_CHANGED", _))
        ));
        let events: Vec<(String, String, String)> =
            sqlx::query_as("SELECT kind, from_value, to_value FROM job_events")
                .fetch_all(&state.pool)
                .await
                .unwrap();
        assert_eq!(
            events,
            [(
                "followup".into(),
                "2026-11-27T09:00:00Z".into(),
                "done".into()
            )]
        );
    }

    #[tokio::test]
    async fn done_marks_open_caldav_todo_completed() {
        let state = test_state(seeded_pool().await);
        sqlx::query(
            "INSERT INTO caldav_todos (id, caldav_uid, application_id, title, due_at, status, sync_state)
             VALUES ('td-1','career-os-todo-1','app-1','Example Co: Follow up','2026-11-27T09:00:00Z','needs_action','synced')",
        )
        .execute(&state.pool)
        .await
        .unwrap();

        assert_eq!(done(&state, "2026-11-27T09:00:00Z").await.unwrap(), 1);
        let (status, sync_state, completed_at): (String, String, Option<String>) = sqlx::query_as(
            "SELECT status, sync_state, completed_at FROM caldav_todos WHERE id = 'td-1'",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!(status, "completed");
        assert_eq!(sync_state, "pending_push");
        assert!(completed_at.is_some());
    }

    #[tokio::test]
    async fn done_ignores_archived_jobs() {
        let state = test_state(seeded_pool().await);
        sqlx::query("UPDATE jobs SET archived_at = '2026-11-27T00:00:00Z'")
            .execute(&state.pool)
            .await
            .unwrap();
        assert!(done(&state, "2026-11-27T09:00:00Z").await.is_err());
    }
}
