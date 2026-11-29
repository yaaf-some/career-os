//! Saved job list views: a name and the filter state the web app encodes in the
//! URL. The server stores the filters as an opaque, size-limited JSON object.

use crate::users::UserState;
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{db::new_id, error::AppError, routes::job_edit::optional_line, state::AppState};

const MAX_VIEWS: i64 = 30;
const MAX_NAME_CHARS: usize = 60;
const MAX_QUERY_BYTES: usize = 4_000;

#[derive(Debug, Serialize, ToSchema)]
pub struct SavedView {
    pub id: String,
    pub name: String,
    #[schema(value_type = Object)]
    pub query: Value,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SavedViewsResponse {
    pub views: Vec<SavedView>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSavedViewRequest {
    pub name: String,
    #[schema(value_type = Object)]
    pub query: Value,
}

/// Only the fields that are sent change.
#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateSavedViewRequest {
    pub name: Option<String>,
    #[schema(value_type = Option<Object>)]
    pub query: Option<Value>,
}

fn view_name(raw: &str) -> Result<String, AppError> {
    optional_line("name", Some(raw), MAX_NAME_CHARS)?
        .ok_or_else(|| AppError::BadRequest("name cannot be empty".into()))
}

fn query_json(query: &Value) -> Result<String, AppError> {
    if !query.is_object() {
        return Err(AppError::BadRequest("query must be an object".into()));
    }
    let json = query.to_string();
    if json.len() > MAX_QUERY_BYTES {
        return Err(AppError::BadRequest("query is too large".into()));
    }
    Ok(json)
}

fn duplicate_name(name: &str) -> AppError {
    AppError::Conflict(format!("A saved view named \"{name}\" already exists"))
}

fn view_not_found() -> AppError {
    AppError::NotFound("saved view not found".into())
}

async fn all_views(state: &AppState) -> Result<Json<SavedViewsResponse>, AppError> {
    #[derive(FromRow)]
    struct Row {
        id: String,
        name: String,
        query_json: String,
    }
    let rows = sqlx::query_as::<_, Row>(
        "SELECT id, name, query_json FROM saved_views ORDER BY position, created_at, id",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(SavedViewsResponse {
        views: rows
            .into_iter()
            .map(|r| SavedView {
                id: r.id,
                name: r.name,
                query: serde_json::from_str(&r.query_json)
                    .unwrap_or_else(|_| Value::Object(Default::default())),
            })
            .collect(),
    }))
}

#[utoipa::path(
    get,
    path = "/api/saved-views",
    responses((status = 200, description = "Saved job list views", body = SavedViewsResponse)),
    tag = "jobs"
)]
pub async fn list_saved_views(
    UserState(state): UserState,
) -> Result<Json<SavedViewsResponse>, AppError> {
    all_views(&state).await
}

#[utoipa::path(
    post,
    path = "/api/saved-views",
    request_body = CreateSavedViewRequest,
    responses(
        (status = 200, description = "Saved; returns every view", body = SavedViewsResponse),
        (status = 400, description = "Invalid name or query, or too many views", body = crate::error::ErrorResponse),
        (status = 409, description = "The name is taken", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn create_saved_view(
    UserState(state): UserState,
    Json(req): Json<CreateSavedViewRequest>,
) -> Result<Json<SavedViewsResponse>, AppError> {
    let name = view_name(&req.name)?;
    let query = query_json(&req.query)?;
    // One statement, so the name check and the limit cannot be raced.
    let res = sqlx::query(
        "INSERT INTO saved_views (id, name, query_json, position) \
         SELECT ?1, ?2, ?3, COALESCE((SELECT MAX(position) FROM saved_views), 0) + 1 \
         WHERE NOT EXISTS (SELECT 1 FROM saved_views WHERE name = ?2 COLLATE NOCASE) \
           AND (SELECT COUNT(*) FROM saved_views) < ?4",
    )
    .bind(new_id())
    .bind(&name)
    .bind(&query)
    .bind(MAX_VIEWS)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        let taken: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM saved_views WHERE name = ?1 COLLATE NOCASE")
                .bind(&name)
                .fetch_one(&state.pool)
                .await?;
        return Err(if taken > 0 {
            duplicate_name(&name)
        } else {
            AppError::BadRequest(format!("you can keep at most {MAX_VIEWS} saved views"))
        });
    }
    all_views(&state).await
}

#[utoipa::path(
    patch,
    path = "/api/saved-views/{id}",
    params(("id" = String, Path, description = "Saved view id")),
    request_body = UpdateSavedViewRequest,
    responses(
        (status = 200, description = "Renamed or updated; returns every view", body = SavedViewsResponse),
        (status = 404, description = "View not found", body = crate::error::ErrorResponse),
        (status = 409, description = "The name is taken", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn update_saved_view(
    UserState(state): UserState,
    Path(id): Path<String>,
    Json(req): Json<UpdateSavedViewRequest>,
) -> Result<Json<SavedViewsResponse>, AppError> {
    let name = req.name.as_deref().map(view_name).transpose()?;
    let query = req.query.as_ref().map(query_json).transpose()?;
    let res = sqlx::query(
        "UPDATE saved_views SET name = COALESCE(?1, name), query_json = COALESCE(?2, query_json) \
         WHERE id = ?3 AND (?1 IS NULL OR NOT EXISTS \
             (SELECT 1 FROM saved_views WHERE name = ?1 COLLATE NOCASE AND id != ?3))",
    )
    .bind(&name)
    .bind(&query)
    .bind(&id)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM saved_views WHERE id = ?1")
            .bind(&id)
            .fetch_one(&state.pool)
            .await?;
        return Err(match name {
            Some(name) if exists > 0 => duplicate_name(&name),
            _ => view_not_found(),
        });
    }
    all_views(&state).await
}

#[utoipa::path(
    delete,
    path = "/api/saved-views/{id}",
    params(("id" = String, Path, description = "Saved view id")),
    responses(
        (status = 200, description = "Deleted; returns the remaining views", body = SavedViewsResponse),
        (status = 404, description = "View not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn delete_saved_view(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<SavedViewsResponse>, AppError> {
    let res = sqlx::query("DELETE FROM saved_views WHERE id = ?1")
        .bind(&id)
        .execute(&state.pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(view_not_found());
    }
    all_views(&state).await
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::{ai::MockAiProvider, config::AppConfig, db::init_pool};

    async fn state() -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider))
    }

    async fn create(
        state: &AppState,
        name: &str,
        query: Value,
    ) -> Result<Vec<SavedView>, AppError> {
        let req = CreateSavedViewRequest {
            name: name.into(),
            query,
        };
        create_saved_view(UserState(state.clone()), Json(req))
            .await
            .map(|j| j.0.views)
    }

    async fn rename(state: &AppState, id: &str, name: &str) -> Result<Vec<SavedView>, AppError> {
        let req = UpdateSavedViewRequest {
            name: Some(name.into()),
            query: None,
        };
        update_saved_view(UserState(state.clone()), Path(id.into()), Json(req))
            .await
            .map(|j| j.0.views)
    }

    #[tokio::test]
    async fn save_rename_and_delete() {
        let state = state().await;
        create(&state, "Remote", json!({"remote": "remote"}))
            .await
            .unwrap();
        let views = create(&state, "Top", json!({"min": 80})).await.unwrap();
        assert_eq!(
            views.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(),
            ["Remote", "Top"]
        );
        assert!(matches!(
            create(&state, "remote", json!({})).await,
            Err(AppError::Conflict(_))
        ));
        assert!(matches!(
            rename(&state, &views[1].id, "REMOTE").await,
            Err(AppError::Conflict(_))
        ));
        // Changing only the letter case of its own name is allowed.
        let renamed = rename(&state, &views[0].id, "REMOTE").await.unwrap();
        assert_eq!(renamed[0].name, "REMOTE");
        assert_eq!(renamed[0].query, json!({"remote": "remote"}));
        assert!(matches!(
            rename(&state, "missing", "New").await,
            Err(AppError::NotFound(_))
        ));
        let left = delete_saved_view(UserState(state.clone()), Path(views[0].id.clone()))
            .await
            .unwrap();
        assert_eq!(left.0.views.len(), 1);
        assert!(delete_saved_view(UserState(state), Path("missing".into()))
            .await
            .is_err());
    }

    #[tokio::test]
    async fn rejects_bad_input_and_limits_the_count() {
        let state = state().await;
        assert!(create(&state, "  ", json!({})).await.is_err());
        assert!(create(&state, &"n".repeat(61), json!({})).await.is_err());
        assert!(create(&state, "List", json!([1])).await.is_err());
        assert!(create(&state, "Big", json!({"q": "x".repeat(4_000)}))
            .await
            .is_err());
        for i in 0..MAX_VIEWS {
            create(&state, &format!("View {i}"), json!({}))
                .await
                .unwrap();
        }
        assert!(matches!(
            create(&state, "One more", json!({})).await,
            Err(AppError::BadRequest(_))
        ));
    }
}
