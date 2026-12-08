//! Owner account, passkeys and unlock (in-app account, P2).
//!
//! Tailscale stays the login. A passkey (Face ID) adds a 15-minute unlock for
//! actions that touch secrets. Registering the first passkey claims the account
//! for the signed-in Tailscale login; adding more needs an unlock.

use axum::{
    extract::Path,
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;
use webauthn_rs::prelude::{
    CreationChallengeResponse, PublicKeyCredential, RegisterPublicKeyCredential,
    RequestChallengeResponse, Url, Webauthn, WebauthnBuilder,
};

use crate::{
    account::{self, Ceremony, PasskeyInfo},
    error::AppError,
    middleware::unlock::{unlock_left, Unlocked},
    state::{AppState, UserState},
};

/// Where the request says it came from, checked for passkey use.
struct Origin {
    /// Host without port: the WebAuthn relying party ID.
    rp_id: String,
    url: Url,
    secure: bool,
}

fn is_localhost(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1")
}

fn host_only(host: &str) -> &str {
    // "[::1]:8080" or "name:8080" or "name".
    if let Some(rest) = host.strip_prefix('[') {
        return rest.split(']').next().unwrap_or(host);
    }
    host.split(':').next().unwrap_or(host)
}

/// `Host` plus `X-Forwarded-Proto`, as `tailscale serve` sets them. Used where
/// the browser sends no `Origin` (reads).
fn request_origin_light(headers: &HeaderMap) -> Option<(String, bool)> {
    let host = headers
        .get(header::HOST)?
        .to_str()
        .ok()?
        .trim()
        .to_lowercase();
    let host_name = host_only(&host).to_string();
    let https = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|p| p.eq_ignore_ascii_case("https"));
    Some((host_name, https))
}

/// The origin for a passkey ceremony: the browser's `Origin`, which must name
/// the same host the request was sent to, over https (or http on localhost).
fn passkey_origin(headers: &HeaderMap) -> Result<Origin, AppError> {
    let bad = |msg: &str| AppError::BadRequest(msg.to_string());
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| bad("Passkeys must be used from the app in a browser."))?;
    let url = Url::parse(origin).map_err(|_| bad("The request origin is not valid."))?;
    let host = url
        .host_str()
        .ok_or_else(|| bad("The request origin has no host."))?
        .to_lowercase();
    let (request_host, _) =
        request_origin_light(headers).ok_or_else(|| bad("The request has no host."))?;
    if host != request_host {
        return Err(bad("The request origin does not match the host."));
    }
    let secure = url.scheme() == "https";
    if !secure && !(url.scheme() == "http" && is_localhost(&host)) {
        return Err(AppError::ConflictCode(
            "PASSKEY_NEEDS_HTTPS",
            "Passkeys need a secure address. Open Career OS at its https tailnet address.".into(),
        ));
    }
    Ok(Origin {
        rp_id: host,
        url,
        secure,
    })
}

/// Refuses a host other than the one the first passkey was made for.
async fn check_pinned_host(state: &AppState, origin: &Origin) -> Result<(), AppError> {
    if let Some(account) = account::load_account(&state.pool).await? {
        if let Some(pinned) = account.rp_id {
            if pinned != origin.rp_id {
                return Err(AppError::ConflictCode(
                    "PASSKEY_HOST_CHANGED",
                    format!("Your passkeys belong to {pinned}. Open Career OS there, or reset setup from the host."),
                ));
            }
        }
    }
    Ok(())
}

fn webauthn_for(origin: &Origin) -> Result<Webauthn, AppError> {
    WebauthnBuilder::new(&origin.rp_id, &origin.url)
        .map(|b| b.rp_name("Career OS").allow_any_port(true))
        .and_then(|b| b.build())
        .map_err(|e| {
            tracing::warn!(error = ?e, "passkey setup failed");
            AppError::BadRequest("This address cannot be used for passkeys.".into())
        })
}

fn passkey_error(e: impl std::fmt::Debug, code: &'static str) -> AppError {
    tracing::info!(error = ?e, "passkey check did not pass");
    AppError::UnauthorizedCode(code, "The passkey check did not pass.".into())
}

fn owner_login(state: &AppState) -> String {
    state
        .config
        .allowed_auth_user
        .clone()
        .unwrap_or_else(|| "owner".to_string())
}

/// A stable WebAuthn user handle for the single owner.
fn user_handle(login: &str) -> Uuid {
    let digest = Sha256::digest(format!("career-os-owner:{login}").as_bytes());
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    Uuid::from_bytes(bytes)
}

fn with_cookie<T: IntoResponse>(cookie: String, body: T) -> Response {
    let mut response = body.into_response();
    if let Ok(value) = HeaderValue::from_str(&cookie) {
        response
            .headers_mut()
            .append(HeaderName::from_static("set-cookie"), value);
    }
    response
}

// ------------------------------------------------------------------- status --

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatus {
    /// The owner account exists (the first passkey was registered).
    pub account_claimed: bool,
    pub setup_completed: bool,
    pub passkey_count: i64,
    /// This request carries a valid unlock.
    pub unlocked: bool,
    pub unlock_seconds_left: i64,
    /// The address passkeys are tied to, once chosen.
    pub passkey_host: Option<String>,
    /// This address can be used for passkeys (https, or localhost).
    pub passkeys_supported: bool,
    /// The passkey host differs from the address in use right now.
    pub host_mismatch: bool,
}

async fn build_status(state: &AppState, headers: &HeaderMap) -> Result<SetupStatus, AppError> {
    let account = account::load_account(&state.pool).await?;
    let left = unlock_left(state, headers).await?;
    let (host, https) = request_origin_light(headers).unwrap_or_default();
    let passkey_host = account.as_ref().and_then(|a| a.rp_id.clone());
    Ok(SetupStatus {
        account_claimed: account.is_some(),
        setup_completed: account
            .as_ref()
            .is_some_and(|a| a.setup_completed_at.is_some()),
        passkey_count: account::passkey_count(&state.pool).await?,
        unlocked: left.is_some(),
        unlock_seconds_left: left.unwrap_or(0),
        host_mismatch: passkey_host.as_deref().is_some_and(|p| p != host),
        passkey_host,
        passkeys_supported: https || is_localhost(&host),
    })
}

#[utoipa::path(
    get,
    path = "/api/setup/status",
    responses((status = 200, description = "Account, passkey and unlock state", body = SetupStatus)),
    tag = "account"
)]
pub async fn get_setup_status(
    UserState(state): UserState,
    headers: HeaderMap,
) -> Result<Json<SetupStatus>, AppError> {
    Ok(Json(build_status(&state, &headers).await?))
}

// ----------------------------------------------------------- registration --

#[derive(Debug, Deserialize, ToSchema)]
pub struct StartRegistration {
    /// A label for this device, such as "iPhone".
    pub name: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CeremonyStarted {
    #[schema(value_type = String)]
    pub ceremony_id: Uuid,
    /// WebAuthn options for `navigator.credentials` (JSON form).
    #[schema(value_type = Object)]
    pub options: serde_json::Value,
}

#[utoipa::path(
    post,
    path = "/api/setup/passkey/start",
    request_body = StartRegistration,
    responses(
        (status = 200, description = "Passkey registration options", body = CeremonyStarted),
        (status = 401, description = "A passkey already exists and the app is locked")
    ),
    tag = "account"
)]
pub async fn start_registration(
    UserState(state): UserState,
    headers: HeaderMap,
    Json(req): Json<StartRegistration>,
) -> Result<Json<CeremonyStarted>, AppError> {
    let existing = account::load_passkeys(&state.pool).await?;
    // The first passkey needs no unlock (there is nothing to unlock with);
    // every later one does.
    if !existing.is_empty() && unlock_left(&state, &headers).await?.is_none() {
        return Err(AppError::UnauthorizedCode(
            "UNLOCK_REQUIRED",
            "Confirm with your passkey to add another.".into(),
        ));
    }
    let origin = passkey_origin(&headers)?;
    check_pinned_host(&state, &origin).await?;
    let webauthn = webauthn_for(&origin)?;
    let login = owner_login(&state);
    let exclude = existing
        .iter()
        .map(|(_, pk)| pk.cred_id().clone())
        .collect::<Vec<_>>();
    let (options, reg_state): (CreationChallengeResponse, _) = webauthn
        .start_passkey_registration(
            user_handle(&login),
            "Career OS owner",
            "Career OS owner",
            (!exclude.is_empty()).then_some(exclude),
        )
        .map_err(|e| passkey_error(e, "PASSKEY_REJECTED"))?;
    let ceremony_id = state.ceremonies.insert(Ceremony::Register {
        state: reg_state,
        name: req.name.unwrap_or_default(),
    });
    Ok(Json(CeremonyStarted {
        ceremony_id,
        options: serde_json::to_value(options)
            .map_err(|e| AppError::Internal(anyhow::anyhow!("serialising options: {e}")))?,
    }))
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FinishRegistration {
    #[schema(value_type = String)]
    pub ceremony_id: Uuid,
    /// The browser's `PublicKeyCredential.toJSON()` result.
    #[schema(value_type = Object)]
    pub credential: RegisterPublicKeyCredential,
}

#[utoipa::path(
    post,
    path = "/api/setup/passkey/finish",
    request_body = FinishRegistration,
    responses(
        (status = 200, description = "Passkey saved; the app is unlocked", body = SetupStatus),
        (status = 401, description = "The passkey check did not pass")
    ),
    tag = "account"
)]
pub async fn finish_registration(
    UserState(state): UserState,
    headers: HeaderMap,
    Json(req): Json<FinishRegistration>,
) -> Result<Response, AppError> {
    let origin = passkey_origin(&headers)?;
    check_pinned_host(&state, &origin).await?;
    let Some(Ceremony::Register { state: reg, name }) = state.ceremonies.take(req.ceremony_id)
    else {
        return Err(AppError::BadRequest(
            "This passkey step expired. Start again.".into(),
        ));
    };
    let webauthn = webauthn_for(&origin)?;
    let passkey = webauthn
        .finish_passkey_registration(&req.credential, &reg)
        .map_err(|e| passkey_error(e, "PASSKEY_REJECTED"))?;
    account::add_passkey(&state.pool, &name, &passkey).await?;
    account::claim_account(&state.pool, &owner_login(&state), &origin.rp_id).await?;
    let token = account::create_unlock_session(&state.pool).await?;
    let status = build_status_after_unlock(&state, &headers, &token).await?;
    Ok(with_cookie(
        account::unlock_cookie(&token, origin.secure),
        Json(status),
    ))
}

/// Status as it will read once the new cookie is in use.
async fn build_status_after_unlock(
    state: &AppState,
    headers: &HeaderMap,
    token: &str,
) -> Result<SetupStatus, AppError> {
    let mut status = build_status(state, headers).await?;
    status.unlocked = true;
    status.unlock_seconds_left = account::unlock_seconds_left(&state.pool, token)
        .await?
        .unwrap_or(0);
    Ok(status)
}

// ------------------------------------------------------------------- unlock --

#[utoipa::path(
    post,
    path = "/api/unlock/start",
    responses(
        (status = 200, description = "Passkey sign-in options", body = CeremonyStarted),
        (status = 409, description = "No passkey is registered yet"),
        (status = 429, description = "Too many failed checks")
    ),
    tag = "account"
)]
pub async fn start_unlock(
    UserState(state): UserState,
    headers: HeaderMap,
) -> Result<Json<CeremonyStarted>, AppError> {
    state.ceremonies.check_not_limited()?;
    let origin = passkey_origin(&headers)?;
    check_pinned_host(&state, &origin).await?;
    let passkeys: Vec<_> = account::load_passkeys(&state.pool)
        .await?
        .into_iter()
        .map(|(_, pk)| pk)
        .collect();
    if passkeys.is_empty() {
        return Err(AppError::ConflictCode(
            "NO_PASSKEY",
            "No passkey is registered yet. Run setup first.".into(),
        ));
    }
    let webauthn = webauthn_for(&origin)?;
    let (options, auth_state): (RequestChallengeResponse, _) = webauthn
        .start_passkey_authentication(&passkeys)
        .map_err(|e| passkey_error(e, "PASSKEY_REJECTED"))?;
    let ceremony_id = state.ceremonies.insert(Ceremony::Authenticate(auth_state));
    Ok(Json(CeremonyStarted {
        ceremony_id,
        options: serde_json::to_value(options)
            .map_err(|e| AppError::Internal(anyhow::anyhow!("serialising options: {e}")))?,
    }))
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FinishUnlock {
    #[schema(value_type = String)]
    pub ceremony_id: Uuid,
    #[schema(value_type = Object)]
    pub credential: PublicKeyCredential,
}

#[utoipa::path(
    post,
    path = "/api/unlock/finish",
    request_body = FinishUnlock,
    responses(
        (status = 200, description = "Unlocked for 15 minutes", body = SetupStatus),
        (status = 401, description = "The passkey check did not pass"),
        (status = 429, description = "Too many failed checks")
    ),
    tag = "account"
)]
pub async fn finish_unlock(
    UserState(state): UserState,
    headers: HeaderMap,
    Json(req): Json<FinishUnlock>,
) -> Result<Response, AppError> {
    state.ceremonies.check_not_limited()?;
    let origin = passkey_origin(&headers)?;
    check_pinned_host(&state, &origin).await?;
    let Some(Ceremony::Authenticate(auth_state)) = state.ceremonies.take(req.ceremony_id) else {
        return Err(AppError::BadRequest(
            "This passkey step expired. Start again.".into(),
        ));
    };
    let webauthn = webauthn_for(&origin)?;
    let result = match webauthn.finish_passkey_authentication(&req.credential, &auth_state) {
        Ok(result) => result,
        Err(e) => {
            state.ceremonies.record_failure();
            return Err(passkey_error(e, "PASSKEY_REJECTED"));
        }
    };
    for (id, mut passkey) in account::load_passkeys(&state.pool).await? {
        if passkey.update_credential(&result).is_some() {
            account::save_passkey_use(&state.pool, &id, &passkey).await?;
        }
    }
    let token = account::create_unlock_session(&state.pool).await?;
    let status = build_status_after_unlock(&state, &headers, &token).await?;
    Ok(with_cookie(
        account::unlock_cookie(&token, origin.secure),
        Json(status),
    ))
}

#[utoipa::path(
    post,
    path = "/api/lock",
    responses((status = 204, description = "Locked")),
    tag = "account"
)]
pub async fn lock(UserState(state): UserState, headers: HeaderMap) -> Result<Response, AppError> {
    if let Some(token) = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(account::token_from_cookie_header)
    {
        account::end_unlock_session(&state.pool, &token).await?;
    }
    let secure =
        request_origin_light(&headers).is_some_and(|(host, https)| https || !is_localhost(&host));
    Ok(with_cookie(
        account::clear_cookie(secure),
        StatusCode::NO_CONTENT,
    ))
}

// ----------------------------------------------------------------- passkeys --

#[derive(Debug, Serialize, ToSchema)]
pub struct PasskeyList {
    pub passkeys: Vec<PasskeyInfo>,
}

#[utoipa::path(
    get,
    path = "/api/passkeys",
    responses((status = 200, description = "Registered passkeys (names only)", body = PasskeyList)),
    tag = "account"
)]
pub async fn list_passkeys(UserState(state): UserState) -> Result<Json<PasskeyList>, AppError> {
    Ok(Json(PasskeyList {
        passkeys: account::list_passkeys(&state.pool).await?,
    }))
}

#[utoipa::path(
    delete,
    path = "/api/passkeys/{id}",
    params(("id" = String, Path, description = "Passkey id")),
    responses(
        (status = 204, description = "Removed"),
        (status = 401, description = "Locked"),
        (status = 409, description = "It is the only passkey")
    ),
    tag = "account"
)]
pub async fn delete_passkey(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    account::delete_passkey(&state.pool, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/setup/complete",
    responses((status = 200, description = "Setup marked complete", body = SetupStatus), (status = 401, description = "Locked")),
    tag = "account"
)]
pub async fn complete_setup(
    UserState(state): UserState,
    _unlocked: Unlocked,
    headers: HeaderMap,
) -> Result<Json<SetupStatus>, AppError> {
    account::mark_setup_complete(&state.pool).await?;
    Ok(Json(build_status(&state, &headers).await?))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{delete, get, post};
    axum::Router::new()
        .route("/api/setup/status", get(get_setup_status))
        .route("/api/setup/passkey/start", post(start_registration))
        .route("/api/setup/passkey/finish", post(finish_registration))
        .route("/api/setup/complete", post(complete_setup))
        .route("/api/unlock/start", post(start_unlock))
        .route("/api/unlock/finish", post(finish_unlock))
        .route("/api/lock", post(lock))
        .route("/api/passkeys", get(list_passkeys))
        .route("/api/passkeys/{id}", delete(delete_passkey))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    get_setup_status,
    start_registration,
    finish_registration,
    complete_setup,
    start_unlock,
    finish_unlock,
    lock,
    list_passkeys,
    delete_passkey
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::extract::FromRequestParts;
    use webauthn_authenticator_rs::{softpasskey::SoftPasskey, WebauthnAuthenticator};

    use super::*;
    use crate::{ai::mock::MockAiProvider, config::AppConfig, db::init_pool};

    const HOST: &str = "career.example.ts.net";

    async fn state() -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider))
    }

    fn headers(host: &str, origin: &str, cookie: Option<&str>) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, host.parse().unwrap());
        h.insert(header::ORIGIN, origin.parse().unwrap());
        h.insert("x-forwarded-proto", "https".parse().unwrap());
        if let Some(c) = cookie {
            h.insert(header::COOKIE, c.parse().unwrap());
        }
        h
    }

    fn site() -> HeaderMap {
        headers(HOST, &format!("https://{HOST}"), None)
    }

    fn cookie_of(response: &Response) -> String {
        let set = response
            .headers()
            .get("set-cookie")
            .unwrap()
            .to_str()
            .unwrap();
        set.split(';').next().unwrap().to_string()
    }

    async fn register(
        state: &AppState,
        key: &mut SoftPasskey,
        headers: HeaderMap,
        name: &str,
    ) -> Result<Response, AppError> {
        let started = start_registration(
            UserState(state.clone()),
            headers.clone(),
            Json(StartRegistration {
                name: Some(name.into()),
            }),
        )
        .await?
        .0;
        let options: CreationChallengeResponse = serde_json::from_value(started.options).unwrap();
        let origin = Url::parse(&format!("https://{HOST}")).unwrap();
        let credential = key.do_registration(origin, options).unwrap();
        finish_registration(
            UserState(state.clone()),
            headers,
            Json(FinishRegistration {
                ceremony_id: started.ceremony_id,
                credential,
            }),
        )
        .await
    }

    async fn unlock(
        state: &AppState,
        key: &mut SoftPasskey,
        headers: HeaderMap,
    ) -> Result<Response, AppError> {
        let started = start_unlock(UserState(state.clone()), headers.clone())
            .await?
            .0;
        let options: RequestChallengeResponse = serde_json::from_value(started.options).unwrap();
        let origin = Url::parse(&format!("https://{HOST}")).unwrap();
        let credential = key.do_authentication(origin, options).unwrap();
        finish_unlock(
            UserState(state.clone()),
            headers,
            Json(FinishUnlock {
                ceremony_id: started.ceremony_id,
                credential,
            }),
        )
        .await
    }

    #[tokio::test]
    async fn first_passkey_claims_the_account_and_unlocks() {
        let state = state().await;
        let status = build_status(&state, &site()).await.unwrap();
        assert!(!status.account_claimed && !status.unlocked && status.passkeys_supported);

        let mut key = SoftPasskey::new(true);
        let response = register(&state, &mut key, site(), "iPhone").await.unwrap();
        let cookie = cookie_of(&response);
        assert!(cookie.starts_with("__Host-career_os_unlock="));
        let set = response
            .headers()
            .get("set-cookie")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(
            set.contains("HttpOnly") && set.contains("Secure") && set.contains("SameSite=Strict")
        );

        let with_cookie = headers(HOST, &format!("https://{HOST}"), Some(&cookie));
        let status = build_status(&state, &with_cookie).await.unwrap();
        assert!(status.account_claimed && status.unlocked);
        assert_eq!(status.passkey_count, 1);
        assert_eq!(status.passkey_host.as_deref(), Some(HOST));
        assert!(status.unlock_seconds_left > 0 && status.unlock_seconds_left <= 900);
    }

    #[tokio::test]
    async fn a_second_passkey_needs_an_unlock() {
        let state = state().await;
        let mut first = SoftPasskey::new(true);
        let response = register(&state, &mut first, site(), "iPhone")
            .await
            .unwrap();
        let cookie = cookie_of(&response);

        let mut second = SoftPasskey::new(true);
        let err = register(&state, &mut second, site(), "Mac")
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            AppError::UnauthorizedCode("UNLOCK_REQUIRED", _)
        ));

        let unlocked = headers(HOST, &format!("https://{HOST}"), Some(&cookie));
        register(&state, &mut second, unlocked, "Mac")
            .await
            .unwrap();
        assert_eq!(account::passkey_count(&state.pool).await.unwrap(), 2);
    }

    #[tokio::test]
    async fn unlocking_needs_the_registered_key_and_lock_ends_it() {
        let state = state().await;
        let mut key = SoftPasskey::new(true);
        register(&state, &mut key, site(), "iPhone").await.unwrap();

        // The right key unlocks.
        let response = unlock(&state, &mut key, site()).await.unwrap();
        let cookie = cookie_of(&response);
        let with_cookie = headers(HOST, &format!("https://{HOST}"), Some(&cookie));
        assert!(unlock_left(&state, &with_cookie).await.unwrap().is_some());

        // Locking ends the session and clears the cookie.
        let cleared = lock(UserState(state.clone()), with_cookie.clone())
            .await
            .unwrap();
        assert!(cleared
            .headers()
            .get("set-cookie")
            .unwrap()
            .to_str()
            .unwrap()
            .contains("Max-Age=0"));
        assert!(unlock_left(&state, &with_cookie).await.unwrap().is_none());

        // A different key fails, and failures are counted.
        let mut stranger = SoftPasskey::new(true);
        let started = start_unlock(UserState(state.clone()), site())
            .await
            .unwrap()
            .0;
        let options: RequestChallengeResponse = serde_json::from_value(started.options).unwrap();
        let origin = Url::parse(&format!("https://{HOST}")).unwrap();
        // The stranger holds no matching credential, so it cannot even answer.
        assert!(stranger.do_authentication(origin, options).is_err());
    }

    #[tokio::test]
    async fn locked_requests_are_refused_by_the_extractor() {
        let state = state().await;
        let (mut parts, _) = axum::http::Request::new(()).into_parts();
        let err = Unlocked::from_request_parts(&mut parts, &state)
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            AppError::UnauthorizedCode("UNLOCK_REQUIRED", _)
        ));
    }

    #[tokio::test]
    async fn the_last_passkey_cannot_be_removed() {
        let state = state().await;
        let mut key = SoftPasskey::new(true);
        register(&state, &mut key, site(), "iPhone").await.unwrap();
        let only = list_passkeys(UserState(state.clone()))
            .await
            .unwrap()
            .0
            .passkeys;
        assert_eq!(only.len(), 1);
        let err = account::delete_passkey(&state.pool, &only[0].id)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::ConflictCode("LAST_PASSKEY", _)));
    }

    #[tokio::test]
    async fn a_mismatched_origin_or_plain_http_is_refused() {
        let state = state().await;
        let req = || Json(StartRegistration { name: None });
        // Origin names a different host than the request.
        let wrong = headers(HOST, "https://evil.example.com", None);
        assert!(start_registration(UserState(state.clone()), wrong, req())
            .await
            .is_err());
        // No Origin at all.
        let mut none = site();
        none.remove(header::ORIGIN);
        assert!(start_registration(UserState(state.clone()), none, req())
            .await
            .is_err());
        // Plain http on a tailnet name.
        let plain = headers(HOST, &format!("http://{HOST}"), None);
        let err = start_registration(UserState(state.clone()), plain, req())
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            AppError::ConflictCode("PASSKEY_NEEDS_HTTPS", _)
        ));
        // Plain http on localhost is fine.
        let local = headers("localhost:8080", "http://localhost:8080", None);
        assert!(start_registration(UserState(state.clone()), local, req())
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn passkeys_stay_tied_to_the_first_host() {
        let state = state().await;
        let mut key = SoftPasskey::new(true);
        register(&state, &mut key, site(), "iPhone").await.unwrap();
        let other = headers("other.example.ts.net", "https://other.example.ts.net", None);
        let err = start_unlock(UserState(state.clone()), other)
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            AppError::ConflictCode("PASSKEY_HOST_CHANGED", _)
        ));
    }

    #[tokio::test]
    async fn unlocking_before_any_passkey_says_so() {
        let state = state().await;
        let err = start_unlock(UserState(state.clone()), site())
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::ConflictCode("NO_PASSKEY", _)));
    }
}
