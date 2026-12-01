use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Request, State},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::{error::AppError, state::AppState};

/// The default identity header (`AUTH_USER_HEADER` unset).
pub const TAILSCALE_USER_HEADER: &str = crate::config::DEFAULT_AUTH_USER_HEADER;
pub const GOOGLE_CALLBACK_PATH: &str = "/api/auth/google/callback";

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

    let remote_loopback = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0.ip().is_loopback())
        .unwrap_or(false);
    let login = req
        .headers()
        .get(&state.config.auth_user_header)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if path == GOOGLE_CALLBACK_PATH
        && login.is_none()
        && state.config.exempt_local_google_callback
        && remote_loopback
    {
        return next.run(req).await;
    }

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
