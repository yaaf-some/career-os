//! One posting's description: from the ATS API when the URL names a posting
//! there, else from the page's ld+json.

use std::collections::HashMap;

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

#[derive(Debug, PartialEq)]
struct Reference {
    ats: Ats,
    board: String,
    id: String,
}

/// The URL is untrusted. It is only read for a board and a posting id; the
/// request then goes to a fixed API host.
fn parse_reference(item: &PostingRequest) -> Option<Reference> {
    let url = Url::parse(&item.url).ok()?;
    if !matches!(url.scheme(), "https" | "http") {
        return None;
    }
    let parts: Vec<&str> = url.path_segments()?.filter(|p| !p.is_empty()).collect();
    let query = |name: &str| {
        let found = url.query_pairs().find(|(key, _)| key == name);
        found.map(|(_, value)| value.into_owned())
    };
    let (ats, board, id) = match (url.host_str()?, parts.as_slice()) {
        (host, path) if GREENHOUSE_HOSTS.contains(&host) => match path {
            [board, "jobs", id, ..] => (Ats::Greenhouse, board.to_string(), id.to_string()),
            ["embed", ..] => (Ats::Greenhouse, query("for")?, query("token")?),
            _ => return None,
        },
        ("jobs.ashbyhq.com", [board, id, ..]) => (Ats::Ashby, board.to_string(), id.to_string()),
        (host @ ("jobs.lever.co" | "jobs.eu.lever.co"), [board, id, ..]) => {
            let eu = host == "jobs.eu.lever.co";
            (Ats::Lever { eu }, board.to_string(), id.to_string())
        }
        // A Greenhouse job on the company's own site, named by its source.
        _ if item.board_provider.as_deref() == Some("greenhouse") => {
            (Ats::Greenhouse, item.board.clone()?, query("gh_jid")?)
        }
        _ => return None,
    };
    let valid_id = match ats {
        Ats::Greenhouse => id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()),
        _ => id.len() <= 80 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
    };
    (valid_id && !id.is_empty() && is_slug(&board)).then_some(Reference { ats, board, id })
}

fn outcome(found: Result<String, ScanError>) -> PostingResult {
    let (status, jd_text) = match found {
        Ok(text) if text.trim().is_empty() => ("empty", None),
        Ok(text) => (
            "ok",
            Some(text.chars().take(MAX_DESCRIPTION_CHARS).collect()),
        ),
        Err(err) if err.is_gone() => ("gone", None),
        Err(ScanError::Unsupported | ScanError::Refused(_)) => ("unsupported", None),
        Err(_) => ("error", None),
    };
    PostingResult {
        status: status.to_string(),
        jd_text,
    }
}

/// Boards read during one batch: Ashby has no single-posting API.
type AshbyBoards = HashMap<String, Result<Vec<Posting>, ScanError>>;

impl Scanner {
    /// Descriptions for saved postings, in request order.
    pub async fn fetch_postings(&self, items: &[PostingRequest]) -> Vec<PostingResult> {
        let mut boards = AshbyBoards::new();
        let mut results = Vec::with_capacity(items.len());
        for item in items {
            let found = match parse_reference(item) {
                Some(reference) => self.ats_description(&reference, &mut boards).await,
                None => self.page_description(&item.url).await,
            };
            results.push(outcome(found));
        }
        results
    }

    async fn page_description(&self, url: &str) -> Result<String, ScanError> {
        let body = self.http.get(url, http::PAGE_MAX_BYTES).await?;
        jsonld::description(&body, url)
    }

    async fn ats_description(
        &self,
        Reference { ats, board, id }: &Reference,
        boards: &mut AshbyBoards,
    ) -> Result<String, ScanError> {
        let hosts = &self.hosts;
        match *ats {
            Ats::Greenhouse => {
                let url = format!("{}/{board}/jobs/{id}", hosts.greenhouse);
                greenhouse::detail(&self.http.get(&url, http::PAGE_MAX_BYTES).await?)
            }
            Ats::Lever { eu } => {
                let url = format!("{}/{board}/{id}", hosts.lever(eu));
                lever::detail(&self.http.get(&url, http::PAGE_MAX_BYTES).await?)
            }
            Ats::Ashby => {
                let listed = match boards.remove(board) {
                    Some(listed) => listed,
                    None => {
                        let url = format!("{}/{board}", hosts.ashby);
                        let body = self.http.get(&url, http::BOARD_MAX_BYTES).await;
                        body.and_then(|body| ashby::parse(&body, ""))
                    }
                };
                let found = listed.as_ref().map_err(Clone::clone).and_then(|postings| {
                    let wanted = postings.iter().find(|p| {
                        let listed_id = p.ats_id.as_deref();
                        listed_id.is_some_and(|listed| listed.eq_ignore_ascii_case(id))
                    });
                    let posting = wanted.ok_or(ScanError::Gone)?;
                    Ok(posting.job.jd_text.clone().unwrap_or_default())
                });
                boards.insert(board.clone(), listed);
                found
            }
        }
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
        let found = |ats, id: &str| {
            Some(Reference {
                ats,
                board: "acme".into(),
                id: id.into(),
            })
        };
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
