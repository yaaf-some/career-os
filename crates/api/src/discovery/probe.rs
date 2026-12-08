//! ATS board probe (AI-led discovery, PR 4).
//!
//! Probes up to 500 candidate boards a night from `discovery_boards` (oldest
//! `last_checked_at` first, unchecked boards before checked ones) using the
//! The lean scanner's static parsers (`Scanner::scan_board`). Filters postings in
//! memory with `TargetFilter`, stores **counts only** (zero posting text in
//! SQLite), and queues a `BoardProposal` suggestion when a board has matches.

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use sqlx::SqlitePool;
use tokio::time::Instant;

use super::{
    ats_index::extract_board,
    filter::TargetFilter,
    sources::{RawHit, SourceId},
    store::{self, Added, BoardProposal, NewSuggestion, Proposal, SavedJobs, SourceCounts},
};
use crate::{
    error::AppError,
    profile::TargetingConfig,
    routes::sources::board_link::board_url,
    scanner::{Posting, ScanError, Scanner, Source},
};

pub const SOURCE_NAME: &str = "board_probe";
const MAX_BOARDS_PER_NIGHT: i64 = 500;

#[derive(Debug, sqlx::FromRow)]
struct CandidateRow {
    id: String,
    provider: String,
    board_name: String,
}

fn display_company(board_name: &str) -> String {
    let cleaned = board_name.replace(['-', '_', '.'], " ");
    let words: Vec<String> = cleaned
        .split_whitespace()
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect();
    if words.is_empty() {
        board_name.to_string()
    } else {
        words.join(" ")
    }
}

fn posting_to_hit(posting: &Posting) -> RawHit {
    let mut hit = RawHit::new(SourceId::Hn, &posting.job.title, &posting.job.url);
    hit.company = posting.job.company.clone();
    hit.location = posting.job.location.clone().unwrap_or_default();
    hit.remote = posting.job.workplace_type.as_deref() == Some("remote");
    hit.description = posting.job.jd_text.clone().unwrap_or_default();
    hit
}

async fn skip_set(pool: &SqlitePool) -> Result<HashSet<(String, String)>, AppError> {
    let mut skip = HashSet::new();
    let saved: Vec<(String, Option<String>, String)> =
        sqlx::query_as("SELECT provider, board_id, careers_url FROM sources")
            .fetch_all(pool)
            .await?;
    for (provider, board_id, careers_url) in saved {
        if let Some(id) = board_id.filter(|s| !s.trim().is_empty()) {
            skip.insert((provider.to_ascii_lowercase(), id.to_ascii_lowercase()));
        } else if let Some(b) = extract_board(&careers_url) {
            skip.insert((b.provider.to_string(), b.board_name));
        }
    }
    let suggested: Vec<String> =
        sqlx::query_scalar("SELECT dedupe_key FROM discovery_suggestions WHERE kind = 'board'")
            .fetch_all(pool)
            .await?;
    for key in suggested {
        if let Some(rest) = key.strip_prefix("board:") {
            if let Some((p, n)) = rest.split_once(':') {
                skip.insert((p.to_ascii_lowercase(), n.to_ascii_lowercase()));
            }
        }
    }
    Ok(skip)
}

/// Probes candidate boards for one nightly run using the live guarded `Scanner`.
pub async fn run(
    pool: &SqlitePool,
    targeting: &TargetingConfig,
    night: DateTime<Utc>,
    deadline: Instant,
    now: DateTime<Utc>,
) -> Result<SourceCounts, AppError> {
    let scanner = Scanner::new().map_err(|e| AppError::Config(e.to_string()))?;
    run_with_scanner(
        pool,
        &scanner,
        targeting,
        MAX_BOARDS_PER_NIGHT,
        night,
        deadline,
        now,
    )
    .await
}

pub(crate) async fn run_with_scanner(
    pool: &SqlitePool,
    scanner: &Scanner,
    targeting: &TargetingConfig,
    limit: i64,
    night: DateTime<Utc>,
    deadline: Instant,
    now: DateTime<Utc>,
) -> Result<SourceCounts, AppError> {
    let mut counts = SourceCounts::default();
    let filter = TargetFilter::new(targeting);
    let saved_jobs = SavedJobs::load(pool).await?;
    let skip = skip_set(pool).await?;

    let candidates: Vec<CandidateRow> = sqlx::query_as(
        "SELECT id, provider, board_name
         FROM discovery_boards
         WHERE status != 'gone'
         ORDER BY last_checked_at IS NOT NULL, last_checked_at ASC, created_at ASC
         LIMIT ?1",
    )
    .bind(limit)
    .fetch_all(pool)
    .await?;

    for row in candidates {
        if Instant::now() >= deadline {
            break;
        }
        let key = (
            row.provider.to_ascii_lowercase(),
            row.board_name.to_ascii_lowercase(),
        );
        if skip.contains(&key) {
            counts.duplicate += 1;
            continue;
        }
        let Some(careers_url) = board_url(&row.provider, "", Some(&row.board_name)) else {
            counts.filtered += 1;
            continue;
        };

        let company = display_company(&row.board_name);
        let source = Source {
            id: row.id.clone(),
            company: company.clone(),
            provider: row.provider.clone(),
            careers_url: careers_url.clone(),
            board_id: Some(row.board_name.clone()),
        };

        counts.requests += 1;
        let result = scanner.scan_board(&source).await;
        match result.postings {
            Ok(postings) => {
                let total = postings.len() as u32;
                let matches = postings
                    .iter()
                    .filter(|p| filter.dropped_by(&posting_to_hit(p)).is_none())
                    .count() as u32;
                counts.rows += u64::from(total);

                let status = if matches > 0 { "matched" } else { "checked" };
                sqlx::query(
                    "UPDATE discovery_boards
                     SET status = ?2, posting_count = ?3, match_count = ?4, last_checked_at = ?5
                     WHERE id = ?1",
                )
                .bind(&row.id)
                .bind(status)
                .bind(i64::from(total))
                .bind(i64::from(matches))
                .bind(store::stamp(now))
                .execute(pool)
                .await?;

                if matches > 0 {
                    let reason = format!("{matches} of {total} postings matched your target rules");
                    let proposal = Proposal::Board(BoardProposal {
                        company,
                        provider: row.provider.clone(),
                        board_name: row.board_name.clone(),
                        careers_url,
                        postings: total,
                        matches,
                    });
                    let added = store::add_suggestion(
                        pool,
                        &saved_jobs,
                        NewSuggestion {
                            proposal,
                            source: SOURCE_NAME,
                            hit_id: None,
                            quotes: &[],
                            reason: Some(&reason),
                        },
                        night,
                        now,
                    )
                    .await?;
                    if added == Added::New {
                        counts.suggestions += 1;
                        counts.new += 1;
                    } else if added == Added::Known {
                        counts.duplicate += 1;
                    }
                } else {
                    counts.filtered += 1;
                }
            }
            Err(ScanError::Gone)
            | Err(ScanError::Status {
                status: 404 | 410, ..
            }) => {
                sqlx::query(
                    "UPDATE discovery_boards
                     SET status = 'gone', last_checked_at = ?2
                     WHERE id = ?1",
                )
                .bind(&row.id)
                .bind(store::stamp(now))
                .execute(pool)
                .await?;
            }
            Err(_) => {
                // Failed read is NEVER treated as "no match": leave posting_count/match_count untouched.
                sqlx::query(
                    "UPDATE discovery_boards
                     SET status = 'error', last_checked_at = ?2
                     WHERE id = ?1",
                )
                .bind(&row.id)
                .bind(store::stamp(now))
                .execute(pool)
                .await?;
            }
        }
    }

    Ok(counts)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use axum::{http::StatusCode, routing::get, Router};
    use serde_json::json;

    use super::*;
    use crate::db::init_pool;

    async fn serve(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        base
    }

    fn targeting() -> TargetingConfig {
        serde_json::from_value(json!({
            "discovery": {
                "enabled": true,
                "include_remote": true,
                "filter": {
                    "role_families": ["platform engineer", "devops"]
                }
            }
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn probes_boards_suggests_matches_never_stores_posting_text_and_distinguishes_errors() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let now = Utc::now();
        let night = now;

        // Seed 4 candidate boards: matching, non-matching, gone (404), and failing (500).
        for (id, provider, name) in [
            ("b1", "greenhouse", "acme-match"),
            ("b2", "greenhouse", "acme-nomatch"),
            ("b3", "greenhouse", "acme-gone"),
            ("b4", "greenhouse", "acme-err"),
        ] {
            sqlx::query(
                "INSERT INTO discovery_boards (id, provider, board_name, origin, status, created_at)
                 VALUES (?1, ?2, ?3, 'ats_index', 'candidate', ?4)",
            )
            .bind(id)
            .bind(provider)
            .bind(name)
            .bind(store::stamp(now))
            .execute(&pool)
            .await
            .unwrap();
        }

        let sentinel_description = "SECRET_POSTING_BODY_SENTINEL_NEVER_STORE";
        let app = Router::new()
            .route(
                "/gh/acme-match/jobs",
                get(move || async move {
                    json!({
                        "jobs": [
                            {
                                "id": 1,
                                "title": "Platform Engineer",
                                "absolute_url": "https://job-boards.greenhouse.io/acme-match/jobs/1",
                                "location": { "name": "Remote" },
                                "content": sentinel_description
                            },
                            {
                                "id": 2,
                                "title": "Account Executive",
                                "absolute_url": "https://job-boards.greenhouse.io/acme-match/jobs/2",
                                "location": { "name": "Remote" },
                                "content": sentinel_description
                            }
                        ]
                    })
                    .to_string()
                }),
            )
            .route(
                "/gh/acme-nomatch/jobs",
                get(|| async {
                    json!({
                        "jobs": [
                            {
                                "id": 3,
                                "title": "Office Manager",
                                "absolute_url": "https://job-boards.greenhouse.io/acme-nomatch/jobs/3",
                                "location": { "name": "New York" }
                            }
                        ]
                    })
                    .to_string()
                }),
            )
            .route(
                "/gh/acme-gone/jobs",
                get(|| async { (StatusCode::NOT_FOUND, "not found") }),
            )
            .route(
                "/gh/acme-err/jobs",
                get(|| async { (StatusCode::INTERNAL_SERVER_ERROR, "boom") }),
            );

        let base = serve(app).await;
        let scanner = Scanner::local(&base);
        let deadline = Instant::now() + Duration::from_secs(30);

        let counts = run_with_scanner(&pool, &scanner, &targeting(), 50, night, deadline, now)
            .await
            .unwrap();
        assert_eq!(counts.requests, 4);
        assert_eq!(counts.suggestions, 1);

        // Verify board statuses & counts.
        let rows: Vec<(String, String, Option<i64>, Option<i64>)> = sqlx::query_as(
            "SELECT id, status, posting_count, match_count FROM discovery_boards ORDER BY id",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(
            rows,
            vec![
                ("b1".into(), "matched".into(), Some(2), Some(1)),
                ("b2".into(), "checked".into(), Some(1), Some(0)),
                ("b3".into(), "gone".into(), None, None),
                // Failed read is NOT "no match" (posting_count and match_count remain NULL).
                ("b4".into(), "error".into(), None, None),
            ]
        );

        // Verify exactly one board suggestion was queued.
        let suggs: Vec<(String, String)> = sqlx::query_as(
            "SELECT dedupe_key, payload_json FROM discovery_suggestions WHERE kind = 'board'",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(suggs.len(), 1);
        assert_eq!(suggs[0].0, "board:greenhouse:acme-match");

        // Assert ZERO posting text was stored anywhere in discovery_boards or discovery_suggestions.
        let board_dump: Vec<String> = sqlx::query_scalar(
            "SELECT COALESCE(provider,'') || COALESCE(board_name,'') || COALESCE(status,'') FROM discovery_boards",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        for text in board_dump {
            assert!(!text.contains(sentinel_description));
        }
        for (_, payload) in &suggs {
            assert!(!payload.contains(sentinel_description));
        }
    }
}
