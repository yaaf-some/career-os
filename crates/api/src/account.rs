//! The owner account, passkeys and unlock sessions (in-app account, P2).
//!
//! Tailscale stays the login: the auth middleware already proves who is
//! calling. A passkey adds a short "unlock" on top for actions that touch
//! secrets. This module holds the storage and the rules; the HTTP side is in
//! `routes/account.rs` and the `Unlocked` extractor in `middleware/unlock.rs`.

use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{DateTime, Utc};
use rand::{rngs::SysRng, TryRng};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use utoipa::ToSchema;
use uuid::Uuid;
use webauthn_rs::prelude::{Passkey, PasskeyAuthentication, PasskeyRegistration};

use crate::{db::now_iso, error::AppError};

/// An unlock lasts this long, fixed from the passkey check (not sliding).
pub const UNLOCK_SECS: i64 = 15 * 60;
/// A started passkey ceremony must finish within this long.
const CEREMONY_TTL: Duration = Duration::from_secs(5 * 60);
/// Failed unlock attempts allowed per window, then a pause.
const MAX_FAILURES: usize = 10;
const FAILURE_WINDOW: Duration = Duration::from_secs(5 * 60);

pub enum Ceremony {
    Register {
        state: PasskeyRegistration,
        name: String,
    },
    Authenticate(PasskeyAuthentication),
}

/// In-flight passkey ceremonies and the unlock attempt limiter. Lives in memory:
/// a restart only cancels ceremonies in progress.
#[derive(Default)]
pub struct Ceremonies {
    inner: Mutex<CeremonyInner>,
}

#[derive(Default)]
struct CeremonyInner {
    pending: HashMap<Uuid, (Instant, Ceremony)>,
    failures: VecDeque<Instant>,
}

impl Ceremonies {
    pub fn insert(&self, ceremony: Ceremony) -> Uuid {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        inner
            .pending
            .retain(|_, (at, _)| now.duration_since(*at) < CEREMONY_TTL);
        let id = Uuid::new_v4();
        inner.pending.insert(id, (now, ceremony));
        id
    }

    /// Takes the ceremony out; a ceremony can be finished only once.
    pub fn take(&self, id: Uuid) -> Option<Ceremony> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let (at, ceremony) = inner.pending.remove(&id)?;
        (Instant::now().duration_since(at) < CEREMONY_TTL).then_some(ceremony)
    }

    /// Err when too many recent failures; the caller answers 429.
    pub fn check_not_limited(&self) -> Result<(), AppError> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        while inner
            .failures
            .front()
            .is_some_and(|at| now.duration_since(*at) > FAILURE_WINDOW)
        {
            inner.failures.pop_front();
        }
        if inner.failures.len() >= MAX_FAILURES {
            return Err(AppError::RateLimitedCode(
                "UNLOCK_RATE_LIMITED",
                "Too many failed passkey checks. Wait a few minutes and try again.".into(),
            ));
        }
        Ok(())
    }

    pub fn record_failure(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.failures.push_back(Instant::now());
    }
}

#[derive(Debug, Clone, Serialize, ToSchema, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PasskeyInfo {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

/// What the account row says; `None` before setup claims it.
#[derive(Debug, Clone)]
pub struct Account {
    pub login: String,
    pub rp_id: Option<String>,
    pub setup_completed_at: Option<String>,
}

pub async fn load_account(pool: &SqlitePool) -> Result<Option<Account>, AppError> {
    let row: Option<(String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT login, rp_id, setup_completed_at FROM account WHERE id = 1")
            .fetch_optional(pool)
            .await?;
    Ok(row.map(|(login, rp_id, setup_completed_at)| Account {
        login,
        rp_id,
        setup_completed_at,
    }))
}

/// Creates the account for `login` on first setup and pins the passkey host.
/// An existing account keeps its login; its host is pinned if it had none.
pub async fn claim_account(pool: &SqlitePool, login: &str, rp_id: &str) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO account (id, login, rp_id) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET rp_id = COALESCE(account.rp_id, excluded.rp_id)",
    )
    .bind(login)
    .bind(rp_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn mark_setup_complete(pool: &SqlitePool) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE account SET setup_completed_at = COALESCE(setup_completed_at, ?1) WHERE id = 1",
    )
    .bind(now_iso())
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn passkey_count(pool: &SqlitePool) -> Result<i64, AppError> {
    Ok(sqlx::query_scalar("SELECT COUNT(*) FROM passkeys")
        .fetch_one(pool)
        .await?)
}

pub async fn list_passkeys(pool: &SqlitePool) -> Result<Vec<PasskeyInfo>, AppError> {
    Ok(sqlx::query_as(
        "SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at",
    )
    .fetch_all(pool)
    .await?)
}

pub async fn load_passkeys(pool: &SqlitePool) -> Result<Vec<(String, Passkey)>, AppError> {
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT id, credential_json FROM passkeys ORDER BY created_at")
            .fetch_all(pool)
            .await?;
    rows.into_iter()
        .map(|(id, json)| {
            serde_json::from_str::<Passkey>(&json)
                .map(|pk| (id, pk))
                .map_err(|e| AppError::Internal(anyhow::anyhow!("stored passkey unreadable: {e}")))
        })
        .collect()
}

pub async fn add_passkey(
    pool: &SqlitePool,
    name: &str,
    passkey: &Passkey,
) -> Result<String, AppError> {
    let id = Uuid::new_v4().to_string();
    let json = serde_json::to_string(passkey)
        .map_err(|e| AppError::Internal(anyhow::anyhow!("serialising passkey: {e}")))?;
    let name = clean_name(name);
    sqlx::query("INSERT INTO passkeys (id, name, credential_json) VALUES (?1, ?2, ?3)")
        .bind(&id)
        .bind(name)
        .bind(json)
        .execute(pool)
        .await?;
    Ok(id)
}

/// Saves the updated signature counter after a successful check.
pub async fn save_passkey_use(
    pool: &SqlitePool,
    id: &str,
    passkey: &Passkey,
) -> Result<(), AppError> {
    let json = serde_json::to_string(passkey)
        .map_err(|e| AppError::Internal(anyhow::anyhow!("serialising passkey: {e}")))?;
    sqlx::query("UPDATE passkeys SET credential_json = ?2, last_used_at = ?3 WHERE id = ?1")
        .bind(id)
        .bind(json)
        .bind(now_iso())
        .execute(pool)
        .await?;
    Ok(())
}

/// Removes one passkey. The last one cannot be removed: with none left, the
/// next visitor signed in as the owner could register a new one without any
/// check. `--reset-setup` on the host is the way to start over.
pub async fn delete_passkey(pool: &SqlitePool, id: &str) -> Result<(), AppError> {
    if passkey_count(pool).await? <= 1 {
        let exists: Option<String> = sqlx::query_scalar("SELECT id FROM passkeys WHERE id = ?1")
            .bind(id)
            .fetch_optional(pool)
            .await?;
        if exists.is_some() {
            return Err(AppError::ConflictCode(
                "LAST_PASSKEY",
                "This is your only passkey. Add another first, or reset setup from the host."
                    .into(),
            ));
        }
    }
    let removed = sqlx::query("DELETE FROM passkeys WHERE id = ?1")
        .bind(id)
        .execute(pool)
        .await?
        .rows_affected();
    if removed == 0 {
        return Err(AppError::NotFound("passkey not found".into()));
    }
    Ok(())
}

fn clean_name(name: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control()).collect();
    let name = name.trim();
    if name.is_empty() {
        "Passkey".to_string()
    } else {
        name.chars().take(40).collect()
    }
}

// ----------------------------------------------------------------- sessions --

fn token_hash(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Starts an unlock. Returns the cookie token (only its hash is stored).
pub async fn create_unlock_session(pool: &SqlitePool) -> Result<String, AppError> {
    let mut bytes = [0u8; 32];
    SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| AppError::Internal(anyhow::anyhow!("no secure random source")))?;
    let token = URL_SAFE_NO_PAD.encode(bytes);
    let expires = Utc::now() + chrono::Duration::seconds(UNLOCK_SECS);
    sqlx::query("DELETE FROM unlock_sessions WHERE expires_at <= ?1")
        .bind(now_iso())
        .execute(pool)
        .await?;
    sqlx::query("INSERT INTO unlock_sessions (token_hash, expires_at) VALUES (?1, ?2)")
        .bind(token_hash(&token))
        .bind(expires.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .execute(pool)
        .await?;
    Ok(token)
}

/// Seconds left on the session for `token`, or `None` when absent or expired.
pub async fn unlock_seconds_left(pool: &SqlitePool, token: &str) -> Result<Option<i64>, AppError> {
    let expires: Option<String> =
        sqlx::query_scalar("SELECT expires_at FROM unlock_sessions WHERE token_hash = ?1")
            .bind(token_hash(token))
            .fetch_optional(pool)
            .await?;
    let Some(expires) = expires else {
        return Ok(None);
    };
    let Ok(expires) = DateTime::parse_from_rfc3339(&expires) else {
        return Ok(None);
    };
    let left = (expires.with_timezone(&Utc) - Utc::now()).num_seconds();
    Ok((left > 0).then_some(left))
}

pub async fn end_unlock_session(pool: &SqlitePool, token: &str) -> Result<(), AppError> {
    sqlx::query("DELETE FROM unlock_sessions WHERE token_hash = ?1")
        .bind(token_hash(token))
        .execute(pool)
        .await?;
    Ok(())
}

/// `--reset-setup`: forget passkeys, unlock sessions and the account claim so
/// setup starts again. Saved connection settings and all other data stay.
pub async fn reset_setup(pool: &SqlitePool) -> Result<(), AppError> {
    sqlx::query("DELETE FROM unlock_sessions")
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM passkeys").execute(pool).await?;
    sqlx::query("DELETE FROM account").execute(pool).await?;
    Ok(())
}

// ------------------------------------------------------------------ cookie --

pub const COOKIE_NAME_SECURE: &str = "__Host-career_os_unlock";
pub const COOKIE_NAME_PLAIN: &str = "career_os_unlock";

/// `Set-Cookie` value for a fresh unlock. `secure` is false only for plain
/// http on localhost, where the `__Host-` prefix and `Secure` are not allowed.
pub fn unlock_cookie(token: &str, secure: bool) -> String {
    if secure {
        format!("{COOKIE_NAME_SECURE}={token}; Path=/; Max-Age={UNLOCK_SECS}; HttpOnly; Secure; SameSite=Strict")
    } else {
        format!(
            "{COOKIE_NAME_PLAIN}={token}; Path=/; Max-Age={UNLOCK_SECS}; HttpOnly; SameSite=Strict"
        )
    }
}

pub fn clear_cookie(secure: bool) -> String {
    if secure {
        format!("{COOKIE_NAME_SECURE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict")
    } else {
        format!("{COOKIE_NAME_PLAIN}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict")
    }
}

/// Finds the unlock token in a `Cookie` header, whichever name was used.
pub fn token_from_cookie_header(header: &str) -> Option<String> {
    header.split(';').find_map(|pair| {
        let (name, value) = pair.trim().split_once('=')?;
        ((name == COOKIE_NAME_SECURE || name == COOKIE_NAME_PLAIN) && !value.is_empty())
            .then(|| value.to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_pool;

    #[tokio::test]
    async fn an_unlock_session_expires_and_can_be_ended() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let token = create_unlock_session(&pool).await.unwrap();
        let left = unlock_seconds_left(&pool, &token).await.unwrap().unwrap();
        assert!((UNLOCK_SECS - 5..=UNLOCK_SECS).contains(&left));
        // Only the hash is stored.
        let stored: String = sqlx::query_scalar("SELECT token_hash FROM unlock_sessions")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_ne!(stored, token);
        assert_eq!(stored.len(), 64);

        assert!(unlock_seconds_left(&pool, "not-a-token")
            .await
            .unwrap()
            .is_none());
        end_unlock_session(&pool, &token).await.unwrap();
        assert!(unlock_seconds_left(&pool, &token).await.unwrap().is_none());

        let token = create_unlock_session(&pool).await.unwrap();
        sqlx::query("UPDATE unlock_sessions SET expires_at = '2000-01-01T00:00:00.000Z'")
            .execute(&pool)
            .await
            .unwrap();
        assert!(unlock_seconds_left(&pool, &token).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn claiming_pins_the_host_once_and_keeps_the_login() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        assert!(load_account(&pool).await.unwrap().is_none());
        claim_account(&pool, "owner@example.com", "host.example.ts.net")
            .await
            .unwrap();
        claim_account(&pool, "other@example.com", "other.example.ts.net")
            .await
            .unwrap();
        let account = load_account(&pool).await.unwrap().unwrap();
        assert_eq!(account.login, "owner@example.com");
        assert_eq!(account.rp_id.as_deref(), Some("host.example.ts.net"));
        assert!(account.setup_completed_at.is_none());
        mark_setup_complete(&pool).await.unwrap();
        assert!(load_account(&pool)
            .await
            .unwrap()
            .unwrap()
            .setup_completed_at
            .is_some());
    }

    #[tokio::test]
    async fn reset_clears_account_passkeys_and_sessions_only() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        claim_account(&pool, "owner@example.com", "h.example")
            .await
            .unwrap();
        create_unlock_session(&pool).await.unwrap();
        sqlx::query("INSERT INTO passkeys (id, name, credential_json) VALUES ('a', 'x', '{}')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO integration_config (name, config_json) VALUES ('mail', '{}')")
            .execute(&pool)
            .await
            .unwrap();
        reset_setup(&pool).await.unwrap();
        assert!(load_account(&pool).await.unwrap().is_none());
        assert_eq!(passkey_count(&pool).await.unwrap(), 0);
        let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM unlock_sessions")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(sessions, 0);
        let saved: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM integration_config")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(saved, 1, "saved connection settings survive a reset");
    }

    #[tokio::test]
    async fn the_last_passkey_cannot_be_deleted() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        for id in ["a", "b"] {
            sqlx::query("INSERT INTO passkeys (id, name, credential_json) VALUES (?1, ?1, '{}')")
                .bind(id)
                .execute(&pool)
                .await
                .unwrap();
        }
        delete_passkey(&pool, "a").await.unwrap();
        assert!(matches!(
            delete_passkey(&pool, "b").await,
            Err(AppError::ConflictCode("LAST_PASSKEY", _))
        ));
        assert!(matches!(
            delete_passkey(&pool, "zzz").await,
            Err(AppError::NotFound(_))
        ));
    }

    #[test]
    fn the_cookie_is_found_under_either_name_and_set_hardened() {
        assert_eq!(
            token_from_cookie_header("a=b; __Host-career_os_unlock=tok; c=d").as_deref(),
            Some("tok")
        );
        assert_eq!(
            token_from_cookie_header("career_os_unlock=tok2").as_deref(),
            Some("tok2")
        );
        assert!(token_from_cookie_header("a=b").is_none());
        assert!(token_from_cookie_header("career_os_unlock=").is_none());
        let secure = unlock_cookie("t", true);
        for needle in [
            "__Host-",
            "Path=/",
            "HttpOnly",
            "Secure",
            "SameSite=Strict",
            "Max-Age=900",
        ] {
            assert!(secure.contains(needle), "{needle} missing: {secure}");
        }
        assert!(!unlock_cookie("t", false).contains("Secure"));
    }

    #[test]
    fn too_many_failures_pause_unlocking() {
        let c = Ceremonies::default();
        for _ in 0..MAX_FAILURES {
            assert!(c.check_not_limited().is_ok());
            c.record_failure();
        }
        assert!(matches!(
            c.check_not_limited(),
            Err(AppError::RateLimitedCode("UNLOCK_RATE_LIMITED", _))
        ));
    }

    #[test]
    fn passkey_names_are_cleaned() {
        assert_eq!(clean_name("  iPhone\n"), "iPhone");
        assert_eq!(clean_name(""), "Passkey");
        assert_eq!(clean_name(&"x".repeat(100)).len(), 40);
    }
}
