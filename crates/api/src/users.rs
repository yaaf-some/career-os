//! Household users (JOB-15, ADR-005).
//!
//! The control database lists users. Each user's data lives in their own
//! SQLite file, so a request can only ever reach the caller's data: the
//! request's `AppState` carries that user's pool, profile folder and settings.
//! The admin's database and profile folder are the existing `DATABASE_URL` and
//! `CAREER_OS_DATA_DIR`.

use std::{collections::HashMap, path::PathBuf, sync::Arc};

use serde::Serialize;
use sqlx::{FromRow, SqlitePool};
use tokio::sync::RwLock;
use utoipa::ToSchema;

use crate::{
    config::sibling_database_url,
    db::{init_control_pool, init_pool, new_id, now_iso},
    error::AppError,
    state::AppState,
};

pub const ROLE_ADMIN: &str = "admin";
pub const ROLE_USER: &str = "user";
pub const STATUS_INVITED: &str = "invited";
pub const STATUS_ACTIVE: &str = "active";
pub const STATUS_DISABLED: &str = "disabled";

/// The login used for the admin in open mode (`CAREER_OS_AUTH_OPEN`).
pub const OPEN_MODE_LOGIN: &str = "open-mode-admin";

/// Settings keys (in each user's own `settings` table) for their Drive
/// folders. For the admin, `GOOGLE_DRIVE_*_FOLDER_ID` apply when unset.
pub const DRIVE_OUTPUT_FOLDER_KEY: &str = "drive_output_folder_id";
pub const DRIVE_PROJECTS_FOLDER_KEY: &str = "drive_projects_folder_id";

/// OAuth `state` values older than this are refused.
const OAUTH_STATE_TTL_MINUTES: i64 = 10;

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
pub struct User {
    pub id: String,
    pub tailscale_login: String,
    pub display_name: String,
    pub google_email: Option<String>,
    /// `admin` or `user`.
    pub role: String,
    /// `invited`, `active` or `disabled`.
    pub status: String,
    pub created_at: String,
    pub onboarded_at: Option<String>,
    #[serde(skip)]
    pub db_url: Option<String>,
    #[serde(skip)]
    pub data_dir: Option<String>,
}

impl User {
    pub fn is_admin(&self) -> bool {
        self.role == ROLE_ADMIN
    }
}

/// The caller of a request, added by the login middleware.
#[derive(Clone)]
pub struct UserCtx {
    pub user: User,
    /// State scoped to this user: their pool, profile folder and settings.
    pub state: AppState,
}

const USER_COLUMNS: &str = "id, tailscale_login, display_name, google_email, role, status, created_at, onboarded_at, db_url, data_dir";

pub struct Registry {
    control: SqlitePool,
    /// Shared clients and config. Its pool is the admin's database.
    template: AppState,
    /// Where new users' databases and profile folders go.
    users_dir: PathBuf,
    states: RwLock<HashMap<String, AppState>>,
}

impl Registry {
    pub async fn open(template: AppState) -> anyhow::Result<Arc<Self>> {
        let control_url = template.config.control_database_url();
        let control = init_control_pool(&control_url).await?;
        // EVO-6: Litestream watches users/ for new household databases, so
        // the directory must exist before the first invite.
        if !template.config.database_url.contains(":memory:") {
            std::fs::create_dir_all(users_dir_for(&template.config.database_url))?;
        }
        Ok(Self::with_control(control, template))
    }

    pub fn with_control(control: SqlitePool, template: AppState) -> Arc<Self> {
        let users_dir = users_dir_for(&template.config.database_url);
        let template = AppState {
            users: None,
            ..template
        };
        Arc::new(Self {
            control,
            template,
            users_dir,
            states: RwLock::new(HashMap::new()),
        })
    }

    pub fn control(&self) -> &SqlitePool {
        &self.control
    }

    /// Makes sure the admin exists. The first start creates them from
    /// `ALLOWED_AUTH_USER` / `ALLOWED_TAILSCALE_USER` (or the open-mode login). Later starts refuse
    /// a different login, so changing the env never hands over the data.
    pub async fn bootstrap(&self) -> anyhow::Result<User> {
        let config = &self.template.config;
        let wanted = if config.auth_open {
            None
        } else {
            Some(
                config
                    .allowed_auth_user
                    .as_deref()
                    .map(normalize_login)
                    .ok_or_else(|| {
                        anyhow::anyhow!(
                            "{} (or {}) is not set",
                            crate::config::ADMIN_LOGIN_VAR,
                            crate::config::ADMIN_LOGIN_VAR_OLD
                        )
                    })?,
            )
        };

        if let Some(admin) = self.admin().await? {
            if let Some(wanted) = wanted {
                if admin.tailscale_login != wanted {
                    anyhow::bail!(
                        "{} does not match the admin in the control database. \
                         The admin can't be changed by editing the env.",
                        config.allowed_auth_user_var
                    );
                }
            }
            return Ok(admin);
        }

        let login = wanted.unwrap_or_else(|| OPEN_MODE_LOGIN.to_string());
        let id = new_id();
        sqlx::query(
            "INSERT INTO users (id, tailscale_login, display_name, role, status, created_at, onboarded_at)
             VALUES (?1, ?2, 'Admin', ?3, ?4, ?5, ?5)",
        )
        .bind(&id)
        .bind(&login)
        .bind(ROLE_ADMIN)
        .bind(STATUS_ACTIVE)
        .bind(now_iso())
        .execute(&self.control)
        .await?;
        tracing::info!("created the admin user in the control database");
        self.get(&id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("admin row missing after insert"))
    }

    pub async fn admin(&self) -> Result<Option<User>, AppError> {
        let sql = format!("SELECT {USER_COLUMNS} FROM users WHERE role = ?1");
        Ok(sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(sql))
            .bind(ROLE_ADMIN)
            .fetch_optional(&self.control)
            .await?)
    }

    pub async fn get(&self, id: &str) -> Result<Option<User>, AppError> {
        let sql = format!("SELECT {USER_COLUMNS} FROM users WHERE id = ?1");
        Ok(sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(sql))
            .bind(id)
            .fetch_optional(&self.control)
            .await?)
    }

    pub async fn find_by_login(&self, login: &str) -> Result<Option<User>, AppError> {
        let sql = format!("SELECT {USER_COLUMNS} FROM users WHERE tailscale_login = ?1");
        Ok(sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(sql))
            .bind(normalize_login(login))
            .fetch_optional(&self.control)
            .await?)
    }

    pub async fn list(&self) -> Result<Vec<User>, AppError> {
        let sql = format!("SELECT {USER_COLUMNS} FROM users ORDER BY created_at");
        Ok(sqlx::query_as::<_, User>(sqlx::AssertSqlSafe(sql))
            .fetch_all(&self.control)
            .await?)
    }

    /// Adds an invited user with an empty database and profile folder.
    pub async fn create_user(
        &self,
        login: &str,
        display_name: &str,
        google_email: Option<&str>,
    ) -> Result<User, AppError> {
        let login = normalize_login(login);
        if login.is_empty() || login.contains(char::is_whitespace) || !login.contains('@') {
            return Err(AppError::BadRequest(
                "tailscale_login must be a single Tailscale login like name@example.com".into(),
            ));
        }
        let display_name = display_name.trim();
        if display_name.is_empty() || display_name.chars().count() > 80 {
            return Err(AppError::BadRequest(
                "display_name must be 1 to 80 characters".into(),
            ));
        }
        if self.find_by_login(&login).await?.is_some() {
            return Err(AppError::ConflictCode(
                "USER_EXISTS",
                "A user with that Tailscale login already exists.".into(),
            ));
        }
        let id = new_id();
        let dir = self.users_dir.join(&id);
        let data_dir = dir.join("profile");
        std::fs::create_dir_all(&data_dir).map_err(|e| AppError::Internal(e.into()))?;
        let db_url = format!("sqlite://{}/data.db?mode=rwc", dir.to_string_lossy());
        // Create and migrate the database now, so a bad path fails here.
        let pool = init_pool(&db_url).await?;
        pool.close().await;

        sqlx::query(
            "INSERT INTO users (id, tailscale_login, display_name, google_email, role, status, db_url, data_dir, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )
        .bind(&id)
        .bind(&login)
        .bind(display_name)
        .bind(google_email.map(str::trim).filter(|s| !s.is_empty()))
        .bind(ROLE_USER)
        .bind(STATUS_INVITED)
        .bind(&db_url)
        .bind(data_dir.to_string_lossy().as_ref())
        .bind(now_iso())
        .execute(&self.control)
        .await?;
        self.get(&id)
            .await?
            .ok_or_else(|| AppError::Internal(anyhow::anyhow!("user row missing after insert")))
    }

    /// Changes a user's status. The admin can't be disabled.
    pub async fn set_status(&self, id: &str, status: &str) -> Result<User, AppError> {
        let user = self
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound("user not found".into()))?;
        if user.is_admin() && status == STATUS_DISABLED {
            return Err(AppError::BadRequest("The admin can't be disabled.".into()));
        }
        let onboarded = if status == STATUS_ACTIVE && user.onboarded_at.is_none() {
            Some(now_iso())
        } else {
            user.onboarded_at.clone()
        };
        sqlx::query("UPDATE users SET status = ?1, onboarded_at = ?2 WHERE id = ?3")
            .bind(status)
            .bind(onboarded)
            .bind(id)
            .execute(&self.control)
            .await?;
        if status == STATUS_DISABLED {
            if let Some(state) = self.states.write().await.remove(id) {
                state.pool.close().await;
            }
        }
        self.get(id)
            .await?
            .ok_or_else(|| AppError::NotFound("user not found".into()))
    }

    /// The state for one user's requests, built once and cached.
    pub async fn state_for(&self, user: &User) -> Result<AppState, AppError> {
        if let Some(state) = self.states.read().await.get(&user.id) {
            return Ok(state.clone());
        }
        let mut states = self.states.write().await;
        if let Some(state) = states.get(&user.id) {
            return Ok(state.clone());
        }
        let state = self.build_state(user).await?;
        states.insert(user.id.clone(), state.clone());
        Ok(state)
    }

    /// Drops a cached state, so the next request rereads the user's settings.
    pub async fn invalidate(&self, user_id: &str) {
        self.states.write().await.remove(user_id);
    }

    /// Active users with their states, for the scheduler.
    pub async fn active_states(&self) -> Result<Vec<(User, AppState)>, AppError> {
        let mut out = Vec::new();
        for user in self.list().await? {
            if user.status != STATUS_ACTIVE {
                continue;
            }
            match self.state_for(&user).await {
                Ok(state) => out.push((user, state)),
                Err(err) => {
                    tracing::warn!(user_id = %user.id, error = %err, "could not open a user's database")
                }
            }
        }
        Ok(out)
    }

    async fn build_state(&self, user: &User) -> Result<AppState, AppError> {
        let base = &self.template;
        let mut config = (*base.config).clone();
        let pool = if user.is_admin() {
            base.pool.clone()
        } else {
            let url = user
                .db_url
                .as_deref()
                .ok_or_else(|| AppError::Internal(anyhow::anyhow!("user has no database")))?;
            let dir = user
                .data_dir
                .as_deref()
                .ok_or_else(|| AppError::Internal(anyhow::anyhow!("user has no profile folder")))?;
            config.data_dir = PathBuf::from(dir);
            // Personal env values belong to the admin only.
            config.google_drive_output_folder_id = None;
            config.google_drive_projects_folder_id = None;
            config.home_location_area = None;
            config.profile_summary = None;
            config.linear_api_key = None;
            config.linear_team_id = None;
            init_pool(url).await?
        };

        if let Some(out) = setting_string(&pool, DRIVE_OUTPUT_FOLDER_KEY).await? {
            config.google_drive_output_folder_id = Some(out);
        }
        if let Some(projects) = setting_string(&pool, DRIVE_PROJECTS_FOLDER_KEY).await? {
            config.google_drive_projects_folder_id = Some(projects);
        }
        // Generated Docs must never land where the app reads your own reports.
        if config.google_drive_output_folder_id.is_some()
            && config.google_drive_output_folder_id == config.google_drive_projects_folder_id
        {
            tracing::warn!(user_id = %user.id, "output folder equals projects folder; ignoring the output folder");
            config.google_drive_output_folder_id = None;
        }

        Ok(AppState {
            pool,
            config: Arc::new(config),
            linear: if user.is_admin() {
                base.linear.clone()
            } else {
                None
            },
            sync_lock: Default::default(),
            users: None,
            ..base.clone()
        })
    }

    /// Ties a new OAuth `state` to the user who asked for the connect URL.
    pub async fn save_oauth_state(&self, user_id: &str, state: &str) -> Result<(), AppError> {
        let cutoff = cutoff_iso();
        sqlx::query("DELETE FROM oauth_states WHERE user_id = ?1 OR created_at < ?2")
            .bind(user_id)
            .bind(&cutoff)
            .execute(&self.control)
            .await?;
        sqlx::query("INSERT INTO oauth_states (state, user_id, created_at) VALUES (?1, ?2, ?3)")
            .bind(state)
            .bind(user_id)
            .bind(now_iso())
            .execute(&self.control)
            .await?;
        Ok(())
    }

    /// Uses up an OAuth `state` and returns its user, if it is known and fresh.
    pub async fn take_oauth_state(&self, state: &str) -> Result<Option<User>, AppError> {
        let row: Option<(String, String)> = sqlx::query_as(
            "DELETE FROM oauth_states WHERE state = ?1 RETURNING user_id, created_at",
        )
        .bind(state)
        .fetch_optional(&self.control)
        .await?;
        let Some((user_id, created_at)) = row else {
            return Ok(None);
        };
        if created_at < cutoff_iso() {
            return Ok(None);
        }
        self.get(&user_id).await
    }

    /// Database URLs to back up: the control database, then each user's.
    pub async fn backup_targets(&self) -> Result<Vec<(String, String)>, AppError> {
        let mut out = vec![(
            "control".to_string(),
            self.template.config.control_database_url(),
        )];
        for user in self.list().await? {
            let url = if user.is_admin() {
                self.template.config.database_url.clone()
            } else {
                match user.db_url {
                    Some(url) => url,
                    None => continue,
                }
            };
            out.push((user.id, url));
        }
        Ok(out)
    }
}

pub fn normalize_login(login: &str) -> String {
    login.trim().to_ascii_lowercase()
}

fn cutoff_iso() -> String {
    (chrono::Utc::now() - chrono::Duration::minutes(OAUTH_STATE_TTL_MINUTES))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// `users/` next to the admin database (inside the same volume).
fn users_dir_for(database_url: &str) -> PathBuf {
    if database_url.contains(":memory:") {
        return std::env::temp_dir().join(format!("career-os-users-{}", std::process::id()));
    }
    let url = sibling_database_url(database_url, "users");
    let path = url
        .strip_prefix("sqlite://")
        .or_else(|| url.strip_prefix("sqlite:"))
        .unwrap_or(&url);
    PathBuf::from(path.split('?').next().unwrap_or(path))
}

async fn setting_string(pool: &SqlitePool, key: &str) -> Result<Option<String>, AppError> {
    let raw: Option<String> = sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?1")
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(raw
        .and_then(|v| serde_json::from_str::<String>(&v).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty()))
}

/// Extracts the caller's state (JOB-15). Handlers use this in place of
/// `State<AppState>`, so every query runs on the caller's own database.
/// Fails closed with 500 if the login middleware did not run. Unit tests that
/// mount a single route module without the middleware get the router state.
pub struct UserState(pub AppState);

impl<S> axum::extract::FromRequestParts<S> for UserState
where
    S: Send + Sync,
    AppState: axum::extract::FromRef<S>,
{
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &S,
    ) -> Result<Self, Self::Rejection> {
        if let Some(ctx) = parts.extensions.get::<UserCtx>() {
            return Ok(UserState(ctx.state.clone()));
        }
        #[cfg(test)]
        {
            use axum::extract::FromRef;
            Ok(UserState(AppState::from_ref(state)))
        }
        #[cfg(not(test))]
        {
            let _ = state;
            Err(AppError::Internal(anyhow::anyhow!(
                "request has no user context"
            )))
        }
    }
}

/// Extracts the caller (JOB-15).
pub struct Caller(pub User);

impl<S: Send + Sync> axum::extract::FromRequestParts<S> for Caller {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        _state: &S,
    ) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<UserCtx>()
            .map(|ctx| Caller(ctx.user.clone()))
            .ok_or_else(|| AppError::Internal(anyhow::anyhow!("request has no user context")))
    }
}

#[cfg(test)]
#[path = "users_tests.rs"]
mod tests;
