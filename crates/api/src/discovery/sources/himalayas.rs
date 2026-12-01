//! Himalayas' search API, without a key: one call per role and country, newest
//! first. All its jobs are remote, and its server picks those open to the
//! country. Its terms: Apply uses `applicationLink`, show the credit, and don't
//! pass rows on. Its job pages are never fetched.

use reqwest::Url;
use serde::Deserialize;

use super::{walk, Api, Page, RawHit, Read, Search, SourceId};
use crate::{discovery::policy::Fetcher, scanner::ScanError};

/// Pages of each query a night.
pub const PAGES: u32 = 3;
/// The most rows a page holds.
const PAGE_ROWS: usize = 20;

pub fn api() -> Api {
    // Calls without a key share one allowance with every other such caller.
    Api::at("https://himalayas.app", 2, 20)
}

#[derive(Deserialize)]
struct Reply {
    jobs: Vec<Row>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    guid: Option<String>,
    title: Option<String>,
    company_name: Option<String>,
    description: Option<String>,
    /// Where applicants must be. Empty means anywhere.
    location_restrictions: Option<Vec<String>>,
    seniority: Option<Vec<String>>,
    application_link: Option<String>,
}

fn parse(body: &[u8]) -> Result<Page, ScanError> {
    let reply: Reply = super::reply(body)?;
    let full = reply.jobs.len() >= PAGE_ROWS;
    let rows = reply.jobs.into_iter().map(|row| {
        let title = row.title.unwrap_or_default();
        let url = row.application_link.unwrap_or_default();
        let mut hit = RawHit::new(SourceId::Himalayas, &title, &url);
        hit.id = row.guid.unwrap_or(url);
        hit.company = row.company_name.unwrap_or_default();
        hit.location = row.location_restrictions.unwrap_or_default().join(", ");
        hit.remote = true;
        hit.seniority = row.seniority.unwrap_or_default();
        hit.description = row.description.unwrap_or_default();
        hit
    });
    super::page(rows, full)
}

pub async fn read(fetcher: &Fetcher, api: &Api, search: &Search) -> Read {
    // The API takes one country a call.
    let mut countries: Vec<Option<String>> = Vec::new();
    for place in &search.places {
        let code = Some(place.country.to_ascii_uppercase());
        if !countries.contains(&code) {
            countries.push(code);
        }
    }
    if countries.is_empty() {
        countries.push(None);
    }
    let queries: Vec<_> = (search.roles.iter())
        .flat_map(|role| countries.iter().map(move |country| (role, country)))
        .collect();
    let url = |query: usize, page: u32| {
        let (role, country) = queries[query];
        let path = format!("{}/jobs/api/search", api.base);
        let page = page.to_string();
        let mut params = vec![("q", role.as_str()), ("sort", "recent"), ("page", &page)];
        params.extend(country.as_deref().map(|code| ("country", code)));
        Url::parse_with_params(&path, params).map_or(path, String::from)
    };
    walk(fetcher, api.rule, queries.len(), PAGES, url, parse).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discovery::sources::tests::{local, mock, search, HIMALAYAS};

    #[test]
    fn reads_a_row_with_the_application_link_it_requires() {
        let hits = parse(HIMALAYAS.as_bytes()).unwrap().hits;
        let first = &hits[0];
        assert_eq!(first.apply_url, "https://example.com/himalayas/apply/1");
        assert_eq!(first.location, "Examplia, Testland");
        assert_eq!(first.seniority, ["Entry-level", "Mid-level"]);
        assert!(first.remote);
        assert_eq!(hits[1].location, "");
    }

    #[tokio::test]
    async fn asks_by_role_and_country() {
        let (base, asked) = mock(|_| (200, r#"{"jobs":[]}"#.into())).await;
        read(&Fetcher::loopback(), &local(&base, 20), &search()).await;
        assert_eq!(
            *asked.lock().unwrap(),
            [
                "/jobs/api/search?q=Platform+Engineer&sort=recent&page=1&country=XX",
                "/jobs/api/search?q=DevOps&sort=recent&page=1&country=XX",
            ]
        );
    }
}
