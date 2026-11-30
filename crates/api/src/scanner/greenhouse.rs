//! Greenhouse's public job board API.

use serde::Deserialize;
use serde_json::Value;

use super::{html, id_text, iso_date, json, readable, text, Fields, Posting, ScanError};

pub(super) fn url(api: &str, board: &str) -> String {
    format!("{api}/{board}/jobs?content=true")
}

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

#[derive(Deserialize)]
struct Named {
    name: Option<String>,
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

/// Some boards put the work model in `location` and the city in `offices`.
fn location(job: &Job) -> String {
    let name = job.location.as_ref().map_or("", |l| text(&l.name));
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
    let board: Board = json(body)?;
    let rows = board.jobs.len();
    let postings = board.jobs.into_iter().filter_map(|job| {
        Fields {
            location: location(&job),
            description: description(&job),
            posted_at: job.first_published.as_deref().and_then(iso_date),
            ats_id: id_text(job.id.as_ref()),
            url: job.absolute_url.unwrap_or_default(),
            title: job.title.unwrap_or_default(),
            workplace_type: None,
        }
        .into_posting(company)
    });
    readable(rows, postings.collect())
}

/// The description in one posting's own response.
pub(super) fn detail(body: &[u8]) -> Result<String, ScanError> {
    Ok(description(&json(body)?))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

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
