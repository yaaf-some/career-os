//! Profile documents kept in Google Drive (unit 7).
//!
//! Only `POST /api/profile/docs/move` creates Docs, and only for the keys the
//! user confirmed. Requests name profile files by key, never by Drive id.

use crate::integrations::drive::AppTags;
use crate::middleware::confirm::Confirm;
use crate::outside_writes;
use crate::state::UserState;
use std::collections::HashSet;

use axum::Json;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    config::AppConfig,
    db::now_iso,
    error::AppError,
    integrations::drive::{google_doc_edit_url, profile_markdown_to_doc_html},
    profile::{
        drive_docs::{self, ProfileDocRow, HELD_BACK_PREFIX, PSYCH_KEY, WRITE_LOCK},
        load_effective_profile, load_profile, strip_tbd_sections, ProfileFileRecord,
    },
    state::AppState,
};

/// More than any real profile; bounds one request's Drive calls.
const MAX_MOVE_KEYS: usize = 100;

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDocItem {
    pub key: String,
    pub name: String,
    pub path: String,
    /// `file` or `google_doc`.
    pub source: String,
    /// `verified`, `draft`, `tbd` or `unspecified`.
    pub status: String,
    pub never_in_resumes: bool,
    /// The text the app uses: TBD parts removed, empty when the status is TBD.
    pub content: String,
    pub held_back_lines: usize,
    pub file_exists: bool,
    /// The file's own status, which applies again after unlinking.
    pub file_status: Option<String>,
    pub drive_url: Option<String>,
    pub synced_at: Option<String>,
    pub last_error: Option<String>,
    pub can_accept_new_version: bool,
    /// The title of the Doc that moving this file would create.
    pub move_title: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProfileRulesView {
    /// `targeting` or `skills`.
    pub kind: String,
    /// `file` or `app`.
    pub source: String,
    #[schema(value_type = Object)]
    pub data: serde_json::Value,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DocDestination {
    pub label: String,
    pub folder_url: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDocsResponse {
    pub documents: Vec<ProfileDocItem>,
    pub rules: Vec<ProfileRulesView>,
    pub destination: DocDestination,
    pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct MoveProfileDocsRequest {
    pub keys: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MoveOutcome {
    Created,
    AlreadyLinked,
    Skipped,
    Failed,
    /// The Doc exists in Drive but the app could not save the link.
    CreatedNotLinked,
    NotAttempted,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    pub key: String,
    pub outcome: MoveOutcome,
    pub message: Option<String>,
    pub drive_url: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MoveProfileDocsResponse {
    pub results: Vec<MoveResult>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncProfileDocsRequest {
    /// One document; all linked documents when absent.
    #[serde(default)]
    pub key: Option<String>,
    /// Use a version that was held back for looking wrong. Needs `key`.
    #[serde(default)]
    pub accept_new_version: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SyncProfileDocsResponse {
    pub updated: i64,
    pub unchanged: i64,
    pub failed: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ProfileDocStatusRequest {
    pub key: String,
    /// `verified`, `draft` or `tbd`.
    pub status: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UnlinkProfileDocRequest {
    pub key: String,
}

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|s| !s.is_empty())
}

/// Where new Docs go. The projects folder is read-only, so it is never used.
fn output_folder(config: &AppConfig) -> Option<&str> {
    non_empty(config.google.drive_output_folder_id.as_deref())
        .filter(|out| Some(*out) != non_empty(config.google.drive_projects_folder_id.as_deref()))
}

async fn destination(state: &AppState) -> DocDestination {
    match output_folder(&state.config) {
        Some(id) => DocDestination {
            // EVO-2: name the folder when Drive tells us its name.
            label: match crate::routes::settings::output_folder_name(state, id).await {
                Some(name) => format!("your output folder \u{201c}{name}\u{201d} in Google Drive"),
                None => "your Career OS output folder in Google Drive".to_string(),
            },
            folder_url: Some(format!("https://drive.google.com/drive/folders/{id}")),
        },
        None => DocDestination {
            label: "no output folder yet (choose one in Settings)".to_string(),
            folder_url: None,
        },
    }
}

fn item(
    key: String,
    effective: &ProfileFileRecord,
    file: Option<&ProfileFileRecord>,
    row: Option<&ProfileDocRow>,
) -> ProfileDocItem {
    let status = match row {
        Some(row) => row.status.clone(),
        None => effective
            .frontmatter
            .status
            .clone()
            .unwrap_or_else(|| "unspecified".to_string()),
    };
    let excluded = effective.frontmatter.status.as_deref() == Some("tbd");
    let content = if excluded {
        String::new()
    } else {
        strip_tbd_sections(&effective.body)
    };
    let last_error = row.and_then(|r| r.last_error.clone());
    ProfileDocItem {
        never_in_resumes: key == PSYCH_KEY,
        name: effective.name.clone(),
        path: effective.path.clone(),
        source: if row.is_some() { "google_doc" } else { "file" }.to_string(),
        status,
        content,
        held_back_lines: drive_docs::held_back_lines(&effective.body),
        file_exists: file.is_some(),
        file_status: file.map(|f| {
            f.frontmatter
                .status
                .clone()
                .unwrap_or_else(|| "unspecified".to_string())
        }),
        drive_url: row.map(|r| r.drive_url.clone()),
        synced_at: row.map(|r| r.synced_at.clone()),
        can_accept_new_version: last_error
            .as_deref()
            .is_some_and(|e| e.starts_with(HELD_BACK_PREFIX)),
        last_error,
        move_title: file
            .filter(|f| row.is_none() && !f.body.trim().is_empty())
            .map(|f| drive_docs::doc_title(&key, f)),
        key,
    }
}

async fn build_response(state: &AppState) -> Result<ProfileDocsResponse, AppError> {
    let rows = drive_docs::load_rows(&state.pool).await?;
    let files = load_profile(&state.config.data_dir);
    let file_records = drive_docs::prose_records(&files);
    let effective = load_effective_profile(&state.pool, &state.config.data_dir).await;

    let documents = drive_docs::prose_records(&effective)
        .into_iter()
        .map(|(key, record)| {
            let file = file_records.iter().find(|(k, _)| *k == key).map(|f| f.1);
            let row = rows.iter().find(|r| r.file_key == key);
            item(key, record, file, row)
        })
        .collect();

    let app_rules: Vec<String> = sqlx::query_scalar("SELECT kind FROM profile_rules")
        .fetch_all(&state.pool)
        .await?;
    let to_json = |value: Result<serde_json::Value, serde_json::Error>| {
        value.map_err(|e| AppError::Internal(e.into()))
    };
    let mut rules = Vec::new();
    for (kind, data) in [
        (
            "targeting",
            effective.targeting.as_ref().map(serde_json::to_value),
        ),
        (
            "skills",
            effective.skills.as_ref().map(serde_json::to_value),
        ),
    ] {
        if let Some(data) = data {
            let in_app = app_rules.iter().any(|k| k == kind);
            rules.push(ProfileRulesView {
                kind: kind.to_string(),
                source: if in_app { "app" } else { "file" }.to_string(),
                data: to_json(data)?,
            });
        }
    }

    Ok(ProfileDocsResponse {
        documents,
        rules,
        destination: destination(state).await,
        warnings: effective.warnings,
    })
}

#[utoipa::path(
    get,
    path = "/api/profile/docs",
    responses((status = 200, description = "Profile prose, where it comes from and the text in use", body = ProfileDocsResponse)),
    tag = "profile"
)]
pub async fn list_profile_docs(
    UserState(state): UserState,
) -> Result<Json<ProfileDocsResponse>, AppError> {
    Ok(Json(build_response(&state).await?))
}

fn result(key: &str, outcome: MoveOutcome, message: Option<&str>) -> MoveResult {
    MoveResult {
        key: key.to_string(),
        outcome,
        message: message.map(str::to_string),
        drive_url: None,
    }
}

/// Creates one Doc per key and links it. Stops at the first failure, so what is
/// linked and what is still a file stays easy to tell apart.
async fn move_docs(
    state: AppState,
    token: String,
    keys: Vec<String>,
) -> Result<Vec<MoveResult>, AppError> {
    let _guard = WRITE_LOCK.lock().await;
    let rows = drive_docs::load_rows(&state.pool).await?;
    let files = load_profile(&state.config.data_dir);
    let records = drive_docs::prose_records(&files);
    let folder = outside_writes::require_output_folder(&state)?;

    let mut results = Vec::with_capacity(keys.len());
    let mut stopped = false;
    for key in &keys {
        if let Some(row) = rows.iter().find(|r| r.file_key == *key) {
            results.push(MoveResult {
                drive_url: Some(row.drive_url.clone()),
                ..result(key, MoveOutcome::AlreadyLinked, None)
            });
            continue;
        }
        if stopped {
            results.push(result(key, MoveOutcome::NotAttempted, None));
            continue;
        }
        let Some((_, record)) = records.iter().find(|(k, _)| k == key) else {
            results.push(result(
                key,
                MoveOutcome::Skipped,
                Some("The file can no longer be read."),
            ));
            continue;
        };
        if record.body.trim().is_empty() {
            results.push(result(
                key,
                MoveOutcome::Skipped,
                Some("The file is empty."),
            ));
            continue;
        }

        let title = drive_docs::doc_title(key, record);
        let html = profile_markdown_to_doc_html(&title, &record.body);
        // JOB-15: each Doc counts against the daily limit; at the limit the
        // rest are not attempted.
        let writes = match outside_writes::reserve(
            &state,
            outside_writes::Kind::Doc,
            1,
            None,
            &format!("Profile: {title}"),
        )
        .await
        {
            Ok(writes) => writes,
            Err(err) => {
                results.push(result(key, MoveOutcome::Failed, Some(&err.to_string())));
                stopped = true;
                continue;
            }
        };
        let created = state
            .drive
            .create_google_doc_from_html(
                &token,
                &title,
                &folder,
                AppTags {
                    doc_type: "profile",
                    job_id: None,
                },
                &html,
            )
            .await;
        match &created {
            Ok(file) => {
                writes
                    .done(0, &title, Some(&file.id), Some(&google_doc_edit_url(file)))
                    .await
            }
            Err(err) => {
                let cause: String = err.to_string().chars().take(300).collect();
                writes.failed(0, &cause).await
            }
        }
        let created = match created {
            Ok(created) => created,
            Err(err) => {
                tracing::warn!(key = %key, error = %err, "creating a profile doc failed");
                let reason: String = err.to_string().chars().take(300).collect();
                results.push(result(
                    key,
                    MoveOutcome::Failed,
                    Some(&format!(
                        "{reason}. If the connection dropped, check Drive for a Doc titled \"{title}\" before trying again."
                    )),
                ));
                stopped = true;
                continue;
            }
        };
        let url = google_doc_edit_url(&created);
        let now = now_iso();
        let saved = sqlx::query(
            "INSERT INTO profile_docs
                 (file_key, drive_file_id, drive_url, title, status, markdown, synced_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .bind(key)
        .bind(&created.id)
        .bind(&url)
        .bind(&title)
        .bind(drive_docs::normalize_status(
            record.frontmatter.status.as_deref(),
        ))
        .bind(&record.body)
        .bind(&now)
        .execute(&state.pool)
        .await;
        let (outcome, message) = match saved {
            Ok(_) => (MoveOutcome::Created, None),
            Err(err) => {
                tracing::error!(key = %key, error = %err, "created a profile doc but could not link it");
                stopped = true;
                (
                    MoveOutcome::CreatedNotLinked,
                    Some("The Google Doc was created, but Career OS could not save the link. The app still uses the file. Delete that Doc before trying again, or you will have two."),
                )
            }
        };
        results.push(MoveResult {
            drive_url: Some(url),
            ..result(key, outcome, message)
        });
    }
    Ok(results)
}

#[utoipa::path(
    post,
    path = "/api/profile/docs/move",
    request_body = MoveProfileDocsRequest,
    responses(
        (status = 200, description = "What happened to each file", body = MoveProfileDocsResponse),
        (status = 400, description = "Unknown or missing keys", body = crate::error::ErrorResponse),
        (status = 409, description = "GOOGLE_NOT_CONNECTED", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn move_profile_docs(
    UserState(state): UserState,
    confirm: Confirm,
    Json(request): Json<MoveProfileDocsRequest>,
) -> Result<Json<MoveProfileDocsResponse>, AppError> {
    // JOB-16. No idempotency key: a repeat finds each file already linked
    // (under the write lock) and creates nothing.
    confirm.require()?;
    outside_writes::ensure_google_writes(&state)?;
    let mut seen = HashSet::new();
    let keys: Vec<String> = request
        .keys
        .into_iter()
        .filter(|k| seen.insert(k.clone()))
        .collect();
    if keys.is_empty() || keys.len() > MAX_MOVE_KEYS {
        return Err(AppError::BadRequest(
            "choose which profile files to move".into(),
        ));
    }
    let rows = drive_docs::load_rows(&state.pool).await?;
    let files = load_profile(&state.config.data_dir);
    let records = drive_docs::prose_records(&files);
    if keys.iter().any(|key| {
        !records.iter().any(|(k, _)| k == key) && !rows.iter().any(|r| r.file_key == *key)
    }) {
        return Err(AppError::BadRequest("unknown profile file".into()));
    }
    let token = state.require_google_access_token().await?;
    outside_writes::require_output_folder(&state)?;
    // Spawned so that a phone dropping the request can't stop the work between
    // creating a Doc and saving its link.
    let results = tokio::spawn(move_docs(state, token, keys))
        .await
        .map_err(|e| AppError::Internal(e.into()))??;
    Ok(Json(MoveProfileDocsResponse { results }))
}

async fn require_linked(state: &AppState, key: &str) -> Result<(), AppError> {
    let found: Option<i64> = sqlx::query_scalar("SELECT 1 FROM profile_docs WHERE file_key = ?1")
        .bind(key)
        .fetch_optional(&state.pool)
        .await?;
    found
        .map(|_| ())
        .ok_or_else(|| AppError::NotFound("that profile file has no linked Google Doc".into()))
}

#[utoipa::path(
    post,
    path = "/api/profile/docs/sync",
    request_body = SyncProfileDocsRequest,
    responses(
        (status = 200, description = "Linked Docs pulled; failures keep the last good copy", body = SyncProfileDocsResponse),
        (status = 404, description = "Not linked", body = crate::error::ErrorResponse),
        (status = 409, description = "GOOGLE_NOT_CONNECTED", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn sync_profile_docs(
    UserState(state): UserState,
    Json(request): Json<SyncProfileDocsRequest>,
) -> Result<Json<SyncProfileDocsResponse>, AppError> {
    match request.key.as_deref() {
        Some(key) => require_linked(&state, key).await?,
        None if request.accept_new_version => {
            return Err(AppError::BadRequest("choose one document to accept".into()))
        }
        None => {}
    }
    let token = state.require_google_access_token().await?;
    let outcome = drive_docs::sync_linked(
        &state,
        &token,
        request.key.as_deref(),
        request.accept_new_version,
    )
    .await?;
    Ok(Json(SyncProfileDocsResponse {
        updated: outcome.updated,
        unchanged: outcome.unchanged,
        failed: outcome.failed,
    }))
}

#[utoipa::path(
    put,
    path = "/api/profile/docs/status",
    request_body = ProfileDocStatusRequest,
    responses(
        (status = 200, description = "Status changed", body = ProfileDocsResponse),
        (status = 400, description = "Unknown status", body = crate::error::ErrorResponse),
        (status = 404, description = "Not linked", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn set_profile_doc_status(
    UserState(state): UserState,
    Json(request): Json<ProfileDocStatusRequest>,
) -> Result<Json<ProfileDocsResponse>, AppError> {
    if !["verified", "draft", "tbd"].contains(&request.status.as_str()) {
        return Err(AppError::BadRequest(
            "status must be verified, draft or tbd".into(),
        ));
    }
    require_linked(&state, &request.key).await?;
    sqlx::query("UPDATE profile_docs SET status = ?1 WHERE file_key = ?2")
        .bind(&request.status)
        .bind(&request.key)
        .execute(&state.pool)
        .await?;
    Ok(Json(build_response(&state).await?))
}

#[utoipa::path(
    post,
    path = "/api/profile/docs/unlink",
    request_body = UnlinkProfileDocRequest,
    responses(
        (status = 200, description = "Back to the file; the Drive Doc is left alone", body = ProfileDocsResponse),
        (status = 404, description = "Not linked", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn unlink_profile_doc(
    UserState(state): UserState,
    Json(request): Json<UnlinkProfileDocRequest>,
) -> Result<Json<ProfileDocsResponse>, AppError> {
    {
        let _guard = WRITE_LOCK.lock().await;
        require_linked(&state, &request.key).await?;
        sqlx::query("DELETE FROM profile_docs WHERE file_key = ?1")
            .bind(&request.key)
            .execute(&state.pool)
            .await?;
    }
    Ok(Json(build_response(&state).await?))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{get, post, put};
    axum::Router::new()
        .route("/api/profile/docs", get(list_profile_docs))
        .route("/api/profile/docs/move", post(move_profile_docs))
        .route("/api/profile/docs/sync", post(sync_profile_docs))
        .route("/api/profile/docs/status", put(set_profile_doc_status))
        .route("/api/profile/docs/unlink", post(unlink_profile_doc))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_profile_docs,
    move_profile_docs,
    sync_profile_docs,
    set_profile_doc_status,
    unlink_profile_doc
))]
pub struct Doc;

#[cfg(test)]
#[path = "profile_docs/tests.rs"]
mod tests;
