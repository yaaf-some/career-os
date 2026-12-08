use std::{env, path::PathBuf};

use axum::http::HeaderName;

/// Default identity header: the one `tailscale serve` sets.
pub const DEFAULT_AUTH_USER_HEADER: &str = "Tailscale-User-Login";
/// Env names for the admin login (auth header). The new name wins; the old one
/// still works.
pub const ADMIN_LOGIN_VAR: &str = "ALLOWED_AUTH_USER";
pub const ADMIN_LOGIN_VAR_OLD: &str = "ALLOWED_TAILSCALE_USER";

#[derive(Debug, Clone)]
pub struct AppConfig {
    // ---- Server & storage ----
    pub bind_addr: String,
    pub database_url: String,
    pub static_dir: Option<String>,
    pub data_dir: PathBuf,
    pub cors_origin: Option<String>,
    pub scheduler_enabled: bool,
    pub profile_summary: Option<String>,

    // ---- Access & encryption ----
    /// The admin's login (`ALLOWED_AUTH_USER`, or the older
    /// `ALLOWED_TAILSCALE_USER`).
    pub allowed_auth_user: Option<String>,
    /// Which env name `allowed_auth_user` came from, for error messages.
    pub allowed_auth_user_var: &'static str,
    /// `AUTH_USER_HEADER` (auth header): the request header that carries the
    /// caller's login. Only set it to a header the proxy in front always
    /// replaces (see `docs/trust.md`).
    pub auth_user_header: HeaderName,
    /// An env problem found while reading the config (an invalid header name,
    /// two different admin logins). `validate_startup` refuses to start.
    pub env_error: Option<String>,
    pub token_encryption_key: Option<String>,
    /// `CAREER_OS_AUTH_OPEN` (JOB-15): every request acts as the admin, with no
    /// login check. Local tests and dev only; refused unless bound to loopback.
    /// `Default` (unit tests) has it on; `from_env` has it off unless set.
    pub auth_open: bool,
    /// `CAREER_OS_TEST_LOGINS` (JOB-15): accept `example.com`-style logins.
    /// E2E only; refused unless bound to loopback.
    pub test_logins: bool,

    // ---- AI ----
    pub ai_demo_mode: bool,
    /// Local model settings (local AI). `AI_LOCAL_URL` unset means AI is off.
    pub ai_local: LocalAiConfig,

    // ---- Discovery & scanner ----
    pub discovery: DiscoveryRunConfig,
    /// Fit engine run settings: `FIT_MODE` and `FIT_BATCH_SIZE`.
    pub fit: FitRunConfig,

    // ---- Radicale CalDAV ----
    pub caldav: CaldavConfig,

    // ---- IMAP Apple Mail & Tiered Alerting ----
    pub imap: ImapConfig,
    pub web_push: WebPushConfig,
    pub smtp: SmtpConfig,
}

pub const DEFAULT_CALDAV_EVENTS_COLLECTION: &str = "interviews";
pub const DEFAULT_CALDAV_TODOS_COLLECTION: &str = "followups";
pub const DEFAULT_CALDAV_SYNC_INTERVAL_MINUTES: u64 = 15;
pub const DEFAULT_CALDAV_ALARM_INTERVIEW_MINUTES: [i64; 2] = [60, 15];
pub const DEFAULT_CALDAV_ALARM_PREP_MINUTES: [i64; 1] = [15];
pub const DEFAULT_IMAP_PORT: u16 = 993;
pub const DEFAULT_IMAP_INBOX_MAILBOX: &str = "INBOX";
pub const DEFAULT_SMTP_PORT: u16 = 587;
pub const DEFAULT_SMTP_DIGEST_UTC_MINUTE: u16 = 13 * 60;

/// Self-hosted Radicale CalDAV connection and sync settings.
#[derive(Clone, PartialEq, Eq)]
pub struct CaldavConfig {
    /// Internal Radicale base URL, e.g. `http://radicale:5232`.
    pub url: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    /// Calendar collection holding `VEVENT` interviews and prep blocks.
    pub events_collection: String,
    /// Task list collection holding `VTODO` follow-up reminders.
    pub todos_collection: String,
    /// Optional tailnet HTTPS URL displayed in Settings for Apple onboarding.
    pub public_url: Option<String>,
    /// Minutes between background CalDAV sync runs (`1..=1440`, default `15`).
    pub sync_interval_minutes: u64,
    /// Lead-time minutes for `interview` `VALARM` triggers (default `[60, 15]`).
    pub alarm_interview_minutes: Vec<i64>,
    /// Lead-time minutes for `prep` `VALARM` triggers (default `[15]`).
    pub alarm_prep_minutes: Vec<i64>,
    /// Non-blocking configuration problems that keep CalDAV off until fixed.
    pub problems: Vec<String>,
}

impl std::fmt::Debug for CaldavConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CaldavConfig")
            .field("url", &self.url)
            .field("username", &self.username)
            .field("password", &self.password.as_ref().map(|_| "[redacted]"))
            .field("events_collection", &self.events_collection)
            .field("todos_collection", &self.todos_collection)
            .field("public_url", &self.public_url)
            .field("sync_interval_minutes", &self.sync_interval_minutes)
            .field("alarm_interview_minutes", &self.alarm_interview_minutes)
            .field("alarm_prep_minutes", &self.alarm_prep_minutes)
            .field("problems", &self.problems)
            .finish()
    }
}

impl Default for CaldavConfig {
    fn default() -> Self {
        Self {
            url: None,
            username: None,
            password: None,
            events_collection: DEFAULT_CALDAV_EVENTS_COLLECTION.to_string(),
            todos_collection: DEFAULT_CALDAV_TODOS_COLLECTION.to_string(),
            public_url: None,
            sync_interval_minutes: DEFAULT_CALDAV_SYNC_INTERVAL_MINUTES,
            alarm_interview_minutes: DEFAULT_CALDAV_ALARM_INTERVIEW_MINUTES.to_vec(),
            alarm_prep_minutes: DEFAULT_CALDAV_ALARM_PREP_MINUTES.to_vec(),
            problems: Vec::new(),
        }
    }
}

impl CaldavConfig {
    pub fn from_env() -> Self {
        Self::from_lookup(env_non_empty)
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let mut config = Self::default();
        if let Some(raw_url) = get("RADICALE_URL") {
            match parse_http_base_url(&raw_url) {
                Some(clean) => config.url = Some(clean),
                None => config
                    .problems
                    .push("RADICALE_URL: expected an http:// or https:// URL".into()),
            }
        }
        config.username = get("RADICALE_USERNAME").and_then(|u| {
            let trimmed = u.trim().to_string();
            if trimmed.is_empty() || trimmed.contains(['/', '\\', ':', '?', '#']) {
                config
                    .problems
                    .push("RADICALE_USERNAME: invalid username characters".into());
                None
            } else {
                Some(trimmed)
            }
        });
        config.password = get("RADICALE_PASSWORD");
        if config.url.is_some() && (config.username.is_none() || config.password.is_none()) {
            config.problems.push(
                "RADICALE_USERNAME and RADICALE_PASSWORD are required when RADICALE_URL is set"
                    .into(),
            );
        }

        if let Some(raw_events) = get("RADICALE_EVENTS_COLLECTION") {
            match sanitize_collection_slug(&raw_events) {
                Some(slug) => config.events_collection = slug,
                None => config
                    .problems
                    .push("RADICALE_EVENTS_COLLECTION: expected a single path segment".into()),
            }
        }
        if let Some(raw_todos) = get("RADICALE_TODOS_COLLECTION") {
            match sanitize_collection_slug(&raw_todos) {
                Some(slug) => config.todos_collection = slug,
                None => config
                    .problems
                    .push("RADICALE_TODOS_COLLECTION: expected a single path segment".into()),
            }
        }
        if config.events_collection == config.todos_collection {
            config.problems.push(
                "RADICALE_EVENTS_COLLECTION and RADICALE_TODOS_COLLECTION must be distinct".into(),
            );
        }

        if let Some(raw_public) = get("RADICALE_PUBLIC_URL") {
            match parse_http_base_url(&raw_public) {
                Some(clean) => config.public_url = Some(clean),
                None => config
                    .problems
                    .push("RADICALE_PUBLIC_URL: expected an http:// or https:// URL".into()),
            }
        }

        if let Some(raw_interval) = get("CALDAV_SYNC_INTERVAL_MINUTES") {
            match raw_interval.trim().parse::<u64>() {
                Ok(mins) => config.sync_interval_minutes = mins.clamp(1, 1440),
                Err(_) => config
                    .problems
                    .push("CALDAV_SYNC_INTERVAL_MINUTES: expected an integer (1..=1440)".into()),
            }
        }
        if let Some(raw) = get("CALDAV_ALARM_INTERVIEW_MINUTES") {
            match parse_alarm_minutes(&raw) {
                Some(mins) => config.alarm_interview_minutes = mins,
                None => config.problems.push(
                    "CALDAV_ALARM_INTERVIEW_MINUTES: expected comma-separated minutes (0..=10080)"
                        .into(),
                ),
            }
        }
        if let Some(raw) = get("CALDAV_ALARM_PREP_MINUTES") {
            match parse_alarm_minutes(&raw) {
                Some(mins) => config.alarm_prep_minutes = mins,
                None => config.problems.push(
                    "CALDAV_ALARM_PREP_MINUTES: expected comma-separated minutes (0..=10080)"
                        .into(),
                ),
            }
        }

        config
    }

    pub fn is_configured(&self) -> bool {
        self.url.is_some()
            && self.username.is_some()
            && self.password.is_some()
            && !self.events_collection.is_empty()
            && !self.todos_collection.is_empty()
            && self.events_collection != self.todos_collection
    }
}

fn parse_http_base_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return None;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    Some(trimmed.trim_end_matches('/').to_string())
}

fn sanitize_collection_slug(raw: &str) -> Option<String> {
    let slug = raw.trim().trim_matches('/');
    if slug.is_empty() || slug == "." || slug == ".." || slug.contains(['/', '\\', '?', '#', ' ']) {
        return None;
    }
    Some(slug.to_string())
}

fn parse_alarm_minutes(raw: &str) -> Option<Vec<i64>> {
    let mut mins = Vec::new();
    for part in raw.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            return None;
        }
        let val = trimmed.parse::<i64>().ok()?;
        if !(0..=10_080).contains(&val) {
            return None;
        }
        if !mins.contains(&val) {
            mins.push(val);
        }
    }
    (!mins.is_empty()).then_some(mins)
}

/// Direct IMAP configuration for Apple Mail sync, Drafts append, and job-alert reading (IMAP / alerts).
/// `password` lives strictly in `.env` and is redacted from `Debug` output.
#[derive(Clone, PartialEq, Eq)]
pub struct ImapConfig {
    pub host: Option<String>,
    pub port: u16,
    pub user: Option<String>,
    pub password: Option<String>,
    pub inbox_mailbox: String,
    pub sent_mailbox: Option<String>,
    pub drafts_mailbox: Option<String>,
    /// Hours between scheduled IMAP mail syncs (`MAIL_SYNC_INTERVAL_HOURS`, 1–168, default 12).
    pub sync_interval_hours: u64,
    /// Optional expected `Authentication-Results` authserv-id for job-alert verification.
    pub auth_serv_id: Option<String>,
    /// Invalid port/host or partial configuration detected at env parse time.
    pub config_errors: Vec<String>,
}

impl std::fmt::Debug for ImapConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ImapConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.user)
            .field("password", &self.password.as_ref().map(|_| "[redacted]"))
            .field("inbox_mailbox", &self.inbox_mailbox)
            .field("sent_mailbox", &self.sent_mailbox)
            .field("drafts_mailbox", &self.drafts_mailbox)
            .field("sync_interval_hours", &self.sync_interval_hours)
            .field("auth_serv_id", &self.auth_serv_id)
            .field("config_errors", &self.config_errors)
            .finish()
    }
}

impl Default for ImapConfig {
    fn default() -> Self {
        Self {
            host: None,
            port: DEFAULT_IMAP_PORT,
            user: None,
            password: None,
            inbox_mailbox: DEFAULT_IMAP_INBOX_MAILBOX.to_string(),
            sent_mailbox: None,
            drafts_mailbox: None,
            sync_interval_hours: DEFAULT_MAIL_SYNC_INTERVAL_HOURS,
            auth_serv_id: None,
            config_errors: Vec::new(),
        }
    }
}

impl ImapConfig {
    pub fn from_env() -> Self {
        Self::from_lookup(env_non_empty)
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let mut config = Self {
            sync_interval_hours: parse_sync_interval(get("MAIL_SYNC_INTERVAL_HOURS").as_deref()),
            ..Self::default()
        };

        if let Some(raw_host) = get("IMAP_HOST") {
            match sanitize_mail_host(&raw_host) {
                Some(host) => config.host = Some(host),
                None => config
                    .config_errors
                    .push("IMAP_HOST: expected a hostname or IP address without scheme".into()),
            }
        }
        if let Some(raw_port) = get("IMAP_PORT") {
            match raw_port.trim().parse::<u16>().ok().filter(|p| *p > 0) {
                Some(port) => config.port = port,
                None => config
                    .config_errors
                    .push("IMAP_PORT: expected a port number between 1 and 65535".into()),
            }
        }
        config.user = get("IMAP_USER").and_then(|u| {
            let clean = strip_header_crlf(&u);
            if clean.is_empty() {
                config
                    .config_errors
                    .push("IMAP_USER: must not be empty or contain control characters".into());
                None
            } else {
                Some(clean)
            }
        });
        config.password = get("IMAP_PASSWORD");

        let any_auth_set =
            config.host.is_some() || config.user.is_some() || config.password.is_some();
        if any_auth_set
            && (config.host.is_none() || config.user.is_none() || config.password.is_none())
        {
            config.config_errors.push(
                "IMAP_HOST, IMAP_USER, and IMAP_PASSWORD must all be set together to enable IMAP"
                    .into(),
            );
        }

        if let Some(raw_inbox) = get("IMAP_INBOX_MAILBOX") {
            let clean = strip_header_crlf(&raw_inbox);
            if clean.is_empty() {
                config
                    .config_errors
                    .push("IMAP_INBOX_MAILBOX: expected a valid mailbox name".into());
            } else {
                config.inbox_mailbox = clean;
            }
        }
        if let Some(raw_sent) = get("IMAP_SENT_MAILBOX") {
            let clean = strip_header_crlf(&raw_sent);
            if !clean.is_empty() {
                config.sent_mailbox = Some(clean);
            }
        }
        if let Some(raw_drafts) = get("IMAP_DRAFTS_MAILBOX") {
            let clean = strip_header_crlf(&raw_drafts);
            if !clean.is_empty() {
                config.drafts_mailbox = Some(clean);
            }
        }
        if let Some(raw_serv_id) = get("IMAP_AUTH_SERV_ID") {
            let clean = strip_header_crlf(&raw_serv_id).to_ascii_lowercase();
            if !clean.is_empty() {
                config.auth_serv_id = Some(clean);
            }
        }

        config
    }

    pub fn is_configured(&self) -> bool {
        self.config_errors.is_empty()
            && self.host.is_some()
            && self.user.is_some()
            && self.password.is_some()
    }

    pub fn validate(&self, auth_open: bool, test_logins: bool) -> Result<(), String> {
        if !self.config_errors.is_empty() {
            return Err(self.config_errors.join("; "));
        }
        if !auth_open && !test_logins {
            if let Some(user) = self.user.as_deref() {
                if is_placeholder_login(user) {
                    return Err(
                        "IMAP_USER is a placeholder address; set it to your real mailbox login"
                            .into(),
                    );
                }
            }
            if let Some(host) = self.host.as_deref() {
                if is_placeholder_host(host) {
                    return Err(
                        "IMAP_HOST is a placeholder hostname; set it to your real IMAP server"
                            .into(),
                    );
                }
            }
        }
        Ok(())
    }
}

/// Pure-Rust VAPID Web Push configuration (alerts).
/// `vapid_private_key` lives strictly in `.env` and is redacted from `Debug` output.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct WebPushConfig {
    pub vapid_public_key: Option<String>,
    pub vapid_private_key: Option<String>,
    pub vapid_subject: Option<String>,
    pub config_errors: Vec<String>,
}

impl std::fmt::Debug for WebPushConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WebPushConfig")
            .field("vapid_public_key", &self.vapid_public_key)
            .field(
                "vapid_private_key",
                &self.vapid_private_key.as_ref().map(|_| "[redacted]"),
            )
            .field("vapid_subject", &self.vapid_subject)
            .field("config_errors", &self.config_errors)
            .finish()
    }
}

impl WebPushConfig {
    pub fn from_env(allowed_auth_user: Option<&str>) -> Self {
        Self::from_lookup(env_non_empty, allowed_auth_user)
    }

    pub fn from_lookup(
        get: impl Fn(&str) -> Option<String>,
        allowed_auth_user: Option<&str>,
    ) -> Self {
        let mut config = Self {
            vapid_public_key: get("VAPID_PUBLIC_KEY"),
            vapid_private_key: get("VAPID_PRIVATE_KEY"),
            vapid_subject: get("VAPID_SUBJECT"),
            config_errors: Vec::new(),
        };

        if config.vapid_subject.is_none() {
            if let Some(login) = allowed_auth_user
                .map(str::trim)
                .filter(|s| is_single_email(s))
            {
                config.vapid_subject = Some(format!("mailto:{login}"));
            }
        }

        match (&config.vapid_public_key, &config.vapid_private_key) {
            (Some(_), None) | (None, Some(_)) => {
                config.config_errors.push(
                    "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must both be set together".into(),
                );
            }
            (Some(pub_b64), Some(priv_b64)) => {
                if let Err(reason) = validate_vapid_pair(pub_b64, priv_b64) {
                    config.config_errors.push(reason);
                }
                match config.vapid_subject.as_deref() {
                    Some(subj) if is_valid_vapid_subject(subj) => {}
                    _ => config.config_errors.push(
                        "VAPID_SUBJECT must be a mailto:... or https://... URI when VAPID keys are set"
                            .into(),
                    ),
                }
            }
            (None, None) => {}
        }

        config
    }

    pub fn is_configured(&self) -> bool {
        self.config_errors.is_empty()
            && self.vapid_public_key.is_some()
            && self.vapid_private_key.is_some()
            && self.vapid_subject.is_some()
    }

    pub fn validate(&self) -> Result<(), String> {
        if !self.config_errors.is_empty() {
            return Err(self.config_errors.join("; "));
        }
        Ok(())
    }
}

/// Generates a fresh P-256 VAPID keypair encoded as unpadded base64url strings:
/// `(VAPID_PUBLIC_KEY [65-byte SEC1], VAPID_PRIVATE_KEY [32-byte raw scalar])`.
pub fn generate_vapid_keypair() -> (String, String) {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use p256::{
        elliptic_curve::{sec1::ToSec1Point, Generate},
        SecretKey,
    };

    let secret = SecretKey::generate();
    let priv_b64 = URL_SAFE_NO_PAD.encode(secret.to_bytes());
    let pub_b64 = URL_SAFE_NO_PAD.encode(secret.public_key().to_sec1_point(false).as_bytes());
    (pub_b64, priv_b64)
}

fn validate_vapid_pair(pub_b64: &str, priv_b64: &str) -> Result<(), String> {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use p256::{elliptic_curve::sec1::ToSec1Point, PublicKey, SecretKey};

    let priv_bytes = URL_SAFE_NO_PAD.decode(priv_b64.trim()).map_err(|_| {
        "VAPID_PRIVATE_KEY must be valid base64url (unpadded 32-byte P-256 scalar)".to_string()
    })?;
    if priv_bytes.len() != 32 {
        return Err("VAPID_PRIVATE_KEY must decode to 32 bytes".into());
    }
    let secret = SecretKey::from_slice(&priv_bytes)
        .map_err(|_| "VAPID_PRIVATE_KEY is not a valid P-256 private key".to_string())?;

    let pub_bytes = URL_SAFE_NO_PAD.decode(pub_b64.trim()).map_err(|_| {
        "VAPID_PUBLIC_KEY must be valid base64url (unpadded 65-byte SEC1 key)".to_string()
    })?;
    if pub_bytes.len() != 65 || pub_bytes[0] != 0x04 {
        return Err("VAPID_PUBLIC_KEY must decode to a 65-byte uncompressed SEC1 point".into());
    }
    let public = PublicKey::from_sec1_bytes(&pub_bytes)
        .map_err(|_| "VAPID_PUBLIC_KEY is not a valid P-256 public key".to_string())?;

    if secret.public_key().to_sec1_point(false).as_bytes() != public.to_sec1_point(false).as_bytes()
    {
        return Err("VAPID_PUBLIC_KEY does not match VAPID_PRIVATE_KEY".into());
    }
    Ok(())
}

fn is_valid_vapid_subject(subject: &str) -> bool {
    let trimmed = subject.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    if let Some(email) = trimmed.strip_prefix("mailto:") {
        return is_single_email(email);
    }
    reqwest::Url::parse(trimmed).is_ok_and(|u| u.scheme() == "https" && u.host_str().is_some())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SmtpTlsMode {
    #[default]
    Starttls,
    Smtps,
}

/// Optional owner-only SMTP morning digest configuration (IMAP / alerts, ADR-011).
/// `password` lives strictly in `.env` and is redacted from `Debug` output.
#[derive(Clone, PartialEq, Eq)]
pub struct SmtpConfig {
    pub digest_enabled: bool,
    pub host: Option<String>,
    pub port: u16,
    pub tls_mode: SmtpTlsMode,
    pub user: Option<String>,
    pub password: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    /// `SMTP_DIGEST_UTC` (`HH:MM`), in minutes after midnight UTC (default `13:00`).
    pub digest_utc_minute: u16,
    pub send_empty: bool,
    pub config_errors: Vec<String>,
}

impl std::fmt::Debug for SmtpConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SmtpConfig")
            .field("digest_enabled", &self.digest_enabled)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("tls_mode", &self.tls_mode)
            .field("user", &self.user)
            .field("password", &self.password.as_ref().map(|_| "[redacted]"))
            .field("from", &self.from)
            .field("to", &self.to)
            .field("digest_utc_minute", &self.digest_utc_minute)
            .field("send_empty", &self.send_empty)
            .field("config_errors", &self.config_errors)
            .finish()
    }
}

impl Default for SmtpConfig {
    fn default() -> Self {
        Self {
            digest_enabled: false,
            host: None,
            port: DEFAULT_SMTP_PORT,
            tls_mode: SmtpTlsMode::Starttls,
            user: None,
            password: None,
            from: None,
            to: None,
            digest_utc_minute: DEFAULT_SMTP_DIGEST_UTC_MINUTE,
            send_empty: false,
            config_errors: Vec::new(),
        }
    }
}

impl SmtpConfig {
    pub fn from_env() -> Self {
        Self::from_lookup(env_non_empty)
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let mut config = Self::default();
        if let Some(raw) = get("SMTP_DIGEST_ENABLED") {
            match parse_bool(&raw) {
                Some(on) => config.digest_enabled = on,
                None => config
                    .config_errors
                    .push("SMTP_DIGEST_ENABLED: expected true or false".into()),
            }
        }
        if let Some(raw_host) = get("SMTP_HOST") {
            match sanitize_mail_host(&raw_host) {
                Some(host) => config.host = Some(host),
                None => config
                    .config_errors
                    .push("SMTP_HOST: expected a hostname or IP address without scheme".into()),
            }
        }
        if let Some(raw_port) = get("SMTP_PORT") {
            match raw_port.trim().parse::<u16>().ok().filter(|p| *p > 0) {
                Some(port) => config.port = port,
                None => config
                    .config_errors
                    .push("SMTP_PORT: expected a port number between 1 and 65535".into()),
            }
        }
        if let Some(raw_mode) = get("SMTP_TLS_MODE") {
            match raw_mode.trim().to_ascii_lowercase().as_str() {
                "starttls" => config.tls_mode = SmtpTlsMode::Starttls,
                "smtps" => config.tls_mode = SmtpTlsMode::Smtps,
                _ => config
                    .config_errors
                    .push("SMTP_TLS_MODE: expected starttls or smtps".into()),
            }
        }
        config.user = get("SMTP_USER").and_then(|u| {
            let clean = strip_header_crlf(&u);
            if clean.is_empty() {
                config
                    .config_errors
                    .push("SMTP_USER: must not be empty or contain control characters".into());
                None
            } else {
                Some(clean)
            }
        });
        config.password = get("SMTP_PASSWORD");
        if config.user.is_some() ^ config.password.is_some() {
            config.config_errors.push(
                "SMTP_USER and SMTP_PASSWORD must both be set together when authenticating".into(),
            );
        }

        if let Some(raw_from) = get("SMTP_FROM") {
            let trimmed = raw_from.trim();
            if is_single_email(trimmed) {
                config.from = Some(trimmed.to_string());
            } else {
                config
                    .config_errors
                    .push("SMTP_FROM: expected a single valid email address".into());
            }
        }
        if let Some(raw_to) = get("SMTP_TO") {
            let trimmed = raw_to.trim();
            if is_single_email(trimmed) {
                config.to = Some(trimmed.to_string());
            } else {
                config
                    .config_errors
                    .push("SMTP_TO: expected a single valid email address".into());
            }
        }
        if let Some(raw_utc) = get("SMTP_DIGEST_UTC") {
            match parse_clock(raw_utc.trim()) {
                Some(min) => config.digest_utc_minute = min,
                None => config
                    .config_errors
                    .push("SMTP_DIGEST_UTC: expected HH:MM in 24-hour UTC time".into()),
            }
        }
        if let Some(raw_empty) = get("SMTP_DIGEST_SEND_EMPTY") {
            match parse_bool(&raw_empty) {
                Some(on) => config.send_empty = on,
                None => config
                    .config_errors
                    .push("SMTP_DIGEST_SEND_EMPTY: expected true or false".into()),
            }
        }

        config
    }

    pub fn is_configured(&self) -> bool {
        self.config_errors.is_empty()
            && self.host.is_some()
            && self.from.is_some()
            && self.to.is_some()
    }

    pub fn validate(&self) -> Result<(), String> {
        if !self.config_errors.is_empty() {
            return Err(self.config_errors.join("; "));
        }
        if self.digest_enabled && !self.is_configured() {
            return Err(
                "SMTP_DIGEST_ENABLED=true requires valid SMTP_HOST, SMTP_FROM, and a single SMTP_TO"
                    .into(),
            );
        }
        Ok(())
    }
}

fn sanitize_mail_host(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains("://")
        || trimmed.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '/' | '\\' | '?' | '#' | '@')
        })
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn strip_header_crlf(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .to_string()
}

pub fn is_single_email(value: &str) -> bool {
    if value.is_empty()
        || value.len() > 320
        || value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "<>(),;:\"[]\\?".contains(c))
    {
        return false;
    }
    let Some((user, domain)) = value.split_once('@') else {
        return false;
    };
    !user.is_empty()
        && domain.contains('.')
        && domain
            .split('.')
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '-'))
        && value.parse::<lettre::Address>().is_ok()
}

fn is_placeholder_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    lower == "imap.example.com"
        || lower == "smtp.example.com"
        || lower == "example.com"
        || lower.ends_with(".example.com")
        || lower.contains("your-")
}

/// The local model (Ollama, native API) and the harness around it (local AI).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalAiConfig {
    /// `AI_LOCAL_PROVIDER`: `ollama` (default) or `llamacpp`.
    pub provider: LocalProviderKind,
    /// `AI_LOCAL_URL`, e.g. `http://host.docker.internal:11434`. Unset: AI off.
    /// For `llamacpp` this is the llama-server base URL, e.g. `http://127.0.0.1:8099`.
    pub url: Option<String>,
    /// `AI_LOCAL_MODEL`, an Ollama tag.
    pub model: String,
    /// `AI_LOCAL_NUM_CTX`: context window sent with every request.
    pub num_ctx: u32,
    /// `AI_LOCAL_TIMEOUT_SECS`: one model call, including a cold load.
    pub timeout_secs: u64,
    /// `LOCAL_LLM_CONCURRENCY`: model calls at once, shared by every user.
    pub concurrency: usize,
    /// `AI_LOCAL_SLOT_WAIT_SECS`: how long an interactive call waits for a slot.
    /// It must outlast the call holding the slot, which can be any task, so it
    /// is sized for the longest one: a tailor reply that uses all 3,072 tokens
    /// at about 23 a second, plus a cold load, is about 140 s.
    pub slot_wait_secs: u64,
    /// `AI_CACHE_TTL_HOURS`: `0` turns the response cache off.
    pub cache_ttl_hours: u64,
    /// `AI_FACTS_TOP_K`: profile facts offered to a tailor run.
    pub facts_top_k: usize,
}

pub const DEFAULT_LOCAL_MODEL: &str = "qwen3.5:9b";
pub const DEFAULT_LOCAL_NUM_CTX: u32 = 8192;

/// Which local server speaks for the model. Both sit behind the same seam.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalProviderKind {
    /// Ollama's native `/api/chat`. The default, so existing setups do not change.
    Ollama,
    /// llama.cpp's `llama-server`, OpenAI-compatible `/v1/chat/completions`.
    LlamaCpp,
    /// A value we do not know. Validation refuses to start; AI stays off if it gets this far.
    Unknown(String),
}

impl LocalProviderKind {
    /// `AI_LOCAL_PROVIDER` is matched case-insensitively, ignoring surrounding spaces.
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ollama" => Self::Ollama,
            "llamacpp" => Self::LlamaCpp,
            _ => Self::Unknown(raw.trim().to_string()),
        }
    }
}

impl Default for LocalAiConfig {
    fn default() -> Self {
        Self {
            provider: LocalProviderKind::Ollama,
            url: None,
            model: DEFAULT_LOCAL_MODEL.to_string(),
            num_ctx: DEFAULT_LOCAL_NUM_CTX,
            timeout_secs: 300,
            concurrency: 1,
            slot_wait_secs: 180,
            cache_ttl_hours: 168,
            facts_top_k: 25,
        }
    }
}

impl LocalAiConfig {
    fn from_env() -> Self {
        Self::from_lookup(env_non_empty)
    }

    fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let d = Self::default();
        let num = |key: &str| get(key).and_then(|v| v.trim().parse::<u64>().ok());
        Self {
            provider: get("AI_LOCAL_PROVIDER")
                .filter(|v| !v.trim().is_empty())
                .map(|v| LocalProviderKind::parse(&v))
                .unwrap_or(d.provider),
            url: get("AI_LOCAL_URL").map(|u| u.trim_end_matches('/').to_string()),
            model: get("AI_LOCAL_MODEL").unwrap_or(d.model),
            num_ctx: num("AI_LOCAL_NUM_CTX")
                .map(|v| v.clamp(2048, 131_072) as u32)
                .unwrap_or(d.num_ctx),
            timeout_secs: num("AI_LOCAL_TIMEOUT_SECS")
                .map(|v| v.clamp(10, 1800))
                .unwrap_or(d.timeout_secs),
            concurrency: num("LOCAL_LLM_CONCURRENCY")
                .map(|v| v.clamp(1, 4) as usize)
                .unwrap_or(d.concurrency),
            slot_wait_secs: num("AI_LOCAL_SLOT_WAIT_SECS")
                .map(|v| v.min(600))
                .unwrap_or(d.slot_wait_secs),
            cache_ttl_hours: num("AI_CACHE_TTL_HOURS")
                .map(|v| v.min(24 * 90))
                .unwrap_or(d.cache_ttl_hours),
            facts_top_k: num("AI_FACTS_TOP_K")
                .map(|v| v.clamp(5, 100) as usize)
                .unwrap_or(d.facts_top_k),
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if let LocalProviderKind::Unknown(name) = &self.provider {
            return Err(format!(
                "AI_LOCAL_PROVIDER={name} is not a provider: use ollama or llamacpp"
            ));
        }
        if is_cloud_model(&self.model) {
            return Err(format!(
                "AI_LOCAL_MODEL={} is an Ollama cloud model: prompts would leave this machine. Use a local model.",
                self.model
            ));
        }
        Ok(())
    }
}

/// Adzuna's API key, from `.env`. It never shows in `Debug` output.
#[derive(Clone, PartialEq, Eq)]
pub struct AdzunaKeys {
    pub id: String,
    pub key: String,
}

impl std::fmt::Debug for AdzunaKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("AdzunaKeys(hidden)")
    }
}

/// The nightly AI-led discovery run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiscoveryRunConfig {
    /// `DISCOVERY_ENABLED`, the kill switch.
    pub enabled: bool,
    /// `DISCOVERY_START_UTC` (`HH:MM`), in minutes after midnight UTC.
    pub start_minute_utc: u16,
    /// `DISCOVERY_WINDOW_MINUTES`: how long a run may take.
    pub window_minutes: u16,
    /// `ADZUNA_APP_ID` and `ADZUNA_APP_KEY`, when both are set.
    pub adzuna: Option<AdzunaKeys>,
    /// Bad settings, which hold discovery off. They name variables, not values.
    pub problems: Vec<String>,
}

impl Default for DiscoveryRunConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            start_minute_utc: 30,
            window_minutes: 120,
            adzuna: None,
            problems: Vec::new(),
        }
    }
}

impl DiscoveryRunConfig {
    fn from_env() -> Self {
        Self::from_lookup(env_non_empty)
    }

    /// A bad value turns discovery off rather than stopping the app: it is off
    /// unless asked for, and a guess could run it at the wrong time.
    fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let mut config = Self::default();
        let mut read = |key: &str, expected: &str, apply: &dyn Fn(&mut Self, &str) -> bool| {
            if let Some(value) = get(key) {
                if !apply(&mut config, value.trim()) {
                    config.problems.push(format!("{key}: expected {expected}"));
                }
            }
        };
        read("DISCOVERY_ENABLED", "true or false", &|c, v| {
            parse_bool(v).map(|on| c.enabled = on).is_some()
        });
        read("DISCOVERY_START_UTC", "a time such as 00:30", &|c, v| {
            parse_clock(v).map(|at| c.start_minute_utc = at).is_some()
        });
        read(
            "DISCOVERY_WINDOW_MINUTES",
            "10 to 360 minutes",
            &|c, v| match v.parse() {
                Ok(minutes @ 10..=360) => {
                    c.window_minutes = minutes;
                    true
                }
                _ => false,
            },
        );
        config.enabled &= config.problems.is_empty();
        let key = |name| get(name).map(|value| value.trim().to_string());
        config.adzuna = key("ADZUNA_APP_ID")
            .zip(key("ADZUNA_APP_KEY"))
            .map(|(id, key)| AdzunaKeys { id, key });
        config
    }
}

/// `HH:MM` as minutes after midnight.
fn parse_clock(text: &str) -> Option<u16> {
    let (hours, minutes) = text.split_once(':')?;
    let part = |digits: &str, limit: u16| {
        let plain = !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit());
        digits.parse::<u16>().ok().filter(|n| plain && *n < limit)
    };
    Some(part(hours, 24)? * 60 + part(minutes, 60)?)
}

pub const DEFAULT_FIT_BATCH_SIZE: u32 = 25;

/// Fit engine run settings. `shadow` (the default) stores fit results
/// and changes no status; `on` lets them rank jobs and drop them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FitRunConfig {
    /// `FIT_MODE`: `shadow` or `on`.
    pub mode: FitMode,
    /// `FIT_BATCH_SIZE`: jobs per scheduled fit batch (above 0).
    pub batch_size: u32,
    /// Bad settings. They name variables, not values. `validate_startup` refuses to start.
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FitMode {
    #[default]
    Shadow,
    On,
}

impl Default for FitRunConfig {
    fn default() -> Self {
        Self {
            mode: FitMode::Shadow,
            batch_size: DEFAULT_FIT_BATCH_SIZE,
            problems: Vec::new(),
        }
    }
}

impl FitRunConfig {
    pub fn from_env() -> Self {
        Self::from_lookup(env_non_empty)
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let mut config = Self::default();
        if let Some(raw) = get("FIT_MODE") {
            match raw.trim().to_ascii_lowercase().as_str() {
                "shadow" => config.mode = FitMode::Shadow,
                "on" => config.mode = FitMode::On,
                _ => config
                    .problems
                    .push("FIT_MODE: expected shadow or on".into()),
            }
        }
        if let Some(raw) = get("FIT_BATCH_SIZE") {
            match raw.trim().parse::<u32>() {
                Ok(size) if size > 0 => config.batch_size = size,
                _ => config
                    .problems
                    .push("FIT_BATCH_SIZE: expected a whole number above 0".into()),
            }
        }
        config
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.problems.is_empty() {
            Ok(())
        } else {
            Err(self.problems.join("; "))
        }
    }
}

/// Ollama's hosted models run off the host: prompts would leave the Mac.
pub fn is_cloud_model(model: &str) -> bool {
    let m = model.trim().to_ascii_lowercase();
    m.ends_with(":cloud") || m.ends_with("-cloud") || m.contains("-cloud:")
}

/// Settings from the removed ai-bridge (local AI). Still set means a stale `.env`.
pub const LEGACY_AI_ENV: [&str; 3] = [
    "AI_BRIDGE_URL",
    "AI_BRIDGE_TOKEN",
    "AI_AGY_DAILY_CALL_LIMIT",
];

pub fn legacy_ai_env_set() -> Vec<&'static str> {
    LEGACY_AI_ENV
        .into_iter()
        .filter(|k| env_non_empty(k).is_some())
        .collect()
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            bind_addr: "127.0.0.1:3000".to_string(),
            database_url: "sqlite://./data/career-os.db".to_string(),
            static_dir: None,
            data_dir: PathBuf::from("/data"),
            cors_origin: None,
            scheduler_enabled: true,
            profile_summary: None,
            allowed_auth_user: None,
            allowed_auth_user_var: ADMIN_LOGIN_VAR,
            auth_user_header: HeaderName::from_static("tailscale-user-login"),
            env_error: None,
            token_encryption_key: None,
            auth_open: true,
            test_logins: false,
            ai_demo_mode: false,
            ai_local: LocalAiConfig::default(),
            discovery: DiscoveryRunConfig::default(),
            fit: FitRunConfig::default(),
            caldav: CaldavConfig::default(),
            imap: ImapConfig::default(),
            web_push: WebPushConfig::default(),
            smtp: SmtpConfig::default(),
        }
    }
}

impl AppConfig {
    pub fn from_env() -> Self {
        let mut env_errors = Vec::new();
        let (allowed_auth_user, allowed_auth_user_var) = match admin_login_from(
            env_non_empty(ADMIN_LOGIN_VAR),
            env_non_empty(ADMIN_LOGIN_VAR_OLD),
        ) {
            Ok(found) => found,
            Err(e) => {
                env_errors.push(e);
                (None, ADMIN_LOGIN_VAR)
            }
        };
        let auth_user_header =
            match parse_auth_user_header(env_non_empty("AUTH_USER_HEADER").as_deref()) {
                Ok(h) => h,
                Err(e) => {
                    env_errors.push(e);
                    HeaderName::from_static("tailscale-user-login")
                }
            };
        let web_push = WebPushConfig::from_env(allowed_auth_user.as_deref());

        Self {
            bind_addr: env_non_empty("CAREER_OS_BIND")
                .unwrap_or_else(|| "127.0.0.1:3000".to_string()),
            database_url: env_non_empty("DATABASE_URL")
                .unwrap_or_else(|| "sqlite://./data/career-os.db".to_string()),
            static_dir: env_non_empty("STATIC_DIR"),
            data_dir: env_non_empty("CAREER_OS_DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("/data")),
            cors_origin: env_non_empty("CAREER_OS_CORS_ORIGIN"),
            scheduler_enabled: env_bool("CAREER_OS_SCHEDULER_ENABLED", true),
            profile_summary: env_non_empty("CAREER_OS_PROFILE_SUMMARY"),
            allowed_auth_user,
            allowed_auth_user_var,
            auth_user_header,
            env_error: (!env_errors.is_empty()).then(|| env_errors.join("; ")),
            token_encryption_key: env_non_empty("CAREER_OS_TOKEN_KEY")
                .or_else(|| env_non_empty("TOKEN_ENCRYPTION_KEY")),
            auth_open: env_bool("CAREER_OS_AUTH_OPEN", false),
            test_logins: env_bool("CAREER_OS_TEST_LOGINS", false),
            ai_demo_mode: env_bool("AI_DEMO_MODE", false),
            ai_local: LocalAiConfig::from_env(),
            discovery: DiscoveryRunConfig::from_env(),
            fit: FitRunConfig::from_env(),
            caldav: CaldavConfig::from_env(),
            imap: ImapConfig::from_env(),
            web_push,
            smtp: SmtpConfig::from_env(),
        }
    }

    /// Fail-closed start-up rules (JOB-15, IMAP / alerts). Returns the reason the app must
    /// not start.
    pub fn validate_startup(&self) -> Result<(), String> {
        self.validate_auth()?;
        self.ai_local.validate()?;
        self.fit.validate()?;
        self.imap.validate(self.auth_open, self.test_logins)?;
        self.web_push.validate()?;
        self.smtp.validate()?;
        Ok(())
    }

    fn validate_auth(&self) -> Result<(), String> {
        if let Some(err) = &self.env_error {
            return Err(err.clone());
        }
        let loopback = bind_is_loopback(&self.bind_addr);
        if self.auth_open && !loopback {
            return Err(format!(
                "CAREER_OS_AUTH_OPEN=true skips the login check and is only allowed on a loopback bind, not {}",
                self.bind_addr
            ));
        }
        if self.test_logins && !loopback {
            return Err("CAREER_OS_TEST_LOGINS=true is only allowed on a loopback bind".into());
        }
        if !self.auth_open {
            let Some(login) = self.allowed_auth_user.as_deref() else {
                return Err(format!(
                    "{ADMIN_LOGIN_VAR} (or {ADMIN_LOGIN_VAR_OLD}) is not set. Set it to your Tailscale login (the admin)."
                ));
            };
            if !self.test_logins && is_placeholder_login(login) {
                return Err(format!(
                    "{} is a placeholder ({login}). Set it to your real Tailscale login.",
                    self.allowed_auth_user_var
                ));
            }
        }
        Ok(())
    }
}

/// The admin login from the new and old env names. Both set and different
/// (case-insensitive) is an error, so a stale old value can't hide.
pub fn admin_login_from(
    new: Option<String>,
    old: Option<String>,
) -> Result<(Option<String>, &'static str), String> {
    match (new, old) {
        (Some(n), Some(o)) if !n.eq_ignore_ascii_case(&o) => Err(format!(
            "{ADMIN_LOGIN_VAR} and {ADMIN_LOGIN_VAR_OLD} are both set and differ. Keep one."
        )),
        (Some(n), _) => Ok((Some(n), ADMIN_LOGIN_VAR)),
        (None, Some(o)) => Ok((Some(o), ADMIN_LOGIN_VAR_OLD)),
        (None, None) => Ok((None, ADMIN_LOGIN_VAR)),
    }
}

/// `AUTH_USER_HEADER`, or `Tailscale-User-Login` when unset.
pub fn parse_auth_user_header(raw: Option<&str>) -> Result<HeaderName, String> {
    let raw = raw.unwrap_or(DEFAULT_AUTH_USER_HEADER);
    HeaderName::from_bytes(raw.as_bytes())
        .map_err(|_| format!("AUTH_USER_HEADER is not a valid header name ({raw})"))
}

/// Logins from docs and examples (`you@example.com`, `*.example.ts.net`).
pub fn is_placeholder_login(login: &str) -> bool {
    let login = login.trim().to_ascii_lowercase();
    let domain = login.rsplit_once('@').map(|(_, d)| d).unwrap_or("");
    domain == "example.com"
        || domain == "example.org"
        || domain == "example.net"
        || domain.ends_with(".example.ts.net")
        || domain == "example.ts.net"
        || login.contains("your-")
}

fn bind_is_loopback(bind: &str) -> bool {
    bind.parse::<std::net::SocketAddr>()
        .map(|a| a.ip().is_loopback())
        .unwrap_or_else(|_| bind.starts_with("localhost:"))
}

/// `sqlite://dir/app.db?mode=rwc` + `other.db` -> `sqlite://dir/other.db?mode=rwc`.
pub fn sibling_database_url(database_url: &str, file_name: &str) -> String {
    if database_url.contains(":memory:") {
        return "sqlite::memory:".to_string();
    }
    let (scheme, rest) = if let Some(rest) = database_url.strip_prefix("sqlite://") {
        ("sqlite://", rest)
    } else if let Some(rest) = database_url.strip_prefix("sqlite:") {
        ("sqlite:", rest)
    } else {
        ("", database_url)
    };
    let (path, query) = match rest.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (rest, None),
    };
    let dir = std::path::Path::new(path)
        .parent()
        .map(|d| d.to_string_lossy().to_string())
        .unwrap_or_default();
    let joined = if dir.is_empty() {
        file_name.to_string()
    } else {
        format!("{dir}/{file_name}")
    };
    match query {
        Some(q) => format!("{scheme}{joined}?{q}"),
        None => format!("{scheme}{joined}?mode=rwc"),
    }
}

/// The file path of a `sqlite:` URL (no scheme, no query). `None` for memory.
pub fn database_file_path(database_url: &str) -> Option<std::path::PathBuf> {
    if database_url.contains(":memory:") {
        return None;
    }
    let rest = database_url
        .strip_prefix("sqlite://")
        .or_else(|| database_url.strip_prefix("sqlite:"))
        .unwrap_or(database_url);
    let path = rest.split('?').next().unwrap_or(rest);
    (!path.is_empty()).then(|| std::path::PathBuf::from(path))
}

/// Litestream/Garage backups: `database_url`'s file relative to the directory holding the admin
/// database (the data volume), e.g. `users/<id>/data.db`. `None` when the
/// file is outside that directory, so backups never name a path elsewhere.
pub fn database_relative_path(admin_database_url: &str, database_url: &str) -> Option<String> {
    let root = database_file_path(admin_database_url)?
        .parent()?
        .to_path_buf();
    let file = database_file_path(database_url)?;
    let rel = file.strip_prefix(&root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .map(|c| match c {
            std::path::Component::Normal(s) => Some(s.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Option<_>>()?;
    (!parts.is_empty()).then(|| parts.join("/"))
}

pub const DEFAULT_MAIL_SYNC_INTERVAL_HOURS: u64 = 12;

/// Twice daily by default; invalid values fall back to the default, out-of-range values clamp.
pub fn parse_sync_interval(raw: Option<&str>) -> u64 {
    raw.and_then(|v| v.trim().parse::<u64>().ok())
        .map(|h| h.clamp(1, 168))
        .unwrap_or(DEFAULT_MAIL_SYNC_INTERVAL_HOURS)
}

pub(crate) fn env_non_empty(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn env_bool(key: &str, default: bool) -> bool {
    env::var(key)
        .ok()
        .and_then(|v| parse_bool(&v))
        .unwrap_or(default)
}

fn parse_bool(value: &str) -> Option<bool> {
    match value.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Some(true),
        "0" | "false" | "no" | "off" => Some(false),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn database_relative_path_is_inside_the_volume() {
        let admin = "sqlite:///var/lib/career-os/career-os.db?mode=rwc";
        let control = sibling_database_url(admin, "career-os-control.db");
        assert_eq!(
            database_relative_path(admin, admin).as_deref(),
            Some("career-os.db")
        );
        assert_eq!(
            database_relative_path(admin, &control).as_deref(),
            Some("career-os-control.db")
        );
        assert_eq!(
            database_relative_path(
                admin,
                "sqlite:///var/lib/career-os/users/abc-1/data.db?mode=rwc"
            )
            .as_deref(),
            Some("users/abc-1/data.db")
        );
        assert_eq!(
            database_relative_path(admin, "sqlite:///elsewhere/data.db"),
            None
        );
        assert_eq!(
            database_relative_path(admin, "sqlite:///var/lib/career-os/../x.db"),
            None
        );
        assert_eq!(database_relative_path(admin, "sqlite::memory:"), None);
    }

    #[test]
    fn sync_interval_defaults_to_twice_daily_and_clamps() {
        assert_eq!(parse_sync_interval(None), 12);
        assert_eq!(parse_sync_interval(Some("abc")), 12);
        assert_eq!(parse_sync_interval(Some("6")), 6);
        assert_eq!(parse_sync_interval(Some("0")), 1);
        assert_eq!(parse_sync_interval(Some("1000")), 168);
    }

    fn prod(login: Option<&str>) -> AppConfig {
        AppConfig {
            bind_addr: "0.0.0.0:8080".into(),
            allowed_auth_user: login.map(str::to_string),
            auth_open: false,
            ..AppConfig::default()
        }
    }

    #[test]
    fn startup_refuses_unsafe_settings() {
        assert!(prod(None).validate_startup().is_err());
        assert!(prod(Some("you@example.com")).validate_startup().is_err());
        assert!(prod(Some("me@your-tailnet.ts.net"))
            .validate_startup()
            .is_err());
        assert!(prod(Some("owner@household.invalid"))
            .validate_startup()
            .is_ok());

        let open_public = AppConfig {
            auth_open: true,
            ..prod(None)
        };
        assert!(open_public.validate_startup().is_err());
        let open_local = AppConfig {
            auth_open: true,
            bind_addr: "127.0.0.1:18100".into(),
            ..prod(None)
        };
        assert!(open_local.validate_startup().is_ok());

        let test_logins_public = AppConfig {
            test_logins: true,
            ..prod(Some("a@example.com"))
        };
        assert!(test_logins_public.validate_startup().is_err());
        let test_logins_local = AppConfig {
            test_logins: true,
            bind_addr: "127.0.0.1:18100".into(),
            ..prod(Some("a@example.com"))
        };
        assert!(test_logins_local.validate_startup().is_ok());
    }

    #[test]
    fn local_ai_provider_switch_defaults_to_ollama() {
        let read = |provider: Option<&str>| {
            LocalAiConfig::from_lookup(|key| match key {
                "AI_LOCAL_PROVIDER" => provider.map(str::to_string),
                "AI_LOCAL_URL" => Some("http://127.0.0.1:8099/".into()),
                _ => None,
            })
        };
        assert_eq!(LocalAiConfig::default().provider, LocalProviderKind::Ollama);
        assert_eq!(read(None).provider, LocalProviderKind::Ollama);
        assert_eq!(read(Some("")).provider, LocalProviderKind::Ollama);
        assert_eq!(read(Some("  ")).provider, LocalProviderKind::Ollama);
        assert_eq!(read(Some("Ollama")).provider, LocalProviderKind::Ollama);
        assert_eq!(
            read(Some(" LlamaCpp ")).provider,
            LocalProviderKind::LlamaCpp
        );
        // The URL is read the same way for both providers, trailing slash removed.
        assert_eq!(
            read(Some("llamacpp")).url.as_deref(),
            Some("http://127.0.0.1:8099")
        );
    }

    #[test]
    fn local_ai_unknown_provider_refuses_startup() {
        let bad = LocalAiConfig::from_lookup(|key| match key {
            "AI_LOCAL_PROVIDER" => Some(" vllm ".into()),
            _ => None,
        });
        assert_eq!(bad.provider, LocalProviderKind::Unknown("vllm".into()));
        let err = bad.validate().unwrap_err();
        assert!(err.contains("AI_LOCAL_PROVIDER=vllm"), "{err}");

        let good = LocalAiConfig {
            provider: LocalProviderKind::LlamaCpp,
            ..LocalAiConfig::default()
        };
        assert!(good.validate().is_ok());
        let app = AppConfig {
            ai_local: LocalAiConfig {
                provider: LocalProviderKind::Unknown("vllm".into()),
                ..LocalAiConfig::default()
            },
            ..prod(Some("owner@household.invalid"))
        };
        assert!(app.validate_startup().is_err());
    }

    #[test]
    fn local_ai_defaults_and_cloud_refusal() {
        let d = LocalAiConfig::default();
        assert_eq!(d.url, None);
        assert_eq!(d.model, "qwen3.5:9b");
        assert_eq!((d.num_ctx, d.concurrency, d.slot_wait_secs), (8192, 1, 180));
        assert_eq!(
            (d.timeout_secs, d.cache_ttl_hours, d.facts_top_k),
            (300, 168, 25)
        );

        for cloud in [
            "gpt-oss:120b-cloud",
            "qwen3:cloud",
            "deepseek-v3.1:671b-cloud",
        ] {
            assert!(is_cloud_model(cloud), "{cloud}");
        }
        for local in ["qwen3.5:9b", "gemma4:e4b", "cloudy-model:7b"] {
            assert!(!is_cloud_model(local), "{local}");
        }
        let parsed = LocalAiConfig::from_lookup(|k| match k {
            "AI_LOCAL_URL" => Some("http://127.0.0.1:11434/".into()),
            "LOCAL_LLM_CONCURRENCY" => Some("0".into()),
            "AI_LOCAL_NUM_CTX" => Some("100".into()),
            "AI_FACTS_TOP_K" => Some("abc".into()),
            _ => None,
        });
        assert_eq!(parsed.url.as_deref(), Some("http://127.0.0.1:11434"));
        assert_eq!(parsed.concurrency, 1);
        assert_eq!(parsed.num_ctx, 2048);
        assert_eq!(parsed.facts_top_k, 25);

        let cloud = AppConfig {
            ai_local: LocalAiConfig {
                model: "qwen3:cloud".into(),
                ..LocalAiConfig::default()
            },
            ..prod(Some("owner@household.invalid"))
        };
        assert!(cloud.validate_startup().is_err());
    }

    #[test]
    fn discovery_is_off_by_default_and_a_bad_value_holds_it_off() {
        let read = |pairs: &[(&str, &str)]| {
            DiscoveryRunConfig::from_lookup(|key| {
                pairs
                    .iter()
                    .find(|(k, _)| *k == key)
                    .map(|(_, v)| v.to_string())
            })
        };
        assert_eq!(read(&[]), DiscoveryRunConfig::default());
        assert!(!DiscoveryRunConfig::default().enabled);

        let on = read(&[
            ("DISCOVERY_ENABLED", " TRUE "),
            ("DISCOVERY_START_UTC", "23:05"),
            ("DISCOVERY_WINDOW_MINUTES", "90"),
        ]);
        assert_eq!(
            (on.enabled, on.start_minute_utc, on.window_minutes),
            (true, 23 * 60 + 5, 90)
        );
        assert!(on.problems.is_empty());

        for (key, value) in [
            ("DISCOVERY_ENABLED", "maybe"),
            ("DISCOVERY_START_UTC", "24:00"),
            ("DISCOVERY_START_UTC", "12:60"),
            ("DISCOVERY_START_UTC", "+1:00"),
            ("DISCOVERY_START_UTC", "0030"),
            ("DISCOVERY_WINDOW_MINUTES", "9"),
            ("DISCOVERY_WINDOW_MINUTES", "361"),
        ] {
            // The first match wins, so a bad switch is the one that is read.
            let bad = read(&[(key, value), ("DISCOVERY_ENABLED", "true")]);
            assert!(!bad.enabled, "{key}={value}");
            assert_eq!(bad.problems.len(), 1, "{key}={value}");
            assert!(bad.problems[0].starts_with(key) && !bad.problems[0].contains(value));
        }
    }

    #[test]
    fn fit_mode_defaults_to_shadow_and_batch_size_to_25() {
        let read = |pairs: &[(&str, &str)]| {
            FitRunConfig::from_lookup(|key| {
                pairs
                    .iter()
                    .find(|(k, _)| *k == key)
                    .map(|(_, v)| v.to_string())
            })
        };

        let empty = read(&[]);
        assert_eq!(empty, FitRunConfig::default());
        assert_eq!(empty.mode, FitMode::Shadow);
        assert_eq!(empty.batch_size, 25);
        assert!(empty.validate().is_ok());
        assert_eq!(AppConfig::default().fit, FitRunConfig::default());

        let on = read(&[("FIT_MODE", " On "), ("FIT_BATCH_SIZE", " 40 ")]);
        assert_eq!(on.mode, FitMode::On);
        assert_eq!(on.batch_size, 40);
        assert!(on.validate().is_ok());

        let bad_mode = read(&[("FIT_MODE", "auto")]);
        assert_eq!(bad_mode.mode, FitMode::Shadow);
        assert_eq!(bad_mode.problems, ["FIT_MODE: expected shadow or on"]);
        assert!(bad_mode.validate().is_err());

        for size in ["0", "-3", "many"] {
            let bad = read(&[("FIT_BATCH_SIZE", size)]);
            assert_eq!(bad.batch_size, 25, "FIT_BATCH_SIZE={size}");
            assert_eq!(bad.problems.len(), 1, "FIT_BATCH_SIZE={size}");
        }

        let refused = AppConfig {
            fit: read(&[("FIT_MODE", "maybe")]),
            ..prod(Some("owner@household.invalid"))
        };
        assert!(refused
            .validate_startup()
            .unwrap_err()
            .starts_with("FIT_MODE"));
    }

    #[test]
    fn admin_login_reads_the_new_name_then_the_old_one() {
        let s = |v: &str| Some(v.to_string());
        assert_eq!(
            admin_login_from(s("a@x.invalid"), None).unwrap(),
            (s("a@x.invalid"), ADMIN_LOGIN_VAR)
        );
        assert_eq!(
            admin_login_from(None, s("a@x.invalid")).unwrap(),
            (s("a@x.invalid"), ADMIN_LOGIN_VAR_OLD)
        );
        assert_eq!(
            admin_login_from(s("A@x.invalid"), s("a@x.invalid")).unwrap(),
            (s("A@x.invalid"), ADMIN_LOGIN_VAR)
        );
        assert_eq!(
            admin_login_from(None, None).unwrap(),
            (None, ADMIN_LOGIN_VAR)
        );
        let err = admin_login_from(s("a@x.invalid"), s("b@x.invalid")).unwrap_err();
        assert!(err.contains(ADMIN_LOGIN_VAR) && err.contains(ADMIN_LOGIN_VAR_OLD));
    }

    #[test]
    fn auth_user_header_defaults_and_rejects_bad_names() {
        assert_eq!(
            parse_auth_user_header(None).unwrap().as_str(),
            "tailscale-user-login"
        );
        assert_eq!(
            AppConfig::default().auth_user_header.as_str(),
            parse_auth_user_header(None).unwrap().as_str()
        );
        assert_eq!(
            parse_auth_user_header(Some("Remote-User"))
                .unwrap()
                .as_str(),
            "remote-user"
        );
        let err = parse_auth_user_header(Some("bad header")).unwrap_err();
        assert!(err.contains("AUTH_USER_HEADER"));
    }

    #[test]
    fn startup_errors_name_the_variable_in_use() {
        let missing = prod(None).validate_startup().unwrap_err();
        assert!(missing.contains(ADMIN_LOGIN_VAR) && missing.contains(ADMIN_LOGIN_VAR_OLD));
        let old = AppConfig {
            allowed_auth_user_var: ADMIN_LOGIN_VAR_OLD,
            ..prod(Some("you@example.com"))
        };
        assert!(old
            .validate_startup()
            .unwrap_err()
            .starts_with(ADMIN_LOGIN_VAR_OLD));
        let new = prod(Some("you@example.com"))
            .validate_startup()
            .unwrap_err();
        assert!(new.starts_with(&format!("{ADMIN_LOGIN_VAR} ")));
        let env_err = AppConfig {
            env_error: Some("AUTH_USER_HEADER is not a valid header name (x y)".into()),
            ..prod(Some("owner@household.invalid"))
        };
        assert!(env_err
            .validate_startup()
            .unwrap_err()
            .contains("AUTH_USER_HEADER"));
    }

    #[test]
    fn sibling_database_url_maps_paths() {
        assert_eq!(
            sibling_database_url("sqlite://./data/career-os.db", "x.db"),
            "sqlite://./data/x.db?mode=rwc"
        );
        assert_eq!(
            sibling_database_url("sqlite::memory:", "x.db"),
            "sqlite::memory:"
        );
    }

    #[test]
    fn caldav_config_parses_clamps_and_redacts_password() {
        let read = |pairs: &[(&str, &str)]| {
            CaldavConfig::from_lookup(|key| {
                pairs
                    .iter()
                    .find(|(k, _)| *k == key)
                    .map(|(_, v)| v.to_string())
            })
        };

        let empty = read(&[]);
        assert!(!empty.is_configured());
        assert!(empty.problems.is_empty());
        assert_eq!(empty.events_collection, "interviews");
        assert_eq!(empty.todos_collection, "followups");
        assert_eq!(empty.sync_interval_minutes, 15);

        let configured = read(&[
            ("RADICALE_URL", "http://radicale:5232/"),
            ("RADICALE_USERNAME", "demo_user"),
            ("RADICALE_PASSWORD", "super-secret-password"),
            ("RADICALE_EVENTS_COLLECTION", "/interviews/"),
            ("RADICALE_TODOS_COLLECTION", "followups"),
            (
                "RADICALE_PUBLIC_URL",
                "https://your-mac-mini.your-tailnet.ts.net:5232/demo_user/",
            ),
            ("CALDAV_SYNC_INTERVAL_MINUTES", "5000"),
        ]);
        assert!(configured.is_configured());
        assert!(configured.problems.is_empty());
        assert_eq!(configured.url.as_deref(), Some("http://radicale:5232"));
        assert_eq!(configured.sync_interval_minutes, 1440);
        let debug = format!("{configured:?}");
        assert!(!debug.contains("super-secret-password"));
        assert!(debug.contains("[redacted]"));

        let bad_url = read(&[
            ("RADICALE_URL", "ftp://radicale:5232"),
            ("RADICALE_USERNAME", "demo_user"),
            ("RADICALE_PASSWORD", "secret"),
        ]);
        assert!(!bad_url.is_configured());
        assert_eq!(bad_url.problems.len(), 1);
        assert!(!bad_url.problems[0].contains("secret"));

        let same_col = read(&[
            ("RADICALE_URL", "http://radicale:5232"),
            ("RADICALE_USERNAME", "demo_user"),
            ("RADICALE_PASSWORD", "secret"),
            ("RADICALE_EVENTS_COLLECTION", "shared"),
            ("RADICALE_TODOS_COLLECTION", "shared"),
        ]);
        assert!(!same_col.is_configured());
        assert_eq!(same_col.problems.len(), 1);
    }

    #[test]
    fn imap_config_redacts_password_and_fails_closed_on_partial_or_bad_port() {
        let read = |pairs: &[(&str, &str)]| {
            ImapConfig::from_lookup(|key| {
                pairs
                    .iter()
                    .find(|(k, _)| *k == key)
                    .map(|(_, v)| v.to_string())
            })
        };

        let empty = read(&[]);
        assert!(!empty.is_configured());
        assert!(empty.validate(false, false).is_ok());

        let configured = read(&[
            ("IMAP_HOST", "imap.mail.me.com"),
            ("IMAP_PORT", "993"),
            ("IMAP_USER", "owner@household.invalid"),
            ("IMAP_PASSWORD", "super-secret-imap-pass"),
            ("MAIL_SYNC_INTERVAL_HOURS", "6"),
            ("IMAP_AUTH_SERV_ID", "mx.mail.icloud.com"),
        ]);
        assert!(configured.is_configured());
        assert!(configured.validate(false, false).is_ok());
        assert_eq!(configured.sync_interval_hours, 6);
        assert_eq!(
            configured.auth_serv_id.as_deref(),
            Some("mx.mail.icloud.com")
        );
        let debug = format!("{configured:?}");
        assert!(!debug.contains("super-secret-imap-pass"));
        assert!(debug.contains("[redacted]"));

        // GOOGLE_SYNC_INTERVAL_HOURS is no longer read after google-teardown.
        let legacy_interval = read(&[("GOOGLE_SYNC_INTERVAL_HOURS", "24")]);
        assert_eq!(legacy_interval.sync_interval_hours, 12);

        // Partial config and invalid ports fail closed.
        let partial = read(&[("IMAP_HOST", "imap.mail.me.com")]);
        assert!(!partial.is_configured());
        assert!(partial.validate(false, false).is_err());

        let bad_port = read(&[
            ("IMAP_HOST", "imap.mail.me.com"),
            ("IMAP_PORT", "0"),
            ("IMAP_USER", "owner@household.invalid"),
            ("IMAP_PASSWORD", "secret"),
        ]);
        assert!(bad_port.validate(false, false).is_err());

        // Placeholder mailbox login refused in production startup.
        let placeholder = read(&[
            ("IMAP_HOST", "imap.example.com"),
            ("IMAP_USER", "you@example.com"),
            ("IMAP_PASSWORD", "secret"),
        ]);
        assert!(placeholder.validate(false, false).is_err());
        assert!(placeholder.validate(true, false).is_ok());
    }

    #[test]
    fn web_push_config_generates_validates_and_redacts_private_key() {
        let (pub_k, priv_k) = generate_vapid_keypair();
        assert_eq!(pub_k.len(), 87);
        assert_eq!(priv_k.len(), 43);

        let cfg = WebPushConfig::from_lookup(
            |key| match key {
                "VAPID_PUBLIC_KEY" => Some(pub_k.clone()),
                "VAPID_PRIVATE_KEY" => Some(priv_k.clone()),
                _ => None,
            },
            Some("owner@household.invalid"),
        );
        assert!(cfg.is_configured());
        assert_eq!(
            cfg.vapid_subject.as_deref(),
            Some("mailto:owner@household.invalid")
        );
        assert!(cfg.validate().is_ok());
        let debug = format!("{cfg:?}");
        assert!(!debug.contains(&priv_k));
        assert!(debug.contains("[redacted]"));

        // Partial or mismatched keys fail closed.
        let partial = WebPushConfig::from_lookup(
            |key| (key == "VAPID_PUBLIC_KEY").then(|| pub_k.clone()),
            Some("owner@household.invalid"),
        );
        assert!(!partial.is_configured());
        assert!(partial.validate().is_err());

        let (other_pub, _) = generate_vapid_keypair();
        let mismatch = WebPushConfig::from_lookup(
            |key| match key {
                "VAPID_PUBLIC_KEY" => Some(other_pub.clone()),
                "VAPID_PRIVATE_KEY" => Some(priv_k.clone()),
                _ => None,
            },
            Some("owner@household.invalid"),
        );
        assert!(mismatch.validate().is_err());
    }

    #[test]
    fn smtp_config_enforces_required_fields_when_enabled_and_redacts_password() {
        let read = |pairs: &[(&str, &str)]| {
            SmtpConfig::from_lookup(|key| {
                pairs
                    .iter()
                    .find(|(k, _)| *k == key)
                    .map(|(_, v)| v.to_string())
            })
        };

        let disabled = read(&[]);
        assert!(!disabled.digest_enabled);
        assert!(disabled.validate().is_ok());

        let missing_to = read(&[
            ("SMTP_DIGEST_ENABLED", "true"),
            ("SMTP_HOST", "smtp.mail.me.com"),
            ("SMTP_FROM", "bot@household.invalid"),
        ]);
        assert!(missing_to.validate().is_err());

        let multi_to = read(&[
            ("SMTP_DIGEST_ENABLED", "true"),
            ("SMTP_HOST", "smtp.mail.me.com"),
            ("SMTP_FROM", "bot@household.invalid"),
            ("SMTP_TO", "a@household.invalid, b@household.invalid"),
        ]);
        assert!(multi_to.validate().is_err());

        let valid = read(&[
            ("SMTP_DIGEST_ENABLED", "true"),
            ("SMTP_HOST", "smtp.mail.me.com"),
            ("SMTP_PORT", "465"),
            ("SMTP_TLS_MODE", "smtps"),
            ("SMTP_USER", "bot@household.invalid"),
            ("SMTP_PASSWORD", "super-secret-smtp-pass"),
            ("SMTP_FROM", "bot@household.invalid"),
            ("SMTP_TO", "owner@household.invalid"),
            ("SMTP_DIGEST_UTC", "14:15"),
            ("SMTP_DIGEST_SEND_EMPTY", "true"),
        ]);
        assert!(valid.is_configured());
        assert!(valid.validate().is_ok());
        assert_eq!(valid.tls_mode, SmtpTlsMode::Smtps);
        assert_eq!(valid.digest_utc_minute, 14 * 60 + 15);
        assert!(valid.send_empty);
        let debug = format!("{valid:?}");
        assert!(!debug.contains("super-secret-smtp-pass"));
        assert!(debug.contains("[redacted]"));
    }
}
