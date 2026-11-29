//! Links to a source's public job board. A link is never the stored address:
//! it is rebuilt on a known ATS host from a slug that passed validation.

use reqwest::Url;

const GREENHOUSE_HOSTS: &[&str] = &[
    "job-boards.greenhouse.io",
    "job-boards.eu.greenhouse.io",
    "boards.greenhouse.io",
    "boards.eu.greenhouse.io",
];
const LEVER_HOSTS: &[&str] = &["jobs.lever.co", "jobs.eu.lever.co"];
const ASHBY_HOST: &str = "jobs.ashbyhq.com";
const SMARTRECRUITERS_HOSTS: &[&str] = &["careers.smartrecruiters.com", "jobs.smartrecruiters.com"];
const WORKABLE_HOST: &str = "apply.workable.com";
const RIPPLING_HOST: &str = "ats.rippling.com";
const PAYLOCITY_HOST: &str = "recruiting.paylocity.com";

/// A board name as the ATS hosts use it: one plain path segment.
pub fn is_slug(value: &str) -> bool {
    (1..=100).contains(&value.len())
        && value.starts_with(|c: char| c.is_ascii_alphanumeric())
        && !value.contains("..")
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn is_dns_label(value: &str) -> bool {
    is_slug(value) && !value.contains(['.', '_']) && value.len() <= 63
}

/// An https or http URL without credentials or an unusual port.
fn parse_plain(raw: &str) -> Option<Url> {
    let url = Url::parse(raw.trim()).ok()?;
    let plain = matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none();
    plain.then_some(url)
}

fn segments(url: &Url) -> Vec<&str> {
    url.path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default()
}

fn first_slug(url: &Url) -> Option<&str> {
    segments(url).first().copied().filter(|s| is_slug(s))
}

fn from_careers_url(url: &Url) -> Option<String> {
    let host = url.host_str()?;
    if GREENHOUSE_HOSTS.contains(&host) {
        // `/embed/job_board?for=<slug>` names the board in the query.
        let slug = if segments(url).first() == Some(&"embed") {
            url.query_pairs()
                .find(|(k, _)| k == "for")
                .map(|(_, v)| v.into_owned())
                .filter(|s| is_slug(s))?
        } else {
            first_slug(url)?.to_string()
        };
        let host = if host.contains(".eu.") {
            "job-boards.eu.greenhouse.io"
        } else {
            "job-boards.greenhouse.io"
        };
        return Some(format!("https://{host}/{slug}"));
    }
    if LEVER_HOSTS.contains(&host) || host == ASHBY_HOST || host == WORKABLE_HOST {
        return Some(format!("https://{host}/{}", first_slug(url)?));
    }
    if SMARTRECRUITERS_HOSTS.contains(&host) {
        return Some(format!(
            "https://careers.smartrecruiters.com/{}",
            first_slug(url)?
        ));
    }
    if host == RIPPLING_HOST {
        return Some(format!("https://{host}/{}/jobs", first_slug(url)?));
    }
    if let Some(tenant) = host.strip_suffix(".bamboohr.com") {
        return (is_dns_label(tenant) && tenant != "www")
            .then(|| format!("https://{host}/careers"));
    }
    if let Some(prefix) = host.strip_suffix(".myworkdayjobs.com") {
        // `<tenant>.wdN.myworkdayjobs.com/[<locale>/]<site>`
        if !prefix.split('.').all(is_dns_label) {
            return None;
        }
        let is_locale = |s: &str| s.len() == 5 && s.as_bytes()[2] == b'-';
        let site = segments(url).into_iter().find(|s| !is_locale(s))?;
        return is_slug(site).then(|| format!("https://{host}/{site}"));
    }
    if host == PAYLOCITY_HOST {
        let parts = segments(url);
        let [a, b, c, guid, ..] = parts.as_slice() else {
            return None;
        };
        let ok = a.eq_ignore_ascii_case("recruiting")
            && b.eq_ignore_ascii_case("jobs")
            && c.eq_ignore_ascii_case("all")
            && guid.len() == 36
            && uuid::Uuid::parse_str(guid).is_ok();
        return ok.then(|| {
            format!(
                "https://{host}/Recruiting/Jobs/All/{}",
                guid.to_ascii_lowercase()
            )
        });
    }
    None
}

/// For a company careers page: the saved provider and board name.
fn from_board_id(provider: &str, slug: &str) -> Option<String> {
    if !is_slug(slug) {
        return None;
    }
    Some(match provider {
        "greenhouse" => format!("https://job-boards.greenhouse.io/{slug}"),
        "lever" => format!("https://jobs.lever.co/{slug}"),
        "ashby" => format!("https://{ASHBY_HOST}/{slug}"),
        "smartrecruiters" => format!("https://careers.smartrecruiters.com/{slug}"),
        "workable" => format!("https://{WORKABLE_HOST}/{slug}"),
        "rippling" => format!("https://{RIPPLING_HOST}/{slug}/jobs"),
        "bamboohr" if is_dns_label(slug) => format!("https://{slug}.bamboohr.com/careers"),
        _ => return None,
    })
}

pub fn board_url(provider: &str, careers_url: &str, board_id: Option<&str>) -> Option<String> {
    parse_plain(careers_url)
        .as_ref()
        .and_then(from_careers_url)
        .or_else(|| from_board_id(&provider.to_ascii_lowercase(), board_id?.trim()))
}

/// The board name in an address on Ashby's own host (what the scanner reads).
pub fn ashby_slug_from_url(careers_url: &str) -> Option<String> {
    let url = parse_plain(careers_url)?;
    if url.host_str() != Some(ASHBY_HOST) {
        return None;
    }
    first_slug(&url).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rebuilds_links_on_known_hosts() {
        let cases = [
            (
                "https://boards.greenhouse.io/exampleco/jobs/1?x=y#z",
                "https://job-boards.greenhouse.io/exampleco",
            ),
            (
                "http://job-boards.eu.greenhouse.io/exampleco",
                "https://job-boards.eu.greenhouse.io/exampleco",
            ),
            (
                "https://boards.greenhouse.io/embed/job_board?for=exampleco",
                "https://job-boards.greenhouse.io/exampleco",
            ),
            (
                "https://jobs.lever.co/exampleco/abc",
                "https://jobs.lever.co/exampleco",
            ),
            (
                "https://jobs.ashbyhq.com/Example.co",
                "https://jobs.ashbyhq.com/Example.co",
            ),
            (
                "https://jobs.smartrecruiters.com/ExampleCo",
                "https://careers.smartrecruiters.com/ExampleCo",
            ),
            (
                "https://exampleco.bamboohr.com/careers/12",
                "https://exampleco.bamboohr.com/careers",
            ),
            (
                "https://exampleco.wd5.myworkdayjobs.com/en-US/External/job/1",
                "https://exampleco.wd5.myworkdayjobs.com/External",
            ),
            (
                "https://recruiting.paylocity.com/recruiting/jobs/All/00000000-0000-4000-8000-000000000001/Example",
                "https://recruiting.paylocity.com/Recruiting/Jobs/All/00000000-0000-4000-8000-000000000001",
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(
                board_url("auto", input, None).as_deref(),
                Some(expected),
                "{input}"
            );
        }
    }

    #[test]
    fn refuses_other_hosts_schemes_and_bad_slugs() {
        for input in [
            "javascript:alert(1)",
            "file:///etc/hosts",
            "https://jobs.lever.co.example.com/exampleco",
            "https://example.com/jobs.lever.co/exampleco",
            "https://user:pw@jobs.lever.co/exampleco",
            "https://jobs.lever.co:8443/exampleco",
            "https://jobs.lever.co/%2e%2e%2fadmin",
            "https://jobs.lever.co/a%20b",
            "https://jobs.lever.co/",
            "https://a_b.bamboohr.com/careers",
            "https://example.com/careers",
        ] {
            assert_eq!(board_url("lever", input, None), None, "{input}");
        }
        for bad in ["../x", "a/b", "a?b", "evil.example.com/x", "", "-a"] {
            assert_eq!(
                board_url("greenhouse", "https://example.com", Some(bad)),
                None,
                "{bad}"
            );
        }
        // A dotted board name must not become a different host.
        assert_eq!(
            board_url("bamboohr", "https://example.com", Some("evil.com")),
            None
        );
    }

    #[test]
    fn uses_the_board_name_for_a_company_careers_page() {
        assert_eq!(
            board_url("Ashby", "https://example.com/careers", Some("exampleco")).as_deref(),
            Some("https://jobs.ashbyhq.com/exampleco")
        );
        assert_eq!(
            board_url("auto", "https://example.com/careers", Some("exampleco")),
            None
        );
    }
}
