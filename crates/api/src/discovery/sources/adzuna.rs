//! Adzuna's search API, with the owner's key: one page per role and place.
//! Its terms: label each ad "Adzuna", send every query through Adzuna, so Apply
//! is its `redirect_url`, and delete its data if they end. Descriptions are only
//! the start of the text. The key is in the query string, so no URL is ever
//! logged, printed or kept in an error.

use reqwest::Url;
use serde::Deserialize;

use super::{walk, Api, Page, RawHit, Read, Search, SourceId};
use crate::{config::AdzunaKeys, discovery::policy::Fetcher, scanner::ScanError};

pub fn api() -> Api {
    // The account shows the real limits, and ours stays well under them.
    Api::at("https://api.adzuna.com", 5, 10)
}

#[derive(Deserialize)]
struct Reply {
    results: Vec<Row>,
}

#[derive(Deserialize)]
struct Row {
    id: Option<String>,
    title: Option<String>,
    company: Option<Named>,
    location: Option<Named>,
    description: Option<String>,
    redirect_url: Option<String>,
}

#[derive(Deserialize)]
struct Named {
    display_name: Option<String>,
}

fn name(named: Option<Named>) -> String {
    named.and_then(|n| n.display_name).unwrap_or_default()
}

fn parse(body: &[u8]) -> Result<Page, ScanError> {
    let reply: Reply = super::reply(body)?;
    let rows = reply.results.into_iter().map(|row| {
        let title = row.title.unwrap_or_default();
        let url = row.redirect_url.unwrap_or_default();
        let mut hit = RawHit::new(SourceId::Adzuna, &title, &url);
        hit.id = row.id.unwrap_or(url);
        hit.company = name(row.company);
        hit.location = name(row.location);
        hit.place_checked = true;
        hit.description = row.description.unwrap_or_default();
        hit
    });
    super::page(rows, false)
}

pub async fn read(fetcher: &Fetcher, api: &Api, search: &Search, keys: &AdzunaKeys) -> Read {
    let queries: Vec<_> = (search.roles.iter())
        .flat_map(|role| search.places.iter().map(move |place| (role, place)))
        .collect();
    let url = |query: usize, page: u32| {
        let (role, place) = queries[query];
        // The country is two checked letters (`settings::validate`).
        let path = format!("{}/v1/api/jobs/{}/search/{page}", api.base, place.country);
        let params = [
            ("app_id", keys.id.as_str()),
            ("app_key", keys.key.as_str()),
            ("what", role),
            ("where", &place.label),
            ("results_per_page", "20"),
            ("content-type", "application/json"),
        ];
        Url::parse_with_params(&path, params).map_or(path, String::from)
    };
    walk(fetcher, api.rule, queries.len(), 1, url, parse).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discovery::sources::tests::{keys, local, mock, search, ADZUNA, SECRET};

    #[test]
    fn reads_a_row_and_applies_through_adzuna() {
        let hits = parse(ADZUNA.as_bytes()).unwrap().hits;
        let first = &hits[0];
        assert_eq!(first.title, "Junior DevOps Engineer");
        assert_eq!(first.company, "Acme");
        assert_eq!(first.location, "Springfield, Example County");
        assert_eq!(first.apply_url, "https://example.com/adzuna/land/1?v=abc");
        assert!(first.place_checked && !first.remote);
        assert_eq!(hits[1].company, "");
    }

    #[tokio::test]
    async fn asks_by_role_and_place_and_never_shows_the_key() {
        let (base, asked) = mock(|_| (200, r#"{"results":[]}"#.into())).await;
        let (fetcher, api) = (Fetcher::loopback(), local(&base, 20));
        read(&fetcher, &api, &search(), &keys()).await;
        let first = asked.lock().unwrap()[0].clone();
        assert!(
            first.starts_with("/v1/api/jobs/xx/search/1?app_id=zed-secret-id&"),
            "{first}"
        );
        assert!(
            first.contains("&what=Platform+Engineer&where=Springfield%2C+XX&"),
            "{first}"
        );

        // No server, a redirect and the keys' own text leave no trace of them.
        let unreachable = local("http://127.0.0.1:1", 20);
        let moved = mock(|_| (302, String::new())).await.0;
        for api in [unreachable, local(&moved, 20)] {
            let got = read(&Fetcher::loopback(), &api, &search(), &keys()).await;
            let err = got.stopped.expect("it fails");
            assert!(!format!("{err} {err:?}").contains("zed-secret"), "{err:?}");
        }
        assert!(!format!("{:?}", keys()).contains(SECRET));
    }
}
