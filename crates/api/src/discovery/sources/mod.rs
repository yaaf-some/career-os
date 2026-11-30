//! The job APIs discovery reads. Each reply becomes `RawHit`s. API calls follow
//! the API's own terms and limits (decision 3). No link a reply names is
//! fetched.

pub mod adzuna;
pub mod arbeitnow;
pub mod himalayas;
pub mod hn;

use std::collections::HashSet;

use reqwest::Url;
use serde::de::DeserializeOwned;

use super::{
    policy::{Fetcher, HostRule},
    settings::{DiscoveryConfig, SearchLocation},
};
use crate::{
    profile::TargetingConfig,
    scanner::{html, ScanError},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceId {
    Arbeitnow,
    Himalayas,
    Adzuna,
    Hn,
}

/// What must show beside a source's job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, utoipa::ToSchema)]
pub struct Credit {
    pub text: &'static str,
    pub link: &'static str,
}

impl SourceId {
    pub const ALL: [Self; 4] = [Self::Arbeitnow, Self::Himalayas, Self::Adzuna, Self::Hn];

    /// The name of its switch in `discovery.sources`.
    pub fn name(self) -> &'static str {
        match self {
            Self::Arbeitnow => "arbeitnow",
            Self::Himalayas => "himalayas",
            Self::Adzuna => "adzuna",
            Self::Hn => "hn",
        }
    }

    /// Adzuna's label must also be at least 116 by 23 pixels (its terms).
    pub fn credit(self) -> Credit {
        let (text, link) = match self {
            Self::Arbeitnow => ("Arbeitnow", "https://www.arbeitnow.com/"),
            Self::Himalayas => ("Himalayas", "https://himalayas.app/"),
            Self::Adzuna => ("Adzuna", "https://www.adzuna.co.uk/"),
            Self::Hn => ("Hacker News", "https://news.ycombinator.com/"),
        };
        Credit { text, link }
    }

    /// Where its API is, and how often it may be asked.
    pub fn api(self) -> Api {
        match self {
            Self::Arbeitnow => arbeitnow::api(),
            Self::Himalayas => himalayas::api(),
            Self::Adzuna => adzuna::api(),
            Self::Hn => hn::api(),
        }
    }

    /// False when a row's link must never start a board probe (spec F6).
    pub fn seeds_boards(self) -> bool {
        matches!(self, Self::Arbeitnow | Self::Hn)
    }
}

/// One job as a source sent it, tidied. It is untrusted text.
#[derive(Debug, Clone)]
pub struct RawHit {
    pub source: SourceId,
    /// The source's id for the row, so a repeat counts once.
    pub id: String,
    pub title: String,
    pub company: String,
    pub location: String,
    /// The source says the job is remote.
    pub remote: bool,
    /// The source was asked for this place, so it isn't checked again.
    pub place_checked: bool,
    /// The source's own level labels.
    pub seniority: Vec<String>,
    /// Plain text. Adzuna sends only the start of it.
    pub description: String,
    /// Where Apply goes: the link the source requires, exactly as it sent it.
    /// It is never swapped for an ATS link.
    pub apply_url: String,
    /// Other links the post names. None is fetched.
    pub links: Vec<String>,
}

impl RawHit {
    /// A row with a title and a link, and nothing else yet.
    pub fn new(source: SourceId, title: &str, apply_url: &str) -> Self {
        Self {
            source,
            id: apply_url.to_string(),
            title: title.to_string(),
            company: String::new(),
            location: String::new(),
            remote: false,
            place_checked: false,
            seniority: Vec::new(),
            description: String::new(),
            apply_url: apply_url.to_string(),
            links: Vec::new(),
        }
    }

    /// Markup becomes text. `None` without a title or a web link.
    fn tidy(mut self) -> Option<Self> {
        let line = |text: &str| {
            let text = html::to_text(text);
            text.split_whitespace().collect::<Vec<_>>().join(" ")
        };
        self.title = line(&self.title);
        self.company = line(&self.company);
        self.location = line(&self.location);
        self.description = html::to_text(&self.description);
        let web = Url::parse(&self.apply_url).is_ok_and(|u| matches!(u.scheme(), "https" | "http"));
        (web && !self.title.is_empty()).then_some(self)
    }
}

/// What the targets file asks the sources for. Role names, place names and
/// country codes are the only parts of it that go out.
#[derive(Debug, Default)]
pub struct Search {
    /// The target roles, primary first; the role families when there are none.
    pub roles: Vec<String>,
    pub places: Vec<SearchLocation>,
    pub include_remote: bool,
}

impl Search {
    /// `block` must have passed `settings::validate`: a country code becomes
    /// part of a URL.
    pub fn new(targeting: &TargetingConfig, block: &DiscoveryConfig) -> Self {
        let roles = &targeting.roles;
        let mut named: Vec<&String> = roles.primary.iter().chain(&roles.secondary).collect();
        if named.is_empty() {
            named = block.filter.role_families.iter().collect();
        }
        let mut seen = HashSet::new();
        let roles = named
            .into_iter()
            .map(|role| role.trim().to_string())
            .filter(|role| !role.is_empty() && seen.insert(role.to_lowercase()))
            .collect();
        Self {
            roles,
            places: block.search_locations.clone(),
            include_remote: block.include_remote,
        }
    }
}

/// Where one API is, and how often it may be asked.
pub struct Api {
    pub base: String,
    pub rule: HostRule,
}

impl Api {
    fn at(base: &str, seconds_apart: u64, nightly_cap: u32) -> Self {
        let apart = std::time::Duration::from_secs(seconds_apart);
        Self {
            base: base.to_string(),
            rule: HostRule::api(apart, nightly_cap),
        }
    }
}

/// What one source gave in one run.
#[derive(Debug, Default)]
pub struct Read {
    pub requests: u32,
    /// Each job once.
    pub rows: Vec<RawHit>,
    pub repeats: usize,
    /// Why it ended early. What was read before that is kept.
    pub stopped: Option<ScanError>,
}

/// One page of a reply.
struct Page {
    hits: Vec<RawHit>,
    /// Another page may follow.
    more: bool,
}

/// Reads each query a page at a time, all first pages before any second one, so
/// a cap cuts old rows rather than whole queries. A failed call ends the source,
/// whether it is a 429, a refused key or a changed shape.
async fn walk(
    fetcher: &Fetcher,
    rule: HostRule,
    queries: usize,
    pages: u32,
    url: impl Fn(usize, u32) -> String,
    parse: impl Fn(&[u8]) -> Result<Page, ScanError>,
) -> Read {
    let mut read = Read::default();
    let (mut seen, before) = (HashSet::new(), fetcher.api_calls());
    let mut open: Vec<usize> = (0..queries).collect();
    'pages: for page in 1..=pages {
        let mut next = Vec::new();
        for query in open {
            let reply = fetcher.api(&url(query, page), rule).await;
            match reply.and_then(|body| parse(&body)) {
                Ok(found) => {
                    if found.more {
                        next.push(query);
                    }
                    for hit in found.hits {
                        if seen.insert(hit.id.clone()) {
                            read.rows.push(hit);
                        } else {
                            read.repeats += 1;
                        }
                    }
                }
                Err(err) => {
                    read.stopped = Some(err);
                    break 'pages;
                }
            }
        }
        open = next;
    }
    read.requests = fetcher.api_calls() - before;
    read
}

/// Parses a reply. serde's own message can quote it, so only the kind of
/// failure and its place are kept.
fn reply<T: DeserializeOwned>(body: &[u8]) -> Result<T, ScanError> {
    serde_json::from_slice(body).map_err(|e| {
        let (kind, line, column) = (e.classify(), e.line(), e.column());
        ScanError::Format(format!("{kind:?} error at line {line}, column {column}"))
    })
}

/// The rows that can be read. Rows of which none can be mean the shape changed,
/// which is never "no jobs".
fn page(rows: impl ExactSizeIterator<Item = RawHit>, more: bool) -> Result<Page, ScanError> {
    let sent = rows.len();
    let hits: Vec<RawHit> = rows.filter_map(RawHit::tidy).collect();
    if sent > 0 && hits.is_empty() {
        let message = format!("none of {sent} rows has a title and a link");
        return Err(ScanError::Format(message));
    }
    Ok(Page {
        more: more && sent > 0,
        hits,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::{sync::Arc, time::Duration};

    use axum::{extract::Request, http::StatusCode, Router};
    use serde_json::json;

    use super::*;
    use crate::config::AdzunaKeys;

    pub const ARBEITNOW: &str = include_str!("fixtures/arbeitnow.json");
    pub const HIMALAYAS: &str = include_str!("fixtures/himalayas.json");
    pub const ADZUNA: &str = include_str!("fixtures/adzuna.json");
    /// Invented, and searched for in every error and report.
    pub const SECRET: &str = "zed-secret-key";

    pub fn keys() -> AdzunaKeys {
        AdzunaKeys {
            id: "zed-secret-id".into(),
            key: SECRET.into(),
        }
    }

    type Asked = Arc<std::sync::Mutex<Vec<String>>>;

    /// A mock that answers every request through `answer`, from its path and
    /// query, and records them.
    pub async fn mock(
        answer: impl Fn(&str) -> (u16, String) + Clone + Send + Sync + 'static,
    ) -> (String, Asked) {
        let asked = Asked::default();
        let seen = asked.clone();
        let app = Router::new().fallback(move |request: Request| async move {
            let target = request.uri().to_string();
            seen.lock().unwrap().push(target.clone());
            let (status, body) = answer(&target);
            (StatusCode::from_u16(status).unwrap(), body)
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (base, asked)
    }

    /// An API at the mock, with no wait between calls.
    pub fn local(base: &str, nightly_cap: u32) -> Api {
        Api {
            base: base.to_string(),
            rule: HostRule {
                spacing: Duration::ZERO,
                nightly_cap,
            },
        }
    }

    pub fn search() -> Search {
        let targets = serde_json::from_value(json!({
            "roles": { "primary": ["Platform Engineer", " "], "secondary": ["DevOps", "devops"] },
        }))
        .unwrap();
        let block = serde_json::from_value(json!({
            "search_locations": [{ "label": "Springfield, XX", "country": "xx" }],
        }))
        .unwrap();
        Search::new(&targets, &block)
    }

    /// One source against a mock that always gives the same answer.
    async fn read(source: SourceId, status: u16, body: &str, cap: u32) -> (Read, Vec<String>) {
        let body = body.to_string();
        let (base, asked) = mock(move |_| (status, body.clone())).await;
        let (fetcher, api) = (Fetcher::loopback(), local(&base, cap));
        let read = match source {
            SourceId::Arbeitnow => arbeitnow::read(&fetcher, &api).await,
            SourceId::Himalayas => himalayas::read(&fetcher, &api, &search()).await,
            SourceId::Adzuna => adzuna::read(&fetcher, &api, &search(), &keys()).await,
            SourceId::Hn => unreachable!("its replies differ: `hn.rs` tests them"),
        };
        let asked = asked.lock().unwrap().clone();
        (read, asked)
    }

    #[tokio::test]
    async fn each_source_tells_good_empty_changed_and_refused_apart() {
        for (source, good, list, other_list) in [
            (SourceId::Arbeitnow, ARBEITNOW, "data", "jobs"),
            (SourceId::Himalayas, HIMALAYAS, "jobs", "data"),
            (SourceId::Adzuna, ADZUNA, "results", "data"),
        ] {
            let name = source.name();
            let (full, _) = read(source, 200, good, 20).await;
            assert!(full.stopped.is_none(), "{name}: {:?}", full.stopped);
            // Each fixture holds two good rows and one without a title.
            assert_eq!(full.rows.len(), 2, "{name}");

            let (empty, asked) = read(source, 200, &format!(r#"{{"{list}":[]}}"#), 20).await;
            assert!(empty.stopped.is_none() && empty.rows.is_empty(), "{name}");
            assert_eq!(empty.requests as usize, asked.len(), "{name}");

            for changed in [
                format!(r#"{{"{other_list}":[]}}"#),
                format!(r#"{{"{list}":[{{"headline":"Zed Placeholder"}}]}}"#),
                format!(r#"{{"{list}":"Zed Placeholder"}}"#),
                "<html>Zed Placeholder</html>".to_string(),
            ] {
                let (got, _) = read(source, 200, &changed, 20).await;
                let err = got.stopped.expect("a changed shape is an error");
                assert!(matches!(err, ScanError::Format(_)), "{name}: {err}");
                assert!(!format!("{err} {err:?}").contains("Zed"), "{name}: {err:?}");
                assert_eq!(got.requests, 1, "{name}: it stops at once");
            }

            for status in [401, 403, 429, 503] {
                let (got, asked) = read(source, status, SECRET, 20).await;
                let err = got.stopped.expect("a refusal is an error");
                assert_eq!(err.to_string(), format!("HTTP {status}"), "{name}");
                assert_eq!((got.requests, asked.len()), (1, 1), "{name}: no retry");
                assert!(!format!("{err:?}").contains("zed-secret"), "{name}");
            }
        }
    }

    #[tokio::test]
    async fn paging_stops_at_each_sources_cap() {
        // A reply that always promises more.
        let endless = |list: &str, rows: usize| {
            let rows: Vec<_> = (0..rows)
                .map(|i| {
                    json!({ "id": i.to_string(), "guid": i.to_string(), "slug": i.to_string(),
                        "title": "DevOps", "url": "https://example.com/a",
                        "applicationLink": "https://example.com/a",
                        "redirect_url": "https://example.com/a" })
                })
                .collect();
            json!({ list: rows, "links": { "next": "https://example.com/next" } }).to_string()
        };
        let (read_all, asked) = read(SourceId::Arbeitnow, 200, &endless("data", 1), 20).await;
        assert_eq!(read_all.requests, arbeitnow::PAGES);
        // The page number is ours, not the reply's link.
        assert_eq!(asked[1], "/api/job-board-api?page=2");
        // The nightly cap ends a source, and a refused call isn't counted.
        let (capped, asked) = read(SourceId::Arbeitnow, 200, &endless("data", 1), 2).await;
        assert_eq!((capped.requests, asked.len()), (2, 2));
        let why = capped.stopped.expect("the cap is reported").to_string();
        assert!(why.contains("nightly cap"), "{why}");
        // The same row on every page counts once.
        assert_eq!((read_all.rows.len(), read_all.repeats), (1, 2));

        // Two roles, three pages each, breadth first.
        let (_, asked) = read(SourceId::Himalayas, 200, &endless("jobs", 20), 20).await;
        assert_eq!(asked.len() as u32, 2 * himalayas::PAGES);
        assert!(asked[1].contains("&page=1&") && asked[2].contains("&page=2&"));
        // A short page is the last one.
        let (_, asked) = read(SourceId::Himalayas, 200, &endless("jobs", 19), 20).await;
        assert_eq!(asked.len(), 2);
        // Adzuna reads one page of each query.
        let (_, asked) = read(SourceId::Adzuna, 200, &endless("results", 20), 20).await;
        assert_eq!(asked.len(), 2);
    }

    #[test]
    fn the_search_takes_roles_once_and_falls_back_to_the_families() {
        assert_eq!(search().roles, ["Platform Engineer", "DevOps"]);
        let block = serde_json::from_value(json!({ "filter": { "role_families": ["sre"] } }));
        let only_families = Search::new(&TargetingConfig::default(), &block.unwrap());
        assert_eq!(only_families.roles, ["sre"]);
    }

    #[test]
    fn each_source_has_its_credit_and_adzuna_and_himalayas_seed_no_board() {
        let credits = ["Arbeitnow", "Himalayas", "Adzuna", "Hacker News"];
        for (source, text) in SourceId::ALL.into_iter().zip(credits) {
            let credit = source.credit();
            assert!(credit.link.starts_with("https://"), "{}", source.name());
            assert_eq!(credit.text, text);
        }
        assert_eq!(
            SourceId::ALL.map(SourceId::seeds_boards),
            [true, false, false, true]
        );
    }
}
