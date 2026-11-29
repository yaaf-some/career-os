use crate::users::{
    Caller, Registry, UserState, DRIVE_OUTPUT_FOLDER_KEY, DRIVE_PROJECTS_FOLDER_KEY,
};
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{
    ai::{AiRouting, AI_ROUTING_KEY},
    db::now_iso,
    error::AppError,
    state::AppState,
};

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
        (status = 400, description = "Value invalid for a validated key (e.g. ai_routing)", body = crate::error::ErrorResponse)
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

/// Commute origin read by `routes::commute` (a JSON string).
pub const HOME_LOCATION_AREA_KEY: &str = "home_location_area";
/// Commute travel mode read by `routes::commute` (`"drive"` or `"transit"`).
pub const TRAVEL_MODE_KEY: &str = "travel_mode";
const HOME_LOCATION_AREA_MAX_CHARS: usize = 120;

/// Keys with a known shape are validated so a bad write can't break their readers.
fn validate_setting(key: &str, value: &serde_json::Value) -> Result<(), AppError> {
    match key {
        AI_ROUTING_KEY => {
            serde_json::from_value::<AiRouting>(value.clone()).map_err(|e| {
                AppError::BadRequest(format!(
                    "ai_routing must be {{mode: auto|prefer_claude|prefer_agy}}: {e}"
                ))
            })?;
        }
        HOME_LOCATION_AREA_KEY => {
            let area = value.as_str().map(str::trim).unwrap_or_default();
            if area.is_empty() || area.chars().count() > HOME_LOCATION_AREA_MAX_CHARS {
                return Err(AppError::BadRequest(format!(
                    "home_location_area must be a non-empty string of at most {HOME_LOCATION_AREA_MAX_CHARS} characters"
                )));
            }
        }
        TRAVEL_MODE_KEY => {
            let mode = value.as_str().map(|m| m.trim().to_ascii_lowercase());
            if !matches!(mode.as_deref(), Some("drive" | "transit")) {
                return Err(AppError::BadRequest(
                    "travel_mode must be \"drive\" or \"transit\"".to_string(),
                ));
            }
        }
        DRIVE_OUTPUT_FOLDER_KEY | DRIVE_PROJECTS_FOLDER_KEY => {
            return Err(AppError::BadRequest(
                "Drive folders are set with PUT /api/settings/drive-folders".into(),
            ));
        }
        _ => {}
    }
    Ok(())
}

// ---- Drive folders (JOB-15 PR B) ----

#[derive(Debug, Serialize, ToSchema)]
pub struct DriveFoldersResponse {
    /// Where generated Docs go. Null means Docs are refused until one is set.
    pub output_folder_id: Option<String>,
    /// The output folder's name in Drive, for confirm dialogs (EVO-2). Null
    /// when Google isn't connected or the lookup failed.
    pub output_folder_name: Option<String>,
    /// Read-only folder of your own project reports.
    pub projects_folder_id: Option<String>,
    /// `settings`, `env` (admin only) or `none`.
    pub output_source: String,
    pub projects_source: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct DriveFoldersRequest {
    /// A Drive folder link or id; empty clears it. Omitted keeps it.
    pub output_folder: Option<String>,
    pub projects_folder: Option<String>,
}

/// A folder id from a Drive link (`.../folders/<id>`, `?id=<id>`) or a bare id.
pub fn parse_folder_id(raw: &str) -> Result<Option<String>, AppError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let id = if let Some((_, rest)) = raw.split_once("/folders/") {
        rest.split(['/', '?', '#']).next().unwrap_or("")
    } else if let Some((_, rest)) = raw.split_once("id=") {
        rest.split(['&', '#']).next().unwrap_or("")
    } else {
        raw
    };
    let valid = (10..=100).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !valid {
        return Err(AppError::BadRequest(
            "That doesn't look like a Google Drive folder link or id.".into(),
        ));
    }
    Ok(Some(id.to_string()))
}

async fn saved_folder(state: &AppState, key: &str) -> Result<Option<String>, AppError> {
    let raw: Option<String> = sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?1")
        .bind(key)
        .fetch_optional(&state.pool)
        .await?;
    Ok(raw.and_then(|v| serde_json::from_str::<String>(&v).ok()))
}

/// Settings key caching `{id, name}` of the output folder, so dialogs can name
/// it without a Drive call each time.
const DRIVE_OUTPUT_FOLDER_NAME_KEY: &str = "drive_output_folder_name";

#[derive(Serialize, Deserialize)]
struct CachedFolderName {
    id: String,
    name: String,
}

/// The output folder's name: cached when the id matches, otherwise looked up
/// in Drive and cached. Any failure just leaves the name out.
pub(crate) async fn output_folder_name(state: &AppState, folder_id: &str) -> Option<String> {
    let cached: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?1")
            .bind(DRIVE_OUTPUT_FOLDER_NAME_KEY)
            .fetch_optional(&state.pool)
            .await
            .ok()
            .flatten();
    if let Some(hit) = cached
        .and_then(|v| serde_json::from_str::<CachedFolderName>(&v).ok())
        .filter(|c| c.id == folder_id)
    {
        return Some(hit.name);
    }
    let token = state.google_access_token().await.ok().flatten()?;
    let name = match state.drive.file_name(&token, folder_id).await {
        Ok(name) => name?,
        Err(err) => {
            tracing::warn!(error = %err, "could not look up the output folder name");
            return None;
        }
    };
    let value = serde_json::to_string(&CachedFolderName {
        id: folder_id.to_string(),
        name: name.clone(),
    })
    .unwrap_or_default();
    let saved = sqlx::query(
        "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(DRIVE_OUTPUT_FOLDER_NAME_KEY)
    .bind(value)
    .bind(now_iso())
    .execute(&state.pool)
    .await;
    if let Err(err) = saved {
        tracing::warn!(error = %err, "could not cache the output folder name");
    }
    Some(name)
}

async fn folders_response(state: &AppState) -> Result<DriveFoldersResponse, AppError> {
    let source = |saved: &Option<String>, effective: &Option<String>| {
        match (saved.is_some(), effective.is_some()) {
            (true, _) => "settings",
            (false, true) => "env",
            (false, false) => "none",
        }
        .to_string()
    };
    let saved_out = saved_folder(state, DRIVE_OUTPUT_FOLDER_KEY).await?;
    let saved_proj = saved_folder(state, DRIVE_PROJECTS_FOLDER_KEY).await?;
    let out = state.config.google_drive_output_folder_id.clone();
    let proj = state.config.google_drive_projects_folder_id.clone();
    let output_folder_name = match &out {
        Some(id) => output_folder_name(state, id).await,
        None => None,
    };
    Ok(DriveFoldersResponse {
        output_folder_name,
        output_source: source(&saved_out, &out),
        projects_source: source(&saved_proj, &proj),
        output_folder_id: out,
        projects_folder_id: proj,
    })
}

#[utoipa::path(
    get,
    path = "/api/settings/drive-folders",
    responses(
        (status = 200, description = "Your Drive folders", body = DriveFoldersResponse)
    ),
    tag = "settings"
)]
pub async fn get_drive_folders(
    UserState(state): UserState,
) -> Result<Json<DriveFoldersResponse>, AppError> {
    Ok(Json(folders_response(&state).await?))
}

#[utoipa::path(
    put,
    path = "/api/settings/drive-folders",
    request_body = DriveFoldersRequest,
    responses(
        (status = 200, description = "Saved", body = DriveFoldersResponse),
        (status = 400, description = "Not a folder link, or the two folders are the same", body = crate::error::ErrorResponse)
    ),
    tag = "settings"
)]
pub async fn put_drive_folders(
    UserState(state): UserState,
    Caller(caller): Caller,
    registry: Option<axum::Extension<std::sync::Arc<Registry>>>,
    Json(req): Json<DriveFoldersRequest>,
) -> Result<Json<DriveFoldersResponse>, AppError> {
    let current_out = state.config.google_drive_output_folder_id.clone();
    let current_proj = state.config.google_drive_projects_folder_id.clone();
    let out = match &req.output_folder {
        Some(raw) => parse_folder_id(raw)?,
        None => current_out,
    };
    let proj = match &req.projects_folder {
        Some(raw) => parse_folder_id(raw)?,
        None => current_proj,
    };
    if out.is_some() && out == proj {
        return Err(AppError::BadRequest(
            "The output folder must be different from the projects folder: generated Docs would be read back as your own reports.".into(),
        ));
    }
    for (key, raw, value) in [
        (DRIVE_OUTPUT_FOLDER_KEY, &req.output_folder, &out),
        (DRIVE_PROJECTS_FOLDER_KEY, &req.projects_folder, &proj),
    ] {
        if raw.is_none() {
            continue;
        }
        match value {
            Some(id) => {
                sqlx::query(
                    "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                )
                .bind(key)
                .bind(serde_json::to_string(id).unwrap_or_default())
                .bind(now_iso())
                .execute(&state.pool)
                .await?;
            }
            None => {
                sqlx::query("DELETE FROM settings WHERE key = ?1")
                    .bind(key)
                    .execute(&state.pool)
                    .await?;
            }
        }
    }
    let fresh = match registry {
        Some(axum::Extension(registry)) => {
            registry.invalidate(&caller.id).await;
            registry.state_for(&caller).await?
        }
        None => {
            let mut config = (*state.config).clone();
            config.google_drive_output_folder_id = out;
            config.google_drive_projects_folder_id = proj;
            AppState {
                config: std::sync::Arc::new(config),
                ..state
            }
        }
    };
    Ok(Json(folders_response(&fresh).await?))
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
        .route(
            "/api/settings/drive-folders",
            axum::routing::get(get_drive_folders).put(put_drive_folders),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_settings,
    upsert_setting,
    list_sync_runs,
    get_drive_folders,
    put_drive_folders
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ai_routing_validation() {
        for ok in [
            json!({"mode": "auto"}),
            json!({"mode": "prefer_claude"}),
            json!({"mode": "prefer_agy"}),
        ] {
            assert!(validate_setting(AI_ROUTING_KEY, &ok).is_ok(), "{ok}");
        }
        for bad in [
            json!({"mode": "codex"}),
            json!({"mode": "auto", "x": 1}),
            json!({"hydrogenPrimary": "agy", "neonPrimary": "claude", "autoFailover": false}),
            json!("claude"),
        ] {
            assert!(
                matches!(
                    validate_setting(AI_ROUTING_KEY, &bad),
                    Err(AppError::BadRequest(_))
                ),
                "{bad}"
            );
        }
        // Other keys are free-form.
        assert!(validate_setting("anything", &json!({"a": 1})).is_ok());
        assert!(validate_setting("anything", &json!([1, 2])).is_ok());
    }

    #[test]
    fn commute_pref_validation() {
        for ok in [json!("drive"), json!("transit"), json!("Transit")] {
            assert!(validate_setting(TRAVEL_MODE_KEY, &ok).is_ok(), "{ok}");
        }
        for bad in [json!("bike"), json!(""), json!(1), json!({"mode": "drive"})] {
            assert!(
                matches!(
                    validate_setting(TRAVEL_MODE_KEY, &bad),
                    Err(AppError::BadRequest(_))
                ),
                "{bad}"
            );
        }
        assert!(validate_setting(HOME_LOCATION_AREA_KEY, &json!("West Los Angeles, CA")).is_ok());
        for bad in [json!(""), json!("   "), json!(42), json!("x".repeat(121))] {
            assert!(
                matches!(
                    validate_setting(HOME_LOCATION_AREA_KEY, &bad),
                    Err(AppError::BadRequest(_))
                ),
                "{bad}"
            );
        }
    }
}
