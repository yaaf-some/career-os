use axum::{
    extract::{Request, State},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::{error::AppError, state::AppState};

/// The default identity header (`AUTH_USER_HEADER` unset).
pub const TAILSCALE_USER_HEADER: &str = crate::config::DEFAULT_AUTH_USER_HEADER;

/// Paths that need no login: liveness and readiness probes.
fn is_probe(path: &str) -> bool {
    path == "/healthz" || path == "/readyz"
}

/// Single-user login check (EVO-24). The login comes from the configured
/// `AUTH_USER_HEADER` (EVO-3, default `Tailscale-User-Login`) and must match
/// `ALLOWED_AUTH_USER` (case-insensitive). `/healthz` and `/readyz` are exempt,
/// and `CAREER_OS_AUTH_OPEN=true` (loopback tests/dev only) bypasses the check.
pub async fn auth_user_middleware(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    if is_probe(path) || state.config.auth_open {
        return next.run(req).await;
    }

    // Exactly one value. A proxy that appends instead of replacing the header
    // leaves a client-sent login first; `get` would read that one, so refuse
    // the request outright (fail closed) rather than pick a value.
    let mut values = req.headers().get_all(&state.config.auth_user_header).iter();
    let login = match (values.next(), values.next()) {
        (Some(v), None) => v.to_str().ok().map(str::trim).filter(|s| !s.is_empty()),
        (Some(_), Some(_)) => {
            return AppError::Unauthorized(format!(
                "{} header sent more than once",
                state.config.auth_user_header
            ))
            .into_response();
        }
        _ => None,
    };

    let Some(login) = login else {
        return AppError::Unauthorized(format!("missing {} header", state.config.auth_user_header))
            .into_response();
    };

    let expected = state.config.allowed_auth_user.as_deref().unwrap_or("");
    if !expected.is_empty() && login.eq_ignore_ascii_case(expected) {
        return next.run(req).await;
    }

    AppError::ForbiddenCode(
        "NOT_A_USER",
        "This Tailscale login isn't allowed to access Career OS.".into(),
    )
    .into_response()
}

#[cfg(test)]
mod tests {
    //! Forged-header checks (tailnet-edge). The app trusts `AUTH_USER_HEADER`
    //! as sent, so these pin what reaches the handler: one owner value passes;
    //! any other login, a missing header, or a duplicated header is refused.
    use std::sync::Arc;

    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    use crate::{
        ai::MockAiProvider, build_router, config::AppConfig, db::init_pool, state::AppState,
    };

    const OWNER: &str = "owner@example.com";

    async fn status_for(headers: &[(&str, &str)]) -> StatusCode {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let config = AppConfig {
            scheduler_enabled: false,
            auth_open: false,
            allowed_auth_user: Some(OWNER.to_string()),
            ..AppConfig::default()
        };
        let state = AppState::for_test(pool, config, Arc::new(MockAiProvider));
        let app = build_router(state);
        let mut req = Request::builder().uri("/api/me");
        for (name, value) in headers {
            req = req.header(*name, *value);
        }
        app.oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap()
            .status()
    }

    #[tokio::test]
    async fn owner_login_from_the_replacing_proxy_passes() {
        assert_eq!(
            status_for(&[("Tailscale-User-Login", OWNER)]).await,
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn owner_login_match_is_case_insensitive() {
        assert_eq!(
            status_for(&[("tailscale-user-login", "OWNER@example.com")]).await,
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn missing_header_is_unauthorized() {
        assert_eq!(status_for(&[]).await, StatusCode::UNAUTHORIZED);
        assert_eq!(
            status_for(&[("Tailscale-User-Login", "   ")]).await,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn other_login_is_forbidden() {
        assert_eq!(
            status_for(&[("Tailscale-User-Login", "someone-else@example.com")]).await,
            StatusCode::FORBIDDEN
        );
    }

    #[tokio::test]
    async fn appended_forged_header_is_refused_not_trusted() {
        // A client-sent owner login first, then the proxy's value appended
        // (the failure mode `header_up +` would cause). Must not pass.
        assert_eq!(
            status_for(&[
                ("Tailscale-User-Login", OWNER),
                ("Tailscale-User-Login", "someone-else@example.com"),
            ])
            .await,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn duplicate_owner_values_are_refused() {
        assert_eq!(
            status_for(&[
                ("Tailscale-User-Login", OWNER),
                ("Tailscale-User-Login", OWNER)
            ])
            .await,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn a_different_header_name_is_not_the_identity() {
        // `Remote-User` is not the configured header: a forged value there
        // must not stand in for the owner.
        assert_eq!(
            status_for(&[("Remote-User", OWNER)]).await,
            StatusCode::UNAUTHORIZED
        );
    }
}
