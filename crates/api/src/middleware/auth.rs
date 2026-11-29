use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Request, State},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::{
    error::AppError,
    state::AppState,
    users::{User, UserCtx, ROLE_ADMIN, STATUS_ACTIVE, STATUS_DISABLED, STATUS_INVITED},
};

/// The default identity header (`AUTH_USER_HEADER` unset).
pub const TAILSCALE_USER_HEADER: &str = crate::config::DEFAULT_AUTH_USER_HEADER;
pub const GOOGLE_CALLBACK_PATH: &str = "/api/auth/google/callback";

/// Placeholder caller for tests and open mode without a user registry.
fn open_mode_user() -> User {
    User {
        id: "open-mode".into(),
        tailscale_login: crate::users::OPEN_MODE_LOGIN.into(),
        display_name: "Admin".into(),
        google_email: None,
        role: ROLE_ADMIN.into(),
        status: STATUS_ACTIVE.into(),
        created_at: String::new(),
        onboarded_at: None,
        db_url: None,
        data_dir: None,
    }
}

/// Existing routes the onboarding wizard reuses. They only touch the caller's
/// own database and profile folder.
const ONBOARDING_REUSED_PREFIXES: [&str; 6] = [
    "/api/settings/drive-folders",
    "/api/rules",
    "/api/sources",
    "/api/search-presets",
    "/api/profile/docs",
    "/api/outside-writes",
];

/// True when `path` is `prefix` or a sub-path of it (not `prefix-other`).
fn under(path: &str, prefix: &str) -> bool {
    path.strip_prefix(prefix)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Paths an invited user can reach before finishing onboarding.
fn allowed_before_onboarding(path: &str) -> bool {
    !path.starts_with("/api/")
        || path == "/api/me"
        || path.starts_with("/api/auth/google/")
        || under(path, "/api/onboarding")
        || ONBOARDING_REUSED_PREFIXES.iter().any(|p| under(path, p))
}

/// Paths that need no login: liveness and readiness probes.
fn is_probe(path: &str) -> bool {
    path == "/healthz" || path == "/readyz"
}

/// Login check and user context (JOB-15). The login comes from the
/// configured `AUTH_USER_HEADER` (EVO-3, default `Tailscale-User-Login`).
/// Every request except `/healthz` and `/readyz` must come from a user in
/// the control database; the request then carries
/// that user's own state (`UserCtx`). The Google callback is checked here
/// only for a known login (or loopback); its handler finds the user from the
/// OAuth state.
pub async fn auth_user_middleware(
    State(base): State<AppState>,
    mut req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path().to_string();
    let remote_loopback = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0.ip().is_loopback())
        .unwrap_or(false);
    let login = req
        .headers()
        .get(&base.config.auth_user_header)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    match resolve(&base, &path, login.as_deref(), remote_loopback).await {
        Ok(Some(ctx)) => {
            req.extensions_mut().insert(ctx);
            if let Some(registry) = &base.users {
                // Lets a handler drop the caller's cached state after a
                // settings change, without reading the base state.
                req.extensions_mut().insert(registry.clone());
            }
            next.run(req).await
        }
        Ok(None) => next.run(req).await,
        Err(err) => err.into_response(),
    }
}

async fn resolve(
    base: &AppState,
    path: &str,
    login: Option<&str>,
    remote_loopback: bool,
) -> Result<Option<UserCtx>, AppError> {
    if is_probe(path) {
        return Ok(None);
    }
    let registry = base.users.as_ref();

    if base.config.auth_open {
        return Ok(Some(match registry {
            Some(reg) => {
                let admin = reg
                    .admin()
                    .await?
                    .ok_or_else(|| AppError::Internal(anyhow::anyhow!("no admin user")))?;
                let state = reg.state_for(&admin).await?;
                UserCtx { user: admin, state }
            }
            None => UserCtx {
                user: open_mode_user(),
                state: base.clone(),
            },
        }));
    }

    if path == GOOGLE_CALLBACK_PATH
        && login.is_none()
        && base.config.exempt_local_google_callback
        && remote_loopback
    {
        return Ok(None);
    }

    let Some(login) = login else {
        return Err(AppError::Unauthorized(format!(
            "missing {} header",
            base.config.auth_user_header
        )));
    };
    let Some(registry) = registry else {
        // Without a registry only the configured admin login gets in.
        let expected = base.config.allowed_auth_user.as_deref().unwrap_or("");
        if !expected.is_empty() && login.eq_ignore_ascii_case(expected) {
            return Ok(Some(UserCtx {
                user: open_mode_user(),
                state: base.clone(),
            }));
        }
        return Err(not_a_user());
    };

    // The static app holds no data. Letting an unknown or disabled login load
    // it means they see the not-set-up page instead of a raw error; every
    // `/api` call is still refused.
    let is_api = under(path, "/api");
    let Some(user) = registry.find_by_login(login).await? else {
        return if is_api { Err(not_a_user()) } else { Ok(None) };
    };
    if user.status == STATUS_DISABLED {
        if !is_api {
            return Ok(None);
        }
        return Err(AppError::ForbiddenCode(
            "USER_DISABLED",
            "Your access to Career OS is turned off. Ask the admin.".into(),
        ));
    }
    if user.status == STATUS_INVITED && !allowed_before_onboarding(path) {
        return Err(AppError::ConflictCode(
            "ONBOARDING_REQUIRED",
            "Finish setting up your account first.".into(),
        ));
    }
    if under(path, "/api/household") && !user.is_admin() {
        return Err(AppError::ForbiddenCode(
            "ADMIN_ONLY",
            "Only the admin can manage household users.".into(),
        ));
    }
    let state = registry.state_for(&user).await?;
    Ok(Some(UserCtx { user, state }))
}

fn not_a_user() -> AppError {
    AppError::ForbiddenCode(
        "NOT_A_USER",
        "This Tailscale login isn't set up in Career OS. Ask the admin to add you.".into(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invited_users_reach_only_onboarding_paths() {
        for ok in [
            "/",
            "/onboarding",
            "/assets/app.js",
            "/api/me",
            "/api/auth/google/url",
            "/api/onboarding",
            "/api/onboarding/finish",
            "/api/settings/drive-folders",
            "/api/rules/targeting",
            "/api/sources",
            "/api/sources/scan",
            "/api/search-presets/abc",
            "/api/profile/docs/move",
            "/api/outside-writes",
        ] {
            assert!(allowed_before_onboarding(ok), "{ok}");
        }
        for blocked in [
            "/api/jobs",
            "/api/settings",
            "/api/settings/ai_routing",
            "/api/household/users",
            "/api/profile",
            "/api/rulesx",
            "/api/onboardingx",
            "/api/tailor/x",
        ] {
            assert!(!allowed_before_onboarding(blocked), "{blocked}");
        }
    }
}
