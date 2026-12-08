//! The `Unlocked` extractor: a route that takes it needs a recent passkey
//! check (in-app account). Without one the request fails with `401 UNLOCK_REQUIRED`
//! before the handler runs, so nothing changes.

use axum::{extract::FromRequestParts, http::request::Parts};

use crate::{account, error::AppError, state::AppState};

#[derive(Debug, Clone, Copy)]
pub struct Unlocked {
    pub seconds_left: i64,
}

/// Seconds left on the caller's unlock, from the cookie. `None` when locked.
pub async fn unlock_left(
    state: &AppState,
    headers: &axum::http::HeaderMap,
) -> Result<Option<i64>, AppError> {
    let Some(token) = headers
        .get(axum::http::header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(account::token_from_cookie_header)
    else {
        return Ok(None);
    };
    account::unlock_seconds_left(&state.pool, &token).await
}

impl FromRequestParts<AppState> for Unlocked {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        match unlock_left(state, &parts.headers).await? {
            Some(seconds_left) => Ok(Self { seconds_left }),
            None => Err(AppError::UnauthorizedCode(
                "UNLOCK_REQUIRED",
                "Confirm with your passkey to continue.".into(),
            )),
        }
    }
}
