//! Arbeitnow's public job board API: no key, and no keyword search, so a few
//! pages are read and filtered here. Mostly European jobs. Credit with a link.

use serde::Deserialize;

use super::{walk, Api, Page, RawHit, Read, SourceId};
use crate::{discovery::policy::Fetcher, scanner::ScanError};

/// Pages a night.
pub const PAGES: u32 = 3;

pub fn api() -> Api {
    // It sends `x-ratelimit-limit: 50` and names no window.
    Api::at("https://www.arbeitnow.com", 5, PAGES)
}

#[derive(Deserialize)]
struct Reply {
    data: Vec<Row>,
    links: Option<Links>,
}

#[derive(Deserialize)]
struct Links {
    next: Option<String>,
}

#[derive(Deserialize)]
struct Row {
    slug: Option<String>,
    title: Option<String>,
    company_name: Option<String>,
    description: Option<String>,
    location: Option<String>,
    remote: Option<bool>,
    url: Option<String>,
}

fn parse(body: &[u8]) -> Result<Page, ScanError> {
    let reply: Reply = super::reply(body)?;
    // The link only says whether there is a next page. It isn't followed.
    let more = reply.links.is_some_and(|links| links.next.is_some());
    let rows = reply.data.into_iter().map(|row| {
        let title = row.title.unwrap_or_default();
        let url = row.url.unwrap_or_default();
        let mut hit = RawHit::new(SourceId::Arbeitnow, &title, &url);
        hit.id = row.slug.unwrap_or(url);
        hit.company = row.company_name.unwrap_or_default();
        hit.location = row.location.unwrap_or_default();
        hit.remote = row.remote.unwrap_or_default();
        hit.description = row.description.unwrap_or_default();
        hit
    });
    super::page(rows, more)
}

pub async fn read(fetcher: &Fetcher, api: &Api) -> Read {
    let url = |_, page| format!("{}/api/job-board-api?page={page}", api.base);
    walk(fetcher, api.rule, 1, PAGES, url, parse).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discovery::sources::tests::ARBEITNOW;

    #[test]
    fn reads_a_row_and_keeps_its_own_link() {
        let hits = parse(ARBEITNOW.as_bytes()).unwrap().hits;
        let first = &hits[0];
        assert_eq!(
            (
                first.id.as_str(),
                first.title.as_str(),
                first.company.as_str()
            ),
            (
                "devops-engineer-acme-1",
                "DevOps Engineer & Operator",
                "Acme"
            )
        );
        assert_eq!(first.apply_url, "https://jobs.lever.co/exampleco/1");
        assert_eq!(
            first.description,
            "Run the platform.\n\n• 2 years of experience"
        );
        assert!(!first.remote && !first.place_checked);
        assert!(hits[1].remote);
    }
}
