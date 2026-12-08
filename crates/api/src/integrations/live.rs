//! Connection settings that change while the app runs (in-app account, P1).
//!
//! The mail, digest, calendar and push clients used to be built once at
//! startup from `.env`. They now live in one [`LiveIntegrations`] holder.
//! Settings saved in the app are stored in `integration_config` (plain values
//! as JSON, secrets sealed with the secrets key) and layered over `.env`:
//! a value set in the app wins, anything else falls back to `.env`. Saving
//! rebuilds the set, so the next scheduler tick or manual action uses it with
//! no restart.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, RwLock},
};

use serde::Serialize;
use sqlx::SqlitePool;

use crate::{
    config::{env_non_empty, AppConfig, CaldavConfig, ImapConfig, SmtpConfig, WebPushConfig},
    db::now_iso,
    error::AppError,
    integrations::{
        caldav::CaldavClient, imap::ImapClient, smtp::SmtpDigestClient, web_push::WebPushClient,
    },
    secrets::SecretStore,
};

/// The four connection groups the app can store (`integration_config.name`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    Mail,
    Smtp,
    Caldav,
    Push,
}

impl Group {
    pub const ALL: [Group; 4] = [Group::Mail, Group::Smtp, Group::Caldav, Group::Push];

    pub fn name(self) -> &'static str {
        match self {
            Group::Mail => "mail",
            Group::Smtp => "smtp",
            Group::Caldav => "caldav",
            Group::Push => "push",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|g| g.name() == name)
    }

    /// Settings the app may store for this group, as env-style names.
    pub fn plain_keys(self) -> &'static [&'static str] {
        match self {
            Group::Mail => &[
                "IMAP_HOST",
                "IMAP_PORT",
                "IMAP_USER",
                "IMAP_INBOX_MAILBOX",
                "IMAP_DRAFTS_MAILBOX",
                "IMAP_SENT_MAILBOX",
                "IMAP_AUTH_SERV_ID",
                "MAIL_SYNC_INTERVAL_HOURS",
            ],
            Group::Smtp => &[
                "SMTP_HOST",
                "SMTP_PORT",
                "SMTP_USER",
                "SMTP_FROM",
                "SMTP_TO",
                "SMTP_TLS_MODE",
                "SMTP_DIGEST_ENABLED",
                "SMTP_DIGEST_UTC",
                "SMTP_DIGEST_SEND_EMPTY",
            ],
            Group::Caldav => &[
                "RADICALE_URL",
                "RADICALE_USERNAME",
                "RADICALE_EVENTS_COLLECTION",
                "RADICALE_TODOS_COLLECTION",
                "RADICALE_PUBLIC_URL",
                "CALDAV_SYNC_INTERVAL_MINUTES",
                "CALDAV_ALARM_INTERVIEW_MINUTES",
                "CALDAV_ALARM_PREP_MINUTES",
            ],
            Group::Push => &["VAPID_PUBLIC_KEY", "VAPID_SUBJECT"],
        }
    }

    /// Settings stored sealed. They are write-only through the API.
    pub fn secret_keys(self) -> &'static [&'static str] {
        match self {
            Group::Mail => &["IMAP_PASSWORD"],
            Group::Smtp => &["SMTP_PASSWORD"],
            Group::Caldav => &["RADICALE_PASSWORD"],
            Group::Push => &["VAPID_PRIVATE_KEY"],
        }
    }

    fn owns(self, key: &str) -> bool {
        self.plain_keys().contains(&key) || self.secret_keys().contains(&key)
    }
}

/// Where an effective setting comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Saved in the app.
    App,
    /// Read from `.env`.
    Env,
    /// Not set anywhere.
    Unset,
}

/// Settings saved in the app, as env-style names with secrets already opened.
/// `Debug` never prints values.
#[derive(Clone, Default)]
pub struct Overrides {
    values: BTreeMap<String, String>,
    /// Groups whose secrets could not be opened (no key, or a wrong one).
    pub locked: BTreeSet<Group>,
}

impl std::fmt::Debug for Overrides {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Overrides")
            .field("keys", &self.values.keys().collect::<Vec<_>>())
            .field("locked", &self.locked)
            .finish()
    }
}

impl Overrides {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.values.get(key).map(String::as_str)
    }

    pub fn has_group(&self, group: Group) -> bool {
        self.values.keys().any(|k| group.owns(k))
    }

    /// Effective value: the app's, else `.env`'s.
    pub fn lookup(&self, key: &str) -> Option<String> {
        self.get(key)
            .map(str::to_string)
            .or_else(|| env_non_empty(key))
    }

    pub fn source_of(&self, key: &str) -> Source {
        if self.get(key).is_some() {
            Source::App
        } else if env_non_empty(key).is_some() {
            Source::Env
        } else {
            Source::Unset
        }
    }

    #[cfg(test)]
    pub fn from_pairs(pairs: &[(&str, &str)]) -> Self {
        Self {
            values: pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            locked: BTreeSet::new(),
        }
    }
}

/// The four clients and the settings they were built from.
#[derive(Clone)]
pub struct IntegrationSet {
    pub imap_cfg: ImapConfig,
    pub imap: ImapClient,
    pub smtp_cfg: SmtpConfig,
    pub smtp: Option<SmtpDigestClient>,
    pub web_push_cfg: WebPushConfig,
    pub push: Option<WebPushClient>,
    pub caldav_cfg: CaldavConfig,
    pub caldav: CaldavClient,
}

impl IntegrationSet {
    /// Builds the set from `.env` (already parsed into `config`) and the
    /// in-app overrides. A group with no in-app values reuses `config` as is.
    pub fn build(config: &AppConfig, overrides: &Overrides) -> Self {
        let lookup = |key: &str| overrides.lookup(key);
        let imap_cfg = if overrides.has_group(Group::Mail) {
            ImapConfig::from_lookup(lookup)
        } else {
            config.imap.clone()
        };
        let smtp_cfg = if overrides.has_group(Group::Smtp) {
            SmtpConfig::from_lookup(lookup)
        } else {
            config.smtp.clone()
        };
        let caldav_cfg = if overrides.has_group(Group::Caldav) {
            CaldavConfig::from_lookup(lookup)
        } else {
            config.caldav.clone()
        };
        let web_push_cfg = if overrides.has_group(Group::Push) {
            WebPushConfig::from_lookup(lookup, config.allowed_auth_user.as_deref())
        } else {
            config.web_push.clone()
        };
        Self::from_configs(imap_cfg, smtp_cfg, caldav_cfg, web_push_cfg)
    }

    pub fn from_configs(
        imap_cfg: ImapConfig,
        smtp_cfg: SmtpConfig,
        caldav_cfg: CaldavConfig,
        web_push_cfg: WebPushConfig,
    ) -> Self {
        Self {
            imap: ImapClient::from_config(&imap_cfg),
            smtp: SmtpDigestClient::from_config(&smtp_cfg),
            caldav: CaldavClient::from_config(&caldav_cfg),
            push: WebPushClient::from_config(&web_push_cfg),
            imap_cfg,
            smtp_cfg,
            caldav_cfg,
            web_push_cfg,
        }
    }

    pub fn from_env_config(config: &AppConfig) -> Self {
        Self::from_configs(
            config.imap.clone(),
            config.smtp.clone(),
            config.caldav.clone(),
            config.web_push.clone(),
        )
    }
}

/// The current set, replaceable while the app runs. Cloning the handle shares it.
#[derive(Clone)]
pub struct LiveIntegrations {
    inner: Arc<RwLock<Arc<IntegrationSet>>>,
}

impl LiveIntegrations {
    pub fn new(set: IntegrationSet) -> Self {
        Self {
            inner: Arc::new(RwLock::new(Arc::new(set))),
        }
    }

    pub fn current(&self) -> Arc<IntegrationSet> {
        match self.inner.read() {
            Ok(guard) => Arc::clone(&guard),
            Err(poisoned) => Arc::clone(&poisoned.into_inner()),
        }
    }

    pub fn replace(&self, set: IntegrationSet) {
        let mut guard = match self.inner.write() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        *guard = Arc::new(set);
    }

    /// Changes one part of the current set (tests swap in a mock client).
    #[cfg(test)]
    pub fn update(&self, change: impl FnOnce(&mut IntegrationSet)) {
        let mut set = (*self.current()).clone();
        change(&mut set);
        self.replace(set);
    }
}

#[derive(sqlx::FromRow)]
struct Row {
    name: String,
    config_json: String,
    secrets_ciphertext: Option<String>,
}

/// Reads every saved group. Secrets that cannot be opened mark the group
/// `locked` and are left out (the app keeps running on `.env` values).
pub async fn load_overrides(pool: &SqlitePool, store: &SecretStore) -> Result<Overrides, AppError> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT name, config_json, secrets_ciphertext FROM integration_config ORDER BY name",
    )
    .fetch_all(pool)
    .await?;
    let mut out = Overrides::default();
    for row in rows {
        let Some(group) = Group::from_name(&row.name) else {
            continue;
        };
        let plain: BTreeMap<String, String> =
            serde_json::from_str(&row.config_json).unwrap_or_default();
        for (key, value) in plain {
            if group.plain_keys().contains(&key.as_str()) && !value.trim().is_empty() {
                out.values.insert(key, value);
            }
        }
        let Some(sealed) = row.secrets_ciphertext.filter(|s| !s.is_empty()) else {
            continue;
        };
        let opened = store
            .cipher()?
            .and_then(|cipher| cipher.decrypt(&sealed).ok())
            .and_then(|json| serde_json::from_str::<BTreeMap<String, String>>(&json).ok());
        match opened {
            Some(secrets) => {
                for (key, value) in secrets {
                    if group.secret_keys().contains(&key.as_str()) && !value.is_empty() {
                        out.values.insert(key, value);
                    }
                }
            }
            None => {
                tracing::warn!(
                    group = group.name(),
                    "saved secrets cannot be opened; using .env values"
                );
                out.locked.insert(group);
            }
        }
    }
    Ok(out)
}

/// Names of the secret settings saved for a group, never their values.
pub async fn saved_secret_names(
    pool: &SqlitePool,
    store: &SecretStore,
    group: Group,
) -> Result<Vec<String>, AppError> {
    let sealed: Option<Option<String>> =
        sqlx::query_scalar("SELECT secrets_ciphertext FROM integration_config WHERE name = ?1")
            .bind(group.name())
            .fetch_optional(pool)
            .await?;
    let Some(Some(sealed)) = sealed.filter(|s| s.as_deref().is_some_and(|v| !v.is_empty())) else {
        return Ok(Vec::new());
    };
    let names = store
        .cipher()?
        .and_then(|c| c.decrypt(&sealed).ok())
        .and_then(|json| serde_json::from_str::<BTreeMap<String, String>>(&json).ok())
        .map(|m| m.into_keys().collect())
        .unwrap_or_default();
    Ok(names)
}

/// Saves a group. `plain` replaces the group's plain settings; `secrets` are
/// merged over the saved ones (a name not listed keeps its value, so editing
/// a host does not ask for the password again). Unknown names are refused.
pub async fn save_group(
    pool: &SqlitePool,
    store: &SecretStore,
    group: Group,
    plain: &BTreeMap<String, String>,
    secrets: &BTreeMap<String, String>,
) -> Result<(), AppError> {
    for key in plain.keys() {
        if !group.plain_keys().contains(&key.as_str()) {
            return Err(AppError::BadRequest(format!(
                "{key} is not a {} setting",
                group.name()
            )));
        }
    }
    for key in secrets.keys() {
        if !group.secret_keys().contains(&key.as_str()) {
            return Err(AppError::BadRequest(format!(
                "{key} is not a {} secret",
                group.name()
            )));
        }
    }
    let plain: BTreeMap<&String, &String> =
        plain.iter().filter(|(_, v)| !v.trim().is_empty()).collect();
    let plain_json = serde_json::to_string(&plain)
        .map_err(|e| AppError::Internal(anyhow::anyhow!("serialising settings: {e}")))?;

    let sealed = if secrets.is_empty() {
        None
    } else {
        let cipher = store.cipher_or_create()?;
        let mut merged: BTreeMap<String, String> = sqlx::query_scalar::<_, Option<String>>(
            "SELECT secrets_ciphertext FROM integration_config WHERE name = ?1",
        )
        .bind(group.name())
        .fetch_optional(pool)
        .await?
        .flatten()
        .filter(|s| !s.is_empty())
        .and_then(|sealed| cipher.decrypt(&sealed).ok())
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default();
        for (key, value) in secrets {
            if value.is_empty() {
                merged.remove(key);
            } else {
                merged.insert(key.clone(), value.clone());
            }
        }
        let json = serde_json::to_string(&merged)
            .map_err(|e| AppError::Internal(anyhow::anyhow!("serialising secrets: {e}")))?;
        Some(
            cipher
                .encrypt(&json)
                .map_err(|_| AppError::Internal(anyhow::anyhow!("sealing secrets failed")))?,
        )
    };

    let now = now_iso();
    // `COALESCE` keeps the old sealed secrets when this save carries none.
    sqlx::query(
        "INSERT INTO integration_config (name, config_json, secrets_ciphertext, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(name) DO UPDATE SET
             config_json = excluded.config_json,
             secrets_ciphertext = COALESCE(excluded.secrets_ciphertext, integration_config.secrets_ciphertext),
             updated_at = excluded.updated_at",
    )
    .bind(group.name())
    .bind(plain_json)
    .bind(sealed)
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

/// Forgets everything saved for a group; `.env` values apply again.
pub async fn clear_group(pool: &SqlitePool, group: Group) -> Result<(), AppError> {
    sqlx::query("DELETE FROM integration_config WHERE name = ?1")
        .bind(group.name())
        .execute(pool)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db::init_pool, secrets::TestDir};

    async fn pool() -> SqlitePool {
        init_pool("sqlite::memory:").await.unwrap()
    }

    fn map(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[tokio::test]
    async fn saved_values_round_trip_and_secrets_are_sealed_in_the_database() {
        let (pool, dir) = (pool().await, TestDir::new());
        let store = SecretStore::for_test(dir.path());
        save_group(
            &pool,
            &store,
            Group::Mail,
            &map(&[
                ("IMAP_HOST", "imap.example.com"),
                ("IMAP_USER", "you@example.com"),
            ]),
            &map(&[("IMAP_PASSWORD", "planted-secret-value")]),
        )
        .await
        .unwrap();

        // Nothing readable in the stored row.
        let (json, sealed): (String, Option<String>) = sqlx::query_as(
            "SELECT config_json, secrets_ciphertext FROM integration_config WHERE name = 'mail'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(!json.contains("planted-secret-value"));
        assert!(!sealed.as_deref().unwrap().contains("planted-secret-value"));

        let loaded = load_overrides(&pool, &store).await.unwrap();
        assert_eq!(loaded.get("IMAP_HOST"), Some("imap.example.com"));
        assert_eq!(loaded.get("IMAP_PASSWORD"), Some("planted-secret-value"));
        assert!(!format!("{loaded:?}").contains("planted-secret-value"));
        assert_eq!(
            saved_secret_names(&pool, &store, Group::Mail)
                .await
                .unwrap(),
            vec!["IMAP_PASSWORD".to_string()]
        );
    }

    #[tokio::test]
    async fn editing_plain_settings_keeps_the_saved_secret() {
        let (pool, dir) = (pool().await, TestDir::new());
        let store = SecretStore::for_test(dir.path());
        save_group(
            &pool,
            &store,
            Group::Mail,
            &map(&[("IMAP_HOST", "a.example.com")]),
            &map(&[("IMAP_PASSWORD", "keep-me")]),
        )
        .await
        .unwrap();
        save_group(
            &pool,
            &store,
            Group::Mail,
            &map(&[("IMAP_HOST", "b.example.com")]),
            &BTreeMap::new(),
        )
        .await
        .unwrap();
        let loaded = load_overrides(&pool, &store).await.unwrap();
        assert_eq!(loaded.get("IMAP_HOST"), Some("b.example.com"));
        assert_eq!(loaded.get("IMAP_PASSWORD"), Some("keep-me"));
    }

    #[tokio::test]
    async fn an_empty_secret_value_removes_that_secret() {
        let (pool, dir) = (pool().await, TestDir::new());
        let store = SecretStore::for_test(dir.path());
        save_group(
            &pool,
            &store,
            Group::Smtp,
            &BTreeMap::new(),
            &map(&[("SMTP_PASSWORD", "x")]),
        )
        .await
        .unwrap();
        save_group(
            &pool,
            &store,
            Group::Smtp,
            &BTreeMap::new(),
            &map(&[("SMTP_PASSWORD", "")]),
        )
        .await
        .unwrap();
        let loaded = load_overrides(&pool, &store).await.unwrap();
        assert!(loaded.get("SMTP_PASSWORD").is_none());
    }

    #[tokio::test]
    async fn names_outside_the_group_are_refused() {
        let (pool, dir) = (pool().await, TestDir::new());
        let store = SecretStore::for_test(dir.path());
        let err = save_group(
            &pool,
            &store,
            Group::Mail,
            &map(&[("SMTP_HOST", "smtp.example.com")]),
            &BTreeMap::new(),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
        let err = save_group(
            &pool,
            &store,
            Group::Mail,
            &BTreeMap::new(),
            &map(&[("IMAP_USER", "x")]),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn a_wrong_key_locks_the_group_and_keeps_plain_values() {
        let (pool, dir) = (pool().await, TestDir::new());
        save_group(
            &pool,
            &SecretStore::for_test(dir.path()),
            Group::Mail,
            &map(&[("IMAP_HOST", "imap.example.com")]),
            &map(&[("IMAP_PASSWORD", "x")]),
        )
        .await
        .unwrap();
        // A different key (as after losing the key file).
        let other = SecretStore::for_test(dir.path());
        let loaded = load_overrides(&pool, &other).await.unwrap();
        assert!(loaded.locked.contains(&Group::Mail));
        assert!(loaded.get("IMAP_PASSWORD").is_none());
        assert_eq!(loaded.get("IMAP_HOST"), Some("imap.example.com"));
    }

    #[tokio::test]
    async fn the_first_secret_creates_the_key_file_when_no_key_is_configured() {
        let (pool, dir) = (pool().await, TestDir::new());
        let store = SecretStore::for_test_file(dir.path());
        assert!(!store.has_key());
        save_group(
            &pool,
            &store,
            Group::Push,
            &BTreeMap::new(),
            &map(&[("VAPID_PRIVATE_KEY", "k")]),
        )
        .await
        .unwrap();
        assert!(store.has_key());
        let loaded = load_overrides(&pool, &store).await.unwrap();
        assert_eq!(loaded.get("VAPID_PRIVATE_KEY"), Some("k"));
    }

    #[tokio::test]
    async fn clearing_a_group_falls_back_to_env() {
        let (pool, dir) = (pool().await, TestDir::new());
        let store = SecretStore::for_test(dir.path());
        save_group(
            &pool,
            &store,
            Group::Mail,
            &map(&[("IMAP_HOST", "x.example.com")]),
            &BTreeMap::new(),
        )
        .await
        .unwrap();
        clear_group(&pool, Group::Mail).await.unwrap();
        let loaded = load_overrides(&pool, &store).await.unwrap();
        assert!(!loaded.has_group(Group::Mail));
    }

    #[test]
    fn an_in_app_value_beats_env_and_reports_its_source() {
        let overrides = Overrides::from_pairs(&[
            ("IMAP_HOST", "imap.example.com"),
            ("IMAP_USER", "you@example.com"),
            ("IMAP_PASSWORD", "pw"),
        ]);
        let config = AppConfig::default();
        let set = IntegrationSet::build(&config, &overrides);
        assert!(set.imap.is_configured());
        assert_eq!(set.imap_cfg.host.as_deref(), Some("imap.example.com"));
        assert_eq!(overrides.source_of("IMAP_HOST"), Source::App);
        assert_eq!(
            overrides.source_of("SMTP_HOST_NOT_SET_ANYWHERE"),
            Source::Unset
        );
    }

    #[test]
    fn a_group_without_in_app_values_keeps_the_env_config() {
        let overrides = Overrides::from_pairs(&[("IMAP_HOST", "imap.example.com")]);
        let config = AppConfig::default();
        let set = IntegrationSet::build(&config, &overrides);
        assert_eq!(set.smtp_cfg, config.smtp);
        assert_eq!(set.caldav_cfg, config.caldav);
    }

    #[test]
    fn replacing_the_set_changes_what_the_next_caller_sees() {
        let config = AppConfig::default();
        let live = LiveIntegrations::new(IntegrationSet::from_env_config(&config));
        assert!(!live.current().imap.is_configured());
        let overrides = Overrides::from_pairs(&[
            ("IMAP_HOST", "imap.example.com"),
            ("IMAP_USER", "you@example.com"),
            ("IMAP_PASSWORD", "pw"),
        ]);
        live.replace(IntegrationSet::build(&config, &overrides));
        assert!(live.current().imap.is_configured());
    }

    #[tokio::test]
    async fn saving_then_reloading_applies_without_a_restart_and_no_status_leaks_a_secret() {
        use std::sync::Arc;

        use crate::{
            ai::mock::MockAiProvider,
            routes::{alerts::get_alerts_status, caldav::get_caldav_status, mail::get_mail_status},
            state::{AppState, UserState},
        };

        let pool = pool().await;
        let state = AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider));
        assert!(!state.imap().is_configured());

        let planted = "planted-secret-value-123";
        save_group(
            &state.pool,
            &state.secrets,
            Group::Mail,
            &map(&[
                ("IMAP_HOST", "imap.example.com"),
                ("IMAP_USER", "you@example.com"),
            ]),
            &map(&[("IMAP_PASSWORD", planted)]),
        )
        .await
        .unwrap();
        save_group(
            &state.pool,
            &state.secrets,
            Group::Caldav,
            &map(&[
                ("RADICALE_URL", "http://radicale:5232"),
                ("RADICALE_USERNAME", "owner"),
            ]),
            &map(&[("RADICALE_PASSWORD", planted)]),
        )
        .await
        .unwrap();
        save_group(
            &state.pool,
            &state.secrets,
            Group::Push,
            &BTreeMap::new(),
            &map(&[("VAPID_PRIVATE_KEY", planted)]),
        )
        .await
        .unwrap();
        // Saved but not applied until reload.
        assert!(!state.imap().is_configured());
        state.reload_integrations().await.unwrap();
        assert!(state.imap().is_configured());
        assert!(state.caldav().is_configured());
        assert_eq!(
            state.integrations().imap_cfg.host.as_deref(),
            Some("imap.example.com")
        );

        let mail = get_mail_status(UserState(state.clone())).await.unwrap();
        let caldav = get_caldav_status(UserState(state.clone())).await.unwrap();
        let alerts = get_alerts_status(UserState(state.clone())).await.unwrap();
        for body in [
            serde_json::to_string(&mail.0).unwrap(),
            serde_json::to_string(&caldav.0).unwrap(),
            serde_json::to_string(&alerts.0).unwrap(),
            format!("{:?}", state.integrations().imap_cfg),
            format!("{:?}", state.integrations().caldav_cfg),
            format!("{:?}", state.integrations().web_push_cfg),
        ] {
            assert!(!body.contains(planted), "secret leaked: {body}");
        }
        assert!(mail.0.configured);

        // Clearing falls back to `.env` (nothing set here) without a restart.
        clear_group(&state.pool, Group::Mail).await.unwrap();
        state.reload_integrations().await.unwrap();
        assert!(!state.imap().is_configured());
    }
}
