//! Saved search queries. The web app opens them on search sites; the server
//! never fetches them.

use crate::users::UserState;
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    state::AppState,
};

const MAX_PRESETS: i64 = 50;
const MAX_LABEL_CHARS: usize = 80;
const MAX_QUERY_CHARS: usize = 500;

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
pub struct SearchPreset {
    pub id: String,
    pub label: String,
    pub query: String,
    pub position: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SearchPresetsResponse {
    pub presets: Vec<SearchPreset>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSearchPresetRequest {
    pub label: String,
    pub query: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateSearchPresetRequest {
    pub label: Option<String>,
    pub query: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeleteSearchPresetResponse {
    pub deleted: bool,
    pub id: String,
}

fn field(value: &str, name: &str, max: usize) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max || value.chars().any(char::is_control) {
        return Err(AppError::BadRequest(format!(
            "{name} must be one line of 1 to {max} characters"
        )));
    }
    Ok(value.to_string())
}

async fn load(state: &AppState, id: &str) -> Result<SearchPreset, AppError> {
    sqlx::query_as::<_, SearchPreset>(
        "SELECT id, label, query, position FROM search_presets WHERE id = ?1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("search {id} not found")))
}

#[utoipa::path(
    get,
    path = "/api/search-presets",
    responses((status = 200, description = "Saved searches", body = SearchPresetsResponse)),
    tag = "sources"
)]
pub async fn list_presets(
    UserState(state): UserState,
) -> Result<Json<SearchPresetsResponse>, AppError> {
    let presets = sqlx::query_as::<_, SearchPreset>(
        "SELECT id, label, query, position FROM search_presets ORDER BY position, created_at, rowid",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(SearchPresetsResponse { presets }))
}

#[utoipa::path(
    post,
    path = "/api/search-presets",
    request_body = CreateSearchPresetRequest,
    responses(
        (status = 200, description = "Search saved", body = SearchPreset),
        (status = 400, description = "Invalid, or too many saved", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn create_preset(
    UserState(state): UserState,
    Json(req): Json<CreateSearchPresetRequest>,
) -> Result<Json<SearchPreset>, AppError> {
    let label = field(&req.label, "the name", MAX_LABEL_CHARS)?;
    let query = field(&req.query, "the search", MAX_QUERY_CHARS)?;
    let id = new_id();
    // One statement, so the limit holds for simultaneous requests too.
    let res = sqlx::query(
        r#"
        INSERT INTO search_presets (id, label, query, position, created_at)
        SELECT ?1, ?2, ?3, COALESCE(MAX(position), 0) + 1, ?4 FROM search_presets
        HAVING COUNT(*) < ?5
        "#,
    )
    .bind(&id)
    .bind(label)
    .bind(query)
    .bind(now_iso())
    .bind(MAX_PRESETS)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::BadRequest(format!(
            "you can keep up to {MAX_PRESETS} searches"
        )));
    }
    Ok(Json(load(&state, &id).await?))
}

#[utoipa::path(
    patch,
    path = "/api/search-presets/{id}",
    params(("id" = String, Path, description = "Saved search UUID")),
    request_body = UpdateSearchPresetRequest,
    responses(
        (status = 200, description = "Search updated", body = SearchPreset),
        (status = 400, description = "Invalid field", body = crate::error::ErrorResponse),
        (status = 404, description = "Search not found", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn update_preset(
    UserState(state): UserState,
    Path(id): Path<String>,
    Json(req): Json<UpdateSearchPresetRequest>,
) -> Result<Json<SearchPreset>, AppError> {
    let label = req
        .label
        .map(|v| field(&v, "the name", MAX_LABEL_CHARS))
        .transpose()?;
    let query = req
        .query
        .map(|v| field(&v, "the search", MAX_QUERY_CHARS))
        .transpose()?;
    sqlx::query(
        "UPDATE search_presets SET label = COALESCE(?1, label), query = COALESCE(?2, query) WHERE id = ?3",
    )
    .bind(label)
    .bind(query)
    .bind(&id)
    .execute(&state.pool)
    .await?;
    Ok(Json(load(&state, &id).await?))
}

#[utoipa::path(
    delete,
    path = "/api/search-presets/{id}",
    params(("id" = String, Path, description = "Saved search UUID")),
    responses(
        (status = 200, description = "Search deleted", body = DeleteSearchPresetResponse),
        (status = 404, description = "Search not found", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn delete_preset(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<DeleteSearchPresetResponse>, AppError> {
    let res = sqlx::query("DELETE FROM search_presets WHERE id = ?1")
        .bind(&id)
        .execute(&state.pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("search {id} not found")));
    }
    Ok(Json(DeleteSearchPresetResponse { deleted: true, id }))
}
