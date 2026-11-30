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
    pub bind_addr: String,
    pub database_url: String,
    pub static_dir: Option<String>,
    pub data_dir: PathBuf,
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
    pub exempt_local_google_callback: bool,
    pub token_encryption_key: Option<String>,
    pub ai_bridge_url: Option<String>,
    pub ai_bridge_token: Option<String>,
    pub ai_demo_mode: bool,
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
    pub google_redirect_uri: Option<String>,
    pub google_drive_projects_folder_id: Option<String>,
    pub google_drive_output_folder_id: Option<String>,
    pub google_maps_api_key: Option<String>,
    pub home_location_area: Option<String>,
    pub default_travel_mode: String,
    pub linear_api_key: Option<String>,
    pub linear_team_id: Option<String>,
    pub cors_origin: Option<String>,
    pub scheduler_enabled: bool,
    pub profile_summary: Option<String>,
    /// Optional daily agy call budget shown in the Usage Bar.
    pub ai_agy_daily_call_limit: Option<i64>,
    /// Hours between scheduled Google syncs (`GOOGLE_SYNC_INTERVAL_HOURS`, 1–168, default 12).
    pub google_sync_interval_hours: u64,
    /// Scanner sidecar base URL (`SCANNER_URL`, e.g. `http://scanner:8081`).
    /// ATS scans go through it so its title/location/experience filters apply.
    pub scanner_url: Option<String>,
    /// `CAREER_OS_AUTH_OPEN` (JOB-15): every request acts as the admin, with no
    /// login check. Local tests and dev only; refused unless bound to loopback.
    /// `Default` (unit tests) has it on; `from_env` has it off unless set.
    pub auth_open: bool,
    /// `CAREER_OS_CONTROL_DATABASE_URL`: the database that lists household
    /// users. Defaults to `career-os-control.db` next to `DATABASE_URL`.
    pub control_database_url: Option<String>,
    /// `CAREER_OS_TEST_LOGINS` (JOB-15): accept `example.com`-style logins.
    /// E2E only; refused unless bound to loopback.
    pub test_logins: bool,
    /// Daily limits per user for writes outside the app (JOB-15 PR B).
    pub outside_write_limits: OutsideWriteLimits,
    /// `GOOGLE_WRITES_ENABLED` (JOB-16): the kill switch for every write to
    /// Google (Docs, Gmail drafts, Calendar events, folders). Off unless the
    /// env value is `true`.
    pub google_writes_enabled: bool,
}

/// `OUTSIDE_WRITE_LIMIT_{DOCS,DRAFTS,EVENTS,LINEAR}`: writes per rolling 24
/// hours, per user. `0` turns that kind off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OutsideWriteLimits {
    pub docs: u32,
    pub drafts: u32,
    pub events: u32,
    pub linear: u32,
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
            linear: 20,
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
            linear: read("OUTSIDE_WRITE_LIMIT_LINEAR", d.linear),
            docs_hourly: read("OUTSIDE_WRITE_HOURLY_DOCS", d.docs_hourly),
        }
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            bind_addr: "127.0.0.1:3000".to_string(),
            database_url: "sqlite://./data/career-os.db".to_string(),
            static_dir: None,
            data_dir: PathBuf::from("/data"),
            allowed_auth_user: None,
            allowed_auth_user_var: ADMIN_LOGIN_VAR,
            auth_user_header: HeaderName::from_static("tailscale-user-login"),
            env_error: None,
            exempt_local_google_callback: true,
            token_encryption_key: None,
            ai_bridge_url: None,
            ai_bridge_token: None,
            ai_demo_mode: false,
            google_client_id: None,
            google_client_secret: None,
            google_redirect_uri: None,
            google_drive_projects_folder_id: None,
            google_drive_output_folder_id: None,
            google_maps_api_key: None,
            home_location_area: None,
            default_travel_mode: "DRIVE".to_string(),
            linear_api_key: None,
            linear_team_id: None,
            cors_origin: None,
            scheduler_enabled: true,
            profile_summary: None,
            ai_agy_daily_call_limit: None,
            google_sync_interval_hours: DEFAULT_GOOGLE_SYNC_INTERVAL_HOURS,
            scanner_url: None,
            auth_open: true,
            control_database_url: None,
            test_logins: false,
            outside_write_limits: OutsideWriteLimits::default(),
            // Tests and dev builds write to fake Google; `from_env` is off by default.
            google_writes_enabled: true,
        }
    }
}

impl AppConfig {
    pub fn from_env() -> Self {
        let travel_mode = env_non_empty("DEFAULT_TRAVEL_MODE")
            .map(|v| v.to_ascii_uppercase())
            .filter(|v| v == "DRIVE" || v == "TRANSIT")
            .unwrap_or_else(|| "DRIVE".to_string());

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
            allowed_auth_user,
            allowed_auth_user_var,
            auth_user_header,
            env_error: (!env_errors.is_empty()).then(|| env_errors.join("; ")),
            exempt_local_google_callback: env_bool("EXEMPT_LOCAL_GOOGLE_CALLBACK", true),
            token_encryption_key: env_non_empty("CAREER_OS_TOKEN_KEY")
                .or_else(|| env_non_empty("TOKEN_ENCRYPTION_KEY")),
            ai_bridge_url: env_non_empty("AI_BRIDGE_URL"),
            ai_bridge_token: env_non_empty("AI_BRIDGE_TOKEN"),
            ai_demo_mode: env_bool("AI_DEMO_MODE", false),
            google_client_id: env_non_empty("GOOGLE_CLIENT_ID"),
            google_client_secret: env_non_empty("GOOGLE_CLIENT_SECRET"),
            google_redirect_uri: env_non_empty("GOOGLE_REDIRECT_URI"),
            google_drive_projects_folder_id: env_non_empty("GOOGLE_DRIVE_PROJECTS_FOLDER_ID"),
            google_drive_output_folder_id: env_non_empty("GOOGLE_DRIVE_OUTPUT_FOLDER_ID"),
            google_maps_api_key: env_non_empty("GOOGLE_MAPS_API_KEY"),
            home_location_area: env_non_empty("HOME_LOCATION_AREA"),
            default_travel_mode: travel_mode,
            linear_api_key: env_non_empty("LINEAR_API_KEY"),
            linear_team_id: env_non_empty("LINEAR_TEAM_ID"),
            cors_origin: env_non_empty("CAREER_OS_CORS_ORIGIN"),
            scheduler_enabled: env_bool("CAREER_OS_SCHEDULER_ENABLED", true),
            profile_summary: env_non_empty("CAREER_OS_PROFILE_SUMMARY"),
            ai_agy_daily_call_limit: env_non_empty("AI_AGY_DAILY_CALL_LIMIT")
                .and_then(|v| v.parse::<i64>().ok())
                .filter(|v| *v > 0),
            scanner_url: env_non_empty("SCANNER_URL"),
            google_sync_interval_hours: parse_sync_interval(
                env_non_empty("GOOGLE_SYNC_INTERVAL_HOURS").as_deref(),
            ),
            auth_open: env_bool("CAREER_OS_AUTH_OPEN", false),
            control_database_url: env_non_empty("CAREER_OS_CONTROL_DATABASE_URL"),
            test_logins: env_bool("CAREER_OS_TEST_LOGINS", false),
            outside_write_limits: OutsideWriteLimits::from_env(),
            google_writes_enabled: env_bool("GOOGLE_WRITES_ENABLED", false),
        }
    }

    /// The control database URL: the configured one, or
    /// `career-os-control.db` next to the user database.
    pub fn control_database_url(&self) -> String {
        if let Some(url) = &self.control_database_url {
            return url.clone();
        }
        sibling_database_url(&self.database_url, "career-os-control.db")
    }

    /// Fail-closed start-up rules (JOB-15). Returns the reason the app must
    /// not start.
    pub fn validate_startup(&self) -> Result<(), String> {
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
        if let (Some(out), Some(projects)) = (
            self.google_drive_output_folder_id.as_deref(),
            self.google_drive_projects_folder_id.as_deref(),
        ) {
            if out == projects {
                return Err("GOOGLE_DRIVE_OUTPUT_FOLDER_ID must differ from GOOGLE_DRIVE_PROJECTS_FOLDER_ID: generated Docs would be read back as your own reports".into());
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
    match env::var(key) {
        Ok(v) => match v.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" | "on" => true,
            "0" | "false" | "no" | "off" => false,
            _ => default,
        },
        Err(_) => default,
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
            google_drive_output_folder_id: Some("f1".into()),
            google_drive_projects_folder_id: Some("f1".into()),
            ..prod(Some("owner@household.invalid"))
        };
        assert!(same_folders.validate_startup().is_err());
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
    fn control_database_sits_next_to_the_user_database() {
        let c = AppConfig {
            database_url: "sqlite:///var/lib/career-os/career-os.db?mode=rwc".into(),
            ..AppConfig::default()
        };
        assert_eq!(
            c.control_database_url(),
            "sqlite:///var/lib/career-os/career-os-control.db?mode=rwc"
        );
        assert_eq!(
            sibling_database_url("sqlite://./data/career-os.db", "x.db"),
            "sqlite://./data/x.db?mode=rwc"
        );
        assert_eq!(
            sibling_database_url("sqlite::memory:", "x.db"),
            "sqlite::memory:"
        );
    }
}
