//! Onboarding for invited household users (JOB-15 PR C).
//!
//! An invited user can reach only these routes, `/api/me`, Google connect and
//! the few existing routes the wizard reuses (see the login middleware). Each
//! step saves as it goes; `finish` makes the user active. The admin never
//! onboards, and these routes refuse them, so nothing here can touch the
//! admin's own profile folder.

use crate::middleware::confirm::Confirm;
use std::sync::Arc;

use axum::{Extension, Json};
use serde::Serialize;
use tokio::sync::Mutex;
use utoipa::ToSchema;

use crate::{
    error::AppError,
    integrations::google_auth::load_google_token_row,
    outside_writes,
    profile::{
        drive_docs::{self, EXPERIENCE_KEY, IDENTITY_KEY, PSYCH_KEY},
        load_profile,
    },
    routes::settings::{put_drive_folders, DriveFoldersRequest},
    state::AppState,
    users::{Caller, Registry, User, UserState, STATUS_ACTIVE, STATUS_INVITED},
};

/// The folder the app makes when the user doesn't paste one.
pub const FOLDER_NAME: &str = "Career OS";

/// Serializes folder creation, so a double tap can't make two folders.
static FOLDER_LOCK: Mutex<()> = Mutex::const_new(());

/// Blank profile Docs: headings only, so the user fills them in their own words.
const TEMPLATES: [(&str, &str); 3] = [
    (
        IDENTITY_KEY,
        "---\nstatus: draft\n---\n# Identity\n\n## Who I am\n\n## What I'm looking for\n\n## Strengths\n\n## Links\n",
    ),
    (
        EXPERIENCE_KEY,
        "---\nstatus: draft\n---\n# Experience\n\n## Current role\n\n## Earlier roles\n\n## Education\n\n## Results I'm proud of\n",
    ),
    (
        PSYCH_KEY,
        "---\nstatus: draft\n---\n# Voice and vibe\n\nNever used in resumes. Helps cover letters sound like you.\n\n## How I talk about my work\n\n## What energizes me\n\n## Work styles that suit me\n",
    ),
];

#[derive(Debug, Serialize, ToSchema)]
pub struct OnboardingStatus {
    pub display_name: String,
    /// `invited`, `active` or `disabled`.
    pub status: String,
    pub google_connected: bool,
    pub output_folder_id: Option<String>,
    pub projects_folder_id: Option<String>,
    /// Rule kinds saved in the app: `targeting`, `skills`.
    pub rules_saved: Vec<String>,
    /// Profile Docs linked so far.
    pub profile_docs: i64,
    pub sources: i64,
    /// Google Docs left today under the daily limit.
    pub docs_left_today: u32,
    /// Finishing needs Google connected; every other step can be skipped.
    pub can_finish: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ProfileTemplatesResponse {
    /// Profile keys ready to become Docs (written now or already there), not yet linked.
    pub keys: Vec<String>,
    /// The titles the Docs will get, in the same order.
    pub titles: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CreateFolderResponse {
    pub output_folder_id: String,
    pub folder_url: String,
}

/// Onboarding writes are for household users, never the admin.
fn require_member(caller: &User) -> Result<(), AppError> {
    if caller.is_admin() {
        return Err(AppError::BadRequest(
            "The admin is set up already and doesn't onboard.".into(),
        ));
    }
    Ok(())
}

async fn status_for(caller: &User, state: &AppState) -> Result<OnboardingStatus, AppError> {
    let google_connected = load_google_token_row(&state.pool).await?.is_some();
    let rules_saved: Vec<String> =
        sqlx::query_scalar("SELECT kind FROM profile_rules ORDER BY kind")
            .fetch_all(&state.pool)
            .await?;
    let profile_docs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM profile_docs")
        .fetch_one(&state.pool)
        .await?;
    let sources: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sources")
        .fetch_one(&state.pool)
        .await?;
    let kind = outside_writes::Kind::Doc;
    let docs_left_today = kind
        .limit(state)
        .saturating_sub(outside_writes::used_today(state, kind).await?);
    Ok(OnboardingStatus {
        display_name: caller.display_name.clone(),
        status: caller.status.clone(),
        google_connected,
        output_folder_id: state.config.google_drive_output_folder_id.clone(),
        projects_folder_id: state.config.google_drive_projects_folder_id.clone(),
        rules_saved,
        profile_docs,
        sources,
        docs_left_today,
        can_finish: google_connected,
    })
}

#[utoipa::path(
    get,
    path = "/api/onboarding",
    responses((status = 200, description = "Where the caller is in onboarding", body = OnboardingStatus)),
    tag = "onboarding"
)]
pub async fn get_status(
    Caller(caller): Caller,
    UserState(state): UserState,
) -> Result<Json<OnboardingStatus>, AppError> {
    Ok(Json(status_for(&caller, &state).await?))
}

#[utoipa::path(
    post,
    path = "/api/onboarding/folder",
    responses(
        (status = 200, description = "Made a \"Career OS\" folder and saved it as the output folder", body = CreateFolderResponse),
        (status = 409, description = "GOOGLE_NOT_CONNECTED, or FOLDER_ALREADY_SET", body = crate::error::ErrorResponse)
    ),
    tag = "onboarding"
)]
pub async fn create_folder(
    Caller(caller): Caller,
    UserState(state): UserState,
    registry: Option<Extension<Arc<Registry>>>,
    confirm: Confirm,
) -> Result<Json<CreateFolderResponse>, AppError> {
    require_member(&caller)?;
    // JOB-16: folders aren't counted, but they are still writes to Google.
    confirm.require()?;
    crate::outside_writes::ensure_google_writes(&state)?;
    let _guard = FOLDER_LOCK.lock().await;
    // The cached state may predate a folder saved by the other tap.
    let state = match &registry {
        Some(Extension(reg)) => reg.state_for(&caller).await?,
        None => state,
    };
    if state.config.google_drive_output_folder_id.is_some() {
        return Err(AppError::ConflictCode(
            "FOLDER_ALREADY_SET",
            "You already have an output folder. Change it in Settings if you need to.".into(),
        ));
    }
    let token = state.require_google_access_token().await?;
    let folder = state
        .drive
        .create_folder(
            &token,
            FOLDER_NAME,
            crate::integrations::drive::AppTags {
                doc_type: "folder",
                job_id: None,
            },
        )
        .await?;
    tracing::info!(user_id = %caller.id, "created the onboarding Drive folder");
    let _saved = put_drive_folders(
        UserState(state),
        Caller(caller),
        registry,
        Json(DriveFoldersRequest {
            output_folder: Some(folder.id.clone()),
            projects_folder: None,
        }),
    )
    .await?;
    Ok(Json(CreateFolderResponse {
        folder_url: format!("https://drive.google.com/drive/folders/{}", folder.id),
        output_folder_id: folder.id,
    }))
}

#[utoipa::path(
    post,
    path = "/api/onboarding/profile-templates",
    responses((status = 200, description = "Blank profile files are ready; create the Docs with POST /api/profile/docs/move", body = ProfileTemplatesResponse)),
    tag = "onboarding"
)]
pub async fn profile_templates(
    Caller(caller): Caller,
    UserState(state): UserState,
) -> Result<Json<ProfileTemplatesResponse>, AppError> {
    require_member(&caller)?;
    let dir = state.config.data_dir.join("profile");
    std::fs::create_dir_all(&dir).map_err(|e| AppError::Internal(e.into()))?;
    for (key, body) in TEMPLATES {
        let path = dir.join(format!("{key}.md"));
        // Never overwrite: the user may have started writing.
        if !path.exists() {
            std::fs::write(&path, body).map_err(|e| AppError::Internal(e.into()))?;
        }
    }
    let linked: Vec<String> = drive_docs::load_rows(&state.pool)
        .await?
        .into_iter()
        .map(|r| r.file_key)
        .collect();
    let files = load_profile(&state.config.data_dir);
    let (keys, titles) = drive_docs::prose_records(&files)
        .into_iter()
        .filter(|(key, rec)| {
            TEMPLATES.iter().any(|(k, _)| k == key)
                && !linked.contains(key)
                && !rec.body.trim().is_empty()
        })
        .map(|(key, rec)| {
            let title = drive_docs::doc_title(&key, rec);
            (key, title)
        })
        .unzip();
    Ok(Json(ProfileTemplatesResponse { keys, titles }))
}

#[utoipa::path(
    post,
    path = "/api/onboarding/finish",
    responses(
        (status = 200, description = "The caller is now active", body = OnboardingStatus),
        (status = 409, description = "GOOGLE_NOT_CONNECTED", body = crate::error::ErrorResponse)
    ),
    tag = "onboarding"
)]
pub async fn finish(
    Caller(caller): Caller,
    UserState(state): UserState,
    registry: Option<Extension<Arc<Registry>>>,
) -> Result<Json<OnboardingStatus>, AppError> {
    require_member(&caller)?;
    let Some(Extension(registry)) = registry else {
        return Err(AppError::ConflictCode(
            "NO_HOUSEHOLD",
            "Household users aren't available in this mode.".into(),
        ));
    };
    if load_google_token_row(&state.pool).await?.is_none() {
        return Err(AppError::ConflictCode(
            "GOOGLE_NOT_CONNECTED",
            "Connect Google before finishing.".into(),
        ));
    }
    let user = if caller.status == STATUS_INVITED {
        registry.set_status(&caller.id, STATUS_ACTIVE).await?
    } else {
        caller
    };
    tracing::info!(user_id = %user.id, "household user finished onboarding");
    Ok(Json(status_for(&user, &state).await?))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{get, post};
    axum::Router::new()
        .route("/api/onboarding", get(get_status))
        .route("/api/onboarding/folder", post(create_folder))
        .route("/api/onboarding/profile-templates", post(profile_templates))
        .route("/api/onboarding/finish", post(finish))
}

#[derive(utoipa::OpenApi)]
#[openapi(
    paths(get_status, create_folder, profile_templates, finish),
    components(schemas(OnboardingStatus, ProfileTemplatesResponse, CreateFolderResponse))
)]
pub struct Doc;

#[cfg(test)]
#[path = "onboarding_tests.rs"]
mod tests;
