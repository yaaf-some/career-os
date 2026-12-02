//! Radicale CalDAV status and manual sync endpoints (EVO-26).

use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    error::{AppError, ErrorResponse},
    state::{AppState, UserState},
    sync::caldav::{sync_caldav, CaldavSyncRunRecord},
};

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CaldavStatusResponse {
    pub configured: bool,
    pub events_collection: String,
    pub todos_collection: String,
    pub public_url: Option<String>,
    pub sync_interval_minutes: u64,
    pub pending_push_count: i64,
    pub problems: Vec<String>,
    pub last_run: Option<CaldavSyncRunRecord>,
}

#[utoipa::path(
    get,
    path = "/api/caldav/status",
    responses(
        (status = 200, description = "Radicale CalDAV connection state and latest sync run", body = CaldavStatusResponse)
    ),
    tag = "caldav"
)]
pub async fn get_caldav_status(
    UserState(state): UserState,
) -> Result<Json<CaldavStatusResponse>, AppError> {
    let dirty_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM calendar_events WHERE source = 'caldav' AND sync_state <> 'synced'",
    )
    .fetch_one(&state.pool)
    .await?;
    let dirty_todos: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM caldav_todos WHERE sync_state <> 'synced'")
            .fetch_one(&state.pool)
            .await?;

    let last_run = sqlx::query_as::<_, CaldavSyncRunRecord>(
        "SELECT id, status, events_pushed, events_pulled, events_pruned, \
                todos_pushed, todos_pulled, todos_completed, error_message, \
                started_at, finished_at \
         FROM caldav_sync_runs \
         ORDER BY started_at DESC, rowid DESC \
         LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?;

    let live = state.integrations();
    let cfg = &live.caldav_cfg;
    Ok(Json(CaldavStatusResponse {
        configured: state.caldav().is_configured(),
        events_collection: cfg.events_collection.clone(),
        todos_collection: cfg.todos_collection.clone(),
        public_url: cfg.public_url.clone(),
        sync_interval_minutes: cfg.sync_interval_minutes,
        pending_push_count: dirty_events + dirty_todos,
        problems: cfg.problems.clone(),
        last_run,
    }))
}

#[utoipa::path(
    post,
    path = "/api/sync/caldav",
    responses(
        (status = 200, description = "Ran bidirectional Radicale CalDAV sync", body = CaldavSyncRunRecord),
        (status = 409, description = "CALDAV_NOT_CONFIGURED or SYNC_IN_PROGRESS", body = ErrorResponse)
    ),
    tag = "caldav"
)]
pub async fn sync_caldav_now(
    UserState(state): UserState,
) -> Result<Json<CaldavSyncRunRecord>, AppError> {
    Ok(Json(sync_caldav(&state).await?))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/caldav/status", axum::routing::get(get_caldav_status))
        .route("/api/sync/caldav", axum::routing::post(sync_caldav_now))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_caldav_status, sync_caldav_now))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::{AppConfig, CaldavConfig},
        db::init_pool,
    };

    #[tokio::test]
    async fn status_never_exposes_password_and_counts_pending_items() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let cfg = AppConfig {
            caldav: CaldavConfig {
                url: Some("http://radicale:5232".into()),
                username: Some("demo_user".into()),
                password: Some("super-secret-password".into()),
                public_url: Some("https://your-mac-mini.your-tailnet.ts.net:5232/demo_user".into()),
                ..CaldavConfig::default()
            },
            ..AppConfig::default()
        };
        let state = AppState::for_test(pool, cfg, Arc::new(MockAiProvider));
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, caldav_uid, kind, title, starts_at, ends_at, source, sync_state)
             VALUES ('e1','caldav:u1','u1','interview','Acme','2026-12-10T10:00:00Z','2026-12-10T10:30:00Z','caldav','pending_push')",
        )
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO caldav_todos (id, caldav_uid, title, sync_state)
             VALUES ('t1','u2','Follow up','pending_push')",
        )
        .execute(&state.pool)
        .await
        .unwrap();

        let status = get_caldav_status(UserState(state)).await.unwrap().0;
        let json = serde_json::to_string(&status).unwrap();
        assert!(!json.contains("super-secret-password"));
        assert!(status.configured);
        assert_eq!(status.pending_push_count, 2);
        assert_eq!(status.events_collection, "interviews");
        assert_eq!(status.todos_collection, "followups");
    }
}
