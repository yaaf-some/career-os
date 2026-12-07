//! The canonical posting-URL key, ported from `scanner/src/url-key.mjs`.
//!
//! `canonical_job_key` gives two URLs for one posting one key, so the dedupe
//! in `pipeline.rs` can collapse them. It mirrors `canonicalJobKey` in the Node
//! module, which the scanner and the tracker both read, and the tests check it
//! against that module's own output.
//!
//! The folds are narrow on purpose. Merging two postings into one key loses a
//! row silently; missing a fold leaves a duplicate the user can see and fix.
//! Every ATS fold below reads an id or a path shape the board itself serves.
//!
//! Where Node returns `''` ("no key") this returns `None`. A caller must treat
//! `None` as unknown, never as a value that matches another `None`.

use std::sync::LazyLock;

use regex::Regex;
use reqwest::Url;

const UUID: &str = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const GREENHOUSE_BOARD_HOSTS: [&str; 5] = [
    "boards.greenhouse.io",
    "boards.eu.greenhouse.io",
    "job-boards.greenhouse.io",
    "job-boards.eu.greenhouse.io",
    "boards-api.greenhouse.io",
];

static FRAGMENT_JOB: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)^#!?/jobs?/([^/?#]+)/?(?:\?([^#]*))?$"));
static MICROSOFT_CAREERS: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)^/careers(?:/job/([0-9]+))?/?$"));
static LINKEDIN_PATH: LazyLock<Regex> =
    LazyLock::new(|| re(r"^/(?:jobs/view/((?:.*-)?)|comm/jobs/view/)([0-9]+)/?$"));
static GREENHOUSE_PATH_ID: LazyLock<Regex> = LazyLock::new(|| re(r"/jobs/([0-9]+)/?$"));
static GREENHOUSE_EMBED: LazyLock<Regex> = LazyLock::new(|| re(r"^/embed/job_app/?$"));
static SMARTRECRUITERS_PAGE: LazyLock<Regex> = LazyLock::new(|| {
    re(&format!(
        r"(?i)^/([^/]+)/({uuid}|[0-9]+)(?:-[^/]*)?/?$",
        uuid = UUID
    ))
});
static SMARTRECRUITERS_API: LazyLock<Regex> = LazyLock::new(|| {
    re(&format!(
        r"(?i)^/v1/companies/([^/]+)/postings/({uuid}|[0-9]+)/?$",
        uuid = UUID
    ))
});
static ASHBY_APPLICATION: LazyLock<Regex> = LazyLock::new(|| {
    re(&format!(
        r"(?i)^(/[^/]+/{uuid})/application/*$",
        uuid = UUID
    ))
});
static LEVER_APPLY: LazyLock<Regex> =
    LazyLock::new(|| re(&format!(r"^(/[^/]+/{uuid})/apply$", uuid = UUID)));
static WORKABLE_JOB: LazyLock<Regex> =
    LazyLock::new(|| re(r"^/(?:[^/]+/)?j/([a-z0-9_-]+)(?:/apply)?$"));
static WORKDAY_HOST: LazyLock<Regex> =
    LazyLock::new(|| re(r"^[A-Za-z0-9_-]+\.wd[A-Za-z0-9_-]*\.myworkdayjobs\.com$"));
static WORKDAY_LOCALE: LazyLock<Regex> =
    LazyLock::new(|| re(r"^/[a-z]{2}-[a-z]{2}(/[^/]+/job/.*)$"));
static WORKDAY_SITE_HOST: LazyLock<Regex> =
    LazyLock::new(|| re(r"^wd[A-Za-z0-9_-]*\.myworkdaysite\.com$"));
static WORKDAY_SITE_LOCALE: LazyLock<Regex> =
    LazyLock::new(|| re(r"^/[a-z]{2}-[a-z]{2}(/recruiting/[^/]+/[^/]+/job/.*)$"));

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("static URL-key pattern compiles")
}

/// The dedupe key for a posting URL, or `None` when there is nothing to key on
/// (not an http(s) URL, or not a URL at all).
///
/// Mirrors `canonicalJobKey` in `scanner/src/url-key.mjs`. A known ATS shape
/// gets its own prefixed key (`greenhouse:…`, `linkedin.com:…`); anything else
/// falls through to the normalized URL with tracking params removed.
pub fn canonical_job_key(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(key) = linkedin_key(s) {
        return Some(key);
    }
    let mut url = http_url(s)?;
    fold_host(&mut url);
    canonicalize_known_posting_url(&mut url);

    if let Some(id) = indeed_job_id(&url) {
        return Some(format!("indeed.com:{id}"));
    }
    if let Some(id) = greenhouse_job_id(&url) {
        return Some(format!("greenhouse:{id}"));
    }
    if let Some(id) = smartrecruiters_job_id(&url) {
        return Some(format!("smartrecruiters:{id}"));
    }
    if url.host_str() == Some("jobs.ashbyhq.com") {
        keep_group_one(&mut url, &ASHBY_APPLICATION);
    }

    let pairs: Vec<(String, String)> = query_pairs(&url)
        .into_iter()
        .filter(|(k, _)| !is_language_or_same_job_tracking(k))
        .collect();
    set_query_pairs(&mut url, &pairs);

    let normalized = normalize_url(url.as_str())?;
    let mut out = Url::parse(&normalized).ok()?;
    if out.path().len() > 1 {
        let lower = out.path().to_lowercase();
        let trimmed = lower.trim_end_matches('/');
        let next = if trimmed.is_empty() {
            "/".to_string()
        } else {
            trimmed.to_string()
        };
        out.set_path(&next);
    }

    let host = out.host_str().unwrap_or_default().to_string();
    match host.as_str() {
        "jobs.lever.co" | "jobs.eu.lever.co" => keep_group_one(&mut out, &LEVER_APPLY),
        "apply.workable.com" => {
            if let Some(caps) = WORKABLE_JOB.captures(out.path()) {
                let next = format!("/j/{}", &caps[1]);
                out.set_path(&next);
            }
        }
        _ => {}
    }
    if WORKDAY_HOST.is_match(&host) {
        keep_group_one(&mut out, &WORKDAY_LOCALE);
    }
    if WORKDAY_SITE_HOST.is_match(&host) {
        keep_group_one(&mut out, &WORKDAY_SITE_LOCALE);
    }
    Some(out.to_string())
}

/// Reduce a URL to a comparison form: https, folded host, the known fragment
/// id promoted into the query, no fragment, tracking params dropped, the
/// query sorted, and one trailing slash removed. Mirrors `normalizeUrl`.
fn normalize_url(raw: &str) -> Option<String> {
    let mut url = http_url(raw.trim())?;
    url.set_scheme("https").ok()?;
    fold_host(&mut url);
    promote_known_fragment_identity(&mut url);
    canonicalize_known_posting_url(&mut url);
    url.set_fragment(None);

    let mut kept: Vec<(String, String)> = query_pairs(&url)
        .into_iter()
        .filter(|(k, _)| !is_tracking_param(k))
        .collect();
    // Sort by UTF-16 code units, as Node's string comparison does.
    kept.sort_by(|a, b| {
        a.0.encode_utf16()
            .cmp(b.0.encode_utf16())
            .then_with(|| a.1.encode_utf16().cmp(b.1.encode_utf16()))
    });
    set_query_pairs(&mut url, &kept);

    let path = url.path().to_string();
    if path.len() > 1 {
        if let Some(trimmed) = path.strip_suffix('/') {
            url.set_path(trimmed);
        }
    }
    Some(url.to_string())
}

/// Query params that name a click or campaign, never the posting. Literal and
/// narrow on purpose: generic names such as `ref` and `source` are functional
/// on some boards, so they stay in `normalize_url`.
fn is_tracking_param(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    key.starts_with("utm_")
        || matches!(
            key.as_str(),
            "gh_src"
                | "fbclid"
                | "gclid"
                | "mc_cid"
                | "mc_eid"
                | "igshid"
                | "_hsenc"
                | "_hsmi"
                | "trk"
                | "trackingid"
        )
}

/// Params that name the language a posting page renders in. Dropped from the
/// key so the language versions of one posting share it.
const LANGUAGE_PARAMS: [&str; 3] = ["language", "lang", "locale"];

/// Tracking params dropped only from `canonical_job_key`: referral markers on
/// Lever and similar. `normalize_url` keeps them.
fn is_same_job_tracking(key: &str) -> bool {
    matches!(
        key.to_ascii_lowercase().as_str(),
        "ref" | "src" | "source" | "lever-origin" | "lever-source" | "rltr"
    )
}

fn is_language_or_same_job_tracking(key: &str) -> bool {
    LANGUAGE_PARAMS.contains(&key.to_lowercase().as_str()) || is_same_job_tracking(key)
}

/// Parse an absolute http(s) URL, or `None`.
fn http_url(s: &str) -> Option<Url> {
    let url = Url::parse(s).ok()?;
    matches!(url.scheme(), "http" | "https").then_some(url)
}

/// Fold a hostname: lowercase, with the DNS root dot dropped. Exactly one dot
/// is stripped, as in `foldHostname`. `example.com..` and a bare `.` are left
/// alone.
fn fold_hostname(host: &str) -> String {
    let lower = host.to_ascii_lowercase();
    if let Some(stripped) = lower.strip_suffix('.') {
        if !stripped.is_empty() && !stripped.ends_with('.') {
            return stripped.to_string();
        }
    }
    lower
}

fn fold_host(url: &mut Url) {
    let Some(host) = url.host_str() else {
        return;
    };
    let folded = fold_hostname(host);
    if folded != host {
        let _ = url.set_host(Some(&folded));
    }
}

/// `host` is `domain` or a subdomain of it, on a label boundary.
/// `evilinkedin.com` is not `linkedin.com`.
fn is_host_or_subdomain(host: &str, domain: &str) -> bool {
    host == domain
        || host
            .strip_suffix(domain)
            .is_some_and(|rest| rest.ends_with('.'))
}

fn query_pairs(url: &Url) -> Vec<(String, String)> {
    url.query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect()
}

/// Replace the whole query. An empty list removes the `?`, as `u.search = ''`
/// does in Node.
fn set_query_pairs(url: &mut Url, pairs: &[(String, String)]) {
    if pairs.is_empty() {
        url.set_query(None);
    } else {
        url.query_pairs_mut().clear().extend_pairs(pairs);
    }
}

/// The first value of a query param, decoded. `None` when it is absent.
fn first_param(url: &Url, name: &str) -> Option<String> {
    url.query_pairs()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
}

/// Parse a query string with URLSearchParams semantics (`+` is a space).
fn form_pairs(query: &str) -> Vec<(String, String)> {
    let mut url = base_url();
    url.set_query(Some(query));
    query_pairs(&url)
}

fn base_url() -> Url {
    Url::parse("https://localhost/").expect("static base URL parses")
}

/// `decodeURIComponent`: `None` on a bad escape or invalid UTF-8, which Node
/// reports by throwing.
fn decode_uri_component(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// The `[\w-]+` shape Indeed uses for a job key.
fn is_word_id(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Replace the path with capture group 1 of `re`, when it matches.
fn keep_group_one(url: &mut Url, re: &Regex) {
    let next = re.captures(url.path()).map(|caps| caps[1].to_string());
    if let Some(path) = next {
        url.set_path(&path);
    }
}

/// Promote a known identity-bearing SPA fragment (`#/job/{id}`, `#!/jobs/{id}`)
/// into the query before the fragment is dropped. A language param inside the
/// fragment is copied onto the URL too, as in `promoteKnownFragmentIdentity`.
fn promote_known_fragment_identity(url: &mut Url) {
    let Some(fragment) = url.fragment() else {
        return;
    };
    let hash = format!("#{fragment}");
    let Some(caps) = FRAGMENT_JOB.captures(&hash) else {
        return;
    };
    let Some(job_id) = decode_uri_component(&caps[1]) else {
        return;
    };
    let mut pairs = query_pairs(url);
    if let Some(frag_query) = caps.get(2) {
        let frag = form_pairs(frag_query.as_str());
        for name in LANGUAGE_PARAMS {
            let Some(value) = frag.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()) else {
                continue;
            };
            if !value.is_empty() && !pairs.iter().any(|(k, _)| k == name) {
                pairs.push((name.to_string(), value));
            }
        }
    }
    if fold_hostname(url.host_str().unwrap_or("")) == "app.mokahr.com" {
        pairs.push(("mokahr_job_id".to_string(), job_id));
    } else {
        pairs.push(("_career_ops_fragment_job_id".to_string(), job_id));
    }
    set_query_pairs(url, &pairs);
}

/// One URL shape for Microsoft's careers site: `/careers/job/{pid}` and
/// `/careers?pid={pid}` are one posting, and both become the second.
fn canonicalize_known_posting_url(url: &mut Url) {
    let host = url.host_str().map(fold_hostname).unwrap_or_default();
    if host != "apply.careers.microsoft.com" {
        return;
    }
    let from_path = {
        let Some(caps) = MICROSOFT_CAREERS.captures(url.path()) else {
            return;
        };
        caps.get(1).map(|m| m.as_str().to_string())
    };
    let Some(pid) = from_path
        .or_else(|| first_param(url, "pid"))
        .filter(|p| all_digits(p))
    else {
        return;
    };
    url.set_path("/careers");
    set_query_pairs(
        url,
        &[
            ("pid".to_string(), pid),
            ("domain".to_string(), "microsoft.com".to_string()),
        ],
    );
}

/// LinkedIn's posting key, or `None` when the URL is not on LinkedIn or names
/// no posting. Mirrors `linkedInCanonicalKey`.
fn linkedin_key(s: &str) -> Option<String> {
    let url = http_url(s)?;
    let host = fold_hostname(url.host_str()?);
    if !is_host_or_subdomain(&host, "linkedin.com") {
        return None;
    }
    linkedin_path_job_id(&url).map(|id| format!("linkedin.com:{id}"))
}

/// The job id on a LinkedIn URL. Recognized shapes: `/jobs/view/{id}`,
/// `/jobs/view/{title-slug}-{id}` (the id at least seven digits, so a trailing
/// year is not one), `/comm/jobs/view/{id}` from LinkedIn's emails, and any
/// page carrying `?currentJobId=`.
fn linkedin_path_job_id(url: &Url) -> Option<String> {
    if let Some(caps) = LINKEDIN_PATH.captures(url.path()) {
        let slug = caps.get(1).map_or("", |m| m.as_str());
        let id = &caps[2];
        if slug.is_empty() || id.len() >= 7 {
            return Some(id.to_string());
        }
    }
    let current = first_param(url, "currentJobId")?;
    all_digits(&current).then_some(current)
}

/// Indeed's job key from `jk`, or `vjk` on a results page.
fn indeed_job_id(url: &Url) -> Option<String> {
    let host = fold_hostname(url.host_str()?);
    if !is_host_or_subdomain(&host, "indeed.com") {
        return None;
    }
    let key = first_param(url, "jk").or_else(|| first_param(url, "vjk"))?;
    is_word_id(&key).then_some(key)
}

/// Greenhouse's numeric posting id. Board hosts give it in the path or as
/// `token` on the embed form; any host may carry `?gh_jid=`. The two disagreeing
/// means no single id, so the caller keeps the full URL.
fn greenhouse_job_id(url: &Url) -> Option<String> {
    let host = fold_hostname(url.host_str().unwrap_or(""));
    let mut path_id: Option<String> = None;
    if GREENHOUSE_BOARD_HOSTS.contains(&host.as_str()) {
        if let Some(caps) = GREENHOUSE_PATH_ID.captures(url.path()) {
            path_id = Some(caps[1].to_string());
        } else if GREENHOUSE_EMBED.is_match(url.path()) {
            path_id = first_param(url, "token").filter(|t| all_digits(t));
        }
    }
    let query_id = first_param(url, "gh_jid").filter(|q| all_digits(q));
    match (path_id, query_id) {
        (Some(p), Some(q)) if p != q => None,
        (Some(p), _) => Some(p),
        (None, q) => q,
    }
}

/// SmartRecruiters' `{company}/{id}`, lowercased. The title slug after the id
/// is cosmetic and is not spelled one way, so it is not part of the key.
fn smartrecruiters_job_id(url: &Url) -> Option<String> {
    let caps = match url.host_str()? {
        "jobs.smartrecruiters.com" => SMARTRECRUITERS_PAGE.captures(url.path()),
        "api.smartrecruiters.com" => SMARTRECRUITERS_API.captures(url.path()),
        _ => None,
    }?;
    Some(format!(
        "{}/{}",
        caps[1].to_lowercase(),
        caps[2].to_lowercase()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Node module's own output for each input: `canonicalJobKey` and
    /// `normalizeUrl` from `scanner/src/url-key.mjs`, recorded with Node v26.
    /// `None` is Node's `''`. Regenerate from the Node module, not by hand.
    const NODE_PARITY: &[(&str, Option<&str>, Option<&str>)] = &[
        ("https://www.linkedin.com/jobs/view/3912345678/", Some("linkedin.com:3912345678"), Some("https://www.linkedin.com/jobs/view/3912345678")),
        ("https://www.linkedin.com/jobs/view/senior-platform-engineer-at-acme-3912345678?refId=abc&trk=public_jobs", Some("linkedin.com:3912345678"), Some("https://www.linkedin.com/jobs/view/senior-platform-engineer-at-acme-3912345678?refId=abc")),
        ("https://linkedin.com/comm/jobs/view/3912345678/?trk=eml-x", Some("linkedin.com:3912345678"), Some("https://linkedin.com/comm/jobs/view/3912345678")),
        ("https://uk.linkedin.com/jobs/view/title-2026", Some("https://uk.linkedin.com/jobs/view/title-2026"), Some("https://uk.linkedin.com/jobs/view/title-2026")),
        ("https://www.linkedin.com/jobs/search/?currentJobId=3912345678&keywords=x", Some("linkedin.com:3912345678"), Some("https://www.linkedin.com/jobs/search?currentJobId=3912345678&keywords=x")),
        ("https://www.linkedin.com/jobs/view/123456", Some("linkedin.com:123456"), Some("https://www.linkedin.com/jobs/view/123456")),
        ("https://www.linkedin.com./jobs/view/3912345678", Some("linkedin.com:3912345678"), Some("https://www.linkedin.com/jobs/view/3912345678")),
        ("https://linkedin.com.evil.example/jobs/view/3912345678", Some("https://linkedin.com.evil.example/jobs/view/3912345678"), Some("https://linkedin.com.evil.example/jobs/view/3912345678")),
        ("https://www.linkedin.com/company/acme", Some("https://www.linkedin.com/company/acme"), Some("https://www.linkedin.com/company/acme")),
        ("https://www.indeed.com/viewjob?jk=abc123&from=serp", Some("indeed.com:abc123"), Some("https://www.indeed.com/viewjob?from=serp&jk=abc123")),
        ("https://uk.indeed.com/viewjob?vjk=XYZ-9", Some("indeed.com:XYZ-9"), Some("https://uk.indeed.com/viewjob?vjk=XYZ-9")),
        ("https://www.indeed.com/jobs?q=x&vjk=abc", Some("indeed.com:abc"), Some("https://www.indeed.com/jobs?q=x&vjk=abc")),
        ("https://www.indeed.com/viewjob?jk=", Some("https://www.indeed.com/viewjob?jk="), Some("https://www.indeed.com/viewjob?jk=")),
        ("https://myindeed.com/viewjob?jk=abc", Some("https://myindeed.com/viewjob?jk=abc"), Some("https://myindeed.com/viewjob?jk=abc")),
        ("https://boards.greenhouse.io/acme/jobs/4001234/?utm_source=x&gh_src=y", Some("greenhouse:4001234"), Some("https://boards.greenhouse.io/acme/jobs/4001234")),
        ("https://job-boards.greenhouse.io/acme/jobs/4001234", Some("greenhouse:4001234"), Some("https://job-boards.greenhouse.io/acme/jobs/4001234")),
        ("https://boards-api.greenhouse.io/v1/boards/acme/jobs/4001234", Some("greenhouse:4001234"), Some("https://boards-api.greenhouse.io/v1/boards/acme/jobs/4001234")),
        ("https://boards.eu.greenhouse.io/embed/job_app?token=4001234", Some("greenhouse:4001234"), Some("https://boards.eu.greenhouse.io/embed/job_app?token=4001234")),
        ("https://careers.acme.com/open?gh_jid=4001234&utm_campaign=z", Some("greenhouse:4001234"), Some("https://careers.acme.com/open?gh_jid=4001234")),
        ("https://careers.acme.com/jobs/4001234?gh_jid=4001234", Some("greenhouse:4001234"), Some("https://careers.acme.com/jobs/4001234?gh_jid=4001234")),
        ("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001235", Some("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001235"), Some("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001235")),
        ("https://boards.greenhouse.io/embed/job_app?token=abc", Some("https://boards.greenhouse.io/embed/job_app?token=abc"), Some("https://boards.greenhouse.io/embed/job_app?token=abc")),
        ("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001234", Some("greenhouse:4001234"), Some("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001234")),
        ("https://jobs.smartrecruiters.com/Acme/743999999-senior-engineer", Some("smartrecruiters:acme/743999999"), Some("https://jobs.smartrecruiters.com/Acme/743999999-senior-engineer")),
        ("https://jobs.smartrecruiters.com/acme/743999999-analyst-m-f-d-/", Some("smartrecruiters:acme/743999999"), Some("https://jobs.smartrecruiters.com/acme/743999999-analyst-m-f-d-")),
        ("https://jobs.smartrecruiters.com/acme/743999999", Some("smartrecruiters:acme/743999999"), Some("https://jobs.smartrecruiters.com/acme/743999999")),
        ("https://api.smartrecruiters.com/v1/companies/Acme/postings/743999999", Some("smartrecruiters:acme/743999999"), Some("https://api.smartrecruiters.com/v1/companies/Acme/postings/743999999")),
        ("https://jobs.smartrecruiters.com/Acme/1B2C3D4E-1111-2222-3333-AABBCCDDEEFF-senior", Some("smartrecruiters:acme/1b2c3d4e-1111-2222-3333-aabbccddeeff"), Some("https://jobs.smartrecruiters.com/Acme/1B2C3D4E-1111-2222-3333-AABBCCDDEEFF-senior")),
        ("https://api.smartrecruiters.com/v1/companies/acme/postings/1b2c3d4e-1111-2222-3333-aabbccddeeff", Some("smartrecruiters:acme/1b2c3d4e-1111-2222-3333-aabbccddeeff"), Some("https://api.smartrecruiters.com/v1/companies/acme/postings/1b2c3d4e-1111-2222-3333-aabbccddeeff")),
        ("https://jobs.smartrecruiters.com/acme/743999999abc", Some("https://jobs.smartrecruiters.com/acme/743999999abc"), Some("https://jobs.smartrecruiters.com/acme/743999999abc")),
        ("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666/application", Some("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666"), Some("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666/application")),
        ("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666?utm_source=x", Some("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666"), Some("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666")),
        ("https://jobs.ashbyhq.com/Acme/Some-Role", Some("https://jobs.ashbyhq.com/acme/some-role"), Some("https://jobs.ashbyhq.com/Acme/Some-Role")),
        ("https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply", Some("https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666"), Some("https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply")),
        ("https://jobs.eu.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply?lever-origin=applied", Some("https://jobs.eu.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666"), Some("https://jobs.eu.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply?lever-origin=applied")),
        ("https://jobs.lever.co/Acme/Role-Name/?lever-source=x&ref=y", Some("https://jobs.lever.co/acme/role-name"), Some("https://jobs.lever.co/Acme/Role-Name?lever-source=x&ref=y")),
        ("https://apply.workable.com/acme/j/ABC123XYZ/apply/", Some("https://apply.workable.com/j/abc123xyz"), Some("https://apply.workable.com/acme/j/ABC123XYZ/apply")),
        ("https://apply.workable.com/j/ABC123XYZ", Some("https://apply.workable.com/j/abc123xyz"), Some("https://apply.workable.com/j/ABC123XYZ")),
        ("https://apply.workable.com/acme/", Some("https://apply.workable.com/acme"), Some("https://apply.workable.com/acme")),
        ("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Senior-Engineer_R-1234", Some("https://acme.wd5.myworkdayjobs.com/external/job/austin-tx/senior-engineer_r-1234"), Some("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Senior-Engineer_R-1234")),
        ("https://acme.wd5.myworkdayjobs.com/External/job/Austin-TX/Senior-Engineer_R-1234", Some("https://acme.wd5.myworkdayjobs.com/external/job/austin-tx/senior-engineer_r-1234"), Some("https://acme.wd5.myworkdayjobs.com/External/job/Austin-TX/Senior-Engineer_R-1234")),
        ("https://acme.wd1.myworkdayjobs.com/EN-US/External/job/X", Some("https://acme.wd1.myworkdayjobs.com/external/job/x"), Some("https://acme.wd1.myworkdayjobs.com/EN-US/External/job/X")),
        ("https://wd1.myworkdaysite.com/fr-FR/recruiting/acme/careers/job/Paris/Dev_R1", Some("https://wd1.myworkdaysite.com/recruiting/acme/careers/job/paris/dev_r1"), Some("https://wd1.myworkdaysite.com/fr-FR/recruiting/acme/careers/job/Paris/Dev_R1")),
        ("https://wd1.myworkdaysite.com/recruiting/acme/careers/job/Paris/Dev_R1", Some("https://wd1.myworkdaysite.com/recruiting/acme/careers/job/paris/dev_r1"), Some("https://wd1.myworkdaysite.com/recruiting/acme/careers/job/Paris/Dev_R1")),
        ("https://acme.wd5.myworkdayjobs.com/en-US/External", Some("https://acme.wd5.myworkdayjobs.com/en-us/external"), Some("https://acme.wd5.myworkdayjobs.com/en-US/External")),
        ("https://apply.careers.microsoft.com/careers/job/1234567?hl=en-US&utm_source=x", Some("https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=1234567"), Some("https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=1234567")),
        ("https://apply.careers.microsoft.com/careers?pid=1234567&hl=en", Some("https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=1234567"), Some("https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=1234567")),
        ("https://apply.careers.microsoft.com/careers?start=10&sort_by=x", Some("https://apply.careers.microsoft.com/careers?sort_by=x&start=10"), Some("https://apply.careers.microsoft.com/careers?sort_by=x&start=10")),
        ("http://Example.COM/Jobs/Role/?b=2&a=1&utm_medium=x#section", Some("https://example.com/jobs/role?a=1&b=2"), Some("https://example.com/Jobs/Role?a=1&b=2")),
        ("https://example.com/Jobs/Role.html?ref=x&source=y&id=5", Some("https://example.com/jobs/role.html?id=5"), Some("https://example.com/Jobs/Role.html?id=5&ref=x&source=y")),
        ("https://example.com/careers/?gclid=abc&fbclid=x&Gh_Src=y", Some("https://example.com/careers"), Some("https://example.com/careers")),
        ("https://example.com/a?lang=de&id=1", Some("https://example.com/a?id=1"), Some("https://example.com/a?id=1&lang=de")),
        ("https://example.com/a?Locale=en-GB&id=1", Some("https://example.com/a?id=1"), Some("https://example.com/a?Locale=en-GB&id=1")),
        ("https://example.com/a?b=1&a=2&a=1", Some("https://example.com/a?a=1&a=2&b=1"), Some("https://example.com/a?a=1&a=2&b=1")),
        ("https://example.com/a?q=hello+world&x=%C3%A9", Some("https://example.com/a?q=hello+world&x=%C3%A9"), Some("https://example.com/a?q=hello+world&x=%C3%A9")),
        ("https://example.com/a?id=1", Some("https://example.com/a?id=1"), Some("https://example.com/a?id=1")),
        ("https://example.com/a///", Some("https://example.com/a"), Some("https://example.com/a//")),
        ("https://example.com./jobs/1", Some("https://example.com/jobs/1"), Some("https://example.com/jobs/1")),
        ("https://example.com/#/job/abc123/", Some("https://example.com/?_career_ops_fragment_job_id=abc123"), Some("https://example.com/?_career_ops_fragment_job_id=abc123")),
        ("https://app.mokahr.com/apply/acme#/job/12345?lang=en", Some("https://app.mokahr.com/apply/acme?lang=en&mokahr_job_id=12345"), Some("https://app.mokahr.com/apply/acme?lang=en&mokahr_job_id=12345")),
        ("https://example.com/careers#!/jobs/9?language=fr", Some("https://example.com/careers?_career_ops_fragment_job_id=9&language=fr"), Some("https://example.com/careers?_career_ops_fragment_job_id=9&language=fr")),
        ("https://example.com/careers#section", Some("https://example.com/careers"), Some("https://example.com/careers")),
        ("ftp://example.com/x", None, None),
        ("mailto:a@example.invalid", None, None),
        ("N/A", None, None),
        ("", None, None),
        ("   ", None, None),
        ("local:jds/x", None, None),
        (" https://example.com/x ", Some("https://example.com/x"), Some("https://example.com/x")),
        ("http://example.com:80/x", Some("https://example.com/x"), Some("https://example.com/x")),
        ("HTTPS://EXAMPLE.COM/X", Some("https://example.com/x"), Some("https://example.com/X")),
        ("https://example.com/%7Euser/a%2Fb", Some("https://example.com/%7euser/a%2fb"), Some("https://example.com/%7Euser/a%2Fb")),
        ("https://example.com/jobs?title=Engineer&utm_source=linkedin&utm_campaign=x", Some("https://example.com/jobs?title=Engineer"), Some("https://example.com/jobs?title=Engineer")),
        ("https://example.com/a?", Some("https://example.com/a"), Some("https://example.com/a")),
        ("https://example.com/a?x=1&x=2&utm_term=z", Some("https://example.com/a?x=1&x=2"), Some("https://example.com/a?x=1&x=2")),
        ("https://example.com/a?flag", Some("https://example.com/a?flag="), Some("https://example.com/a?flag=")),
        ("https://example.com/a?b=%zz", Some("https://example.com/a?b=%25zz"), Some("https://example.com/a?b=%25zz")),
        ("https://apply.careers.microsoft.com/CAREERS/JOB/77", Some("https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=77"), Some("https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=77")),
    ];

    fn key(url: &str) -> Option<String> {
        canonical_job_key(url)
    }

    #[test]
    fn matches_url_key_mjs_on_every_recorded_case() {
        for (input, canonical, normalized) in NODE_PARITY {
            assert_eq!(
                canonical_job_key(input).as_deref(),
                *canonical,
                "canonical_job_key({input:?})"
            );
            assert_eq!(
                normalize_url(input).as_deref(),
                *normalized,
                "normalize_url({input:?})"
            );
        }
    }

    #[test]
    fn linkedin_slug_comm_and_search_spellings_share_one_id() {
        let view = key("https://www.linkedin.com/jobs/view/3912345678/");
        assert_eq!(view.as_deref(), Some("linkedin.com:3912345678"));
        assert_eq!(
            key("https://www.linkedin.com/jobs/view/senior-engineer-at-acme-3912345678?refId=x"),
            view
        );
        assert_eq!(
            key("https://linkedin.com/comm/jobs/view/3912345678/?trk=eml"),
            view
        );
        assert_eq!(
            key("https://www.linkedin.com/jobs/search/?currentJobId=3912345678&keywords=x"),
            view
        );
        // A trailing year is not a posting id; the URL is kept whole.
        assert!(key("https://uk.linkedin.com/jobs/view/title-2026")
            .is_some_and(|k| k.starts_with("https://")));
    }

    #[test]
    fn indeed_jk_and_vjk_are_one_requisition_on_any_region_host() {
        let view = key("https://www.indeed.com/viewjob?jk=abc123&from=serp");
        assert_eq!(view.as_deref(), Some("indeed.com:abc123"));
        assert_eq!(key("https://uk.indeed.com/viewjob?vjk=abc123"), view);
        assert_eq!(key("https://www.indeed.com/jobs?q=x&vjk=abc123"), view);
        assert_ne!(key("https://myindeed.com/viewjob?jk=abc123"), view);
    }

    #[test]
    fn greenhouse_board_embed_and_gh_jid_give_one_id() {
        let board = key("https://boards.greenhouse.io/acme/jobs/4001234/?utm_source=x&gh_src=y");
        assert_eq!(board.as_deref(), Some("greenhouse:4001234"));
        assert_eq!(
            key("https://job-boards.greenhouse.io/acme/jobs/4001234"),
            board
        );
        assert_eq!(
            key("https://boards.eu.greenhouse.io/embed/job_app?token=4001234"),
            board
        );
        assert_eq!(
            key("https://careers.acme.com/open?gh_jid=4001234&utm_campaign=z"),
            board
        );
        assert_eq!(
            key("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001234"),
            board
        );
    }

    #[test]
    fn greenhouse_path_and_gh_jid_that_disagree_keep_the_full_url() {
        let k = key("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001235");
        assert_eq!(
            k.as_deref(),
            Some("https://boards.greenhouse.io/acme/jobs/4001234?gh_jid=4001235")
        );
    }

    #[test]
    fn smartrecruiters_slug_variants_share_a_key_and_api_form_matches_page_form() {
        let page = key("https://jobs.smartrecruiters.com/Acme/743999999-senior-engineer");
        assert_eq!(page.as_deref(), Some("smartrecruiters:acme/743999999"));
        assert_eq!(
            key("https://jobs.smartrecruiters.com/acme/743999999-analyst-m-f-d-/"),
            page
        );
        assert_eq!(key("https://jobs.smartrecruiters.com/acme/743999999"), page);
        assert_eq!(
            key("https://api.smartrecruiters.com/v1/companies/Acme/postings/743999999"),
            page
        );
    }

    #[test]
    fn ashby_application_tab_folds_into_the_posting() {
        let base = key("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666");
        assert_eq!(
            key("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666/application"),
            base
        );
        assert_eq!(
            key("https://jobs.ashbyhq.com/acme/0a1b2c3d-1111-2222-3333-444455556666?utm_source=x"),
            base
        );
    }

    #[test]
    fn lever_apply_form_and_eu_host_fold_into_the_posting() {
        let base = key("https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666");
        assert_eq!(
            key("https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply"),
            base
        );
        assert_eq!(
            key("https://jobs.eu.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply?lever-origin=applied"),
            base.as_ref().map(|b| b.replace("jobs.lever.co", "jobs.eu.lever.co"))
        );
    }

    #[test]
    fn workable_account_prefix_and_apply_suffix_fold_away() {
        let base = key("https://apply.workable.com/j/ABC123XYZ");
        assert_eq!(
            base.as_deref(),
            Some("https://apply.workable.com/j/abc123xyz")
        );
        assert_eq!(
            key("https://apply.workable.com/acme/j/ABC123XYZ/apply/"),
            base
        );
    }

    #[test]
    fn workday_locale_prefix_folds_on_both_host_shapes() {
        let base =
            key("https://acme.wd5.myworkdayjobs.com/External/job/Austin-TX/Senior-Engineer_R-1234");
        assert_eq!(
            key("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Senior-Engineer_R-1234"),
            base
        );
        let site = key("https://wd1.myworkdaysite.com/recruiting/acme/careers/job/Paris/Dev_R1");
        assert_eq!(
            key("https://wd1.myworkdaysite.com/fr-FR/recruiting/acme/careers/job/Paris/Dev_R1"),
            site
        );
    }

    #[test]
    fn microsoft_path_and_query_spellings_share_one_key() {
        let base =
            key("https://apply.careers.microsoft.com/careers?pid=1234567&domain=microsoft.com");
        assert_eq!(
            key("https://apply.careers.microsoft.com/careers/job/1234567?hl=en-US&utm_source=x"),
            base
        );
    }

    #[test]
    fn tracking_params_are_dropped_and_functional_ones_kept() {
        let plain = key("https://example.com/jobs?title=Engineer");
        assert_eq!(
            plain.as_deref(),
            Some("https://example.com/jobs?title=Engineer")
        );
        assert_eq!(
            key("https://example.com/jobs?title=Engineer&utm_source=linkedin&fbclid=x&gclid=y&TRK=z"),
            plain
        );
        // `ref` and `source` are dropped from the key, but normalize keeps them.
        assert_eq!(
            key("https://example.com/Jobs/Role.html?ref=x&source=y&id=5").as_deref(),
            Some("https://example.com/jobs/role.html?id=5")
        );
        assert_eq!(
            normalize_url("https://example.com/Jobs/Role.html?ref=x&source=y&id=5").as_deref(),
            Some("https://example.com/Jobs/Role.html?id=5&ref=x&source=y")
        );
    }

    #[test]
    fn language_versions_of_a_posting_share_the_key_after_stripping_lang() {
        assert_eq!(
            key("https://example.com/a?lang=de&id=1").as_deref(),
            Some("https://example.com/a?id=1")
        );
        assert_eq!(
            key("https://example.com/a?Locale=en-GB&id=1").as_deref(),
            Some("https://example.com/a?id=1")
        );
    }

    #[test]
    fn host_scheme_and_trailing_slash_are_folded_and_path_is_lowercased() {
        let k = key("HTTP://Example.COM./Jobs/Role/");
        assert_eq!(k.as_deref(), Some("https://example.com/jobs/role"));
        assert_eq!(key("https://example.com/jobs/role"), k);
        // The normalized form keeps the path case; only the key lowercases it.
        assert_eq!(
            normalize_url("HTTPS://EXAMPLE.COM/X").as_deref(),
            Some("https://example.com/X")
        );
    }

    #[test]
    fn fragment_identity_is_promoted_and_other_fragments_are_dropped() {
        assert_eq!(
            key("https://example.com/#/job/abc123/").as_deref(),
            Some("https://example.com/?_career_ops_fragment_job_id=abc123")
        );
        assert_eq!(
            key("https://example.com/careers#section").as_deref(),
            Some("https://example.com/careers")
        );
    }

    #[test]
    fn no_key_is_none_and_never_a_shared_placeholder() {
        for raw in [
            "",
            "   ",
            "N/A",
            "TBD",
            "ftp://example.com/x",
            "mailto:a@example.invalid",
            "local:jds/x",
        ] {
            assert_eq!(key(raw), None, "{raw:?} must have no key");
        }
    }
}
