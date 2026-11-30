//! The in-process static scanner (ADR-006).
//!
//! **Not wired into live scans.** Its output has no posting guard, so nothing
//! may ingest it before the Tier 0 guard exists (EVO-8).

mod ashby;
mod detail;
mod greenhouse;
mod html;
pub mod http;
mod jsonld;
mod lever;
mod paylocity;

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

impl ScanError {
    fn is_gone(&self) -> bool {
        matches!(
            self,
            Self::Gone
                | Self::Status {
                    status: 404 | 410,
                    ..
                }
        )
    }
}

/// One scanned posting. `ats_id` is the board's own id, for EVO-8's dedupe.
#[derive(Debug, Clone)]
pub struct Posting {
    pub job: ScannedJob,
    pub ats_id: Option<String>,
}

/// What a provider reads from one posting, before the shared rules.
#[derive(Default)]
struct Fields {
    url: String,
    title: String,
    location: String,
    /// The board's own answer; inferred from location and title when `None`.
    workplace_type: Option<&'static str>,
    posted_at: Option<String>,
    description: String,
    ats_id: Option<String>,
}

impl Fields {
    /// `None` for a posting without a web URL or a title.
    fn into_posting(self, company: &str) -> Option<Posting> {
        let (url, title) = (self.url.trim(), self.title.trim());
        if title.is_empty() || !is_web_url(url) {
            return None;
        }
        let location = Some(self.location.trim().to_string()).filter(|l| !l.is_empty());
        let workplace = self
            .workplace_type
            .unwrap_or_else(|| infer_workplace(&format!("{} {title}", self.location)));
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
                posted_at: self.posted_at,
                source_type: "ats_board".to_string(),
                jd_text: (!description.is_empty())
                    .then(|| description.chars().take(MAX_DESCRIPTION_CHARS).collect()),
                guard_flags_json: None,
            },
        })
    }
}

fn is_web_url(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "https" | "http"))
}

/// A board that lists rows of which none can be read has changed its shape.
fn readable(rows: usize, postings: Vec<Posting>) -> Result<Vec<Posting>, ScanError> {
    if rows > 0 && postings.is_empty() {
        return Err(ScanError::Format(format!(
            "none of {rows} postings has a URL and a title"
        )));
    }
    Ok(postings)
}

fn json<T: DeserializeOwned>(body: &[u8]) -> Result<T, ScanError> {
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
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

/// A board's own work-model field, when it holds a value ingest accepts.
fn workplace_field(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "remote" => Some("remote"),
        "hybrid" => Some("hybrid"),
        "onsite" | "on-site" => Some("onsite"),
        _ => None,
    }
}

/// The Node filter's order: hybrid, then remote, then onsite.
fn infer_workplace(location_and_title: &str) -> &'static str {
    let text = words(location_and_title);
    let has = |phrases: &[&str]| phrases.iter().any(|p| text.contains(&format!(" {p} ")));
    if has(&["hybrid"]) {
        "hybrid"
    } else if has(&[
        "remote",
        "work from home",
        "wfh",
        "distributed",
        "telecommute",
        "anywhere in the us",
        "anywhere in us",
    ]) {
        "remote"
    } else if has(&["onsite", "on site", "in office", "inoffice"]) {
        "onsite"
    } else {
        "unknown"
    }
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

#[derive(Debug, PartialEq)]
enum Board {
    Greenhouse(String),
    Ashby(String),
    Lever { slug: String, eu: bool },
    Paylocity(String),
    Page(String),
}

impl Board {
    /// `board_link` holds the URL rules: it rebuilds a known board on its own
    /// host. Anything else is read as a page with ld+json.
    fn resolve(source: &Source) -> Result<Self, ScanError> {
        let known = board_link::board_url(
            &source.provider,
            &source.careers_url,
            source.board_id.as_deref(),
        );
        let Some(known) = known else {
            return Ok(Self::Page(source.careers_url.trim().to_string()));
        };
        let url = Url::parse(&known).map_err(|_| ScanError::Unsupported)?;
        let host = url.host_str().unwrap_or_default();
        let mut path = url.path_segments().ok_or(ScanError::Unsupported)?;
        let first = path.next().unwrap_or_default().to_string();
        Ok(match host {
            "job-boards.greenhouse.io" | "job-boards.eu.greenhouse.io" => Self::Greenhouse(first),
            "jobs.ashbyhq.com" => Self::Ashby(first),
            "jobs.lever.co" | "jobs.eu.lever.co" => Self::Lever {
                slug: first,
                eu: host == "jobs.eu.lever.co",
            },
            "recruiting.paylocity.com" => {
                Self::Paylocity(path.next_back().unwrap_or_default().to_string())
            }
            // A board of a provider this scanner does not have.
            _ => return Err(ScanError::Unsupported),
        })
    }

    fn provider(&self) -> &'static str {
        match self {
            Self::Greenhouse(_) => "greenhouse",
            Self::Ashby(_) => "ashby",
            Self::Lever { .. } => "lever",
            Self::Paylocity(_) => "paylocity",
            Self::Page(_) => "page",
        }
    }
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

impl Hosts {
    fn live() -> Self {
        Self {
            greenhouse: "https://boards-api.greenhouse.io/v1/boards".into(),
            ashby: "https://api.ashbyhq.com/posting-api/job-board".into(),
            lever: "https://api.lever.co/v0/postings".into(),
            lever_eu: "https://api.eu.lever.co/v0/postings".into(),
            paylocity: "https://recruiting.paylocity.com".into(),
        }
    }

    fn lever(&self, eu: bool) -> &str {
        if eu {
            &self.lever_eu
        } else {
            &self.lever
        }
    }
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
            hosts: Arc::new(Hosts::live()),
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

    async fn scan_board(&self, source: &Source) -> BoardResult {
        let started = Instant::now();
        let mut bytes = 0;
        let (provider, postings) = match Board::resolve(source) {
            Ok(board) => (
                board.provider(),
                self.read(&board, &source.company, &mut bytes).await,
            ),
            Err(err) => ("unsupported", Err(err)),
        };
        BoardResult {
            source_id: source.id.clone(),
            provider,
            postings,
            bytes,
            elapsed: started.elapsed(),
        }
    }

    async fn read(
        &self,
        board: &Board,
        company: &str,
        bytes: &mut usize,
    ) -> Result<Vec<Posting>, ScanError> {
        let hosts = &self.hosts;
        let (url, max) = match board {
            Board::Greenhouse(slug) => (
                greenhouse::url(&hosts.greenhouse, slug),
                http::BOARD_MAX_BYTES,
            ),
            Board::Ashby(slug) => (format!("{}/{slug}", hosts.ashby), http::BOARD_MAX_BYTES),
            Board::Lever { slug, eu } => (
                format!("{}/{slug}?mode=json", hosts.lever(*eu)),
                http::BOARD_MAX_BYTES,
            ),
            // One HTML page, but 2,000 postings make it about 1.6 MB.
            Board::Paylocity(guid) => (
                format!("{}/Recruiting/Jobs/All/{guid}", hosts.paylocity),
                http::PAGE_MAX_BYTES,
            ),
            Board::Page(url) => (url.clone(), http::PAGE_MAX_BYTES),
        };
        let body = self.http.get(&url, max).await.map_err(|err| match board {
            Board::Paylocity(_) if paylocity::is_gone(&err) => ScanError::Gone,
            _ => err,
        })?;
        *bytes = body.len();
        match board {
            Board::Greenhouse(_) => greenhouse::parse(&body, company),
            Board::Ashby(_) => ashby::parse(&body, company),
            Board::Lever { .. } => lever::parse(&body, company),
            Board::Paylocity(_) => paylocity::parse(&body, company),
            Board::Page(url) => jsonld::parse(&body, url, company),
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
        pub(super) fn local(base: &str) -> Self {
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
    fn resolves_boards_through_board_link() {
        let paylocity = format!("https://recruiting.paylocity.com/recruiting/jobs/All/{GUID}/Acme");
        let lever = |slug: &str, eu| Board::Lever {
            slug: slug.into(),
            eu,
        };
        let page = "https://acme.example.com/careers";
        let cases = [
            (
                "https://boards.greenhouse.io/embed/job_board?for=acme",
                Board::Greenhouse("acme".into()),
            ),
            ("https://jobs.ashbyhq.com/Acme", Board::Ashby("Acme".into())),
            ("https://jobs.lever.co/acme/1", lever("acme", false)),
            ("https://jobs.eu.lever.co/acme", lever("acme", true)),
            (paylocity.as_str(), Board::Paylocity(GUID.into())),
            (page, Board::Page(page.into())),
        ];
        for (url, board) in cases {
            assert_eq!(Board::resolve(&source("s", "auto", url)).unwrap(), board);
        }
        let mut with_name = source("s", "greenhouse", page);
        with_name.board_id = Some("acme".into());
        assert_eq!(
            Board::resolve(&with_name).unwrap(),
            Board::Greenhouse("acme".into())
        );
        let dropped = source("s", "auto", "https://apply.workable.com/acme");
        assert!(matches!(
            Board::resolve(&dropped),
            Err(ScanError::Unsupported)
        ));
    }

    #[test]
    fn dates_take_the_saved_form() {
        for (raw, saved) in [
            ("2026-11-25T12:00:00Z", "2026-11-25T12:00:00.000Z"),
            ("2026-11-25T07:00:00.5-05:00", "2026-11-25T12:00:00.500Z"),
            ("2026-11-25T12:00:00+0000", "2026-11-25T12:00:00.000Z"),
            ("2026-11-25T12:00:00.123456", "2026-11-25T12:00:00.123Z"),
            ("2026-11-25", "2026-11-25T00:00:00.000Z"),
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
        for (text, expected) in [
            ("Hybrid Remote", "hybrid"),
            ("Remote - US", "remote"),
            ("Work from home", "remote"),
            ("On-site, Austin", "onsite"),
            ("Remotely Operated Vehicles, Austin", "unknown"),
        ] {
            assert_eq!(infer_workplace(text), expected, "{text}");
        }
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
        assert!(results[0].postings.as_ref().is_err_and(ScanError::is_gone));
        assert_eq!(results[1].postings.as_ref().unwrap().len(), 1);
        assert_eq!(
            (results[1].provider, results[1].bytes),
            ("page", page.len())
        );
        assert_eq!(results[2].provider, "unsupported");
    }
}
