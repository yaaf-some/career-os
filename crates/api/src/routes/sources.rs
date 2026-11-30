use crate::users::UserState;
pub(crate) mod board_link;
pub mod filtered;
pub mod presets;

use std::collections::HashMap;

use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    integrations::scanner::{
        canonicalize_url_key, scan_via_sidecar, ScannedJob, SidecarAshby, SidecarScanResponse,
        SidecarSource,
    },
    state::AppState,
};

pub use filtered::FilteredAuditRecord;

/// Postings older than this are dropped by the scanner (same as the old
/// career-ops `max_posting_age_days`).
const MAX_POSTING_AGE_DAYS: u32 = 45;
/// Scan errors can quote a whole upstream response.
const MAX_ERROR_CHARS: usize = 500;

/// What one source's last scan found.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ScanCounts {
    /// Recent postings the board listed.
    pub fetched: i64,
    /// Saved as new jobs.
    pub ingested: i64,
    /// Passed the filters but were already saved.
    pub duplicates: i64,
    /// Rejected by the filters.
    pub filtered: i64,
}

/// `sources.options_json`.
#[derive(Debug, Default, Deserialize)]
struct SourceOptions {
    #[serde(default)]
    ashby_embed: bool,
    #[serde(default)]
    last_result: Option<ScanCounts>,
}

/// Writes keys one at a time with `json_set`, so a scan finishing while the
/// source is being edited does not undo the edit.
const OPTIONS_OBJECT: &str = "CASE WHEN json_valid(options_json) THEN options_json ELSE '{}' END";

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct SourceRecord {
    pub id: String,
    pub company: String,
    pub provider: String,
    pub careers_url: String,
    pub board_id: Option<String>,
    pub enabled: bool,
    pub notes: Option<String>,
    pub last_scanned_at: Option<String>,
    pub last_error: Option<String>,
    pub created_at: String,
    /// Saved jobs linked to this source.
    pub matched_count: i64,
    #[serde(skip)]
    options_json: Option<String>,
    /// Read the board from Ashby's embed page instead of its posting API.
    /// Off unless turned on for this source.
    #[sqlx(skip)]
    pub ashby_embed: bool,
    /// Counts from the last scan; none if it failed.
    #[sqlx(skip)]
    pub last_result: Option<ScanCounts>,
    /// The public job board, rebuilt on a known ATS host.
    #[sqlx(skip)]
    pub board_url: Option<String>,
}

impl SourceRecord {
    fn with_derived(mut self) -> Self {
        let options: SourceOptions = self
            .options_json
            .as_deref()
            .and_then(|json| serde_json::from_str(json).ok())
            .unwrap_or_default();
        self.ashby_embed = options.ashby_embed;
        self.last_result = options.last_result;
        self.board_url =
            board_link::board_url(&self.provider, &self.careers_url, self.board_id.as_deref());
        self
    }

    pub(crate) fn sidecar_entry(&self) -> SidecarSource {
        let mut entry =
            SidecarSource::new(&self.company, &self.careers_url, &self.provider).with_ref(&self.id);
        if self.ashby_embed {
            if let Some(ashby) =
                ashby_embed_options(&self.provider, &self.careers_url, self.board_id.as_deref())
            {
                entry.provider = Some("ashby".into());
                entry.ashby = Some(ashby);
            }
        }
        entry
    }
}

/// The embed settings for a source, or `None` when it is not an Ashby board the
/// scanner could name.
fn ashby_embed_options(
    provider: &str,
    careers_url: &str,
    board_id: Option<&str>,
) -> Option<SidecarAshby> {
    let is_ashby = provider.eq_ignore_ascii_case("ashby");
    if board_link::ashby_slug_from_url(careers_url).is_some() {
        // The scanner reads the board name from the address itself.
        let auto = provider.eq_ignore_ascii_case("auto") || provider.eq_ignore_ascii_case("custom");
        return (is_ashby || auto).then_some(SidecarAshby {
            embed: true,
            board: None,
        });
    }
    let board = board_id.map(str::trim).filter(|b| board_link::is_slug(b))?;
    is_ashby.then(|| SidecarAshby {
        embed: true,
        board: Some(board.to_string()),
    })
}

const SOURCE_SELECT: &str = r#"
    SELECT s.id, s.company, s.provider, s.careers_url, s.board_id, s.enabled, s.notes,
           s.last_scanned_at, s.last_error, s.created_at, s.options_json,
           (SELECT COUNT(*) FROM jobs j WHERE j.source_id = s.id) AS matched_count
    FROM sources s
"#;

pub(crate) async fn load_sources(
    pool: &SqlitePool,
    filter: &str,
) -> Result<Vec<SourceRecord>, AppError> {
    Ok(
        sqlx::query_as::<_, SourceRecord>(sqlx::AssertSqlSafe(format!("{SOURCE_SELECT} {filter}")))
            .fetch_all(pool)
            .await?
            .into_iter()
            .map(SourceRecord::with_derived)
            .collect(),
    )
}

async fn load_source(pool: &SqlitePool, id: &str) -> Result<SourceRecord, AppError> {
    sqlx::query_as::<_, SourceRecord>(sqlx::AssertSqlSafe(format!(
        "{SOURCE_SELECT} WHERE s.id = ?1"
    )))
    .bind(id)
    .fetch_optional(pool)
    .await?
    .map(SourceRecord::with_derived)
    .ok_or_else(|| AppError::NotFound(format!("source {id} not found")))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListSourcesResponse {
    pub sources: Vec<SourceRecord>,
    /// The 100 postings rejected most recently, one row per posting.
    pub filtered_audit: Vec<FilteredAuditRecord>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSourceRequest {
    pub company: String,
    pub provider: String,
    pub careers_url: String,
    pub board_id: Option<String>,
    pub enabled: Option<bool>,
    pub notes: Option<String>,
    pub ashby_embed: Option<bool>,
}

/// Missing fields are left alone. An empty `board_id` or `notes` clears it.
#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct UpdateSourceRequest {
    pub company: Option<String>,
    pub provider: Option<String>,
    pub careers_url: Option<String>,
    pub board_id: Option<String>,
    pub enabled: Option<bool>,
    pub notes: Option<String>,
    pub ashby_embed: Option<bool>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TriggerScanRequest {
    /// Scan only this source, even if it is paused.
    pub source_id: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SourceScanResult {
    pub source_id: String,
    pub company: String,
    pub counts: ScanCounts,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TriggerScanResponse {
    pub sync_run_id: String,
    pub sources_scanned: usize,
    pub items_fetched: i64,
    pub items_ingested: i64,
    /// Postings the scanner's filters rejected (see `filtered_audit`).
    pub items_filtered: i64,
    pub items_errored: i64,
    pub results: Vec<SourceScanResult>,
}

fn clean_company(raw: &str) -> Result<String, AppError> {
    let value = raw.trim();
    if value.is_empty() || value.chars().count() > 200 || value.chars().any(char::is_control) {
        return Err(AppError::BadRequest(
            "company must be one line of 1 to 200 characters".into(),
        ));
    }
    Ok(value.to_string())
}

fn clean_provider(raw: &str) -> Result<String, AppError> {
    let value = raw.trim().to_ascii_lowercase();
    let ok = (1..=40).contains(&value.len())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    ok.then_some(value)
        .ok_or_else(|| AppError::BadRequest("unknown provider".into()))
}

fn clean_careers_url(raw: &str) -> Result<String, AppError> {
    let value = raw.trim();
    let ok = value.len() <= 2048
        && reqwest::Url::parse(value).is_ok_and(|u| {
            matches!(u.scheme(), "https" | "http")
                && u.host_str().is_some()
                && u.username().is_empty()
                && u.password().is_none()
        });
    ok.then(|| value.to_string()).ok_or_else(|| {
        AppError::BadRequest("the board address must be a web (http or https) address".into())
    })
}

/// An empty name clears it.
fn clean_board_id(raw: &str) -> Result<Option<String>, AppError> {
    let value = raw.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if !board_link::is_slug(value) {
        return Err(AppError::BadRequest(
            "the board name may only use letters, numbers, dots, dashes and underscores".into(),
        ));
    }
    Ok(Some(value.to_string()))
}

fn clean_notes(raw: &str) -> Result<Option<String>, AppError> {
    let value = raw.trim();
    if value.chars().count() > 2000 {
        return Err(AppError::BadRequest(
            "notes can be up to 2000 characters".into(),
        ));
    }
    Ok((!value.is_empty()).then(|| value.to_string()))
}

const NOT_AN_ASHBY_BOARD: &str = "the embedded board option needs an Ashby source with a \
     jobs.ashbyhq.com address or an Ashby board name";

#[utoipa::path(
    get,
    path = "/api/sources",
    responses(
        (status = 200, description = "List configured ATS/job sources", body = ListSourcesResponse)
    ),
    tag = "sources"
)]
pub async fn list_sources(
    UserState(state): UserState,
) -> Result<Json<ListSourcesResponse>, AppError> {
    Ok(Json(ListSourcesResponse {
        sources: load_sources(&state.pool, "ORDER BY s.company COLLATE NOCASE ASC").await?,
        filtered_audit: filtered::recent(&state.pool).await?,
    }))
}

#[utoipa::path(
    post,
    path = "/api/sources",
    request_body = CreateSourceRequest,
    responses(
        (status = 200, description = "Source created", body = SourceRecord),
        (status = 400, description = "Invalid field", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn create_source(
    UserState(state): UserState,
    Json(req): Json<CreateSourceRequest>,
) -> Result<Json<SourceRecord>, AppError> {
    let company = clean_company(&req.company)?;
    let provider = clean_provider(&req.provider)?;
    let careers_url = clean_careers_url(&req.careers_url)?;
    // The YAML importer sends whatever path segment it found; keep only usable names.
    let board_id = req
        .board_id
        .as_deref()
        .and_then(|b| clean_board_id(b).ok().flatten());
    let notes = req.notes.as_deref().map(clean_notes).transpose()?.flatten();
    let ashby_embed = req.ashby_embed.unwrap_or(false);
    if ashby_embed && ashby_embed_options(&provider, &careers_url, board_id.as_deref()).is_none() {
        return Err(AppError::BadRequest(NOT_AN_ASHBY_BOARD.into()));
    }

    let id = new_id();
    sqlx::query(
        r#"
        INSERT INTO sources (id, company, provider, careers_url, board_id, enabled, notes, options_json, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        "#,
    )
    .bind(&id)
    .bind(&company)
    .bind(&provider)
    .bind(&careers_url)
    .bind(&board_id)
    .bind(req.enabled.unwrap_or(true))
    .bind(&notes)
    .bind(ashby_embed.then(|| serde_json::json!({ "ashby_embed": true }).to_string()))
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    Ok(Json(load_source(&state.pool, &id).await?))
}

#[utoipa::path(
    patch,
    path = "/api/sources/{id}",
    params(
        ("id" = String, Path, description = "Source UUID")
    ),
    request_body = UpdateSourceRequest,
    responses(
        (status = 200, description = "Source updated", body = SourceRecord),
        (status = 400, description = "Invalid field", body = crate::error::ErrorResponse),
        (status = 404, description = "Source not found", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn update_source(
    UserState(state): UserState,
    Path(id): Path<String>,
    Json(req): Json<UpdateSourceRequest>,
) -> Result<Json<SourceRecord>, AppError> {
    let current = load_source(&state.pool, &id).await?;

    // Only changed values are validated, so an older source with an unusual
    // value can still be paused or renamed.
    let changed = |new: &Option<String>, old: &str| new.clone().filter(|v| v != old);
    let company = changed(&req.company, &current.company)
        .map(|v| clean_company(&v))
        .transpose()?;
    let provider = changed(&req.provider, &current.provider)
        .map(|v| clean_provider(&v))
        .transpose()?;
    let careers_url = changed(&req.careers_url, &current.careers_url)
        .map(|v| clean_careers_url(&v))
        .transpose()?;
    let new_board = req
        .board_id
        .as_deref()
        .filter(|b| *b != current.board_id.as_deref().unwrap_or(""))
        .map(clean_board_id)
        .transpose()?;
    let notes = req.notes.as_deref().map(clean_notes).transpose()?;

    // A new address, provider or board name is a different board: forget the
    // old results and the embed opt-in unless it is given again.
    let rebound = careers_url.is_some() || provider.is_some() || new_board.is_some();
    let board_id = match new_board {
        Some(board) => board,
        None if careers_url.is_some() && req.board_id.is_none() => None,
        None => current.board_id.clone(),
    };
    let ashby_embed = req.ashby_embed.unwrap_or(current.ashby_embed && !rebound);
    if ashby_embed
        && ashby_embed_options(
            provider.as_deref().unwrap_or(&current.provider),
            careers_url.as_deref().unwrap_or(&current.careers_url),
            board_id.as_deref(),
        )
        .is_none()
    {
        return Err(AppError::BadRequest(NOT_AN_ASHBY_BOARD.into()));
    }
    let forget_results = rebound || ashby_embed != current.ashby_embed;

    let sql = format!(
        r#"
        UPDATE sources
        SET company = COALESCE(?1, company),
            provider = COALESCE(?2, provider),
            careers_url = COALESCE(?3, careers_url),
            board_id = ?4,
            enabled = COALESCE(?5, enabled),
            notes = CASE WHEN ?6 THEN ?7 ELSE notes END,
            options_json = json_set(
                CASE WHEN ?9 THEN json_remove({OPTIONS_OBJECT}, '$.last_result')
                     ELSE {OPTIONS_OBJECT} END,
                '$.ashby_embed', json(CASE WHEN ?8 THEN 'true' ELSE 'false' END)),
            last_error = CASE WHEN ?9 THEN NULL ELSE last_error END,
            last_scanned_at = CASE WHEN ?9 THEN NULL ELSE last_scanned_at END
        WHERE id = ?10
        "#
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(&company)
        .bind(&provider)
        .bind(&careers_url)
        .bind(&board_id)
        .bind(req.enabled)
        .bind(notes.is_some())
        .bind(notes.flatten())
        .bind(ashby_embed)
        .bind(forget_results)
        .bind(&id)
        .execute(&state.pool)
        .await?;

    Ok(Json(load_source(&state.pool, &id).await?))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeleteSourceResponse {
    pub deleted: bool,
    pub id: String,
    /// Saved jobs that were linked to the source. They are all kept.
    pub jobs_kept: i64,
}

#[utoipa::path(
    delete,
    path = "/api/sources/{id}",
    params(
        ("id" = String, Path, description = "Source UUID")
    ),
    responses(
        (status = 200, description = "Source deleted; its jobs are kept without a source link", body = DeleteSourceResponse),
        (status = 404, description = "Source not found", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn delete_source(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<DeleteSourceResponse>, AppError> {
    let jobs_kept = load_source(&state.pool, &id).await?.matched_count;
    // `jobs.source_id` is ON DELETE SET NULL.
    sqlx::query("DELETE FROM sources WHERE id = ?1")
        .bind(&id)
        .execute(&state.pool)
        .await?;

    Ok(Json(DeleteSourceResponse {
        deleted: true,
        id,
        jobs_kept,
    }))
}

#[utoipa::path(
    post,
    path = "/api/sources/scan",
    request_body = TriggerScanRequest,
    responses(
        (status = 200, description = "ATS scan executed", body = TriggerScanResponse),
        (status = 404, description = "Source not found", body = crate::error::ErrorResponse)
    ),
    tag = "sources"
)]
pub async fn trigger_scan(
    UserState(state): UserState,
    Json(req): Json<TriggerScanRequest>,
) -> Result<Json<TriggerScanResponse>, AppError> {
    let outcome = run_ats_scan(&state, req.source_id.as_deref()).await?;
    Ok(Json(outcome))
}

pub async fn run_ats_scan(
    state: &AppState,
    only_source_id: Option<&str>,
) -> Result<TriggerScanResponse, AppError> {
    let sources = match only_source_id {
        // Asking for one source scans it even while it is paused.
        Some(id) => vec![load_source(&state.pool, id).await?],
        None => load_sources(&state.pool, "WHERE s.enabled = 1").await?,
    };

    let sync_run_id = new_id();
    sqlx::query(
        "INSERT INTO sync_runs (id, run_type, status, started_at) VALUES (?1, 'ats_scan', 'running', ?2)",
    )
    .bind(&sync_run_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    let Some(sidecar_url) = state.config.scanner_url.as_deref() else {
        let msg = "SCANNER_URL is not set; ATS scans need the scanner sidecar's filters";
        fail_run(state, &sync_run_id, msg).await?;
        return Err(AppError::ServiceUnavailable(msg.into()));
    };
    let totals = match scan_sources_filtered(state, &sources, sidecar_url).await {
        Ok(totals) => totals,
        Err(err) => {
            // The run and each source say what happened instead of staying "running".
            let msg = short_error(&err.to_string());
            fail_run(state, &sync_run_id, &msg).await?;
            for src in &sources {
                record_scan(&state.pool, &src.id, Some(&msg), None).await?;
            }
            return Err(err);
        }
    };

    let status = if totals.errored == 0 {
        "succeeded"
    } else if totals.ingested > 0 {
        "partial"
    } else {
        "failed"
    };

    sqlx::query(
        r#"
        UPDATE sync_runs
        SET status = ?1, items_fetched = ?2, items_ingested = ?3, items_errored = ?4, finished_at = ?5,
            items_filtered = ?7
        WHERE id = ?6
        "#,
    )
    .bind(status)
    .bind(totals.fetched)
    .bind(totals.ingested)
    .bind(totals.errored)
    .bind(now_iso())
    .bind(&sync_run_id)
    .bind(totals.filtered)
    .execute(&state.pool)
    .await?;

    Ok(TriggerScanResponse {
        sync_run_id,
        sources_scanned: sources.len(),
        items_fetched: totals.fetched,
        items_ingested: totals.ingested,
        items_filtered: totals.filtered,
        items_errored: totals.errored,
        results: totals.by_source,
    })
}

async fn fail_run(state: &AppState, sync_run_id: &str, message: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE sync_runs SET status = 'failed', error_message = ?1, finished_at = ?2 WHERE id = ?3",
    )
    .bind(message)
    .bind(now_iso())
    .bind(sync_run_id)
    .execute(&state.pool)
    .await?;
    Ok(())
}

fn short_error(message: &str) -> String {
    message.chars().take(MAX_ERROR_CHARS).collect()
}

async fn record_scan(
    pool: &SqlitePool,
    source_id: &str,
    error: Option<&str>,
    counts: Option<ScanCounts>,
) -> Result<(), AppError> {
    let counts = counts.and_then(|c| serde_json::to_string(&c).ok());
    let sql = format!(
        r#"
        UPDATE sources SET last_scanned_at = ?1, last_error = ?2,
            options_json = CASE WHEN ?3 IS NULL
                THEN json_remove({OPTIONS_OBJECT}, '$.last_result')
                ELSE json_set({OPTIONS_OBJECT}, '$.last_result', json(?3)) END
        WHERE id = ?4
        "#
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(now_iso())
        .bind(error)
        .bind(counts)
        .bind(source_id)
        .execute(pool)
        .await?;
    Ok(())
}

struct ScanTotals {
    by_source: Vec<SourceScanResult>,
    fetched: i64,
    ingested: i64,
    filtered: i64,
    errored: i64,
}

/// The source an item came from: the reference the scanner echoes back, else
/// the company name.
struct Attribution<'a> {
    by_id: HashMap<&'a str, usize>,
    by_company: HashMap<String, usize>,
}

impl<'a> Attribution<'a> {
    fn new(sources: &'a [SourceRecord]) -> Self {
        let indexed = || sources.iter().enumerate();
        Self {
            by_id: indexed().map(|(i, s)| (s.id.as_str(), i)).collect(),
            by_company: indexed()
                .map(|(i, s)| (s.company.to_lowercase(), i))
                .collect(),
        }
    }

    fn find(&self, source_ref: Option<&str>, company: &str) -> Option<usize> {
        match source_ref {
            Some(r) => self.by_id.get(r).copied(),
            None => self.by_company.get(&company.to_lowercase()).copied(),
        }
    }
}

/// Scans all given sources through the scanner sidecar in one request.
/// Accepted postings are ingested; rejected ones are recorded in
/// `filtered_audit` with the filter's reason; each source keeps its counts or
/// its fetch error.
async fn scan_sources_filtered(
    state: &AppState,
    sources: &[SourceRecord],
    sidecar_url: &str,
) -> Result<ScanTotals, AppError> {
    let entries: Vec<SidecarSource> = sources.iter().map(SourceRecord::sidecar_entry).collect();
    let profile = crate::profile::load_effective_profile(&state.pool, &state.config.data_dir).await;
    let portals_config = profile.to_portals_config(MAX_POSTING_AGE_DAYS);
    let SidecarScanResponse {
        accepted,
        rejected,
        errors,
    } = scan_via_sidecar(state.scanner.http(), sidecar_url, &entries, portals_config).await?;

    let attribution = Attribution::new(sources);
    let fetched = (accepted.len() + rejected.len()) as i64;
    let filtered = rejected.len() as i64;
    let errored = errors.len() as i64;
    let mut counts = vec![ScanCounts::default(); sources.len()];

    // Ingest per source so jobs keep their source_id. Job boards that report
    // the employer's name may match no source.
    let mut grouped: HashMap<Option<usize>, Vec<ScannedJob>> = Default::default();
    for job in accepted {
        let at = attribution.find(job.source_ref.as_deref(), &job.company);
        grouped.entry(at).or_default().push(job.into_scanned());
    }
    let mut ingested = 0_i64;
    for (at, jobs) in &grouped {
        let source_id = at.map(|i| sources[i].id.as_str());
        let outcome = state.ingest_scanned_jobs(jobs, source_id).await?;
        ingested += outcome.ingested;
        if let Some(i) = at {
            counts[*i].fetched += jobs.len() as i64;
            counts[*i].ingested += outcome.ingested;
            counts[*i].duplicates += outcome.duplicates;
        }
    }

    for r in &rejected {
        if let Some(i) = attribution.find(r.source_ref.as_deref(), &r.company) {
            counts[i].fetched += 1;
            counts[i].filtered += 1;
        }
        sqlx::query(
            r#"
            INSERT INTO filtered_audit (id, canonical_key, url, company, title, location, reason_code, reason_detail, source_type)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            "#,
        )
        .bind(new_id())
        .bind(canonicalize_url_key(&r.url))
        .bind(&r.url)
        .bind(&r.company)
        .bind(&r.title)
        .bind(&r.location)
        .bind(&r.reason_code)
        .bind(&r.reason_detail)
        .bind(r.db_source_type())
        .execute(&state.pool)
        .await?;
    }

    let mut failed: HashMap<usize, String> = HashMap::new();
    for e in errors {
        if let Some(i) = attribution.find(e.source_ref.as_deref(), &e.target) {
            failed.insert(i, short_error(&e.error));
        }
    }
    let mut by_source = Vec::with_capacity(sources.len());
    for (i, src) in sources.iter().enumerate() {
        let error = failed.remove(&i);
        let result = error.is_none().then_some(counts[i]);
        record_scan(&state.pool, &src.id, error.as_deref(), result).await?;
        by_source.push(SourceScanResult {
            source_id: src.id.clone(),
            company: src.company.clone(),
            counts: counts[i],
            error,
        });
    }
    Ok(ScanTotals {
        by_source,
        fetched,
        ingested,
        filtered,
        errored,
    })
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route(
            "/api/sources",
            axum::routing::get(list_sources).post(create_source),
        )
        .route(
            "/api/sources/{id}",
            axum::routing::patch(update_source).delete(delete_source),
        )
        .route("/api/sources/scan", axum::routing::post(trigger_scan))
        .route(
            "/api/sources/filtered/{id}/add",
            axum::routing::post(filtered::add_filtered),
        )
        .route(
            "/api/search-presets",
            axum::routing::get(presets::list_presets).post(presets::create_preset),
        )
        .route(
            "/api/search-presets/{id}",
            axum::routing::patch(presets::update_preset).delete(presets::delete_preset),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_sources,
    create_source,
    update_source,
    delete_source,
    trigger_scan,
    filtered::add_filtered,
    presets::list_presets,
    presets::create_preset,
    presets::update_preset,
    presets::delete_preset
))]
pub struct Doc;

#[cfg(test)]
mod sidecar_tests {
    use std::sync::{Arc, Mutex};

    use axum::{routing::post, Router};
    use tokio::net::TcpListener;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::AppConfig,
        db::init_pool,
        integrations::{
            calendar::CalendarClient, drive::DriveClient, gmail::GmailClient, maps::MapsClient,
            scanner::ScannerClient,
        },
    };

    async fn fake_sidecar() -> (String, Arc<Mutex<Option<serde_json::Value>>>) {
        let seen: Arc<Mutex<Option<serde_json::Value>>> = Arc::default();
        let log = seen.clone();
        let app = Router::new().route(
            "/scan/ats",
            post(move |Json(body): Json<serde_json::Value>| {
                let log = log.clone();
                async move {
                    *log.lock().unwrap() = Some(body);
                    Json(serde_json::json!({
                        "accepted": [{
                            "canonicalKey": "x", "url": "https://jobs.example.com/acme/1",
                            "company": "Acme", "title": "Senior Platform Engineer",
                            "location": "Remote, US", "workplaceType": "remote",
                            "postedAt": "2026-11-20T00:00:00Z", "sourceType": "ats_board",
                            "jdText": "Run the platform."
                        }],
                        "rejected": [{
                            "canonicalKey": "y", "url": "https://jobs.example.com/acme/2",
                            "company": "Acme", "title": "Account Executive", "location": "Remote, US",
                            "reasonCode": "TITLE_NOT_TARGET", "reasonDetail": "not a target title",
                            "sourceType": "ats_board"
                        }],
                        "errors": [{ "target": "Globex", "error": "HTTP 404" }]
                    }))
                }
            }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), seen)
    }

    async fn state(scanner_url: Option<String>) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES
             ('s1','Acme','greenhouse','https://job-boards.greenhouse.io/acme','acme',1),
             ('s2','Globex','auto','https://recruiting.paylocity.com/x',NULL,1),
             ('s3','Off','lever','https://jobs.lever.co/off','off',0)",
        )
        .execute(&pool)
        .await
        .unwrap();
        AppState {
            pool,
            config: Arc::new(AppConfig {
                scheduler_enabled: false,
                scanner_url,
                ..AppConfig::default()
            }),
            ai: Arc::new(MockAiProvider),
            cipher: None,
            scanner: ScannerClient::new(),
            gmail: GmailClient::new(),
            drive: DriveClient::new(),
            calendar: CalendarClient::new(),
            maps: MapsClient::new(None),
            sync_lock: Default::default(),
            users: None,
            linear: None,
        }
    }

    #[tokio::test]
    async fn scan_goes_through_sidecar_filters() {
        let (url, seen) = fake_sidecar().await;
        let st = state(Some(url)).await;
        let out = run_ats_scan(&st, None).await.unwrap();
        assert_eq!(out.sources_scanned, 2); // disabled source not sent
        assert_eq!(
            (
                out.items_fetched,
                out.items_ingested,
                out.items_filtered,
                out.items_errored
            ),
            (2, 1, 1, 1)
        );

        let body = seen.lock().unwrap().clone().unwrap();
        assert_eq!(body["portalsConfig"]["max_posting_age_days"], 45);
        assert_eq!(body["sources"][0]["provider"], "greenhouse");
        // Unknown provider names are left for the sidecar to auto-detect.
        assert!(body["sources"][1].get("provider").is_none());

        let (title, source_id, src_type): (String, Option<String>, String) =
            sqlx::query_as("SELECT title, source_id, source_type FROM jobs")
                .fetch_one(&st.pool)
                .await
                .unwrap();
        assert_eq!(title, "Senior Platform Engineer");
        assert_eq!(source_id.as_deref(), Some("s1"));
        assert_eq!(src_type, "ats_board");
        let reason: String = sqlx::query_scalar("SELECT reason_code FROM filtered_audit")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(reason, "TITLE_NOT_TARGET");
        let errs: Vec<(String, Option<String>)> =
            sqlx::query_as("SELECT id, last_error FROM sources WHERE enabled = 1 ORDER BY id")
                .fetch_all(&st.pool)
                .await
                .unwrap();
        assert_eq!(
            errs,
            vec![("s1".into(), None), ("s2".into(), Some("HTTP 404".into()))]
        );
        let status: String = sqlx::query_scalar("SELECT status FROM sync_runs")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(status, "partial");

        let list = list_sources(UserState(st.clone())).await.unwrap().0;
        let acme = list.sources.iter().find(|s| s.id == "s1").unwrap();
        assert_eq!(acme.matched_count, 1);
        assert_eq!(list.filtered_audit.len(), 1);
        assert_eq!(list.filtered_audit[0].title, "Account Executive");
    }

    #[tokio::test]
    async fn scan_without_sidecar_refuses_instead_of_ingesting_unfiltered() {
        let st = state(None).await;
        let err = run_ats_scan(&st, None).await.unwrap_err();
        assert_eq!(err.status_and_code().1, "SERVICE_UNAVAILABLE");
        let jobs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM jobs")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(jobs, 0);
    }

    #[tokio::test]
    async fn scan_forwards_profile_scanner_filters_to_sidecar() {
        let dir = std::env::temp_dir().join(format!("sources-profile-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        std::fs::write(
            dir.join("profile/targeting.yml"),
            "schema_version: 1\nstatus: verified\nscanner_filters:\n  max_yoe: 3\n  max_posting_age_days: 30\n  excluded_domains:\n    - \"Aerospace\"\n",
        )
        .unwrap();

        let (url, seen) = fake_sidecar().await;
        let mut st = state(Some(url)).await;
        st.config = Arc::new(AppConfig {
            scheduler_enabled: false,
            scanner_url: st.config.scanner_url.clone(),
            data_dir: dir.clone(),
            ..AppConfig::default()
        });

        let _ = run_ats_scan(&st, None).await.unwrap();
        let body = seen.lock().unwrap().clone().unwrap();
        assert_eq!(body["portalsConfig"]["max_posting_age_days"], 30);
        assert_eq!(body["portalsConfig"]["scanner_filters"]["max_yoe"], 3);
        assert_eq!(
            body["portalsConfig"]["scanner_filters"]["excluded_domains"][0],
            "Aerospace"
        );
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod tests;
