//! schema.org `JobPosting` from the ld+json of any page. Node has no generic
//! equivalent, so only these fixtures test it.

use serde_json::Value;

use crate::integrations::scanner::canonicalize_url_key;

use super::{html, id_text, is_web_url, iso_date, readable, words, Fields, Posting, ScanError};

fn one_or_many(value: &Value) -> &[Value] {
    value
        .as_array()
        .map_or(std::slice::from_ref(value), Vec::as_slice)
}

/// Postings at the top level, in an array or in `@graph`.
fn collect(value: Value, found: &mut Vec<Value>) {
    match value {
        Value::Array(items) => items.into_iter().for_each(|item| collect(item, found)),
        Value::Object(mut map) => {
            let is_posting = map.get("@type").is_some_and(|kind| {
                let kinds = one_or_many(kind);
                kinds.iter().any(|k| k.as_str() == Some("JobPosting"))
            });
            if is_posting {
                found.push(Value::Object(map));
            } else if let Some(graph) = map.remove("@graph") {
                collect(graph, found);
            }
        }
        _ => {}
    }
}

/// A broken block does not hide a good one beside it.
fn job_postings(body: &[u8]) -> Vec<Value> {
    let mut found = Vec::new();
    for block in html::ld_json_blocks(&String::from_utf8_lossy(body)) {
        if let Ok(value) = serde_json::from_str(block.trim()) {
            collect(value, &mut found);
        }
    }
    found
}

fn string(value: &Value) -> &str {
    value.as_str().unwrap_or_default().trim()
}

/// "City, Region, Country" from one `jobLocation`.
fn place(location: &Value) -> String {
    let address = &location["address"];
    if address.is_string() {
        return string(address).to_string();
    }
    let parts: Vec<&str> = ["addressLocality", "addressRegion", "addressCountry"]
        .iter()
        .map(|key| match &address[*key] {
            named @ Value::Object(_) => string(&named["name"]),
            plain => string(plain),
        })
        .filter(|part| !part.is_empty())
        .collect();
    parts.join(", ")
}

fn fields(posting: &Value, page_url: &str) -> Fields {
    let places: Vec<String> = one_or_many(&posting["jobLocation"])
        .iter()
        .map(place)
        .filter(|p| !p.is_empty())
        .collect();
    let mut location = places.join("; ");
    let remote = one_or_many(&posting["jobLocationType"])
        .iter()
        .any(|kind| string(kind).eq_ignore_ascii_case("TELECOMMUTE"));
    if remote && !words(&location).contains(" remote ") {
        let separator = if location.is_empty() { "" } else { "; " };
        location = format!("{location}{separator}Remote");
    }
    // The link comes from the page, so only a web address is believed.
    let url = Some(string(&posting["url"]))
        .filter(|url| is_web_url(url))
        .unwrap_or(page_url);
    let identifier = &posting["identifier"];
    Fields {
        url: url.to_string(),
        title: html::markup_to_text(string(&posting["title"])),
        location,
        workplace_type: remote.then_some("remote"),
        posted_at: iso_date(string(&posting["datePosted"])),
        description: html::markup_to_text(string(&posting["description"])),
        ats_id: id_text(Some(identifier)).or_else(|| id_text(identifier.get("value"))),
    }
}

pub(super) fn parse(body: &[u8], page_url: &str, company: &str) -> Result<Vec<Posting>, ScanError> {
    let found = job_postings(body);
    if found.is_empty() {
        return Err(ScanError::Format("no JobPosting data on this page".into()));
    }
    let mut postings: Vec<Posting> = Vec::new();
    for posting in &found {
        if let Some(posting) = fields(posting, page_url).into_posting(company) {
            let key = &posting.job.canonical_key;
            if !postings.iter().any(|p| &p.job.canonical_key == key) {
                postings.push(posting);
            }
        }
    }
    readable(found.len(), postings)
}

/// The description of the posting this page is about: the only one on it, or
/// the only one that links to it. A list of others is not guessed from.
pub(super) fn description(body: &[u8], page_url: &str) -> Result<String, ScanError> {
    let mut all: Vec<Fields> = job_postings(body)
        .iter()
        .map(|posting| fields(posting, page_url))
        .collect();
    if all.len() > 1 {
        let wanted = canonicalize_url_key(page_url);
        all.retain(|f| canonicalize_url_key(&f.url) == wanted);
    }
    match <[Fields; 1]>::try_from(all) {
        Ok([only]) => Ok(only.description),
        Err(_) => Err(ScanError::Unsupported),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const PAGE: &str = "https://acme.example.com/careers";

    fn page(blocks: &[String]) -> Vec<u8> {
        let scripts = blocks
            .iter()
            .map(|b| format!(r#"<script type="application/ld+json">{b}</script>"#));
        scripts.collect::<String>().into_bytes()
    }

    #[test]
    fn maps_every_shape() {
        let full = json!({
            "@type": "JobPosting", "title": "R&amp;D Engineer",
            "url": "https://acme.example.com/jobs/1", "datePosted": "2026-11-20",
            "description": "&lt;p&gt;Invent at Acme&lt;/p&gt;",
            "identifier": { "@type": "PropertyValue", "value": 7 },
            "jobLocationType": "TELECOMMUTE",
            "jobLocation": [
                { "address": { "addressLocality": "Arlen", "addressRegion": "TX",
                               "addressCountry": { "name": "US" } } },
                { "address": "Springfield" }
            ]
        });
        let graph = json!({ "@graph": [
            { "@type": "Organization" },
            { "@type": ["Thing", "JobPosting"], "title": "Chef", "url": "javascript:alert(1)" }
        ]});
        let array = json!([{ "@type": "JobPosting", "title": "Clerk", "url": "/relative" }]);
        let body = page(&["{broken".into(), full.to_string(), graph.to_string()]);
        let postings = parse(&body, PAGE, "Acme").unwrap();
        let job = &postings[0].job;
        assert_eq!(postings[0].ats_id.as_deref(), Some("7"));
        assert_eq!(job.title, "R&D Engineer");
        assert_eq!(job.url, "https://acme.example.com/jobs/1");
        assert_eq!(job.company, "Acme");
        assert_eq!(
            job.location.as_deref(),
            Some("Arlen, TX, US; Springfield; Remote")
        );
        assert_eq!(job.workplace_type.as_deref(), Some("remote"));
        assert_eq!(job.posted_at.as_deref(), Some("2026-11-20T00:00:00.000Z"));
        assert_eq!(job.jd_text.as_deref(), Some("Invent at Acme"));
        assert_eq!(
            (postings[1].job.title.as_str(), postings[1].job.url.as_str()),
            ("Chef", PAGE)
        );
        assert_eq!(
            parse(&page(&[array.to_string()]), PAGE, "Acme").unwrap()[0]
                .job
                .url,
            PAGE
        );
        let none = page(&[json!({ "@type": "Organization" }).to_string()]);
        assert!(matches!(
            parse(&none, PAGE, "Acme"),
            Err(ScanError::Format(_))
        ));
    }

    #[test]
    fn a_description_is_never_guessed() {
        let posting = |url: &str, text: &str| {
            json!({ "@type": "JobPosting", "title": "T", "url": url, "description": text })
                .to_string()
        };
        let other = posting("https://acme.example.com/jobs/2", "other");
        let this = posting(&format!("{PAGE}/?utm_source=x"), "this");
        let get = |blocks: &[String]| description(&page(blocks), PAGE);
        assert_eq!(get(std::slice::from_ref(&other)).unwrap(), "other");
        assert_eq!(get(&[other.clone(), this]).unwrap(), "this");
        assert!(get(&[other.clone(), posting("https://acme.example.com/3", "x")]).is_err());
        assert!(get(&[posting("", "a"), posting("", "b")]).is_err());
        assert!(get(&[]).is_err());
    }
}
