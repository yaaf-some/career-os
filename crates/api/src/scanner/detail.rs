//! One posting's description: from the ATS API when the URL names a posting
//! there, else from the page's ld+json.

use std::collections::{hash_map::Entry, HashMap};

use reqwest::Url;

use crate::{
    integrations::scanner::{PostingRequest, PostingResult},
    routes::sources::board_link::is_slug,
};

use super::{
    ashby, greenhouse, http, jsonld, lever, Posting, ScanError, Scanner, MAX_DESCRIPTION_CHARS,
};

const GREENHOUSE_HOSTS: [&str; 4] = [
    "boards.greenhouse.io",
    "boards.eu.greenhouse.io",
    "job-boards.greenhouse.io",
    "job-boards.eu.greenhouse.io",
];

#[derive(Debug, Clone, Copy, PartialEq)]
enum Ats {
    Greenhouse,
    Ashby,
    Lever { eu: bool },
}

/// A posting named by the board, then by its id there.
type Reference = (Ats, String, String);

/// The URL is untrusted. It is only read for a board and a posting id; the
/// request then goes to a fixed API host.
fn parse_reference(item: &PostingRequest) -> Option<Reference> {
    let url = Url::parse(&item.url).ok()?;
    let parts: Vec<&str> = url.path_segments()?.filter(|p| !p.is_empty()).collect();
    let query = |name: &str| {
        let found = url.query_pairs().find(|(key, _)| key == name);
        found.map(|(_, value)| value.into_owned())
    };
    let named = |ats, board: &str, id: &str| (ats, board.to_string(), id.to_string());
    let (ats, board, id) = match (url.host_str()?, parts.as_slice()) {
        (host, path) if GREENHOUSE_HOSTS.contains(&host) => match path {
            [board, "jobs", id, ..] => named(Ats::Greenhouse, board, id),
            ["embed", ..] => (Ats::Greenhouse, query("for")?, query("token")?),
            _ => return None,
        },
        ("jobs.ashbyhq.com", [board, id, ..]) => named(Ats::Ashby, board, id),
        (host @ ("jobs.lever.co" | "jobs.eu.lever.co"), [board, id, ..]) => {
            let eu = host == "jobs.eu.lever.co";
            named(Ats::Lever { eu }, board, id)
        }
        // A Greenhouse job on the company's own site, named by its source.
        _ if item.board_provider.as_deref() == Some("greenhouse") => {
            (Ats::Greenhouse, item.board.clone()?, query("gh_jid")?)
        }
        _ => return None,
    };
    // Greenhouse ids are numbers. The others also use letters and dashes.
    let numeric = ats == Ats::Greenhouse;
    let max = if numeric { 20 } else { 80 };
    let allowed =
        |c: char| c.is_ascii_digit() || (!numeric && (c.is_ascii_alphabetic() || c == '-'));
    // An empty id would turn a posting request into a board listing.
    let valid_id = (1..=max).contains(&id.len()) && id.chars().all(allowed);
    (valid_id && is_slug(&board)).then_some((ats, board, id))
}

/// The posting a URL names on a known ATS, as `provider:board:id` in lower
/// case, so that two links to one posting compare equal.
pub(crate) fn posting_ref(url: &str) -> Option<String> {
    let item = PostingRequest {
        url: url.trim().to_string(),
        board_provider: None,
        board: None,
    };
    let (ats, board, id) = parse_reference(&item)?;
    let provider = match ats {
        Ats::Greenhouse => "greenhouse",
        Ats::Ashby => "ashby",
        // Lever's two regions name postings with unique ids.
        Ats::Lever { .. } => "lever",
    };
    Some(format!("{provider}:{board}:{id}").to_ascii_lowercase())
}

/// Reads the description from a single-posting response.
type ReadDescription = fn(&[u8]) -> Result<String, ScanError>;

/// Boards read during one batch: Ashby has no single-posting API.
type AshbyBoards = HashMap<String, Result<Vec<Posting>, ScanError>>;

impl Scanner {
    /// Descriptions for saved postings, in request order.
    pub async fn fetch_postings(&self, items: &[PostingRequest]) -> Vec<PostingResult> {
        let mut boards = AshbyBoards::new();
        let mut results = Vec::with_capacity(items.len());
        for item in items {
            let found = match parse_reference(item) {
                Some(reference) => self.ats_description(reference, &mut boards).await,
                None => {
                    let page = self.http.get(&item.url, http::PAGE_MAX_BYTES).await;
                    page.and_then(|body| jsonld::description(&body, &item.url))
                }
            };
            let (status, jd_text) = match found {
                Ok(text) if text.trim().is_empty() => ("empty", None),
                Ok(text) => {
                    let guarded = super::posting_guard::guard_posting(&text, None);
                    let clean = guarded.clean_text.trim();
                    if clean.is_empty() {
                        ("empty", None)
                    } else {
                        (
                            "ok",
                            Some(clean.chars().take(MAX_DESCRIPTION_CHARS).collect()),
                        )
                    }
                }
                Err(
                    ScanError::Gone
                    | ScanError::Status {
                        status: 404 | 410, ..
                    },
                ) => ("gone", None),
                Err(ScanError::Unsupported | ScanError::Refused(_)) => ("unsupported", None),
                Err(_) => ("error", None),
            };
            let status = status.to_string();
            results.push(PostingResult { status, jd_text });
        }
        results
    }

    async fn ats_description(
        &self,
        (ats, board, id): Reference,
        boards: &mut AshbyBoards,
    ) -> Result<String, ScanError> {
        let api = &self.hosts;
        let (url, read): (_, ReadDescription) = match ats {
            Ats::Greenhouse => (
                format!("{}/{board}/jobs/{id}", api.greenhouse),
                greenhouse::detail,
            ),
            Ats::Lever { eu } => {
                let base = if eu { &api.lever_eu } else { &api.lever };
                (format!("{base}/{board}/{id}"), lever::detail)
            }
            Ats::Ashby => {
                let listed = match boards.entry(board) {
                    Entry::Occupied(read) => read.into_mut(),
                    Entry::Vacant(unread) => {
                        let url = format!("{}/{}", api.ashby, unread.key());
                        let body = self.http.get(&url, http::BOARD_MAX_BYTES).await;
                        unread.insert(body.and_then(|body| ashby::parse(&body, "")))
                    }
                };
                let postings = listed.as_ref().map_err(Clone::clone)?;
                let posting = postings.iter().find(|p| {
                    let listed_id = p.ats_id.as_deref();
                    listed_id.is_some_and(|listed| listed.eq_ignore_ascii_case(&id))
                });
                let posting = posting.ok_or(ScanError::Gone)?;
                return Ok(posting.job.jd_text.clone().unwrap_or_default());
            }
        };
        read(&self.http.get(&url, http::PAGE_MAX_BYTES).await?)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };

    use axum::{http::StatusCode, routing::get, Json, Router};
    use serde_json::json;

    use super::*;
    use crate::scanner::tests::serve;

    fn request(url: &str) -> PostingRequest {
        PostingRequest {
            url: url.into(),
            board_provider: None,
            board: None,
        }
    }

    #[test]
    fn reads_only_valid_posting_references() {
        let found = |ats, id: &str| Some((ats, "acme".to_string(), id.to_string()));
        let lever = Ats::Lever { eu: true };
        for (url, expected) in [
            (
                "https://boards.greenhouse.io/acme/jobs/12",
                found(Ats::Greenhouse, "12"),
            ),
            (
                "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=13",
                found(Ats::Greenhouse, "13"),
            ),
            (
                "https://jobs.ashbyhq.com/acme/ab-1",
                found(Ats::Ashby, "ab-1"),
            ),
            ("https://jobs.eu.lever.co/acme/cd-2", found(lever, "cd-2")),
            ("https://boards.greenhouse.io/acme/jobs/12abc", None),
            ("https://boards.greenhouse.io/acme", None),
            (
                "https://boards.greenhouse.io/embed/job_app?for=acme&token=",
                None,
            ),
            ("https://jobs.lever.co/a%2F..%2Fb/cd-2", None),
            ("https://jobs.lever.co/acme/cd_2", None),
            ("https://jobs.ashbyhq.com.example.com/acme/ab-1", None),
            ("https://acme.example.com/careers?gh_jid=14", None),
        ] {
            assert_eq!(parse_reference(&request(url)), expected, "{url}");
        }
        let mut hinted = request("https://acme.example.com/careers?gh_jid=14");
        hinted.board_provider = Some("greenhouse".into());
        hinted.board = Some("acme".into());
        assert_eq!(parse_reference(&hinted), found(Ats::Greenhouse, "14"));
        hinted.board = Some("../x".into());
        assert_eq!(parse_reference(&hinted), None);
    }

    #[tokio::test]
    async fn reports_each_status_and_reads_an_ashby_board_once() {
        let hits = Arc::new(AtomicUsize::new(0));
        let counted = hits.clone();
        let board = json!({ "jobs": [
            { "id": "A-1", "title": "T", "jobUrl": "https://jobs.ashbyhq.com/acme/a-1",
              "descriptionPlain": "From Ashby" },
            { "id": "a-2", "title": "T", "jobUrl": "https://jobs.ashbyhq.com/acme/a-2" }
        ]});
        let page = r#"<script type="application/ld+json">
            {"@type":"JobPosting","title":"T","description":"From the page"}</script>"#;
        let app = Router::new()
            .route(
                "/ashby/acme",
                get(move || async move {
                    counted.fetch_add(1, Ordering::SeqCst);
                    Json(board)
                }),
            )
            .route(
                "/gh/acme/jobs/1",
                get(|| async { Json(json!({ "content": "&lt;p&gt;From Greenhouse&lt;/p&gt;" })) }),
            )
            .route(
                "/gh/acme/jobs/2",
                get(|| async { StatusCode::INTERNAL_SERVER_ERROR }),
            )
            .route(
                "/lever/acme/l-1",
                get(|| async { Json(json!({ "descriptionPlain": "From Lever" })) }),
            )
            .route("/page", get(move || async move { page }))
            .route("/plain", get(|| async { "<p>no data</p>" }));
        let base = serve(app).await;
        let urls = [
            "https://jobs.ashbyhq.com/acme/a-1".to_string(),
            "https://jobs.ashbyhq.com/acme/a-2".to_string(),
            "https://jobs.ashbyhq.com/acme/a-3".to_string(),
            "https://boards.greenhouse.io/acme/jobs/1".to_string(),
            "https://boards.greenhouse.io/acme/jobs/2".to_string(),
            "https://boards.greenhouse.io/acme/jobs/3".to_string(),
            "https://jobs.lever.co/acme/l-1".to_string(),
            format!("{base}/page"),
            format!("{base}/plain"),
            "http://example.com/refused".to_string(),
        ];
        let items: Vec<PostingRequest> = urls.iter().map(|u| request(u)).collect();
        let results = Scanner::local(&base).fetch_postings(&items).await;
        let got: Vec<(&str, Option<&str>)> = results
            .iter()
            .map(|r| (r.status.as_str(), r.jd_text.as_deref()))
            .collect();
        assert_eq!(
            got,
            [
                ("ok", Some("From Ashby")),
                ("empty", None),
                ("gone", None),
                ("ok", Some("From Greenhouse")),
                ("error", None),
                ("gone", None),
                ("ok", Some("From Lever")),
                ("ok", Some("From the page")),
                ("unsupported", None),
                ("unsupported", None),
            ]
        );
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }
}
