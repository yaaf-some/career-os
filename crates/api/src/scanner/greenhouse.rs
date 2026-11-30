//! Greenhouse's public job board API.

use std::collections::HashMap;

use serde::Deserialize;
use serde_json::Value;

use super::{html, http, id_text, json, postings, text, Fields, Posting, ScanError, Scanner};

#[derive(Deserialize)]
struct Board {
    jobs: Vec<Job>,
}

#[derive(Deserialize)]
struct Job {
    id: Option<Value>,
    title: Option<String>,
    absolute_url: Option<String>,
    location: Option<Named>,
    offices: Option<Vec<Named>>,
    first_published: Option<String>,
    content: Option<String>,
}

#[derive(Clone, Deserialize)]
struct Named {
    name: Option<String>,
}

/// `/offices`: offices, each with its departments' jobs.
#[derive(Deserialize)]
struct Offices {
    offices: Vec<Office>,
}

#[derive(Deserialize)]
struct Office {
    name: Option<String>,
    departments: Option<Vec<Department>>,
    children: Option<Vec<Office>>,
}

#[derive(Deserialize)]
struct Department {
    jobs: Option<Vec<OfficeJob>>,
}

#[derive(Deserialize)]
struct OfficeJob {
    id: Option<Value>,
}

/// Job id to the offices that list it.
type OfficeMap = HashMap<String, Vec<Named>>;

fn map_offices(offices: &[Office], map: &mut OfficeMap) {
    for office in offices {
        let jobs = office.departments.iter().flatten();
        for job in jobs.flat_map(|d| d.jobs.iter().flatten()) {
            if let Some(id) = id_text(job.id.as_ref()) {
                let name = office.name.clone();
                map.entry(id).or_default().push(Named { name });
            }
        }
        map_offices(office.children.as_deref().unwrap_or_default(), map);
    }
}

/// "Hybrid" or "Distributed; In-Office": a work model with no place in it.
fn is_work_model_only(location: &str) -> bool {
    let mut parts = location
        .split(';')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .peekable();
    parts.peek().is_some()
        && parts.all(|part| {
            matches!(
                part.to_ascii_lowercase().replace(['-', ' '], "").as_str(),
                "hybrid" | "inoffice" | "onsite" | "distributed" | "remote" | "flexible"
            )
        })
}

fn location_name(job: &Job) -> &str {
    job.location.as_ref().map_or("", |l| text(&l.name))
}

/// Some boards put the work model in `location` and the city in `offices`.
fn location(job: &Job) -> String {
    let name = location_name(job);
    if !is_work_model_only(name) {
        return name.to_string();
    }
    let mut offices: Vec<&str> = job
        .offices
        .iter()
        .flatten()
        .map(|o| text(&o.name))
        .filter(|o| !o.is_empty())
        .collect();
    offices.sort_unstable();
    offices.dedup();
    offices.insert(0, name);
    offices.join(" · ")
}

fn description(job: &Job) -> String {
    html::markup_to_text(text(&job.content))
}

pub(super) fn parse(body: &[u8], company: &str) -> Result<Vec<Posting>, ScanError> {
    board_postings(json(body)?, company)
}

fn board_postings(board: Board, company: &str) -> Result<Vec<Posting>, ScanError> {
    let rows = board.jobs.into_iter().map(|job| Fields {
        location: location(&job),
        description: description(&job),
        ats_id: id_text(job.id.as_ref()),
        url: job.absolute_url.unwrap_or_default(),
        title: job.title.unwrap_or_default(),
        posted_at: job.first_published.unwrap_or_default(),
        ..Fields::default()
    });
    postings(company, rows)
}

impl Scanner {
    /// For a board too big to list with every description: the list without
    /// `content=true`, and that body's size. Descriptions stay empty until the
    /// posting-detail fetch. `url` is the oversized `.../jobs?content=true`.
    pub(super) async fn greenhouse_without_content(
        &self,
        url: &str,
        company: &str,
    ) -> (usize, Result<Vec<Posting>, ScanError>) {
        let list_url = url.trim_end_matches("?content=true");
        let body = match self.http.get(list_url, http::BOARD_MAX_BYTES).await {
            Ok(body) => body,
            Err(err) => return (0, Err(err)),
        };
        let mut board: Board = match json(&body) {
            Ok(board) => board,
            Err(err) => return (body.len(), Err(err)),
        };
        // The plain list has no `offices`. Ask for them only if a city is hidden.
        let mut jobs = board.jobs.iter();
        if jobs.any(|job| is_work_model_only(location_name(job))) {
            let url = format!(
                "{}/offices",
                list_url.strip_suffix("/jobs").unwrap_or(list_url)
            );
            let found = self.http.get(&url, http::OFFICES_MAX_BYTES).await;
            // Best effort: without them a location stays a bare work model.
            match found.and_then(|body| json::<Offices>(&body)) {
                Ok(found) => {
                    let mut map = OfficeMap::new();
                    map_offices(&found.offices, &mut map);
                    for job in &mut board.jobs {
                        let id = id_text(job.id.as_ref());
                        job.offices = id.and_then(|id| map.get(&id).cloned());
                    }
                }
                Err(err) => tracing::warn!(error = %err, "greenhouse offices not read"),
            }
        }
        (body.len(), board_postings(board, company))
    }
}

/// The description in one posting's own response.
pub(super) fn detail(body: &[u8]) -> Result<String, ScanError> {
    Ok(description(&json(body)?))
}

#[cfg(test)]
mod tests {
    use axum::{extract::RawQuery, routing::get, Json, Router};
    use serde_json::json;

    use super::*;
    use crate::scanner::tests::{serve, source};

    #[test]
    fn maps_the_stored_fields() {
        let body = json!({ "jobs": [
            {
                "id": 101, "title": "Backend Engineer",
                "absolute_url": "https://job-boards.greenhouse.io/acme/jobs/101",
                "location": { "name": "Hybrid" },
                "offices": [{ "name": "Springfield" }, { "name": "Arlen" }, { "name": "Arlen" }],
                "updated_at": "2026-11-29T00:00:00Z",
                "first_published": "2026-11-20T07:00:00-05:00",
                "content": "&lt;p&gt;Build Acme services&lt;/p&gt;"
            },
            {
                "title": "Designer", "absolute_url": "https://example.com/jobs?gh_jid=102",
                "location": { "name": "Remote - US" }, "offices": [{ "name": "Arlen" }]
            },
            { "title": "No link" }
        ]});
        let postings = parse(body.to_string().as_bytes(), "Acme").unwrap();
        let [first, second] = postings.as_slice() else {
            panic!("expected two postings");
        };
        assert_eq!(first.ats_id.as_deref(), Some("101"));
        let job = &first.job;
        assert_eq!(job.company, "Acme");
        assert_eq!(job.source_type, "ats_board");
        assert_eq!(
            job.location.as_deref(),
            Some("Hybrid · Arlen · Springfield")
        );
        assert_eq!(job.workplace_type.as_deref(), Some("hybrid"));
        assert_eq!(job.posted_at.as_deref(), Some("2026-11-20T12:00:00.000Z"));
        assert_eq!(job.jd_text.as_deref(), Some("Build Acme services"));
        assert_eq!(second.job.location.as_deref(), Some("Remote - US"));
        assert_eq!(second.job.workplace_type.as_deref(), Some("remote"));
        assert_eq!((&second.job.posted_at, &second.job.jd_text), (&None, &None));
    }

    #[tokio::test]
    async fn an_oversized_board_is_listed_without_descriptions() {
        let list = json!({ "jobs": [{
            "id": 101, "title": "Backend Engineer",
            "absolute_url": "https://job-boards.greenhouse.io/acme/jobs/101",
            "location": { "name": "Hybrid" },
            "first_published": "2026-11-20T12:00:00Z"
        }]})
        .to_string();
        let offices = json!({ "offices": [{
            "name": "", "children": [{
                "name": "Springfield", "departments": [{ "jobs": [{ "id": 101 }] }]
            }]
        }]});
        let list_bytes = list.len();
        let jobs = move |RawQuery(query): RawQuery| async move {
            match query {
                Some(_) => " ".repeat(http::BOARD_MAX_BYTES + 1),
                None => list,
            }
        };
        let app = Router::new().route("/gh/acme/jobs", get(jobs)).route(
            "/gh/acme/offices",
            get(move || async move { Json(offices) }),
        );
        let base = serve(app).await;
        let board = source("s", "auto", "https://job-boards.greenhouse.io/acme");
        let results = Scanner::local(&base).scan_boards(vec![board]).await;
        assert_eq!(results[0].bytes, list_bytes);
        let job = &results[0].postings.as_ref().unwrap()[0].job;
        assert_eq!(job.location.as_deref(), Some("Hybrid · Springfield"));
        assert_eq!(job.posted_at.as_deref(), Some("2026-11-20T12:00:00.000Z"));
        assert_eq!(job.jd_text, None);
    }

    #[test]
    fn a_changed_shape_is_not_an_empty_board() {
        assert!(parse(br#"{"jobs":[]}"#, "Acme").unwrap().is_empty());
        for body in [
            "{}",
            r#"{"jobs":null}"#,
            r#"{"error":"x"}"#,
            "<html>",
            r#"{"jobs":[{"name":"renamed fields"}]}"#,
        ] {
            let result = parse(body.as_bytes(), "Acme");
            assert!(matches!(result, Err(ScanError::Format(_))), "{body}");
        }
    }
}
