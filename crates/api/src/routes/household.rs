//! Household users (JOB-15 PR C). Admin only: the middleware refuses
//! `/api/household*` for anyone else, and each handler checks again.
//!
//! Adding someone here is the last of three admin steps. The first two happen
//! outside the app: invite them to the tailnet, and add their Google address as
//! a test user in Google Cloud.

use std::sync::Arc;

use axum::{extract::Path, Extension, Json};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    error::AppError,
    state::AppState,
    users::{Caller, Registry, User, STATUS_ACTIVE, STATUS_DISABLED, STATUS_INVITED},
};

#[derive(Debug, Serialize, ToSchema)]
pub struct HouseholdUsersResponse {
    pub users: Vec<User>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AddHouseholdUserRequest {
    /// Their Tailscale login, as the tailnet admin console shows it.
    pub tailscale_login: String,
    pub display_name: String,
    /// The Google address they'll connect, to add as a Google Cloud test user.
    #[serde(default)]
    pub google_email: Option<String>,
}

type RegistryExt = Option<Extension<Arc<Registry>>>;

/// The registry, for the admin only.
fn admin_registry(caller: &User, registry: RegistryExt) -> Result<Arc<Registry>, AppError> {
    if !caller.is_admin() {
        return Err(AppError::ForbiddenCode(
            "ADMIN_ONLY",
            "Only the admin can manage household users.".into(),
        ));
    }
    registry.map(|Extension(r)| r).ok_or_else(|| {
        AppError::ConflictCode(
            "NO_HOUSEHOLD",
            "Household users aren't available in this mode.".into(),
        )
    })
}

fn check_email(raw: Option<&str>) -> Result<(), AppError> {
    let Some(email) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    let ok = email.len() <= 254
        && !email.contains(char::is_whitespace)
        && email
            .split_once('@')
            .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.'));
    if ok {
        Ok(())
    } else {
        Err(AppError::BadRequest(
            "google_email must be an email address".into(),
        ))
    }
}

#[utoipa::path(
    get,
    path = "/api/household/users",
    responses(
        (status = 200, description = "Everyone in the household", body = HouseholdUsersResponse),
        (status = 403, description = "ADMIN_ONLY", body = crate::error::ErrorResponse)
    ),
    tag = "household"
)]
pub async fn list_users(
    Caller(caller): Caller,
    registry: RegistryExt,
) -> Result<Json<HouseholdUsersResponse>, AppError> {
    let registry = admin_registry(&caller, registry)?;
    Ok(Json(HouseholdUsersResponse {
        users: registry.list().await?,
    }))
}

#[utoipa::path(
    post,
    path = "/api/household/users",
    request_body = AddHouseholdUserRequest,
    responses(
        (status = 200, description = "Added as invited, with an empty database", body = User),
        (status = 400, description = "Bad login, name or email", body = crate::error::ErrorResponse),
        (status = 403, description = "ADMIN_ONLY", body = crate::error::ErrorResponse),
        (status = 409, description = "USER_EXISTS", body = crate::error::ErrorResponse)
    ),
    tag = "household"
)]
pub async fn add_user(
    Caller(caller): Caller,
    registry: RegistryExt,
    Json(req): Json<AddHouseholdUserRequest>,
) -> Result<Json<User>, AppError> {
    let registry = admin_registry(&caller, registry)?;
    check_email(req.google_email.as_deref())?;
    let user = registry
        .create_user(
            &req.tailscale_login,
            &req.display_name,
            req.google_email.as_deref(),
        )
        .await?;
    tracing::info!(user_id = %user.id, "admin added a household user");
    Ok(Json(user))
}

#[utoipa::path(
    post,
    path = "/api/household/users/{id}/disable",
    params(("id" = String, Path, description = "User id")),
    responses(
        (status = 200, description = "Disabled; their next request is refused", body = User),
        (status = 400, description = "The admin can't be disabled", body = crate::error::ErrorResponse),
        (status = 404, description = "No such user", body = crate::error::ErrorResponse)
    ),
    tag = "household"
)]
pub async fn disable_user(
    Caller(caller): Caller,
    registry: RegistryExt,
    Path(id): Path<String>,
) -> Result<Json<User>, AppError> {
    let registry = admin_registry(&caller, registry)?;
    if id == caller.id {
        return Err(AppError::BadRequest("You can't disable yourself.".into()));
    }
    Ok(Json(registry.set_status(&id, STATUS_DISABLED).await?))
}

#[utoipa::path(
    post,
    path = "/api/household/users/{id}/enable",
    params(("id" = String, Path, description = "User id")),
    responses(
        (status = 200, description = "Enabled again: active if they finished onboarding, otherwise invited", body = User),
        (status = 404, description = "No such user", body = crate::error::ErrorResponse)
    ),
    tag = "household"
)]
pub async fn enable_user(
    Caller(caller): Caller,
    registry: RegistryExt,
    Path(id): Path<String>,
) -> Result<Json<User>, AppError> {
    let registry = admin_registry(&caller, registry)?;
    let user = registry
        .get(&id)
        .await?
        .ok_or_else(|| AppError::NotFound("user not found".into()))?;
    if user.status != STATUS_DISABLED {
        return Ok(Json(user));
    }
    let status = if user.onboarded_at.is_some() {
        STATUS_ACTIVE
    } else {
        STATUS_INVITED
    };
    Ok(Json(registry.set_status(&id, status).await?))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{get, post};
    axum::Router::new()
        .route("/api/household/users", get(list_users).post(add_user))
        .route("/api/household/users/{id}/disable", post(disable_user))
        .route("/api/household/users/{id}/enable", post(enable_user))
}

#[derive(utoipa::OpenApi)]
#[openapi(
    paths(list_users, add_user, disable_user, enable_user),
    components(schemas(HouseholdUsersResponse, AddHouseholdUserRequest, User))
)]
pub struct Doc;
