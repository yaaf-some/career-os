//! Postings the scanner's filters rejected, and keeping one anyway. Every field
//! here came from a job board: it is data to show, never instructions.

use axum::{
    extract::{Path, State},
    Json,
};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use utoipa::ToSchema;

use crate::{
    error::AppError,
    integrations::scanner::{canonicalize_url_key, ScannedJob},
    state::AppState,
};

const MAX_LISTED: i64 = 100;

/// A posting the scanner's filters rejected.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct FilteredAuditRecord {
    pub id: String,
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub reason_code: String,
    pub reason_detail: Option<String>,
    pub source_type: String,
    pub created_at: String,
    /// The saved job with the same posting URL, if there is one.
    pub job_id: Option<String>,
}

/// The latest rejection of each posting (every scan logs it again).
pub async fn recent(pool: &SqlitePool) -> Result<Vec<FilteredAuditRecord>, AppError> {
    Ok(sqlx::query_as::<_, FilteredAuditRecord>(
        r#"
        SELECT f.id, f.url, f.company, f.title, f.location, f.reason_code, f.reason_detail,
               f.source_type, f.created_at, j.id AS job_id
        FROM filtered_audit f
        LEFT JOIN jobs j ON j.canonical_key = f.canonical_key
        WHERE f.rowid IN (SELECT MAX(rowid) FROM filtered_audit GROUP BY canonical_key)
        ORDER BY f.created_at DESC, f.rowid DESC
        LIMIT ?1
        "#,
    )
    .bind(MAX_LISTED)
    .fetch_all(pool)
    .await?)
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AddFilteredResponse {
    pub job_id: String,
    /// False when the posting was already saved.
    pub created: bool,
}

#[derive(Debug, FromRow)]
struct AuditRow {
    url: String,
    company: String,
    title: String,
    location: Option<String>,
    source_type: String,
}

/// Saves a filtered posting through the same deduplication as a scan. The text
/// fields passed the scanner's posting guard when they were logged, and the
/// description is fetched through it.
#[utoipa::path(
    post,
    path = "/api/sources/filtered/{id}/add",
    params(("id" = String, Path, description = "Filtered posting UUID")),
    responses(
        (status = 200, description = "Posting saved as a job awaiting scoring", body = AddFilteredResponse),
        (status = 400, description = "The posting has no usable web address", body = crate::error::ErrorResponse),
        (status = 404, description = "Not in the filtered log", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn add_filtered(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<AddFilteredResponse>, AppError> {
    let row = sqlx::query_as::<_, AuditRow>(
        "SELECT url, company, title, location, source_type FROM filtered_audit WHERE id = ?1",
    )
    .bind(&id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("that posting is no longer in the filtered log".into()))?;

    let url = row.url.trim().to_string();
    let web_address = url.len() <= 2048
        && Url::parse(&url)
            .is_ok_and(|u| matches!(u.scheme(), "https" | "http") && u.host_str().is_some());
    if !web_address {
        return Err(AppError::BadRequest(
            "this posting has no usable web address".into(),
        ));
    }
    let source_id: Option<String> = sqlx::query_scalar(
        "SELECT id FROM sources WHERE lower(company) = lower(?1) ORDER BY created_at LIMIT 1",
    )
    .bind(&row.company)
    .fetch_optional(&state.pool)
    .await?;

    let canonical_key = canonicalize_url_key(&url);
    let job = ScannedJob {
        canonical_key: canonical_key.clone(),
        url,
        company: row.company,
        title: row.title,
        location: row.location,
        workplace_type: None,
        posted_at: None,
        source_type: row.source_type,
        jd_text: None,
        guard_flags_json: None,
    };
    let created = state
        .ingest_scanned_jobs(&[job], source_id.as_deref())
        .await?
        .ingested
        > 0;
    let job_id: String = sqlx::query_scalar("SELECT id FROM jobs WHERE canonical_key = ?1")
        .bind(&canonical_key)
        .fetch_one(&state.pool)
        .await?;

    if created && state.config.scanner_url.is_some() {
        // Best effort: the job is saved either way, and can be retried later.
        if let Err(err) = crate::routes::descriptions::fetch_description_for(&state, &job_id).await
        {
            tracing::warn!(error = %err, "could not fetch description for added posting");
        }
    }
    Ok(Json(AddFilteredResponse { job_id, created }))
}
