//! Connection settings for mail, the digest, calendar and push (EVO-29, P3).
//!
//! Reading is open to the signed-in owner and never returns a secret: a secret
//! setting shows only whether it is set and where it comes from. Anything that
//! writes, tests a connection or makes keys needs a recent passkey unlock.
//! Saving rebuilds the live clients, so it applies with no restart.

use std::collections::BTreeMap;

use axum::{
    extract::Path,
    http::{header, HeaderMap, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    config::{
        generate_vapid_keypair, is_single_email, CaldavConfig, ImapConfig, SmtpConfig,
        WebPushConfig,
    },
    error::{AppError, ErrorResponse},
    integrations::{
        imap::ImapClient,
        live::{clear_group, load_overrides, save_group, Group, Overrides, Source},
    },
    middleware::unlock::Unlocked,
    onboarding::{
        caldav::{self as calendar_login, ProfileInput},
        detect::{check_host, detect_mail, MailSettings, AUTOCONFIG_MAX_BYTES},
        probe::{probe_imap, probe_smtp, resolve_allowed, ProbeReport},
    },
    scanner::http::Http,
    state::{AppState, UserState},
};

fn group_from(name: &str) -> Result<Group, AppError> {
    Group::from_name(name).ok_or_else(|| AppError::NotFound("Unknown connection".into()))
}

// ------------------------------------------------------------------- detect --

#[derive(Debug, Deserialize, ToSchema)]
pub struct DetectMailRequest {
    pub email: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DetectMailResponse {
    /// `None` when the provider is not known and publishes no settings.
    pub settings: Option<MailSettings>,
}

#[utoipa::path(
    post,
    path = "/api/setup/detect/mail",
    request_body = DetectMailRequest,
    responses((status = 200, description = "Mail server settings found for the address, if any", body = DetectMailResponse)),
    tag = "integrations"
)]
pub async fn detect_mail_settings(
    UserState(_state): UserState,
    Json(req): Json<DetectMailRequest>,
) -> Result<Json<DetectMailResponse>, AppError> {
    let http = Http::new().map_err(|_| AppError::Internal(anyhow::anyhow!("http client")))?;
    let settings = detect_mail(&req.email, |url| {
        let http = http.clone();
        async move { http.get(&url, AUTOCONFIG_MAX_BYTES).await.ok() }
    })
    .await;
    Ok(Json(DetectMailResponse { settings }))
}

// ------------------------------------------------------------------- status --

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SettingView {
    pub key: String,
    /// A secret: only `set` and `source` are shown, never the value.
    pub secret: bool,
    pub value: Option<String>,
    pub set: bool,
    /// `app`, `env` or `unset`.
    #[schema(value_type = String)]
    pub source: Source,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    #[schema(value_type = String)]
    pub name: Group,
    pub configured: bool,
    /// Something is saved in the app for this group.
    pub saved_in_app: bool,
    /// Saved secrets could not be opened (key missing or changed).
    pub secrets_locked: bool,
    pub problems: Vec<String>,
    pub settings: Vec<SettingView>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct IntegrationsResponse {
    pub groups: Vec<GroupView>,
}

fn group_view(state: &AppState, overrides: &Overrides, group: Group) -> GroupView {
    let set = state.integrations();
    let (configured, problems) = match group {
        Group::Mail => (set.imap.is_configured(), set.imap_cfg.config_errors.clone()),
        Group::Smtp => (
            set.smtp_cfg.is_configured(),
            set.smtp_cfg.config_errors.clone(),
        ),
        Group::Caldav => (set.caldav.is_configured(), set.caldav_cfg.problems.clone()),
        Group::Push => (
            set.web_push_cfg.is_configured(),
            set.web_push_cfg.config_errors.clone(),
        ),
    };
    let mut settings = Vec::new();
    for key in group.plain_keys() {
        settings.push(SettingView {
            key: (*key).to_string(),
            secret: false,
            value: overrides.lookup(key),
            set: overrides.source_of(key) != Source::Unset,
            source: overrides.source_of(key),
        });
    }
    for key in group.secret_keys() {
        let source = overrides.source_of(key);
        settings.push(SettingView {
            key: (*key).to_string(),
            secret: true,
            value: None,
            set: source != Source::Unset,
            source,
        });
    }
    GroupView {
        name: group,
        configured,
        saved_in_app: overrides.has_group(group),
        secrets_locked: overrides.locked.contains(&group),
        problems,
        settings,
    }
}

async fn all_groups(state: &AppState) -> Result<IntegrationsResponse, AppError> {
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    Ok(IntegrationsResponse {
        groups: Group::ALL
            .into_iter()
            .map(|g| group_view(state, &overrides, g))
            .collect(),
    })
}

#[utoipa::path(
    get,
    path = "/api/integrations",
    responses((status = 200, description = "Each connection: whether it works, where each setting comes from, and which secrets are set (never their values)", body = IntegrationsResponse)),
    tag = "integrations"
)]
pub async fn list_integrations(
    UserState(state): UserState,
) -> Result<Json<IntegrationsResponse>, AppError> {
    Ok(Json(all_groups(&state).await?))
}

// --------------------------------------------------------------------- save --

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct SettingsBody {
    /// Plain settings by their env-style name. Replaces what the app saved for
    /// this connection; a blank value removes it.
    #[serde(default)]
    pub settings: BTreeMap<String, String>,
    /// Secrets by name. A name left out keeps its saved value; a blank value
    /// removes it.
    #[serde(default)]
    pub secrets: BTreeMap<String, String>,
}

/// The effective value of a setting if `body` were saved: what the request
/// carries, else the saved secret, else `.env`.
fn candidate<'a>(
    group: Group,
    body: &'a SettingsBody,
    overrides: &'a Overrides,
) -> impl Fn(&str) -> Option<String> + 'a {
    move |key: &str| {
        if group.secret_keys().contains(&key) {
            return match body.secrets.get(key) {
                Some(v) if v.is_empty() => crate::config::env_non_empty(key),
                Some(v) => Some(v.clone()),
                None => overrides.lookup(key),
            };
        }
        match body.settings.get(key).map(|v| v.trim()) {
            Some(v) if !v.is_empty() => Some(v.to_string()),
            _ => crate::config::env_non_empty(key),
        }
    }
}

fn host_refused(err: impl std::fmt::Display) -> AppError {
    AppError::BadRequest(err.to_string())
}

/// Problems a candidate has, in plain words. Empty means it can be saved.
fn problems_of(
    state: &AppState,
    group: Group,
    body: &SettingsBody,
    overrides: &Overrides,
) -> Result<Vec<String>, AppError> {
    let lookup = candidate(group, body, overrides);
    let mut problems = match group {
        Group::Mail => {
            let cfg = ImapConfig::from_lookup(&lookup);
            if let Some(host) = &cfg.host {
                check_host(host).map_err(host_refused)?;
            }
            cfg.config_errors
        }
        Group::Smtp => {
            let cfg = SmtpConfig::from_lookup(&lookup);
            if let Some(host) = &cfg.host {
                check_host(host).map_err(host_refused)?;
            }
            let mut errors = cfg.config_errors.clone();
            if let Err(e) = cfg.validate() {
                if errors.is_empty() {
                    errors.push(e);
                }
            }
            errors
        }
        Group::Caldav => CaldavConfig::from_lookup(&lookup).problems,
        Group::Push => {
            WebPushConfig::from_lookup(&lookup, state.config.allowed_auth_user.as_deref())
                .config_errors
        }
    };
    problems.dedup();
    Ok(problems)
}

#[utoipa::path(
    put,
    path = "/api/integrations/{group}",
    params(("group" = String, Path, description = "mail, smtp, caldav or push")),
    request_body = SettingsBody,
    responses(
        (status = 200, description = "Saved and applied", body = IntegrationsResponse),
        (status = 400, description = "A setting is not valid", body = ErrorResponse),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn put_integration(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Path(name): Path<String>,
    Json(body): Json<SettingsBody>,
) -> Result<Json<IntegrationsResponse>, AppError> {
    let group = group_from(&name)?;
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    let problems = problems_of(&state, group, &body, &overrides)?;
    if !problems.is_empty() {
        return Err(AppError::BadRequest(problems.join("; ")));
    }
    save_group(
        &state.pool,
        &state.secrets,
        group,
        &body.settings,
        &body.secrets,
    )
    .await?;
    state.reload_integrations().await?;
    Ok(Json(all_groups(&state).await?))
}

#[utoipa::path(
    delete,
    path = "/api/integrations/{group}",
    params(("group" = String, Path, description = "mail, smtp, caldav or push")),
    responses(
        (status = 200, description = "Forgotten; `.env` values apply again", body = IntegrationsResponse),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn delete_integration(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Path(name): Path<String>,
) -> Result<Json<IntegrationsResponse>, AppError> {
    let group = group_from(&name)?;
    clear_group(&state.pool, group).await?;
    state.reload_integrations().await?;
    Ok(Json(all_groups(&state).await?))
}

// --------------------------------------------------------------------- test --

#[utoipa::path(
    post,
    path = "/api/integrations/mail/test",
    request_body = SettingsBody,
    responses(
        (status = 200, description = "How the mail check went (a failed check is still a 200)", body = ProbeReport),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn test_mail(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Json(body): Json<SettingsBody>,
) -> Result<Json<ProbeReport>, AppError> {
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    let cfg = ImapConfig::from_lookup(candidate(Group::Mail, &body, &overrides));
    if !cfg.is_configured() {
        return Err(AppError::BadRequest(
            "Enter the server, user name and password first.".into(),
        ));
    }
    let host = cfg.host.clone().unwrap_or_default();
    if let Err(failure) = resolve_allowed(&host, cfg.port).await {
        return Ok(Json(ProbeReport::failed(failure)));
    }
    Ok(Json(probe_imap(&ImapClient::from_config(&cfg)).await))
}

#[utoipa::path(
    post,
    path = "/api/integrations/smtp/test",
    request_body = SettingsBody,
    responses(
        (status = 200, description = "How the digest server check went; nothing is sent", body = ProbeReport),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn test_smtp(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Json(body): Json<SettingsBody>,
) -> Result<Json<ProbeReport>, AppError> {
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    let cfg = SmtpConfig::from_lookup(candidate(Group::Smtp, &body, &overrides));
    let Some(host) = cfg.host.clone() else {
        return Err(AppError::BadRequest("Enter the server first.".into()));
    };
    if let Err(failure) = resolve_allowed(&host, cfg.port).await {
        return Ok(Json(ProbeReport::failed(failure)));
    }
    Ok(Json(probe_smtp(&cfg).await))
}

// --------------------------------------------------------------- push keys --

#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct GeneratePushRequest {
    /// `mailto:` or `https:` contact for push services. Defaults to your
    /// sign-in address when that is an email.
    pub subject: Option<String>,
    /// Replace keys that already exist. Every phone must then turn alerts on
    /// again, so this is never the default.
    #[serde(default)]
    pub rotate: bool,
}

#[utoipa::path(
    post,
    path = "/api/integrations/push/generate",
    request_body = GeneratePushRequest,
    responses(
        (status = 200, description = "Keys made and applied", body = IntegrationsResponse),
        (status = 401, description = "Locked", body = ErrorResponse),
        (status = 409, description = "Keys exist already, or no contact address", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn generate_push_keys(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Json(req): Json<GeneratePushRequest>,
) -> Result<Json<IntegrationsResponse>, AppError> {
    if state.integrations().web_push_cfg.is_configured() && !req.rotate {
        return Err(AppError::ConflictCode(
            "PUSH_ALREADY_SET",
            "Alert keys already exist. Replacing them means every phone turns alerts on again."
                .into(),
        ));
    }
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    let subject = req
        .subject
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| overrides.lookup("VAPID_SUBJECT"))
        .or_else(|| {
            state
                .config
                .allowed_auth_user
                .as_deref()
                .filter(|login| is_single_email(login))
                .map(|login| format!("mailto:{login}"))
        });
    let Some(subject) = subject else {
        return Err(AppError::ConflictCode(
            "PUSH_SUBJECT_NEEDED",
            "Enter an email address for push services to reach you.".into(),
        ));
    };
    let subject = if subject.starts_with("mailto:") || subject.starts_with("https://") {
        subject
    } else {
        format!("mailto:{subject}")
    };
    let (public, private) = generate_vapid_keypair();
    let plain = BTreeMap::from([
        ("VAPID_PUBLIC_KEY".to_string(), public),
        ("VAPID_SUBJECT".to_string(), subject),
    ]);
    let secrets = BTreeMap::from([("VAPID_PRIVATE_KEY".to_string(), private)]);
    let body = SettingsBody {
        settings: plain.clone(),
        secrets: secrets.clone(),
    };
    let problems = problems_of(&state, Group::Push, &body, &overrides)?;
    if !problems.is_empty() {
        return Err(AppError::BadRequest(problems.join("; ")));
    }
    save_group(&state.pool, &state.secrets, Group::Push, &plain, &secrets).await?;
    state.reload_integrations().await?;
    Ok(Json(all_groups(&state).await?))
}

// ------------------------------------------------------------ calendar login --

#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProvisionRequest {
    /// The https address phones use for the calendar. Defaults to this
    /// address's host on port 5232.
    pub public_url: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProvisionResponse {
    pub groups: Vec<GroupView>,
    pub public_url: String,
    /// The one command that needs the Mac: serve the calendar over https.
    pub tailscale_command: String,
}

async fn wait_for_login(state: &AppState) -> Result<(), AppError> {
    // Radicale re-reads its login file on use; give it a moment on first try.
    let mut last = None;
    for _ in 0..5 {
        match state.caldav().ensure_collections().await {
            Ok(()) => return Ok(()),
            Err(err) => last = Some(err),
        }
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    }
    tracing::info!(error = ?last, "calendar login was not accepted");
    Err(AppError::ConflictCode(
        "CALDAV_LOGIN_UNCONFIRMED",
        "The login was created but the calendar server did not accept it yet. Try again in a moment.".into(),
    ))
}

async fn provision_with(
    state: &AppState,
    headers: &HeaderMap,
    req: ProvisionRequest,
    auth_file: &std::path::Path,
    confirm: bool,
) -> Result<ProvisionResponse, AppError> {
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    let username = overrides
        .lookup("RADICALE_USERNAME")
        .filter(|u| calendar_login::valid_username(u))
        .unwrap_or_else(|| calendar_login::DEFAULT_USERNAME.to_string());
    let url = overrides
        .lookup("RADICALE_URL")
        .unwrap_or_else(|| calendar_login::DEFAULT_URL.to_string());
    let public_url = req
        .public_url
        .map(|u| u.trim().trim_end_matches('/').to_string())
        .filter(|u| !u.is_empty())
        .or_else(|| overrides.lookup("RADICALE_PUBLIC_URL"))
        .or_else(|| {
            headers
                .get(header::HOST)
                .and_then(|h| h.to_str().ok())
                .and_then(calendar_login::public_url_from_host)
        })
        .ok_or_else(|| AppError::BadRequest("Enter the https address for your calendar.".into()))?;
    if !public_url.starts_with("https://") || reqwest::Url::parse(&public_url).is_err() {
        return Err(AppError::BadRequest(
            "The calendar address must be an https address.".into(),
        ));
    }

    let password = calendar_login::generate_password()?;
    let hash = {
        let password = password.clone();
        tokio::task::spawn_blocking(move || calendar_login::hash_password(&password))
            .await
            .map_err(|_| AppError::Internal(anyhow::anyhow!("hashing task failed")))??
    };
    calendar_login::write_users_file(auth_file, &username, &hash)?;

    let plain = BTreeMap::from([
        ("RADICALE_URL".to_string(), url),
        ("RADICALE_USERNAME".to_string(), username),
        ("RADICALE_PUBLIC_URL".to_string(), public_url.clone()),
    ]);
    let secrets = BTreeMap::from([("RADICALE_PASSWORD".to_string(), password)]);
    let body = SettingsBody {
        settings: plain.clone(),
        secrets: secrets.clone(),
    };
    let problems = problems_of(state, Group::Caldav, &body, &overrides)?;
    if !problems.is_empty() {
        return Err(AppError::BadRequest(problems.join("; ")));
    }
    save_group(&state.pool, &state.secrets, Group::Caldav, &plain, &secrets).await?;
    state.reload_integrations().await?;
    if confirm {
        wait_for_login(state).await?;
    }
    Ok(ProvisionResponse {
        groups: all_groups(state).await?.groups,
        public_url,
        tailscale_command: calendar_login::tailscale_command(),
    })
}

#[utoipa::path(
    post,
    path = "/api/integrations/caldav/provision",
    request_body = ProvisionRequest,
    responses(
        (status = 200, description = "Calendar login made, saved and checked. It replaces any earlier calendar password, so phones need the profile again", body = ProvisionResponse),
        (status = 401, description = "Locked", body = ErrorResponse),
        (status = 409, description = "The login folder is not mounted, or the server did not accept the login yet", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn provision_caldav(
    UserState(state): UserState,
    _unlocked: Unlocked,
    headers: HeaderMap,
    Json(req): Json<ProvisionRequest>,
) -> Result<Json<ProvisionResponse>, AppError> {
    let path = calendar_login::auth_file_path();
    Ok(Json(
        provision_with(&state, &headers, req, &path, true).await?,
    ))
}

#[utoipa::path(
    get,
    path = "/api/integrations/caldav/profile.mobileconfig",
    responses(
        (status = 200, description = "An Apple configuration profile that adds Calendar and Reminders. It holds the calendar password, so it needs the unlock and is never cached", content_type = "application/x-apple-aspen-config", body = String),
        (status = 401, description = "Locked", body = ErrorResponse),
        (status = 409, description = "No calendar login yet", body = ErrorResponse)
    ),
    tag = "integrations"
)]
pub async fn caldav_profile(
    UserState(state): UserState,
    _unlocked: Unlocked,
) -> Result<Response, AppError> {
    let overrides = load_overrides(&state.pool, &state.secrets).await?;
    let (Some(username), Some(password)) = (
        overrides.lookup("RADICALE_USERNAME"),
        overrides.lookup("RADICALE_PASSWORD"),
    ) else {
        return Err(AppError::ConflictCode(
            "CALDAV_NOT_SET",
            "Make the calendar login first.".into(),
        ));
    };
    let Some(public_url) = overrides.lookup("RADICALE_PUBLIC_URL") else {
        return Err(AppError::ConflictCode(
            "CALDAV_PUBLIC_URL_MISSING",
            "Make the calendar login first so it has an address.".into(),
        ));
    };
    let xml = calendar_login::mobileconfig(&ProfileInput {
        public_url: &public_url,
        username: &username,
        password: &password,
    })?;
    let mut response = xml.into_response();
    let h = response.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-apple-aspen-config"),
    );
    h.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"career-os-calendar.mobileconfig\""),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{get, post};
    axum::Router::new()
        .route("/api/setup/detect/mail", post(detect_mail_settings))
        .route("/api/integrations", get(list_integrations))
        .route(
            "/api/integrations/{group}",
            axum::routing::put(put_integration).delete(delete_integration),
        )
        .route("/api/integrations/mail/test", post(test_mail))
        .route("/api/integrations/smtp/test", post(test_smtp))
        .route("/api/integrations/push/generate", post(generate_push_keys))
        .route("/api/integrations/caldav/provision", post(provision_caldav))
        .route(
            "/api/integrations/caldav/profile.mobileconfig",
            get(caldav_profile),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    detect_mail_settings,
    list_integrations,
    put_integration,
    delete_integration,
    test_mail,
    test_smtp,
    generate_push_keys,
    provision_caldav,
    caldav_profile
))]
pub struct Doc;

#[cfg(test)]
#[allow(unused_must_use)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::onboarding::probe::Failure;
    use crate::{ai::mock::MockAiProvider, config::AppConfig, db::init_pool};

    const PLANTED: &str = "planted-secret-value-123";

    async fn state() -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider))
    }

    fn unlocked() -> Unlocked {
        Unlocked { seconds_left: 900 }
    }

    fn map(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    async fn put(
        state: &AppState,
        group: &str,
        body: SettingsBody,
    ) -> Result<Json<IntegrationsResponse>, AppError> {
        put_integration(
            UserState(state.clone()),
            unlocked(),
            Path(group.into()),
            Json(body),
        )
        .await
    }

    fn mail_body(host: &str, password: Option<&str>) -> SettingsBody {
        SettingsBody {
            settings: map(&[("IMAP_HOST", host), ("IMAP_USER", "you@example.com")]),
            secrets: password
                .map(|p| map(&[("IMAP_PASSWORD", p)]))
                .unwrap_or_default(),
        }
    }

    #[tokio::test]
    async fn saving_mail_applies_at_once_and_no_response_holds_the_secret() {
        let state = state().await;
        assert!(!state.imap().is_configured());
        let saved = put(&state, "mail", mail_body("imap.example.com", Some(PLANTED)))
            .await
            .unwrap();
        assert!(state.imap().is_configured());
        let mail = saved
            .0
            .groups
            .iter()
            .find(|g| g.name == Group::Mail)
            .unwrap();
        assert!(mail.configured && mail.saved_in_app);
        let password = mail
            .settings
            .iter()
            .find(|s| s.key == "IMAP_PASSWORD")
            .unwrap();
        assert!(password.secret && password.set && password.value.is_none());
        assert_eq!(password.source, Source::App);

        let listed = list_integrations(UserState(state.clone())).await.unwrap();
        let json = serde_json::to_string(&listed.0).unwrap();
        assert!(!json.contains(PLANTED), "secret leaked: {json}");
        assert!(json.contains("imap.example.com"));
        assert!(!serde_json::to_string(&saved.0).unwrap().contains(PLANTED));
    }

    #[tokio::test]
    async fn editing_a_host_keeps_the_saved_password() {
        let state = state().await;
        put(&state, "mail", mail_body("imap.example.com", Some(PLANTED)))
            .await
            .unwrap();
        put(&state, "mail", mail_body("imap.other.example.com", None))
            .await
            .unwrap();
        let cfg = state.integrations().imap_cfg.clone();
        assert_eq!(cfg.host.as_deref(), Some("imap.other.example.com"));
        assert_eq!(cfg.password.as_deref(), Some(PLANTED));
        assert!(state.imap().is_configured());
    }

    #[tokio::test]
    async fn bad_input_is_refused_and_nothing_is_saved() {
        let state = state().await;
        for host in [
            "localhost",
            "127.0.0.1",
            "169.254.169.254",
            "imap.localhost",
            "has space",
        ] {
            let err = put(&state, "mail", mail_body(host, Some(PLANTED)))
                .await
                .unwrap_err();
            assert!(matches!(err, AppError::BadRequest(_)), "{host}");
        }
        // An unknown setting name, an unknown connection, a half-set mail login.
        let mut odd = mail_body("imap.example.com", Some(PLANTED));
        odd.settings.insert("DATABASE_URL".into(), "x".into());
        assert!(put(&state, "mail", odd).await.is_err());
        assert!(matches!(
            put(&state, "nope", SettingsBody::default())
                .await
                .unwrap_err(),
            AppError::NotFound(_)
        ));
        let half = SettingsBody {
            settings: map(&[("IMAP_HOST", "imap.example.com")]),
            secrets: BTreeMap::new(),
        };
        assert!(put(&state, "mail", half).await.is_err());
        let saved: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM integration_config")
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(saved, 0);
        assert!(!state.imap().is_configured());
    }

    #[tokio::test]
    async fn clearing_falls_back_to_env() {
        let state = state().await;
        put(&state, "mail", mail_body("imap.example.com", Some(PLANTED)))
            .await
            .unwrap();
        delete_integration(UserState(state.clone()), unlocked(), Path("mail".into()))
            .await
            .unwrap();
        assert!(!state.imap().is_configured());
    }

    #[tokio::test]
    async fn the_mail_test_refuses_this_machine_and_never_echoes_input() {
        let state = state().await;
        let report = test_mail(
            UserState(state.clone()),
            unlocked(),
            Json(mail_body("127.0.0.1", Some(PLANTED))),
        )
        .await
        .unwrap()
        .0;
        assert!(!report.ok);
        assert_eq!(report.failure, Some(Failure::Refused));
        let json = serde_json::to_string(&report).unwrap();
        assert!(!json.contains(PLANTED) && !json.contains("127.0.0.1"));
        // Nothing to test yet.
        let empty = test_mail(
            UserState(state.clone()),
            unlocked(),
            Json(SettingsBody::default()),
        )
        .await;
        assert!(matches!(empty.unwrap_err(), AppError::BadRequest(_)));
        let smtp = test_smtp(
            UserState(state.clone()),
            unlocked(),
            Json(SettingsBody {
                settings: map(&[("SMTP_HOST", "169.254.169.254")]),
                secrets: BTreeMap::new(),
            }),
        )
        .await;
        // Refused by the host policy when it is read, before any connection.
        assert!(smtp.is_err() || smtp.unwrap().0.failure == Some(Failure::Refused));
    }

    #[tokio::test]
    async fn detecting_a_known_provider_needs_no_network() {
        let state = state().await;
        let found = detect_mail_settings(
            UserState(state),
            Json(DetectMailRequest {
                email: format!("you@{}", "icloud.com"),
            }),
        )
        .await
        .unwrap()
        .0
        .settings
        .unwrap();
        assert_eq!(found.imap_host, "imap.mail.me.com");
    }

    #[tokio::test]
    async fn push_keys_are_made_once_and_the_private_key_stays_inside() {
        let state = state().await;
        let no_subject = generate_push_keys(
            UserState(state.clone()),
            unlocked(),
            Json(GeneratePushRequest::default()),
        )
        .await;
        assert!(matches!(
            no_subject.unwrap_err(),
            AppError::ConflictCode("PUSH_SUBJECT_NEEDED", _)
        ));

        let made = generate_push_keys(
            UserState(state.clone()),
            unlocked(),
            Json(GeneratePushRequest {
                subject: Some("you@example.com".into()),
                rotate: false,
            }),
        )
        .await
        .unwrap();
        assert!(state.push().is_some());
        let private = state
            .integrations()
            .web_push_cfg
            .vapid_private_key
            .clone()
            .unwrap();
        let json = serde_json::to_string(&made.0).unwrap();
        assert!(!json.contains(&private), "private key leaked");
        let public = state
            .integrations()
            .web_push_cfg
            .vapid_public_key
            .clone()
            .unwrap();
        assert!(json.contains(&public));
        assert_eq!(
            state.integrations().web_push_cfg.vapid_subject.as_deref(),
            Some("mailto:you@example.com")
        );

        // A second call keeps the keys unless asked to rotate.
        let again = generate_push_keys(
            UserState(state.clone()),
            unlocked(),
            Json(GeneratePushRequest::default()),
        )
        .await;
        assert!(matches!(
            again.unwrap_err(),
            AppError::ConflictCode("PUSH_ALREADY_SET", _)
        ));
        generate_push_keys(
            UserState(state.clone()),
            unlocked(),
            Json(GeneratePushRequest {
                subject: None,
                rotate: true,
            }),
        )
        .await
        .unwrap();
        let rotated = state
            .integrations()
            .web_push_cfg
            .vapid_public_key
            .clone()
            .unwrap();
        assert_ne!(rotated, public);
    }
    #[tokio::test]
    async fn every_route_that_writes_or_tests_refuses_a_locked_request() {
        use axum::{
            body::Body,
            http::{header, Method, Request, StatusCode},
        };
        use tower::ServiceExt;

        let state = state().await;
        let app = router().with_state(state.clone());
        let body = serde_json::to_string(&serde_json::json!({
            "settings": {"IMAP_HOST": "imap.example.com", "IMAP_USER": "you@example.com"},
            "secrets": {"IMAP_PASSWORD": PLANTED}
        }))
        .unwrap();
        let call = |method: Method, uri: &str, cookie: Option<String>| {
            let mut req = Request::builder()
                .method(method)
                .uri(uri)
                .header(header::CONTENT_TYPE, "application/json");
            if let Some(c) = cookie {
                req = req.header(header::COOKIE, c);
            }
            req.body(Body::from(body.clone())).unwrap()
        };

        for (method, uri) in [
            (Method::PUT, "/api/integrations/mail"),
            (Method::DELETE, "/api/integrations/mail"),
            (Method::POST, "/api/integrations/mail/test"),
            (Method::POST, "/api/integrations/smtp/test"),
            (Method::POST, "/api/integrations/push/generate"),
            (Method::POST, "/api/integrations/caldav/provision"),
            (Method::GET, "/api/integrations/caldav/profile.mobileconfig"),
        ] {
            let res = app
                .clone()
                .oneshot(call(method.clone(), uri, None))
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{method} {uri}");
        }
        let saved: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM integration_config")
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(saved, 0, "a locked request changed something");

        // Reading stays open, and an unlock lets a write through.
        let read = app
            .clone()
            .oneshot(call(Method::GET, "/api/integrations", None))
            .await
            .unwrap();
        assert_eq!(read.status(), StatusCode::OK);
        let token = crate::account::create_unlock_session(&state.pool)
            .await
            .unwrap();
        let cookie = format!("career_os_unlock={token}");
        let write = app
            .clone()
            .oneshot(call(Method::PUT, "/api/integrations/mail", Some(cookie)))
            .await
            .unwrap();
        assert_eq!(write.status(), StatusCode::OK);
        assert!(state.imap().is_configured());
    }

    fn temp_auth_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("career-os-auth-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn host_headers(host: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, host.parse().unwrap());
        h
    }

    #[tokio::test]
    async fn the_calendar_login_is_made_hashed_saved_and_never_returned() {
        let state = state().await;
        let dir = temp_auth_dir();
        let file = dir.join("users");
        let made = provision_with(
            &state,
            &host_headers("career.example.ts.net"),
            ProvisionRequest::default(),
            &file,
            false,
        )
        .await
        .unwrap();
        assert_eq!(made.public_url, "https://career.example.ts.net:5232");
        assert!(made.tailscale_command.contains("--https=5232"));

        let cfg = state.integrations().caldav_cfg.clone();
        assert!(state.caldav().is_configured());
        assert_eq!(cfg.username.as_deref(), Some("career_os"));
        let password = cfg.password.clone().unwrap();
        // The file holds a hash that matches, and no plain password.
        let written = std::fs::read_to_string(&file).unwrap();
        let (user, hash) = written.trim().split_once(':').unwrap();
        assert_eq!(user, "career_os");
        assert!(bcrypt::verify(&password, hash).unwrap());
        assert!(!written.contains(&password));
        // Nothing the API returns holds the password.
        assert!(!serde_json::to_string(&made).unwrap().contains(&password));
        let listed =
            serde_json::to_string(&list_integrations(UserState(state.clone())).await.unwrap().0)
                .unwrap();
        assert!(!listed.contains(&password));

        // Making it again replaces the password and keeps one line for the user.
        provision_with(
            &state,
            &host_headers("other.example.ts.net"),
            ProvisionRequest::default(),
            &file,
            false,
        )
        .await
        .unwrap();
        let newer = state.integrations().caldav_cfg.password.clone().unwrap();
        assert_ne!(newer, password);
        assert_eq!(std::fs::read_to_string(&file).unwrap().lines().count(), 1);
        // The address chosen first is kept.
        assert_eq!(
            state.integrations().caldav_cfg.public_url.as_deref(),
            Some("https://career.example.ts.net:5232")
        );
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn the_calendar_address_must_be_https_and_the_folder_must_exist() {
        let state = state().await;
        let dir = temp_auth_dir();
        let http = provision_with(
            &state,
            &host_headers("career.example.ts.net"),
            ProvisionRequest {
                public_url: Some("http://career.example.ts.net:5232".into()),
            },
            &dir.join("users"),
            false,
        )
        .await;
        assert!(matches!(http, Err(AppError::BadRequest(_))));
        assert!(!dir.join("users").exists());
        let missing = provision_with(
            &state,
            &host_headers("career.example.ts.net"),
            ProvisionRequest::default(),
            std::path::Path::new("/not/mounted/users"),
            false,
        )
        .await;
        assert!(matches!(
            missing,
            Err(AppError::ConflictCode("CALDAV_AUTH_UNAVAILABLE", _))
        ));
        // A failed write saves nothing.
        assert!(!state.caldav().is_configured());
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn a_login_the_server_does_not_accept_is_reported_plainly() {
        let state = state().await;
        // Nothing listens here, so the check cannot succeed.
        put(
            &state,
            "caldav",
            SettingsBody {
                settings: map(&[
                    ("RADICALE_URL", "http://127.0.0.1:9"),
                    ("RADICALE_USERNAME", "career_os"),
                ]),
                secrets: map(&[("RADICALE_PASSWORD", "x")]),
            },
        )
        .await
        .unwrap();
        let dir = temp_auth_dir();
        let err = provision_with(
            &state,
            &host_headers("career.example.ts.net"),
            ProvisionRequest::default(),
            &dir.join("users"),
            true,
        )
        .await
        .unwrap_err();
        assert!(matches!(
            err,
            AppError::ConflictCode("CALDAV_LOGIN_UNCONFIRMED", _)
        ));
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn the_apple_profile_holds_the_login_and_is_never_cached() {
        let state = state().await;
        let none = caldav_profile(UserState(state.clone()), unlocked()).await;
        assert!(matches!(
            none.unwrap_err(),
            AppError::ConflictCode("CALDAV_NOT_SET", _)
        ));

        let dir = temp_auth_dir();
        provision_with(
            &state,
            &host_headers("career.example.ts.net"),
            ProvisionRequest::default(),
            &dir.join("users"),
            false,
        )
        .await
        .unwrap();
        let password = state.integrations().caldav_cfg.password.clone().unwrap();
        let res = caldav_profile(UserState(state.clone()), unlocked())
            .await
            .unwrap();
        assert_eq!(
            res.headers()[header::CONTENT_TYPE],
            "application/x-apple-aspen-config"
        );
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert!(res.headers()[header::CONTENT_DISPOSITION]
            .to_str()
            .unwrap()
            .contains(".mobileconfig"));
        let body = axum::body::to_bytes(res.into_body(), 64 * 1024)
            .await
            .unwrap();
        let xml = String::from_utf8(body.to_vec()).unwrap();
        assert!(xml.contains(&password));
        assert!(xml.contains("career.example.ts.net"));
        std::fs::remove_dir_all(dir).ok();
    }
}
