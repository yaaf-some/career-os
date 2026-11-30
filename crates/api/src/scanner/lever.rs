//! Lever's public postings API.

use chrono::DateTime;
use serde::Deserialize;

use super::{html, iso, json, readable, text, words, workplace_field, Fields, Posting, ScanError};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    id: Option<String>,
    text: Option<String>,
    hosted_url: Option<String>,
    categories: Option<Categories>,
    workplace_type: Option<String>,
    created_at: Option<i64>,
    description_plain: Option<String>,
    description: Option<String>,
    lists: Option<Vec<List>>,
    additional_plain: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Categories {
    location: Option<String>,
    all_locations: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct List {
    text: Option<String>,
    content: Option<String>,
}

fn location(job: &Job) -> String {
    let mut places: Vec<&str> = Vec::new();
    if let Some(categories) = &job.categories {
        let all = categories.all_locations.iter().flatten();
        for place in std::iter::once(text(&categories.location)).chain(all.map(|l| l.trim())) {
            if !place.is_empty() && !places.iter().any(|p| p.eq_ignore_ascii_case(place)) {
                places.push(place);
            }
        }
    }
    // A remote role in London would otherwise never say "Remote".
    if text(&job.workplace_type).eq_ignore_ascii_case("remote")
        && !places.iter().any(|p| words(p).contains(" remote "))
    {
        places.push("Remote");
    }
    places.join("; ")
}

/// The intro, the requirement lists and the closing text. `descriptionPlain`
/// alone is only the intro, and is sometimes empty beside the HTML.
fn description(job: &Job) -> String {
    let mut intro = text(&job.description_plain).to_string();
    if intro.is_empty() {
        intro = html::to_text(text(&job.description));
    }
    let lists = job.lists.iter().flatten().map(|list| {
        let body = html::to_text(text(&list.content));
        join_filled(&[text(&list.text), &body], "\n")
    });
    let mut sections = vec![intro];
    sections.extend(lists);
    sections.push(text(&job.additional_plain).to_string());
    let sections: Vec<&str> = sections.iter().map(String::as_str).collect();
    join_filled(&sections, "\n\n")
}

fn join_filled(parts: &[&str], separator: &str) -> String {
    let filled: Vec<&str> = parts.iter().copied().filter(|p| !p.is_empty()).collect();
    filled.join(separator)
}

pub(super) fn parse(body: &[u8], company: &str) -> Result<Vec<Posting>, ScanError> {
    let jobs: Vec<Job> = json(body)?;
    let rows = jobs.len();
    let postings = jobs.into_iter().filter_map(|job| {
        Fields {
            location: location(&job),
            workplace_type: workplace_field(text(&job.workplace_type)),
            posted_at: job
                .created_at
                .and_then(DateTime::from_timestamp_millis)
                .map(iso),
            description: description(&job),
            ats_id: job.id,
            url: job.hosted_url.unwrap_or_default(),
            title: job.text.unwrap_or_default(),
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
        let body = json!([
            {
                "id": "l-1", "text": "Data Engineer",
                "hostedUrl": "https://jobs.lever.co/acme/l-1",
                "categories": { "location": "London", "allLocations": ["london", "Montevideo"] },
                "workplaceType": "remote", "createdAt": 1_795_176_000_000_i64,
                "descriptionPlain": "Intro.",
                "lists": [{ "text": "Needs", "content": "<li>SQL</li><li>Rust</li>" }],
                "additionalPlain": "Closing."
            },
            {
                "text": "Support", "hostedUrl": "https://jobs.lever.co/acme/l-2",
                "categories": { "location": "Remote — Europe" }, "workplaceType": "remote",
                "descriptionPlain": " ", "description": "<p>From HTML</p>"
            }
        ]);
        let postings = parse(body.to_string().as_bytes(), "Acme").unwrap();
        let job = &postings[0].job;
        assert_eq!(postings[0].ats_id.as_deref(), Some("l-1"));
        assert_eq!(job.title, "Data Engineer");
        assert_eq!(job.location.as_deref(), Some("London; Montevideo; Remote"));
        assert_eq!(job.workplace_type.as_deref(), Some("remote"));
        assert_eq!(job.posted_at.as_deref(), Some("2026-11-20T12:00:00.000Z"));
        assert_eq!(
            job.jd_text.as_deref(),
            Some("Intro.\n\nNeeds\n• SQL\n\n• Rust\n\nClosing.")
        );
        let second = &postings[1].job;
        assert_eq!(second.location.as_deref(), Some("Remote — Europe"));
        assert_eq!(second.jd_text.as_deref(), Some("From HTML"));
        assert!(parse(b"[]", "Acme").unwrap().is_empty());
        assert!(parse(br#"{"ok":false}"#, "Acme").is_err());
    }
}
