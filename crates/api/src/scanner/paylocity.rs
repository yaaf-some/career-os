//! Paylocity has no list API and no ld+json on a board page. The page carries
//! the whole board in one `window.pageData = {...}` script, without
//! descriptions.

use serde::Deserialize;
use serde_json::Value;

use super::{id_text, iso_date, readable, text, Fields, Posting, ScanError};

/// A board that does not exist redirects to `JobNotFound`.
pub(super) fn is_gone(err: &ScanError) -> bool {
    let ScanError::Status {
        status: 300..=399,
        location: Some(to),
        ..
    } = err
    else {
        return false;
    };
    let path = to.split('?').next().unwrap_or_default();
    path.trim_end_matches('/')
        .to_ascii_lowercase()
        .ends_with("/recruiting/jobs/jobnotfound")
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct PageData {
    jobs: Vec<Row>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Row {
    job_id: Option<Value>,
    job_title: Option<String>,
    is_internal: Option<bool>,
    should_display_location: Option<bool>,
    location_name: Option<String>,
    job_location: Option<Place>,
    is_remote: Option<bool>,
    indeed_remote_type: Option<Value>,
    published_date: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Place {
    city: Option<String>,
    state: Option<String>,
}

/// Reads exactly one JSON value after the assignment, so braces and `};` inside
/// titles do not matter.
fn page_data(html: &str) -> Result<PageData, ScanError> {
    const NAME: &str = "window.pageData";
    let assigned = html
        .match_indices(NAME)
        .find_map(|(at, _)| html[at + NAME.len()..].trim_start().strip_prefix('='));
    let missing = || ScanError::Format("window.pageData was not found".into());
    serde_json::Deserializer::from_str(assigned.ok_or_else(missing)?)
        .into_iter()
        .next()
        .ok_or_else(missing)?
        .map_err(|e| ScanError::Format(e.to_string()))
}

/// How the board page labels a remote posting, and what that means.
fn remote_label(row: &Row) -> Option<(&'static str, &'static str)> {
    if row.is_remote != Some(true) {
        return None;
    }
    match id_text(row.indeed_remote_type.as_ref())?.as_str() {
        "0" | "2" => Some(("Remote", "remote")),
        "1" => Some(("Hybrid", "hybrid")),
        _ => None,
    }
}

fn location(row: &Row) -> String {
    let mut parts = Vec::new();
    // The employer can hide the place on its own board.
    if row.should_display_location != Some(false) {
        parts.push(text(&row.location_name));
        if parts == [""] {
            let place = row.job_location.as_ref();
            parts = place.map_or(Vec::new(), |p| vec![text(&p.city), text(&p.state)]);
        }
    }
    parts.extend(remote_label(row).map(|(label, _)| label));
    parts.retain(|p| !p.is_empty());
    parts.join(", ")
}

fn posting_url(id: Option<&Value>) -> Option<(String, String)> {
    let id = id_text(id)?;
    let plain = id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let url = format!("https://recruiting.paylocity.com/Recruiting/Jobs/Details/{id}");
    plain.then_some((id, url))
}

pub(super) fn parse(body: &[u8], company: &str) -> Result<Vec<Posting>, ScanError> {
    let mut rows = page_data(&String::from_utf8_lossy(body))?.jobs;
    // Internal postings are for the employer's staff.
    rows.retain(|row| row.is_internal != Some(true));
    let count = rows.len();
    let postings = rows.into_iter().filter_map(|row| {
        let (id, url) = posting_url(row.job_id.as_ref())?;
        Fields {
            location: location(&row),
            workplace_type: remote_label(&row).map(|(_, kind)| kind),
            posted_at: row.published_date.as_deref().and_then(iso_date),
            url,
            title: row.job_title.unwrap_or_default(),
            description: String::new(),
            ats_id: Some(id),
        }
        .into_posting(company)
    });
    readable(count, postings.collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn board(jobs: Value) -> Vec<u8> {
        let data = json!({ "ModuleTitle": "Acme", "Jobs": jobs });
        format!("<script>if (!window.pageData) {{}}\n window.pageData = {data};</script>").into()
    }

    #[test]
    fn maps_the_stored_fields() {
        let body = board(json!([
            {
                "JobId": 501, "JobTitle": "Engineer }; </b>", "LocationName": "Acme HQ",
                "IsRemote": true, "IndeedRemoteType": 1,
                "PublishedDate": "2026-11-20T06:00:00-06:00", "Description": "snippet"
            },
            {
                "JobId": "502", "JobTitle": "Fitter", "LocationName": "",
                "JobLocation": { "City": "Arlen", "State": "TX" }, "IsRemote": false,
                "IndeedRemoteType": 2
            },
            {
                "JobId": 503, "JobTitle": "Agent", "LocationName": "Secret", "IsRemote": true,
                "IndeedRemoteType": 2, "ShouldDisplayLocation": false
            },
            { "JobId": 504, "JobTitle": "Staff only", "IsInternal": true },
            { "JobId": "../505", "JobTitle": "Bad id" }
        ]));
        let postings = parse(&body, "Acme").unwrap();
        let got: Vec<_> = postings
            .iter()
            .map(|p| {
                let j = &p.job;
                let place = j.location.as_deref().unwrap();
                (
                    j.title.as_str(),
                    place,
                    j.workplace_type.as_deref().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            got,
            [
                ("Engineer }; </b>", "Acme HQ, Hybrid", "hybrid"),
                ("Fitter", "Arlen, TX", "unknown"),
                ("Agent", "Remote", "remote"),
            ]
        );
        let first = &postings[0].job;
        assert_eq!(
            first.url,
            "https://recruiting.paylocity.com/Recruiting/Jobs/Details/501"
        );
        assert_eq!(first.posted_at.as_deref(), Some("2026-11-20T12:00:00.000Z"));
        assert_eq!(first.jd_text, None);
        assert_eq!(postings[0].ats_id.as_deref(), Some("501"));
    }

    #[test]
    fn tells_empty_gone_and_changed_apart() {
        assert!(parse(&board(json!([])), "Acme").unwrap().is_empty());
        let internal = board(json!([{ "JobId": 1, "JobTitle": "T", "IsInternal": true }]));
        assert!(parse(&internal, "Acme").unwrap().is_empty());
        for body in [
            "<html></html>",
            "window.pageData = {\"Other\":1}",
            "window.pageData = ",
        ] {
            assert!(parse(body.as_bytes(), "Acme").is_err(), "{body}");
        }
        let redirect = |to: &str| ScanError::Status {
            status: 302,
            location: Some(to.into()),
            retry_after: None,
        };
        assert!(is_gone(&redirect("/Recruiting/Jobs/JobNotFound")));
        assert!(is_gone(&redirect(
            "https://recruiting.paylocity.com/recruiting/jobs/jobnotfound/?x=1"
        )));
        assert!(!is_gone(&redirect("/login")));
    }
}
