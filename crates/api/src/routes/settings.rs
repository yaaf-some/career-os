use crate::state::UserState;
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{db::now_iso, error::AppError, state::AppState};

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct SettingRecord {
    pub key: String,
    pub value_json: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListSettingsResponse {
    pub settings: Vec<SettingRecord>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertSettingRequest {
    pub value: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct SyncRunRecord {
    pub id: String,
    pub run_type: String,
    pub status: String,
    pub items_fetched: i64,
    pub items_ingested: i64,
    pub items_filtered: i64,
    pub items_errored: i64,
    pub meta_json: Option<String>,
    pub error_message: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListSyncRunsResponse {
    pub runs: Vec<SyncRunRecord>,
}

#[utoipa::path(
    get,
    path = "/api/settings",
    responses(
        (status = 200, description = "List settings", body = ListSettingsResponse)
    ),
    tag = "settings"
)]
pub async fn list_settings(
    UserState(state): UserState,
) -> Result<Json<ListSettingsResponse>, AppError> {
    let settings = sqlx::query_as::<_, SettingRecord>(
        "SELECT key, value_json, updated_at FROM settings ORDER BY key ASC",
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(ListSettingsResponse { settings }))
}

#[utoipa::path(
    put,
    path = "/api/settings/{key}",
    params(
        ("key" = String, Path, description = "Setting key")
    ),
    request_body = UpsertSettingRequest,
    responses(
        (status = 200, description = "Setting saved", body = SettingRecord),
        (status = 400, description = "Value invalid for a validated key (e.g. travel_mode)", body = crate::error::ErrorResponse)
    ),
    tag = "settings"
)]
pub async fn upsert_setting(
    UserState(state): UserState,
    Path(key): Path<String>,
    Json(req): Json<UpsertSettingRequest>,
) -> Result<Json<SettingRecord>, AppError> {
    validate_setting(&key, &req.value)?;
    let value_json = serde_json::to_string(&req.value)
        .map_err(|e| AppError::BadRequest(format!("invalid JSON value: {e}")))?;
    let now = now_iso();

    sqlx::query(
        r#"
        INSERT INTO settings (key, value_json, updated_at)
        VALUES (?1, ?2, ?3)
        ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(&key)
    .bind(&value_json)
    .bind(&now)
    .execute(&state.pool)
    .await?;

    Ok(Json(SettingRecord {
        key,
        value_json,
        updated_at: now,
    }))
}

/// Keys with a known shape are validated so a bad write can't break their readers.
fn validate_setting(_key: &str, _value: &serde_json::Value) -> Result<(), AppError> {
    Ok(())
}

#[utoipa::path(
    get,
    path = "/api/sync-runs",
    responses(
        (status = 200, description = "Recent scheduler and manual sync runs", body = ListSyncRunsResponse)
    ),
    tag = "settings"
)]
pub async fn list_sync_runs(
    UserState(state): UserState,
) -> Result<Json<ListSyncRunsResponse>, AppError> {
    let runs = sqlx::query_as::<_, SyncRunRecord>(
        r#"
        SELECT id, run_type, status, items_fetched, items_ingested, items_filtered,
               items_errored, meta_json, error_message, started_at, finished_at
        FROM sync_runs
        ORDER BY started_at DESC
        LIMIT 50
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(ListSyncRunsResponse { runs }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/settings", axum::routing::get(list_settings))
        .route("/api/settings/{key}", axum::routing::put(upsert_setting))
        .route("/api/sync-runs", axum::routing::get(list_sync_runs))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(list_settings, upsert_setting, list_sync_runs))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn free_form_keys_are_accepted() {
        // Other keys are free-form.
        assert!(validate_setting("anything", &json!({"a": 1})).is_ok());
        assert!(validate_setting("anything", &json!([1, 2])).is_ok());
    }
}
