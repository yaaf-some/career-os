use axum::Json;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    error::AppError,
    profile::{load_effective_profile, store, ProfileFileStatus, ProfileTargetingSummary},
    state::{AppState, UserState},
};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDocSummary {
    pub slug: String,
    pub title: String,
    pub path: String,
    pub status: String,
    pub wip: bool,
    pub digested: bool,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileStatusResponse {
    pub loaded: bool,
    pub data_dir: String,
    #[serde(rename = "docs_writable")]
    pub docs_writable: bool,
    #[serde(
        rename = "docs_writable_reason",
        skip_serializing_if = "Option::is_none"
    )]
    pub docs_writable_reason: Option<String>,
    pub files: Vec<ProfileFileStatus>,
    pub targeting: Option<ProfileTargetingSummary>,
    pub project_docs: Vec<ProjectDocSummary>,
    pub warnings: Vec<String>,
}

#[utoipa::path(
    get,
    path = "/api/profile/status",
    responses(
        (status = 200, description = "Candidate profile status, disk writeability, and local project docs", body = ProfileStatusResponse)
    ),
    tag = "profile"
)]
pub async fn get_profile_status(
    UserState(state): UserState,
) -> Result<Json<ProfileStatusResponse>, AppError> {
    let profile = load_effective_profile(&state.pool, &state.config.data_dir).await;
    let targeting = profile.targeting_summary();
    let writable = store::probe_writable(&state.config.data_dir);

    let project_docs = profile
        .projects
        .iter()
        .map(|proj| {
            let slug = proj
                .slug
                .clone()
                .or_else(|| proj.frontmatter.slug.clone())
                .unwrap_or_else(|| proj.name.clone());
            ProjectDocSummary {
                slug,
                title: proj.name.clone(),
                path: proj.path.clone(),
                status: proj
                    .frontmatter
                    .status
                    .clone()
                    .unwrap_or_else(|| "unspecified".to_string()),
                wip: proj.frontmatter.wip == Some(true),
                digested: proj.digest_md.is_some() || proj.triage_digest.is_some(),
                updated_at: proj.frontmatter.updated_at.clone(),
            }
        })
        .collect();

    Ok(Json(ProfileStatusResponse {
        loaded: profile.loaded,
        data_dir: profile.data_dir,
        docs_writable: writable.writable,
        docs_writable_reason: writable.reason,
        files: profile.files,
        targeting,
        project_docs,
        warnings: profile.warnings,
    }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route(
        "/api/profile/status",
        axum::routing::get(get_profile_status),
    )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_profile_status))]
pub struct Doc;
