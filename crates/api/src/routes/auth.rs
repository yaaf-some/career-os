use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    error::AppError,
    state::{AppState, UserState},
};

#[derive(Debug, Serialize, ToSchema)]
pub struct MeResponse {
    pub login: String,
    pub display_name: String,
    /// `admin` or `user`.
    pub role: String,
    /// `invited`, `active` or `disabled`.
    pub status: String,
}

#[utoipa::path(
    get,
    path = "/api/me",
    responses(
        (status = 200, description = "The signed-in owner", body = MeResponse)
    ),
    tag = "auth"
)]
pub async fn me(UserState(state): UserState) -> Result<Json<MeResponse>, AppError> {
    let login = state
        .config
        .allowed_auth_user
        .clone()
        .unwrap_or_else(|| "local-dev".to_string());
    Ok(Json(MeResponse {
        login,
        display_name: "Owner".to_string(),
        role: "admin".to_string(),
        status: "active".to_string(),
    }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route("/api/me", axum::routing::get(me))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(me))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    use super::*;
    use crate::{ai::MockAiProvider, build_router, config::AppConfig, db::init_pool};

    #[tokio::test]
    async fn me_returns_owner_without_google_connected() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let state = AppState::for_test(
            pool,
            AppConfig {
                scheduler_enabled: false,
                allowed_auth_user: Some("owner@example.com".into()),
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        );

        let res = me(UserState(state)).await.unwrap().0;
        let json = serde_json::to_value(&res).unwrap();
        assert_eq!(json["login"], "owner@example.com");
        assert_eq!(json["display_name"], "Owner");
        assert_eq!(json["role"], "admin");
        assert_eq!(json["status"], "active");
        assert!(json.get("google_connected").is_none());
    }

    #[tokio::test]
    async fn google_oauth_routes_and_callback_exemption_are_removed() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let state = AppState::for_test(
            pool,
            AppConfig {
                scheduler_enabled: false,
                allowed_auth_user: Some("owner@example.com".into()),
                auth_open: false,
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        );
        let app = build_router(state);

        // Callback must no longer bypass Tailscale auth.
        let unauth_cb = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/auth/google/callback?code=c&state=s")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth_cb.status(), StatusCode::UNAUTHORIZED);

        for (method, path) in [
            ("GET", "/api/auth/google/status"),
            ("GET", "/api/auth/google/url"),
            ("GET", "/api/auth/google/account"),
            ("GET", "/api/auth/google/callback"),
            ("POST", "/api/auth/google/disconnect"),
        ] {
            let mut req = Request::builder()
                .method(method)
                .uri(path)
                .header("Tailscale-User-Login", "owner@example.com");
            if method != "GET" {
                req = req.header(crate::middleware::csrf::CLIENT_HEADER, "test");
            }
            let res = app
                .clone()
                .oneshot(req.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::NOT_FOUND, "{method} {path}");
        }
    }
}
