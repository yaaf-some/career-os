use std::{env, path::PathBuf};

use axum::http::HeaderName;

/// Default identity header: the one `tailscale serve` sets.
pub const DEFAULT_AUTH_USER_HEADER: &str = "Tailscale-User-Login";
/// Env names for the admin login (EVO-3). The new name wins; the old one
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
    /// `AUTH_USER_HEADER` (EVO-3): the request header that carries the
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
    /// Local model settings (EVO-10). `AI_LOCAL_URL` unset means AI is off.
    pub ai_local: LocalAiConfig,

    // ---- Discovery & scanner ----
    pub discovery: DiscoveryRunConfig,
    /// Scanner sidecar base URL (`SCANNER_URL`, e.g. `http://scanner:8081`).
    /// ATS scans go through it so its title/location/experience filters apply.
    pub scanner_url: Option<String>,

    // ---- Google integration ----
    pub google: GoogleConfig,
    /// Daily limits per user for writes outside the app (JOB-15 PR B).
    pub outside_write_limits: OutsideWriteLimits,

    // ---- Radicale CalDAV (EVO-26) ----
    pub caldav: CaldavConfig,
}

pub const DEFAULT_CALDAV_EVENTS_COLLECTION: &str = "interviews";
pub const DEFAULT_CALDAV_TODOS_COLLECTION: &str = "followups";
pub const DEFAULT_CALDAV_SYNC_INTERVAL_MINUTES: u64 = 15;

/// Self-hosted Radicale CalDAV connection and sync settings (EVO-26).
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

/// Google OAuth, Drive folders, and sync settings (JOB-6, JOB-15, JOB-16).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoogleConfig {
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub redirect_uri: Option<String>,
    pub drive_projects_folder_id: Option<String>,
    pub drive_output_folder_id: Option<String>,
    /// Hours between scheduled Google syncs (`GOOGLE_SYNC_INTERVAL_HOURS`, 1–168, default 12).
    pub sync_interval_hours: u64,
    /// `GOOGLE_WRITES_ENABLED` (JOB-16): the kill switch for every write to
    /// Google (Docs, Gmail drafts, Calendar events, folders). Off unless the
    /// env value is `true`.
    pub writes_enabled: bool,
    pub exempt_local_callback: bool,
}

impl Default for GoogleConfig {
    fn default() -> Self {
        Self {
            client_id: None,
            client_secret: None,
            redirect_uri: None,
            drive_projects_folder_id: None,
            drive_output_folder_id: None,
            sync_interval_hours: DEFAULT_GOOGLE_SYNC_INTERVAL_HOURS,
            // Tests and dev builds write to fake Google; `from_env` is off by default.
            writes_enabled: true,
            exempt_local_callback: true,
        }
    }
}

impl GoogleConfig {
    fn from_env() -> Self {
        Self {
            client_id: env_non_empty("GOOGLE_CLIENT_ID"),
            client_secret: env_non_empty("GOOGLE_CLIENT_SECRET"),
            redirect_uri: env_non_empty("GOOGLE_REDIRECT_URI"),
            drive_projects_folder_id: env_non_empty("GOOGLE_DRIVE_PROJECTS_FOLDER_ID"),
            drive_output_folder_id: env_non_empty("GOOGLE_DRIVE_OUTPUT_FOLDER_ID"),
            sync_interval_hours: parse_sync_interval(
                env_non_empty("GOOGLE_SYNC_INTERVAL_HOURS").as_deref(),
            ),
            writes_enabled: env_bool("GOOGLE_WRITES_ENABLED", false),
            exempt_local_callback: env_bool("EXEMPT_LOCAL_GOOGLE_CALLBACK", true),
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if let (Some(out), Some(projects)) = (
            self.drive_output_folder_id.as_deref(),
            self.drive_projects_folder_id.as_deref(),
        ) {
            if out == projects {
                return Err("GOOGLE_DRIVE_OUTPUT_FOLDER_ID must differ from GOOGLE_DRIVE_PROJECTS_FOLDER_ID: generated Docs would be read back as your own reports".into());
            }
        }
        Ok(())
    }
}

/// `OUTSIDE_WRITE_LIMIT_{DOCS,DRAFTS,EVENTS}`: writes per rolling 24
/// hours, per user. `0` turns that kind off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OutsideWriteLimits {
    pub docs: u32,
    pub drafts: u32,
    pub events: u32,
    /// `OUTSIDE_WRITE_HOURLY_DOCS` (JOB-16): Docs per rolling hour, on top of
    /// the daily limit. `0` turns Docs off.
    pub docs_hourly: u32,
}

impl Default for OutsideWriteLimits {
    fn default() -> Self {
        Self {
            docs: 12,
            drafts: 30,
            events: 10,
            docs_hourly: 5,
        }
    }
}

impl OutsideWriteLimits {
    fn from_env() -> Self {
        let d = Self::default();
        let read = |key: &str, default: u32| {
            env_non_empty(key)
                .and_then(|v| v.parse::<u32>().ok())
                .map(|v| v.min(1000))
                .unwrap_or(default)
        };
        Self {
            docs: read("OUTSIDE_WRITE_LIMIT_DOCS", d.docs),
            drafts: read("OUTSIDE_WRITE_LIMIT_DRAFTS", d.drafts),
            events: read("OUTSIDE_WRITE_LIMIT_EVENTS", d.events),
            docs_hourly: read("OUTSIDE_WRITE_HOURLY_DOCS", d.docs_hourly),
        }
    }
}

/// The local model (Ollama, native API) and the harness around it (EVO-10).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalAiConfig {
    /// `AI_LOCAL_URL`, e.g. `http://host.docker.internal:11434`. Unset: AI off.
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

impl Default for LocalAiConfig {
    fn default() -> Self {
        Self {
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

/// The nightly discovery run (EVO-18).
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

/// Ollama's hosted models run off the host: prompts would leave the Mac.
pub fn is_cloud_model(model: &str) -> bool {
    let m = model.trim().to_ascii_lowercase();
    m.ends_with(":cloud") || m.ends_with("-cloud") || m.contains("-cloud:")
}

/// Settings from the removed ai-bridge (EVO-10). Still set means a stale `.env`.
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
            scanner_url: None,
            google: GoogleConfig::default(),
            outside_write_limits: OutsideWriteLimits::default(),
            caldav: CaldavConfig::default(),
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
            scanner_url: env_non_empty("SCANNER_URL"),
            google: GoogleConfig::from_env(),
            outside_write_limits: OutsideWriteLimits::from_env(),
            caldav: CaldavConfig::from_env(),
        }
    }

    /// Fail-closed start-up rules (JOB-15). Returns the reason the app must
    /// not start.
    pub fn validate_startup(&self) -> Result<(), String> {
        self.validate_auth()?;
        self.ai_local.validate()?;
        self.google.validate()?;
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

/// EVO-6: `database_url`'s file relative to the directory holding the admin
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

pub const DEFAULT_GOOGLE_SYNC_INTERVAL_HOURS: u64 = 12;

/// Twice daily by default; invalid values fall back to the default, out-of-range values clamp.
pub fn parse_sync_interval(raw: Option<&str>) -> u64 {
    raw.and_then(|v| v.trim().parse::<u64>().ok())
        .map(|h| h.clamp(1, 168))
        .unwrap_or(DEFAULT_GOOGLE_SYNC_INTERVAL_HOURS)
}

fn env_non_empty(key: &str) -> Option<String> {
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

        let same_folders = AppConfig {
            google: GoogleConfig {
                drive_output_folder_id: Some("f1".into()),
                drive_projects_folder_id: Some("f1".into()),
                ..GoogleConfig::default()
            },
            ..prod(Some("owner@household.invalid"))
        };
        assert!(same_folders.validate_startup().is_err());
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
}
