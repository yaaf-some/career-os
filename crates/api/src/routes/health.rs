use std::time::Duration;

use axum::{extract::State, http::StatusCode, Json};
use serde::Serialize;
use sqlx::SqlitePool;
use utoipa::ToSchema;

use crate::state::AppState;

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    pub status: String,
    pub service: String,
    pub version: String,
    pub db_ok: bool,
}

#[utoipa::path(
    get,
    path = "/healthz",
    responses(
        (status = 200, description = "Service health check", body = HealthResponse)
    ),
    tag = "health"
)]
pub async fn healthz(State(state): State<AppState>) -> Json<HealthResponse> {
    let db_ok = sqlx::query_scalar::<_, i64>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();

    Json(HealthResponse {
        status: if db_ok { "ok" } else { "degraded" }.to_string(),
        service: "career-os-api".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        db_ok,
    })
}

/// `/readyz` body (EVO-3): booleans only, never paths or error text.
#[derive(Debug, Serialize, ToSchema)]
pub struct ReadyResponse {
    /// `ready` or `not_ready`.
    pub status: String,
    /// The admin's database takes a write lock.
    pub db: bool,
    /// The control database (household users) takes a write lock. `true`
    /// when there is no control database (tests, open mode without one).
    pub control_db: bool,
}

/// How long one probe may wait. `busy_timeout` is 5 s, longer than the
/// Docker healthcheck timeout, so a busy database must not hold the probe.
const PROBE_TIMEOUT: Duration = Duration::from_secs(1);

/// True when `pool` can take a write lock. Writes nothing: `BEGIN IMMEDIATE`
/// then `ROLLBACK`. A busy database counts as writable (another writer holds
/// the lock), so a long sync never makes the app "not ready". A full disk is
/// not detected.
///
/// The probe runs as its own task and is never cancelled mid-query, so a
/// connection can't go back to the pool inside a transaction. It waits at
/// most 250 ms for the lock, then restores the pool's 5 s (`db.rs`).
async fn writable(pool: &SqlitePool) -> bool {
    if pool.is_closed() {
        return false;
    }
    let pool = pool.clone();
    let probe = tokio::spawn(async move {
        let mut conn = pool.acquire().await?;
        sqlx::query("PRAGMA busy_timeout = 250")
            .execute(&mut *conn)
            .await?;
        let begun = sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await;
        let rolled_back = match begun {
            Ok(_) => sqlx::query("ROLLBACK")
                .execute(&mut *conn)
                .await
                .map(|_| ()),
            Err(_) => Ok(()),
        };
        let restored = sqlx::query("PRAGMA busy_timeout = 5000")
            .execute(&mut *conn)
            .await;
        if rolled_back.is_err() || restored.is_err() {
            // Never hand a connection in an unknown state back to the pool.
            let _ = conn.detach();
        }
        begun.map(|_| ())
    });
    match tokio::time::timeout(PROBE_TIMEOUT, probe).await {
        Ok(Ok(Ok(()))) => true,
        Ok(Ok(Err(sqlx::Error::Database(e)))) => is_busy(e.code().as_deref()),
        Ok(Ok(Err(_))) | Ok(Err(_)) => false,
        // Still waiting for a pooled connection: they are all in use.
        Err(_) => true,
    }
}

/// `SQLITE_BUSY` (5) and its extended codes (`5 | n << 8`).
fn is_busy(code: Option<&str>) -> bool {
    code.and_then(|c| c.parse::<i32>().ok())
        .is_some_and(|c| c & 0xff == 5)
}

#[utoipa::path(
    get,
    path = "/readyz",
    responses(
        (status = 200, description = "Databases are writable", body = ReadyResponse),
        (status = 503, description = "A database is not writable", body = ReadyResponse)
    ),
    tag = "health"
)]
pub async fn readyz(State(state): State<AppState>) -> (StatusCode, Json<ReadyResponse>) {
    let db = writable(&state.pool).await;
    let control_db = match &state.users {
        Some(registry) => writable(registry.control()).await,
        None => true,
    };
    let ready = db && control_db;
    let code = if ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        code,
        Json(ReadyResponse {
            status: if ready { "ready" } else { "not_ready" }.to_string(),
            db,
            control_db,
        }),
    )
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/healthz", axum::routing::get(healthz))
        .route("/readyz", axum::routing::get(readyz))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(healthz, readyz))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_codes_count_as_busy() {
        assert!(is_busy(Some("5")));
        assert!(is_busy(Some("517"))); // SQLITE_BUSY_SNAPSHOT
        assert!(!is_busy(Some("8"))); // SQLITE_READONLY
        assert!(!is_busy(Some("1032"))); // SQLITE_READONLY_DBMOVED
        assert!(!is_busy(None));
    }

    #[tokio::test]
    async fn closed_pool_is_not_writable() {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        assert!(writable(&pool).await);
        pool.close().await;
        assert!(!writable(&pool).await);
    }
}
