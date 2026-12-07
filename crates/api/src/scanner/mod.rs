//! The in-process static scanner (ADR-006).
//!
//! **Not wired into live scans.** Its output has no posting guard, so nothing
//! may ingest it before the Tier 0 guard exists (EVO-8).

mod ashby;
pub(crate) mod detail;
/// Title, location and experience filter (Step 2 of rust-scanner-cutover).
pub mod filter;
mod greenhouse;
pub(crate) mod html;
pub mod http;
mod jsonld;
mod lever;
mod paylocity;
/// Sanitize, dedupe and filter pipeline over raw postings (Step 2).
pub mod pipeline;
/// Tier 0 integrity gate for fetched postings (Step 1 of rust-scanner-cutover).
pub mod posting_guard;
/// TEMPORARY: remove in EVO-9.
pub mod shadow;
/// Canonical posting-URL dedupe key, ported from scanner/src/url-key.mjs.
pub mod url_key;

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use chrono::{DateTime, NaiveDate, NaiveDateTime, SecondsFormat, Utc};
use reqwest::Url;
use serde::de::DeserializeOwned;
use serde_json::Value;
use tokio::{sync::Semaphore, task::JoinSet};

use crate::{
    integrations::scanner::{canonicalize_url_key, ScannedJob},
    routes::sources::board_link,
};

const CONCURRENT_BOARDS: usize = 4;
/// The most description text ingest keeps, as in the Node scanner.
const MAX_DESCRIPTION_CHARS: usize = 20_000;

#[derive(Debug, Clone, thiserror::Error)]
pub enum ScanError {
    /// The network guard refused the URL.
    #[error("address refused: {0}")]
    Refused(String),
    #[error("HTTP {status}")]
    Status {
        status: u16,
        location: Option<String>,
        retry_after: Option<String>,
    },
    #[error("the response is larger than {0} bytes")]
    TooLarge(usize),
    #[error("request failed: {0}")]
    Request(String),
    /// The board or the posting is not there any more.
    #[error("no such board or posting")]
    Gone,
    /// A changed or wrong response shape. Never read as an empty board.
    #[error("unexpected response: {0}")]
    Format(String),
    #[error("not supported by this scanner")]
    Unsupported,
}

/// One scanned posting. `ats_id` is the board's own id, for EVO-8's dedupe.
#[derive(Debug, Clone)]
pub struct Posting {
    pub job: ScannedJob,
    pub ats_id: Option<String>,
}

/// What a provider reads from one posting, as the board sends it.
#[derive(Default)]
struct Fields {
    url: String,
    title: String,
    location: String,
    /// The board's own work model, or "".
    workplace_type: String,
    posted_at: String,
    description: String,
    ats_id: Option<String>,
}

/// Work models ingest accepts, each with the words that name it, in the Node
/// filter's order.
const WORK_MODELS: [(&str, &[&str]); 3] = [
    ("hybrid", &["hybrid"]),
    (
        "remote",
        &[
            "remote",
            "work from home",
            "wfh",
            "distributed",
            "telecommute",
            "anywhere in the us",
            "anywhere in us",
        ],
    ),
    ("onsite", &["onsite", "on site", "in office", "inoffice"]),
];

impl Fields {
    /// `None` for a posting without a web URL or a title.
    fn into_posting(self, company: &str) -> Option<Posting> {
        let (url, title) = (self.url.trim(), self.title.trim());
        if title.is_empty() || !is_web_url(url) {
            return None;
        }
        // The board's own answer, else what the location and title say.
        let workplace = work_model(&self.workplace_type).unwrap_or_else(|| {
            let said = words(&format!("{} {title}", self.location));
            let names = |phrase: &&str| said.contains(&format!(" {phrase} "));
            let named = WORK_MODELS.iter().find(|(_, p)| p.iter().any(names));
            named.map_or("unknown", |(model, _)| model)
        });
        let location = Some(self.location.trim().to_string()).filter(|l| !l.is_empty());
        let description = self.description.trim();
        Some(Posting {
            ats_id: self.ats_id,
            job: ScannedJob {
                canonical_key: canonicalize_url_key(url),
                url: url.to_string(),
                company: company.to_string(),
                title: title.to_string(),
                location,
                workplace_type: Some(workplace.to_string()),
                posted_at: iso_date(&self.posted_at),
                source_type: "ats_board".to_string(),
                jd_text: (!description.is_empty())
                    .then(|| description.chars().take(MAX_DESCRIPTION_CHARS).collect()),
                guard_flags_json: None,
            },
        })
    }
}

/// A board's own work-model value, when it is one ingest accepts.
fn work_model(raw: &str) -> Option<&'static str> {
    let own = raw.trim().to_ascii_lowercase().replace('-', "");
    let models = WORK_MODELS.iter().map(|(model, _)| *model);
    models.into_iter().find(|model| *model == own)
}

/// A board's rows as postings. Rows of which none can be read mean the board
/// changed its shape, not that it is empty.
fn postings(company: &str, rows: impl Iterator<Item = Fields>) -> Result<Vec<Posting>, ScanError> {
    let mut count = 0;
    let found: Vec<Posting> = rows
        .inspect(|_| count += 1)
        .filter_map(|row| row.into_posting(company))
        .collect();
    if count > 0 && found.is_empty() {
        let message = format!("none of {count} postings has a URL and a title");
        return Err(ScanError::Format(message));
    }
    Ok(found)
}

fn is_web_url(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "https" | "http"))
}

fn json<T: DeserializeOwned>(body: &[u8]) -> Result<T, ScanError> {
    serde_json::from_slice(body).map_err(|e| ScanError::Format(e.to_string()))
}

/// An id sent as a number or a string.
fn id_text(id: Option<&Value>) -> Option<String> {
    match id? {
        Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// The trimmed text, or "" when absent.
fn text(value: &Option<String>) -> &str {
    value.as_deref().unwrap_or_default().trim()
}

/// Lower-cased words between single spaces, for whole-word matching.
fn words(value: &str) -> String {
    let lower = value.to_lowercase();
    let parts: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    format!(" {} ", parts.join(" "))
}

/// UTC with milliseconds, the form saved rows hold. A time without an offset
/// is read as UTC.
fn iso(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn iso_date(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let with_offset = DateTime::parse_from_rfc3339(raw)
        .or_else(|_| DateTime::parse_from_str(raw, "%Y-%m-%dT%H:%M:%S%.f%z"));
    if let Ok(at) = with_offset {
        return Some(iso(at.with_timezone(&Utc)));
    }
    // ld+json often gives a bare date, or a time without an offset.
    let naive = NaiveDateTime::parse_from_str(raw, "%Y-%m-%dT%H:%M:%S%.f")
        .ok()
        .or_else(|| {
            NaiveDate::parse_from_str(raw, "%Y-%m-%d")
                .ok()?
                .and_hms_opt(0, 0, 0)
        })?;
    Some(iso(naive.and_utc()))
}

/// A configured source, as the `sources` table holds it.
#[derive(Debug, Clone)]
pub struct Source {
    pub id: String,
    pub company: String,
    pub provider: String,
    pub careers_url: String,
    pub board_id: Option<String>,
}

/// The fixed API hosts. Only tests point them somewhere else.
#[derive(Clone)]
struct Hosts {
    greenhouse: String,
    ashby: String,
    lever: String,
    lever_eu: String,
    paylocity: String,
}

/// What one source's scan gave.
pub struct BoardResult {
    pub source_id: String,
    pub provider: &'static str,
    pub postings: Result<Vec<Posting>, ScanError>,
    /// Size of the response body, 0 when none was read.
    pub bytes: usize,
    pub elapsed: Duration,
}

#[derive(Clone)]
pub struct Scanner {
    http: http::Http,
    hosts: Arc<Hosts>,
}

impl Scanner {
    pub fn new() -> Result<Self, ScanError> {
        Ok(Self {
            http: http::Http::new()?,
            hosts: Arc::new(Hosts {
                greenhouse: "https://boards-api.greenhouse.io/v1/boards".into(),
                ashby: "https://api.ashbyhq.com/posting-api/job-board".into(),
                lever: "https://api.lever.co/v0/postings".into(),
                lever_eu: "https://api.eu.lever.co/v0/postings".into(),
                paylocity: "https://recruiting.paylocity.com".into(),
            }),
        })
    }

    /// One result per source, in the order given, at most 4 at once.
    pub async fn scan_boards(&self, sources: Vec<Source>) -> Vec<BoardResult> {
        let permits = Arc::new(Semaphore::new(CONCURRENT_BOARDS));
        let mut tasks = JoinSet::new();
        for (index, source) in sources.into_iter().enumerate() {
            let (scanner, permits) = (self.clone(), permits.clone());
            tasks.spawn(async move {
                let _permit = permits.acquire_owned().await;
                (index, scanner.scan_board(&source).await)
            });
        }
        let mut results = tasks.join_all().await;
        results.sort_by_key(|(index, _)| *index);
        results.into_iter().map(|(_, result)| result).collect()
    }

    /// The provider, and the one request that returns the source's whole
    /// board. `board_link` holds the URL rules: it rebuilds a known board on
    /// its own host, with the board name last. Anything else is read as a page
    /// with ld+json.
    fn board_request(&self, source: &Source) -> Result<(&'static str, String), ScanError> {
        let known = board_link::board_url(
            &source.provider,
            &source.careers_url,
            source.board_id.as_deref(),
        );
        let Some(known) = known else {
            return Ok(("page", source.careers_url.trim().to_string()));
        };
        let mut parts = known.trim_start_matches("https://").split('/');
        let host = parts.next().unwrap_or_default();
        let name = parts.next_back().unwrap_or_default();
        let api = &self.hosts;
        let lever = |base: &str| ("lever", format!("{base}/{name}?mode=json"));
        Ok(match host {
            "job-boards.greenhouse.io" | "job-boards.eu.greenhouse.io" => (
                "greenhouse",
                format!("{}/{name}/jobs?content=true", api.greenhouse),
            ),
            "jobs.ashbyhq.com" => ("ashby", format!("{}/{name}", api.ashby)),
            "jobs.lever.co" => lever(&api.lever),
            "jobs.eu.lever.co" => lever(&api.lever_eu),
            "recruiting.paylocity.com" => (
                "paylocity",
                format!("{}/Recruiting/Jobs/All/{name}", api.paylocity),
            ),
            // A board of a provider this scanner does not have.
            _ => return Err(ScanError::Unsupported),
        })
    }

    pub(crate) async fn scan_board(&self, source: &Source) -> BoardResult {
        let started = Instant::now();
        let (provider, url, body) = match self.board_request(source) {
            Ok((provider, url)) => {
                // Paylocity is one HTML page: about 1.6 MB for 2,000 postings.
                let max = match provider {
                    "page" | "paylocity" => http::PAGE_MAX_BYTES,
                    _ => http::BOARD_MAX_BYTES,
                };
                let body = self.http.get(&url, max).await.map_err(|err| {
                    let gone = provider == "paylocity" && paylocity::is_gone(&err);
                    if gone {
                        ScanError::Gone
                    } else {
                        err
                    }
                });
                (provider, url, body)
            }
            Err(err) => ("unsupported", String::new(), Err(err)),
        };
        let company = &source.company;
        let (bytes, postings) = match body {
            Err(ScanError::TooLarge(_)) if provider == "greenhouse" => {
                self.greenhouse_without_content(&url, company).await
            }
            body => {
                let bytes = body.as_ref().map_or(0, Vec::len);
                let postings = body.and_then(|body| match provider {
                    "greenhouse" => greenhouse::parse(&body, company),
                    "ashby" => ashby::parse(&body, company),
                    "lever" => lever::parse(&body, company),
                    "paylocity" => paylocity::parse(&body, company),
                    _ => jsonld::parse(&body, source.careers_url.trim(), company),
                });
                (bytes, postings)
            }
        };
        BoardResult {
            source_id: source.id.clone(),
            provider,
            postings,
            bytes,
            elapsed: started.elapsed(),
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::{routing::get, Router};

    use super::*;

    /// Serves `app` on a free loopback port.
    pub(super) async fn serve(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        base
    }

    impl Scanner {
        /// Every fixed host points at `base`, a loopback mock server.
        pub(crate) fn local(base: &str) -> Self {
            Self {
                http: http::Http::loopback(),
                hosts: Arc::new(Hosts {
                    greenhouse: format!("{base}/gh"),
                    ashby: format!("{base}/ashby"),
                    lever: format!("{base}/lever"),
                    lever_eu: format!("{base}/lever-eu"),
                    paylocity: format!("{base}/paylocity"),
                }),
            }
        }
    }

    pub(super) fn source(id: &str, provider: &str, careers_url: &str) -> Source {
        Source {
            id: id.into(),
            company: "Acme".into(),
            provider: provider.into(),
            careers_url: careers_url.into(),
            board_id: None,
        }
    }

    const GUID: &str = "00000000-0000-4000-8000-000000000001";

    #[test]
    fn resolves_each_board_to_its_api_request() {
        let scanner = Scanner::new().unwrap();
        let request = |source: &Source| scanner.board_request(source).unwrap();
        let paylocity = format!("https://recruiting.paylocity.com/recruiting/jobs/All/{GUID}/Acme");
        let paylocity_page = format!("https://recruiting.paylocity.com/Recruiting/Jobs/All/{GUID}");
        let page = "https://acme.example.com/careers";
        for (url, provider, api) in [
            (
                "https://boards.greenhouse.io/embed/job_board?for=acme",
                "greenhouse",
                "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
            ),
            (
                "https://jobs.ashbyhq.com/Acme",
                "ashby",
                "https://api.ashbyhq.com/posting-api/job-board/Acme",
            ),
            (
                "https://jobs.lever.co/acme/1",
                "lever",
                "https://api.lever.co/v0/postings/acme?mode=json",
            ),
            (
                "https://jobs.eu.lever.co/acme",
                "lever",
                "https://api.eu.lever.co/v0/postings/acme?mode=json",
            ),
            (paylocity.as_str(), "paylocity", paylocity_page.as_str()),
            (page, "page", page),
        ] {
            let got = request(&source("s", "auto", url));
            assert_eq!(got, (provider, api.to_string()), "{url}");
        }
        let mut with_name = source("s", "greenhouse", page);
        with_name.board_id = Some("acme".into());
        assert_eq!(request(&with_name).0, "greenhouse");
        let dropped = source("s", "auto", "https://apply.workable.com/acme");
        assert!(matches!(
            scanner.board_request(&dropped),
            Err(ScanError::Unsupported)
        ));
    }

    #[test]
    fn dates_take_the_saved_form() {
        for (raw, saved) in [
            ("2026-11-25T12:00:00Z", "2026-11-25T12:00:00.000Z"),
            ("2026-11-25T07:00:00.5-05:00", "2026-11-25T12:00:00.500Z"),
            ("2026-11-25T12:00:00.123456", "2026-11-25T12:00:00.123Z"),
            ("2026-11-25", "2026-11-25T00:00:00.000Z"),
            ("2026-11-25T12:00:00+0000", "2026-11-25T12:00:00.000Z"),
        ] {
            assert_eq!(iso_date(raw).as_deref(), Some(saved), "{raw}");
        }
        assert_eq!(iso_date("soon"), None);
    }

    #[test]
    fn shared_rules_apply_to_every_posting() {
        let fields = |url: &str, title: &str, location: &str| Fields {
            url: url.into(),
            title: title.into(),
            location: location.into(),
            description: "é".repeat(MAX_DESCRIPTION_CHARS + 1),
            ..Fields::default()
        };
        let posting = fields("https://example.com/j/1/?utm_source=x", " Engineer ", " ");
        let job = posting.into_posting("Acme").unwrap().job;
        assert_eq!(job.canonical_key, "https://example.com/j/1");
        assert_eq!((job.title.as_str(), job.location), ("Engineer", None));
        assert_eq!(job.jd_text.unwrap().chars().count(), MAX_DESCRIPTION_CHARS);
        assert!(fields("javascript:x", "Engineer", "")
            .into_posting("Acme")
            .is_none());
        assert!(fields("https://example.com", " ", "")
            .into_posting("Acme")
            .is_none());
        for (own, location, expected) in [
            ("", "Hybrid Remote", "hybrid"),
            ("", "Remote - US", "remote"),
            ("", "Work from home", "remote"),
            ("", "On-site, Austin", "onsite"),
            ("", "Remotely Operated Vehicles, Austin", "unknown"),
            (" OnSite ", "Remote", "onsite"),
            ("on-site", "", "onsite"),
            ("unspecified", "Remote", "remote"),
        ] {
            let mut row = fields("https://example.com", "Engineer", location);
            row.workplace_type = own.into();
            let job = row.into_posting("Acme").unwrap().job;
            assert_eq!(job.workplace_type.as_deref(), Some(expected), "{location}");
        }
        let unreadable = [fields("https://example.com", "", "")];
        assert!(postings("Acme", unreadable.into_iter()).is_err());
        assert!(postings("Acme", std::iter::empty()).unwrap().is_empty());
    }

    #[tokio::test]
    async fn one_failing_board_leaves_the_others() {
        let page = r#"<script type="application/ld+json">
            {"@type":"JobPosting","title":"Engineer"}</script>"#;
        let base = serve(Router::new().route("/ok", get(move || async move { page }))).await;
        let results = Scanner::local(&base)
            .scan_boards(vec![
                source("gone", "auto", &format!("{base}/missing")),
                source("ok", "auto", &format!("{base}/ok")),
                source("dropped", "auto", "https://ats.rippling.com/acme"),
            ])
            .await;
        let ids: Vec<&str> = results.iter().map(|r| r.source_id.as_str()).collect();
        assert_eq!(ids, ["gone", "ok", "dropped"]);
        assert!(matches!(
            results[0].postings,
            Err(ScanError::Status { status: 404, .. })
        ));
        assert_eq!(results[1].postings.as_ref().unwrap().len(), 1);
        assert_eq!(
            (results[1].provider, results[1].bytes),
            ("page", page.len())
        );
        assert_eq!(results[2].provider, "unsupported");
    }
}
