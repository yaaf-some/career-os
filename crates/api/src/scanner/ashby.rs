//! Ashby's public posting API: one response per board.

use serde::Deserialize;

use super::{html, json, postings, text, words, work_model, Fields, Posting, ScanError};

#[derive(Deserialize)]
struct Board {
    jobs: Vec<Job>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    id: Option<String>,
    title: Option<String>,
    job_url: Option<String>,
    location: Option<String>,
    address: Option<Address>,
    secondary_locations: Option<Vec<Place>>,
    workplace_type: Option<String>,
    is_remote: Option<bool>,
    published_at: Option<String>,
    description_plain: Option<String>,
    description_html: Option<String>,
}

#[derive(Deserialize)]
struct Place {
    location: Option<String>,
    address: Option<Address>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Address {
    postal_address: Option<Postal>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Postal {
    address_locality: Option<String>,
    address_country: Option<String>,
}

fn city_and_country(address: &Option<Address>) -> [&str; 2] {
    let postal = address.as_ref().and_then(|a| a.postal_address.as_ref());
    postal.map_or(["", ""], |p| {
        [text(&p.address_locality), text(&p.address_country)]
    })
}

/// Every place with its city and country, plus "Remote": the same string the
/// Node scanner saves, which the location filter reads.
fn location(job: &Job) -> String {
    let [city, country] = city_and_country(&job.address);
    let mut parts = vec![text(&job.location), city];
    parts.retain(|p| !p.is_empty());
    // "London, United Kingdom" already names its country.
    if !parts.iter().any(|p| words(p).contains(&words(country))) {
        parts.push(country);
    }
    for place in job.secondary_locations.iter().flatten() {
        parts.push(text(&place.location));
        parts.extend(city_and_country(&place.address));
    }
    let model = text(&job.workplace_type);
    let remote = match model {
        "" => job.is_remote == Some(true),
        model => model.eq_ignore_ascii_case("remote"),
    };
    if remote && !parts.iter().any(|p| p.to_lowercase().contains("remote")) {
        parts.push("Remote");
    }
    let mut unique: Vec<&str> = Vec::new();
    for part in parts {
        if !part.is_empty() && !unique.contains(&part) {
            unique.push(part);
        }
    }
    unique.join(" · ")
}

pub(super) fn parse(body: &[u8], company: &str) -> Result<Vec<Posting>, ScanError> {
    let board: Board = json(body)?;
    let rows = board.jobs.into_iter().map(|job| {
        let plain = text(&job.description_plain);
        let model = work_model(text(&job.workplace_type))
            .or((job.is_remote == Some(true)).then_some("remote"));
        Fields {
            location: location(&job),
            workplace_type: model.unwrap_or_default().to_string(),
            description: if plain.is_empty() {
                html::to_text(text(&job.description_html))
            } else {
                plain.to_string()
            },
            ats_id: job.id,
            url: job.job_url.unwrap_or_default(),
            title: job.title.unwrap_or_default(),
            posted_at: job.published_at.unwrap_or_default(),
        }
    });
    postings(company, rows)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn maps_the_stored_fields() {
        let at = |city: &str, country: &str| json!({ "postalAddress": { "addressLocality": city, "addressCountry": country } });
        let body = json!({ "jobs": [
            {
                "id": "a-1", "title": "Platform Engineer",
                "jobUrl": "https://jobs.ashbyhq.com/acme/a-1",
                "location": "England", "address": at("London", "United Kingdom"),
                "secondaryLocations": [{ "location": "Europe", "address": at("Berlin", "Germany") }],
                "workplaceType": "Remote", "isRemote": false,
                "publishedAt": "2026-11-20T12:00:00.000+00:00",
                "descriptionPlain": "Run Acme.", "descriptionHtml": "<p>ignored</p>"
            },
            {
                "title": "Analyst", "jobUrl": "https://jobs.ashbyhq.com/acme/a-2",
                "location": "Austin, United States", "address": at("Austin", "United States"),
                "workplaceType": "Hybrid", "isRemote": true,
                "descriptionHtml": "<p>From HTML</p>"
            },
            { "title": "Writer", "jobUrl": "https://jobs.ashbyhq.com/acme/a-3", "isRemote": true },
            // A value ingest does not accept leaves the answer to `isRemote`.
            {
                "title": "Hybrid Cloud Lead", "jobUrl": "https://jobs.ashbyhq.com/acme/a-4",
                "workplaceType": "Unspecified", "isRemote": true
            }
        ]});
        let postings = parse(body.to_string().as_bytes(), "Acme").unwrap();
        let got: Vec<_> = postings
            .iter()
            .map(|p| {
                let j = &p.job;
                (
                    j.location.as_deref().unwrap_or_default(),
                    j.workplace_type.as_deref().unwrap(),
                    j.jd_text.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            got,
            [
                (
                    "England · London · United Kingdom · Europe · Berlin · Germany · Remote",
                    "remote",
                    Some("Run Acme.")
                ),
                (
                    "Austin, United States · Austin",
                    "hybrid",
                    Some("From HTML")
                ),
                ("Remote", "remote", None),
                ("", "remote", None),
            ]
        );
        assert_eq!(postings[0].ats_id.as_deref(), Some("a-1"));
        assert_eq!(
            postings[0].job.posted_at.as_deref(),
            Some("2026-11-20T12:00:00.000Z")
        );
        assert!(parse(br#"{"jobs":[]}"#, "Acme").unwrap().is_empty());
        assert!(parse(br#"{"apiVersion":"2"}"#, "Acme").is_err());
    }
}
