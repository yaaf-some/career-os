//! Common Crawl CDX index reader for ATS job boards (AI-led discovery, PR 4).
//!
//! Reads the newest crawl from `collinfo.json`, pages through fixed ATS URL
//! prefixes (Greenhouse, Ashby, EU Lever, Paylocity — US Lever blocks CCBot),
//! validates board slugs/GUIDs via `board_link`, and stores candidate board
//! names in `discovery_boards`. Runs once per crawl, resumes from its cursor,
//! and backs off 24 hours on `503`. No posting text is ever fetched or stored.

use std::collections::HashSet;
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::time::Instant;

use super::{
    policy::{Fetcher, HostRule},
    store::{self, SourceCounts, SourceState},
};
use crate::{
    db::new_id,
    error::AppError,
    routes::sources::board_link::{board_url, is_slug},
    scanner::ScanError,
};

pub const SOURCE_NAME: &str = "ats_index";
const DEFAULT_INDEX_BASE: &str = "https://index.commoncrawl.org";

/// Conservative pacing for Common Crawl CDX API: 1 request every 2s, cap 200 pages/night.
const CDX_RULE: HostRule = HostRule {
    spacing: Duration::from_secs(2),
    nightly_cap: 200,
};

/// 24-hour back-off on 503 per Common Crawl FAQ.
const BACKOFF_HOURS_ON_503: i64 = 24;

/// Fixed ATS prefixes from the AI-led discovery spec (US Lever blocks CCBot).
const PREFIXES: &[&str] = &[
    "job-boards.greenhouse.io/*",
    "boards.greenhouse.io/*",
    "job-boards.eu.greenhouse.io/*",
    "jobs.ashbyhq.com/*",
    "jobs.eu.lever.co/*",
    "recruiting.paylocity.com/recruiting/jobs/All/*",
];

/// Path segments on ATS hosts that are site pages, never company boards.
const NON_BOARD_SLUGS: &[&str] = &[
    "robots.txt",
    "sitemap.xml",
    "favicon.ico",
    "embed",
    "api",
    "assets",
    "static",
    "login",
    "signin",
    "signup",
    "privacy",
    "terms",
    "careers",
    "jobs",
    "health",
    "status",
];

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct IndexCursor {
    crawl: String,
    prefix_index: usize,
    page: u32,
    done: bool,
}

#[derive(Debug, Deserialize)]
struct CollInfo {
    id: String,
    #[serde(rename = "cdx-api")]
    cdx_api: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CdxLine {
    url: String,
}

/// One validated ATS board extracted from an index URL.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct CandidateBoard {
    pub provider: &'static str,
    pub board_name: String,
    pub careers_url: String,
}

/// Extracts and validates a `(provider, board_name)` from a Common Crawl URL.
/// Returns `None` for non-board paths, invalid slugs, or unsupported hosts.
pub fn extract_board(raw_url: &str) -> Option<CandidateBoard> {
    let parsed = Url::parse(raw_url.trim()).ok()?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    let provider: &'static str = match host.as_str() {
        "job-boards.greenhouse.io"
        | "boards.greenhouse.io"
        | "job-boards.eu.greenhouse.io"
        | "boards.eu.greenhouse.io" => "greenhouse",
        "jobs.ashbyhq.com" => "ashby",
        "jobs.eu.lever.co" | "jobs.lever.co" => "lever",
        "recruiting.paylocity.com" => "paylocity",
        _ => return None,
    };

    let canonical = board_url(provider, raw_url, None)?;
    let canonical_parsed = Url::parse(&canonical).ok()?;
    let segments: Vec<&str> = canonical_parsed
        .path_segments()?
        .filter(|s| !s.is_empty())
        .collect();
    let board_name = match provider {
        "paylocity" => {
            // https://recruiting.paylocity.com/Recruiting/Jobs/All/<uuid>
            let guid = *segments.get(3)?;
            if guid.len() != 36 || uuid::Uuid::parse_str(guid).is_err() {
                return None;
            }
            guid.to_ascii_lowercase()
        }
        _ => {
            let slug = *segments.first()?;
            let lower = slug.to_ascii_lowercase();
            if !is_slug(slug) || NON_BOARD_SLUGS.contains(&lower.as_str()) {
                return None;
            }
            lower
        }
    };

    Some(CandidateBoard {
        provider,
        board_name,
        careers_url: canonical,
    })
}

/// Loads `(provider, board_name)` pairs that are already saved in `sources` or
/// already present (pending/approved/rejected) in `discovery_suggestions`.
async fn known_boards(pool: &SqlitePool) -> Result<HashSet<(String, String)>, AppError> {
    let mut known = HashSet::new();

    let saved: Vec<(String, Option<String>, String)> =
        sqlx::query_as("SELECT provider, board_id, careers_url FROM sources")
            .fetch_all(pool)
            .await?;
    for (provider, board_id, careers_url) in saved {
        if let Some(id) = board_id.filter(|s| !s.trim().is_empty()) {
            known.insert((provider.to_ascii_lowercase(), id.to_ascii_lowercase()));
        } else if let Some(b) = extract_board(&careers_url) {
            known.insert((b.provider.to_string(), b.board_name));
        }
    }

    let suggested: Vec<String> =
        sqlx::query_scalar("SELECT dedupe_key FROM discovery_suggestions WHERE kind = 'board'")
            .fetch_all(pool)
            .await?;
    for key in suggested {
        // Format: "board:<provider>:<board_name>"
        if let Some(rest) = key.strip_prefix("board:") {
            if let Some((p, n)) = rest.split_once(':') {
                known.insert((p.to_ascii_lowercase(), n.to_ascii_lowercase()));
            }
        }
    }

    Ok(known)
}

/// Runs one nightly pass of the Common Crawl ATS index reader.
pub async fn run(
    pool: &SqlitePool,
    fetcher: &Fetcher,
    deadline: Instant,
    now: DateTime<Utc>,
) -> Result<SourceCounts, AppError> {
    run_with_base(pool, fetcher, DEFAULT_INDEX_BASE, CDX_RULE, deadline, now).await
}

pub(crate) async fn run_with_base(
    pool: &SqlitePool,
    fetcher: &Fetcher,
    index_base: &str,
    rule: HostRule,
    deadline: Instant,
    now: DateTime<Utc>,
) -> Result<SourceCounts, AppError> {
    let mut counts = SourceCounts::default();
    let mut state = store::source_state(pool, SOURCE_NAME)
        .await?
        .unwrap_or_else(|| SourceState {
            source: SOURCE_NAME.to_string(),
            ..Default::default()
        });

    // Respect 24h back-off from a previous 503.
    if let Some(until) = state.backoff_until.as_deref() {
        if until > store::stamp(now).as_str() {
            return Ok(counts);
        }
    }
    if Instant::now() >= deadline {
        return Ok(counts);
    }

    let base = index_base.trim_end_matches('/');
    let collinfo_url = format!("{base}/collinfo.json");
    counts.requests += 1;
    let body = match fetcher.api(&collinfo_url, rule).await {
        Ok(b) => b,
        Err(err) => {
            record_error(pool, &mut state, &err, now).await?;
            return Ok(counts);
        }
    };

    let collections = match serde_json::from_slice::<Vec<CollInfo>>(&body) {
        Ok(list) if !list.is_empty() => list,
        _ => {
            state.last_error = Some("unexpected collinfo format".into());
            store::save_source_state(pool, &state, now).await?;
            return Ok(counts);
        }
    };
    let newest = &collections[0];
    let crawl_id = newest.id.trim().to_string();
    if crawl_id.is_empty() {
        state.last_error = Some("empty crawl id".into());
        store::save_source_state(pool, &state, now).await?;
        return Ok(counts);
    }

    let mut cursor: IndexCursor = state
        .cursor
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();

    if cursor.crawl != crawl_id {
        cursor = IndexCursor {
            crawl: crawl_id.clone(),
            prefix_index: 0,
            page: 0,
            done: false,
        };
    }
    if cursor.done {
        return Ok(counts);
    }

    let cdx_endpoint = newest
        .cdx_api
        .as_deref()
        .map(str::trim)
        .filter(|s| s.starts_with(base))
        .map(ToString::to_string)
        .unwrap_or_else(|| format!("{base}/{crawl_id}-index"));

    let known = known_boards(pool).await?;
    let mut seen_this_run = HashSet::new();

    while cursor.prefix_index < PREFIXES.len() {
        if Instant::now() >= deadline {
            break;
        }
        let prefix = PREFIXES[cursor.prefix_index];
        let mut page_url = match Url::parse(&cdx_endpoint) {
            Ok(u) => u,
            Err(_) => {
                state.last_error = Some("invalid cdx endpoint".into());
                store::save_source_state(pool, &state, now).await?;
                return Ok(counts);
            }
        };
        page_url
            .query_pairs_mut()
            .append_pair("url", prefix)
            .append_pair("output", "json")
            .append_pair("page", &cursor.page.to_string());

        counts.requests += 1;
        match fetcher.api(page_url.as_str(), rule).await {
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                let mut valid_lines = 0u64;
                for line in text.lines() {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(parsed) = serde_json::from_str::<CdxLine>(trimmed) else {
                        continue;
                    };
                    valid_lines += 1;
                    counts.rows += 1;
                    let Some(board) = extract_board(&parsed.url) else {
                        counts.filtered += 1;
                        continue;
                    };
                    let key = (board.provider.to_string(), board.board_name.clone());
                    if known.contains(&key) || !seen_this_run.insert(key) {
                        counts.duplicate += 1;
                        continue;
                    }
                    let inserted = sqlx::query(
                        "INSERT INTO discovery_boards
                         (id, provider, board_name, origin, status, created_at)
                         VALUES (?1, ?2, ?3, 'ats_index', 'candidate', ?4)
                         ON CONFLICT(provider, board_name) DO NOTHING",
                    )
                    .bind(new_id())
                    .bind(board.provider)
                    .bind(&board.board_name)
                    .bind(store::stamp(now))
                    .execute(pool)
                    .await?;
                    if inserted.rows_affected() > 0 {
                        counts.new += 1;
                    } else {
                        counts.duplicate += 1;
                    }
                }

                if valid_lines == 0 {
                    // Empty page -> advance to next prefix.
                    cursor.prefix_index += 1;
                    cursor.page = 0;
                } else {
                    cursor.page += 1;
                }
                state.cursor = Some(serde_json::to_string(&cursor).unwrap_or_default());
                state.last_success_at = Some(store::stamp(now));
                state.last_error = None;
                state.backoff_until = None;
                store::save_source_state(pool, &state, now).await?;
            }
            Err(ScanError::Status { status: 404, .. }) => {
                // 404 from CDX means no more captures/pages for this prefix.
                cursor.prefix_index += 1;
                cursor.page = 0;
                state.cursor = Some(serde_json::to_string(&cursor).unwrap_or_default());
                state.last_success_at = Some(store::stamp(now));
                state.last_error = None;
                store::save_source_state(pool, &state, now).await?;
            }
            Err(err) => {
                // Preserve cursor on transient errors (502/503/504/cap/timeout) so next night resumes.
                state.cursor = Some(serde_json::to_string(&cursor).unwrap_or_default());
                record_error(pool, &mut state, &err, now).await?;
                return Ok(counts);
            }
        }
    }

    if cursor.prefix_index >= PREFIXES.len() {
        cursor.done = true;
        state.cursor = Some(serde_json::to_string(&cursor).unwrap_or_default());
        state.last_success_at = Some(store::stamp(now));
        state.last_error = None;
        store::save_source_state(pool, &state, now).await?;
    }

    Ok(counts)
}

async fn record_error(
    pool: &SqlitePool,
    state: &mut SourceState,
    err: &ScanError,
    now: DateTime<Utc>,
) -> Result<(), AppError> {
    match err {
        ScanError::Status { status: 503, .. } => {
            state.last_error = Some("HTTP 503".into());
            state.backoff_until = Some(store::stamp(
                now + ChronoDuration::hours(BACKOFF_HOURS_ON_503),
            ));
        }
        ScanError::Status { status, .. } => {
            state.last_error = Some(format!("HTTP {status}"));
        }
        _ => {
            state.last_error = Some("request_failed".into());
        }
    }
    store::save_source_state(pool, state, now).await
}

#[cfg(test)]
mod tests {
    use std::sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    };

    use axum::{extract::Query, http::StatusCode, routing::get, Router};
    use serde_json::json;

    use super::*;
    use crate::db::init_pool;

    const FAST_RULE: HostRule = HostRule {
        spacing: Duration::from_millis(1),
        nightly_cap: 50,
    };

    const GUID: &str = "00000000-0000-4000-8000-000000000001";

    async fn serve(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        base
    }

    #[test]
    fn extract_board_validates_providers_slugs_and_paylocity_guid() {
        let gh = extract_board("https://job-boards.greenhouse.io/AcmeCorp/jobs/123").unwrap();
        assert_eq!(gh.provider, "greenhouse");
        assert_eq!(gh.board_name, "acmecorp");

        let gh_embed =
            extract_board("https://boards.greenhouse.io/embed/job_board?for=Northstar").unwrap();
        assert_eq!(gh_embed.provider, "greenhouse");
        assert_eq!(gh_embed.board_name, "northstar");

        let ashby = extract_board("https://jobs.ashbyhq.com/ExampleCo/abc").unwrap();
        assert_eq!(ashby.provider, "ashby");
        assert_eq!(ashby.board_name, "exampleco");

        let lever = extract_board("https://jobs.eu.lever.co/EuroCo/role-1").unwrap();
        assert_eq!(lever.provider, "lever");
        assert_eq!(lever.board_name, "euroco");

        let pay = extract_board(&format!(
            "https://recruiting.paylocity.com/recruiting/jobs/All/{GUID}/Acme"
        ))
        .unwrap();
        assert_eq!(pay.provider, "paylocity");
        assert_eq!(pay.board_name, GUID);

        // Non-board paths and invalid names are dropped.
        assert!(extract_board("https://job-boards.greenhouse.io/robots.txt").is_none());
        assert!(extract_board("https://jobs.ashbyhq.com/assets/app.js").is_none());
        assert!(extract_board("https://jobs.ashbyhq.com/..bad/jobs").is_none());
        assert!(
            extract_board("https://recruiting.paylocity.com/recruiting/jobs/All/not-a-uuid")
                .is_none()
        );
        assert!(extract_board("https://example.com/careers").is_none());
    }

    #[tokio::test]
    async fn reads_json_lines_skips_bad_lines_and_saved_or_rejected_boards_and_finishes_once_per_crawl(
    ) {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let now = Utc::now();

        // Seed one saved source and one rejected board suggestion.
        sqlx::query(
            "INSERT INTO sources (id, company, provider, careers_url, board_id, enabled)
             VALUES ('s1', 'SavedCo', 'greenhouse', 'https://job-boards.greenhouse.io/savedco', 'savedco', 1)",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO discovery_suggestions
             (id, kind, dedupe_key, source, payload_json, status, created_at)
             VALUES ('sug1', 'board', 'board:ashby:rejectedco', 'board_probe', '{}', 'rejected', ?1)",
        )
        .bind(store::stamp(now))
        .execute(&pool)
        .await
        .unwrap();

        let hits = Arc::new(AtomicU32::new(0));
        let hits_clone = hits.clone();
        let app = Router::new()
            .route(
                "/collinfo.json",
                get(|| async {
                    json!([{ "id": "CC-MAIN-2026-47" }]).to_string()
                }),
            )
            .route(
                "/CC-MAIN-2026-47-index",
                get(move |Query(q): Query<std::collections::HashMap<String, String>>| {
                    let hits = hits_clone.clone();
                    async move {
                        hits.fetch_add(1, Ordering::Relaxed);
                        let url = q.get("url").map(String::as_str).unwrap_or("");
                        let page: u32 = q.get("page").and_then(|p| p.parse().ok()).unwrap_or(0);
                        match (url, page) {
                            ("job-boards.greenhouse.io/*", 0) => (
                                StatusCode::OK,
                                [
                                    r#"{"url":"https://job-boards.greenhouse.io/acme/jobs/1"}"#,
                                    r#"not valid json line"#,
                                    r#"{"url":"https://job-boards.greenhouse.io/savedco/jobs/2"}"#,
                                    r#"{"url":"https://job-boards.greenhouse.io/robots.txt"}"#,
                                ]
                                .join("\n"),
                            ),
                            ("jobs.ashbyhq.com/*", 0) => (
                                StatusCode::OK,
                                [
                                    r#"{"url":"https://jobs.ashbyhq.com/rejectedco/1"}"#,
                                    r#"{"url":"https://jobs.ashbyhq.com/newashby/2"}"#,
                                ]
                                .join("\n"),
                            ),
                            ("recruiting.paylocity.com/recruiting/jobs/All/*", 0) => (
                                StatusCode::OK,
                                format!(r#"{{"url":"https://recruiting.paylocity.com/recruiting/jobs/All/{GUID}/PayCo"}}"#),
                            ),
                            _ => (StatusCode::NOT_FOUND, "no captures".to_string()),
                        }
                    }
                }),
            );
        let base = serve(app).await;
        let fetcher = Fetcher::loopback();
        let deadline = Instant::now() + Duration::from_secs(30);

        let counts = run_with_base(&pool, &fetcher, &base, FAST_RULE, deadline, now)
            .await
            .unwrap();
        assert_eq!(counts.new, 3);
        assert_eq!(counts.duplicate, 2); // savedco + rejectedco
        assert_eq!(counts.filtered, 1); // robots.txt

        let boards: Vec<(String, String)> = sqlx::query_as(
            "SELECT provider, board_name FROM discovery_boards ORDER BY provider, board_name",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(
            boards,
            vec![
                ("ashby".into(), "newashby".into()),
                ("greenhouse".into(), "acme".into()),
                ("paylocity".into(), GUID.into()),
            ]
        );

        // Second run on the same crawl does no index page requests (done = true).
        let before = hits.load(Ordering::Relaxed);
        let counts2 = run_with_base(&pool, &fetcher, &base, FAST_RULE, deadline, now)
            .await
            .unwrap();
        assert_eq!(counts2.new, 0);
        assert_eq!(hits.load(Ordering::Relaxed), before);
    }

    #[tokio::test]
    async fn backs_off_24h_on_503_and_preserves_cursor_on_502() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let now = Utc::now();

        let status = Arc::new(AtomicU32::new(502));
        let st_clone = status.clone();
        let app = Router::new()
            .route(
                "/collinfo.json",
                get(|| async { json!([{ "id": "CC-MAIN-2026-47" }]).to_string() }),
            )
            .route(
                "/CC-MAIN-2026-47-index",
                get(move || {
                    let st = st_clone.load(Ordering::Relaxed);
                    async move {
                        (
                            StatusCode::from_u16(st as u16).unwrap(),
                            "upstream error".to_string(),
                        )
                    }
                }),
            );
        let base = serve(app).await;
        let fetcher = Fetcher::loopback();
        let deadline = Instant::now() + Duration::from_secs(30);

        // 502 records error without 24h backoff.
        run_with_base(&pool, &fetcher, &base, FAST_RULE, deadline, now)
            .await
            .unwrap();
        let s = store::source_state(&pool, SOURCE_NAME)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(s.last_error.as_deref(), Some("HTTP 502"));
        assert!(s.backoff_until.is_none());

        // 503 sets 24h backoff_until.
        status.store(503, Ordering::Relaxed);
        run_with_base(&pool, &fetcher, &base, FAST_RULE, deadline, now)
            .await
            .unwrap();
        let s = store::source_state(&pool, SOURCE_NAME)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(s.last_error.as_deref(), Some("HTTP 503"));
        let backoff = s.backoff_until.as_deref().unwrap();
        assert!(backoff > store::stamp(now + ChronoDuration::hours(23)).as_str());

        // While backed off, no requests are sent.
        let counts = run_with_base(
            &pool,
            &fetcher,
            &base,
            FAST_RULE,
            deadline,
            now + ChronoDuration::hours(1),
        )
        .await
        .unwrap();
        assert_eq!(counts.requests, 0);
    }
}
