use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedJob {
    pub canonical_key: String,
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub workplace_type: Option<String>,
    pub posted_at: Option<String>,
    pub source_type: String,
    pub jd_text: Option<String>,
    /// What the posting guard found, kept only for postings it flagged.
    #[serde(default)]
    pub guard_flags_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ScannerClient {
    http: reqwest::Client,
    greenhouse_base: String,
    ashby_base: String,
    lever_base: String,
}

impl Default for ScannerClient {
    fn default() -> Self {
        Self::new()
    }
}

impl ScannerClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("career-os-scanner/0.1")
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            greenhouse_base: "https://boards-api.greenhouse.io/v1/boards".to_string(),
            ashby_base: "https://api.ashbyhq.com/posting-api/job-board".to_string(),
            lever_base: "https://api.lever.co/v0/postings".to_string(),
        }
    }

    /// Shared HTTP client (also used for the scanner sidecar).
    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    pub fn with_bases(mut self, greenhouse: String, ashby: String, lever: String) -> Self {
        self.greenhouse_base = greenhouse.trim_end_matches('/').to_string();
        self.ashby_base = ashby.trim_end_matches('/').to_string();
        self.lever_base = lever.trim_end_matches('/').to_string();
        self
    }

    pub async fn scan_ats_board(
        &self,
        provider: &str,
        company: &str,
        board_id: &str,
    ) -> Result<Vec<ScannedJob>, AppError> {
        match provider.to_ascii_lowercase().as_str() {
            "greenhouse" => self.scan_greenhouse(company, board_id).await,
            "ashby" => self.scan_ashby(company, board_id).await,
            "lever" => self.scan_lever(company, board_id).await,
            other => Err(AppError::BadRequest(format!(
                "unsupported ATS provider: {other}"
            ))),
        }
    }

    pub async fn scan_greenhouse(
        &self,
        company: &str,
        board_id: &str,
    ) -> Result<Vec<ScannedJob>, AppError> {
        #[derive(Deserialize)]
        struct GhResp {
            #[serde(default)]
            jobs: Vec<GhJob>,
        }
        #[derive(Deserialize)]
        struct GhJob {
            title: String,
            absolute_url: String,
            location: Option<GhLoc>,
            updated_at: Option<String>,
            content: Option<String>,
        }
        #[derive(Deserialize)]
        struct GhLoc {
            name: Option<String>,
        }

        let url = format!("{}/{}/jobs?content=true", self.greenhouse_base, board_id);
        let resp = self
            .http
            .get(url.as_str())
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("greenhouse request failed: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Upstream(format!(
                "greenhouse returned {}",
                resp.status()
            )));
        }

        let data: GhResp = resp
            .json()
            .await
            .map_err(|e| AppError::Upstream(format!("invalid greenhouse JSON: {e}")))?;

        Ok(data
            .jobs
            .into_iter()
            .map(|j| {
                let location = j.location.and_then(|l| l.name);
                let workplace_type = infer_workplace_type(location.as_deref(), &j.title);
                ScannedJob {
                    canonical_key: canonicalize_url_key(&j.absolute_url),
                    url: j.absolute_url,
                    company: company.to_string(),
                    title: j.title,
                    location,
                    workplace_type,
                    posted_at: j.updated_at,
                    source_type: "ats_board".to_string(),
                    jd_text: j.content,
                    guard_flags_json: None,
                }
            })
            .collect())
    }

    pub async fn scan_ashby(
        &self,
        company: &str,
        board_id: &str,
    ) -> Result<Vec<ScannedJob>, AppError> {
        #[derive(Deserialize)]
        struct AshbyResp {
            #[serde(default)]
            jobs: Vec<AshbyJob>,
        }
        #[derive(Deserialize)]
        struct AshbyJob {
            title: String,
            #[serde(rename = "jobUrl")]
            job_url: String,
            location: Option<String>,
            #[serde(rename = "publishedAt")]
            published_at: Option<String>,
            #[serde(rename = "descriptionPlain")]
            description_plain: Option<String>,
            #[serde(rename = "isRemote")]
            is_remote: Option<bool>,
        }

        let url = format!("{}/{}", self.ashby_base, board_id);
        let resp = self
            .http
            .get(url.as_str())
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("ashby request failed: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Upstream(format!(
                "ashby returned {}",
                resp.status()
            )));
        }

        let data: AshbyResp = resp
            .json()
            .await
            .map_err(|e| AppError::Upstream(format!("invalid ashby JSON: {e}")))?;

        Ok(data
            .jobs
            .into_iter()
            .map(|j| {
                let workplace_type = if j.is_remote == Some(true) {
                    Some("remote".to_string())
                } else {
                    infer_workplace_type(j.location.as_deref(), &j.title)
                };
                ScannedJob {
                    canonical_key: canonicalize_url_key(&j.job_url),
                    url: j.job_url,
                    company: company.to_string(),
                    title: j.title,
                    location: j.location,
                    workplace_type,
                    posted_at: j.published_at,
                    source_type: "ats_board".to_string(),
                    jd_text: j.description_plain,
                    guard_flags_json: None,
                }
            })
            .collect())
    }

    pub async fn scan_lever(
        &self,
        company: &str,
        board_id: &str,
    ) -> Result<Vec<ScannedJob>, AppError> {
        #[derive(Deserialize)]
        struct LeverJob {
            text: String,
            #[serde(rename = "hostedUrl")]
            hosted_url: String,
            categories: Option<LeverCats>,
            #[serde(rename = "descriptionPlain")]
            description_plain: Option<String>,
            #[serde(rename = "workplaceType")]
            workplace_type: Option<String>,
        }
        #[derive(Deserialize)]
        struct LeverCats {
            location: Option<String>,
        }

        let url = format!("{}/{}?mode=json", self.lever_base, board_id);
        let resp = self
            .http
            .get(url.as_str())
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("lever request failed: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Upstream(format!(
                "lever returned {}",
                resp.status()
            )));
        }

        let data: Vec<LeverJob> = resp
            .json()
            .await
            .map_err(|e| AppError::Upstream(format!("invalid lever JSON: {e}")))?;

        Ok(data
            .into_iter()
            .map(|j| {
                let location = j.categories.and_then(|c| c.location);
                let workplace_type = j
                    .workplace_type
                    .as_deref()
                    .and_then(normalize_workplace)
                    .or_else(|| infer_workplace_type(location.as_deref(), &j.text));
                ScannedJob {
                    canonical_key: canonicalize_url_key(&j.hosted_url),
                    url: j.hosted_url,
                    company: company.to_string(),
                    title: j.text,
                    location,
                    workplace_type,
                    posted_at: None,
                    source_type: "ats_board".to_string(),
                    jd_text: j.description_plain,
                    guard_flags_json: None,
                }
            })
            .collect())
    }

    pub async fn fetch_reddit_rss(
        &self,
        feed_url: &str,
        label: &str,
    ) -> Result<Vec<ScannedJob>, AppError> {
        let resp = self
            .http
            .get(feed_url)
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("reddit rss request failed: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Upstream(format!(
                "reddit rss returned {}",
                resp.status()
            )));
        }

        let xml = resp
            .text()
            .await
            .map_err(|e| AppError::Upstream(format!("failed reading reddit rss body: {e}")))?;

        Ok(parse_reddit_feed_xml(&xml, label))
    }
}

/// Parse Reddit Atom (`<entry>`) or RSS (`<item>`) feeds without requiring a heavy XML crate.
pub fn parse_reddit_feed_xml(xml: &str, community_label: &str) -> Vec<ScannedJob> {
    let mut jobs = Vec::new();
    let chunks: Vec<&str> = if xml.contains("<entry>") {
        xml.split("<entry>").skip(1).collect()
    } else {
        xml.split("<item>").skip(1).collect()
    };

    for chunk in chunks {
        let title = extract_xml_tag(chunk, "title").unwrap_or_default();
        let link = extract_atom_link(chunk)
            .or_else(|| extract_xml_tag(chunk, "link"))
            .unwrap_or_default();
        if title.is_empty() || link.is_empty() {
            continue;
        }
        let body =
            extract_xml_tag(chunk, "content").or_else(|| extract_xml_tag(chunk, "description"));
        let posted_at =
            extract_xml_tag(chunk, "updated").or_else(|| extract_xml_tag(chunk, "pubDate"));

        jobs.push(ScannedJob {
            canonical_key: canonicalize_url_key(&link),
            url: link,
            company: community_label.to_string(),
            title: decode_basic_entities(&title),
            location: None,
            workplace_type: infer_workplace_type(None, &title),
            posted_at,
            source_type: "reddit".to_string(),
            jd_text: body.map(|b| decode_basic_entities(&b)),
            guard_flags_json: None,
        });
    }

    jobs
}

fn extract_xml_tag(haystack: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let start_idx = haystack.find(&open)?;
    let after_open = &haystack[start_idx + open.len()..];
    let close_gt = after_open.find('>')?;
    let content_start = &after_open[close_gt + 1..];
    let end_tag = format!("</{tag}>");
    let end_idx = content_start.find(&end_tag)?;
    let raw = content_start[..end_idx].trim();
    let cleaned = raw
        .strip_prefix("<![CDATA[")
        .and_then(|s| s.strip_suffix("]]>"))
        .unwrap_or(raw)
        .trim();
    Some(cleaned.to_string())
}

fn extract_atom_link(haystack: &str) -> Option<String> {
    let idx = haystack.find("<link ")?;
    let after = &haystack[idx..];
    let tag_end = after.find('>')?;
    let tag_slice = &after[..tag_end];
    let href_idx = tag_slice.find("href=\"")?;
    let rest = &tag_slice[href_idx + 6..];
    let end_quote = rest.find('"')?;
    Some(rest[..end_quote].to_string())
}

fn decode_basic_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

pub fn canonicalize_url_key(raw_url: &str) -> String {
    let trimmed = raw_url.trim();
    if let Ok(mut parsed) = reqwest::Url::parse(trimmed) {
        let filtered_pairs: Vec<(String, String)> = parsed
            .query_pairs()
            .filter(|(k, _)| {
                let kl = k.to_ascii_lowercase();
                !kl.starts_with("utm_") && kl != "gh_src" && kl != "source" && kl != "ref"
            })
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        if filtered_pairs.is_empty() {
            parsed.set_query(None);
        } else {
            parsed
                .query_pairs_mut()
                .clear()
                .extend_pairs(filtered_pairs);
        }
        parsed.set_fragment(None);
        let s = parsed.to_string();
        return s.trim_end_matches('/').to_ascii_lowercase();
    }
    trimmed.trim_end_matches('/').to_ascii_lowercase()
}

fn normalize_workplace(raw: &str) -> Option<String> {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("remote") {
        Some("remote".to_string())
    } else if lower.contains("hybrid") {
        Some("hybrid".to_string())
    } else if lower.contains("onsite") || lower.contains("on-site") {
        Some("onsite".to_string())
    } else {
        None
    }
}

fn infer_workplace_type(location: Option<&str>, title: &str) -> Option<String> {
    if let Some(loc) = location {
        if let Some(w) = normalize_workplace(loc) {
            return Some(w);
        }
    }
    normalize_workplace(title)
}

/// One source as the scanner sidecar's `/scan/ats` expects it. `provider` is
/// only set for ids the sidecar knows; otherwise it auto-detects from the URL.
#[derive(Debug, Clone, Serialize)]
pub struct SidecarSource {
    pub name: String,
    pub careers_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    pub enabled: bool,
    /// Echoed back on every item and error from this source.
    #[serde(rename = "ref", skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<String>,
    /// Only sent for a source that opted in to Ashby's embed page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ashby: Option<SidecarAshby>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SidecarAshby {
    pub embed: bool,
    /// Needed when `careers_url` is not on jobs.ashbyhq.com.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub board: Option<String>,
}

const SIDECAR_PROVIDERS: &[&str] = &[
    "greenhouse",
    "ashby",
    "lever",
    "workday",
    "smartrecruiters",
    "workable",
    "bamboohr",
    "rippling",
    "paylocity",
];

impl SidecarSource {
    pub fn new(company: &str, careers_url: &str, provider: &str) -> Self {
        let p = provider.to_ascii_lowercase();
        Self {
            name: company.to_string(),
            careers_url: careers_url.to_string(),
            provider: SIDECAR_PROVIDERS.contains(&p.as_str()).then_some(p),
            enabled: true,
            source_ref: None,
            ashby: None,
        }
    }

    pub fn with_ref(mut self, source_ref: &str) -> Self {
        self.source_ref = Some(source_ref.to_string());
        self
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarAccepted {
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub workplace_type: Option<String>,
    pub posted_at: Option<String>,
    pub source_type: Option<String>,
    pub jd_text: Option<String>,
    pub source_ref: Option<String>,
    pub guard: Option<SidecarGuard>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SidecarGuard {
    #[serde(default)]
    pub flags: serde_json::Value,
}

impl SidecarGuard {
    fn flagged_json(&self) -> Option<String> {
        (self.flags["flagged"] == true).then(|| self.flags.to_string())
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarRejected {
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub reason_code: String,
    pub reason_detail: Option<String>,
    pub source_type: Option<String>,
    pub source_ref: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SidecarError {
    pub target: String,
    pub error: String,
    #[serde(rename = "sourceRef")]
    pub source_ref: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SidecarScanResponse {
    #[serde(default)]
    pub accepted: Vec<SidecarAccepted>,
    #[serde(default)]
    pub rejected: Vec<SidecarRejected>,
    #[serde(default)]
    pub errors: Vec<SidecarError>,
}

/// `ats_board` / `discovery` are the only scanner source types the DB allows.
fn sidecar_source_type(raw: Option<&str>) -> String {
    match raw {
        Some("discovery") => "discovery".into(),
        _ => "ats_board".into(),
    }
}

impl SidecarAccepted {
    pub fn into_scanned(self) -> ScannedJob {
        ScannedJob {
            canonical_key: canonicalize_url_key(&self.url),
            source_type: sidecar_source_type(self.source_type.as_deref()),
            url: self.url,
            company: self.company,
            title: self.title,
            location: self.location,
            workplace_type: self.workplace_type,
            posted_at: self.posted_at,
            jd_text: self.jd_text,
            guard_flags_json: self.guard.and_then(|g| g.flagged_json()),
        }
    }
}

impl SidecarRejected {
    pub fn db_source_type(&self) -> String {
        sidecar_source_type(self.source_type.as_deref())
    }
}

/// Matches the sidecar's `MAX_FETCH_POSTINGS`.
pub const MAX_POSTINGS_PER_REQUEST: usize = 25;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PostingRequest {
    pub url: String,
    pub board_provider: Option<String>,
    pub board: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostingResult {
    pub status: String,
    pub jd_text: Option<String>,
}

impl PostingResult {
    pub fn description(&self) -> Option<&str> {
        self.jd_text
            .as_deref()
            .filter(|t| self.status == "ok" && !t.trim().is_empty())
    }
}

async fn post_sidecar<T: serde::de::DeserializeOwned>(
    http: &reqwest::Client,
    sidecar_url: &str,
    path: &str,
    body: serde_json::Value,
) -> Result<T, AppError> {
    let resp = http
        .post(format!("{}{path}", sidecar_url.trim_end_matches('/')))
        .timeout(std::time::Duration::from_secs(120))
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Upstream(format!("scanner sidecar request failed: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Upstream(format!(
            "scanner sidecar returned {}",
            resp.status()
        )));
    }
    resp.json()
        .await
        .map_err(|e| AppError::Upstream(format!("invalid scanner sidecar JSON: {e}")))
}

/// Fetches descriptions for saved postings; results are in request order.
pub async fn fetch_postings_via_sidecar(
    http: &reqwest::Client,
    sidecar_url: &str,
    items: &[PostingRequest],
) -> Result<Vec<PostingResult>, AppError> {
    #[derive(Deserialize)]
    struct Body {
        results: Vec<PostingResult>,
    }
    let body: Body = post_sidecar(
        http,
        sidecar_url,
        "/fetch/postings",
        serde_json::json!({ "items": items }),
    )
    .await?;
    Ok(body.results)
}

/// Runs user-pasted posting text through the sidecar's posting guard.
pub async fn sanitize_via_sidecar(
    http: &reqwest::Client,
    sidecar_url: &str,
    text: &str,
) -> Result<Option<String>, AppError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Body {
        jd_text: Option<String>,
    }
    let body: Body = post_sidecar(
        http,
        sidecar_url,
        "/sanitize",
        serde_json::json!({ "text": text }),
    )
    .await?;
    Ok(body.jd_text.filter(|t| !t.trim().is_empty()))
}

/// Scans sources through the scanner sidecar (provider registry, posting
/// guard and the target title/location/experience filters).
pub async fn scan_via_sidecar(
    http: &reqwest::Client,
    sidecar_url: &str,
    sources: &[SidecarSource],
    portals_config: serde_json::Value,
) -> Result<SidecarScanResponse, AppError> {
    let url = format!("{}/scan/ats", sidecar_url.trim_end_matches('/'));
    let resp = http
        .post(url.as_str())
        .timeout(std::time::Duration::from_secs(600))
        .json(&serde_json::json!({
            "sources": sources,
            "portalsConfig": portals_config,
        }))
        .send()
        .await
        .map_err(|e| AppError::Upstream(format!("scanner sidecar request failed: {e}")))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Upstream(format!(
            "scanner sidecar returned {status}: {body}"
        )));
    }
    resp.json()
        .await
        .map_err(|e| AppError::Upstream(format!("invalid scanner sidecar JSON: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::get, Json, Router};
    use tokio::net::TcpListener;

    #[test]
    fn canonicalizes_urls_by_stripping_utm_and_trailing_slash() {
        let a = canonicalize_url_key(
            "https://boards.greenhouse.io/acme/jobs/123/?utm_source=x&gh_src=y",
        );
        let b = canonicalize_url_key("https://boards.greenhouse.io/acme/jobs/123");
        assert_eq!(a, b);
    }

    #[test]
    fn parses_reddit_atom_feed() {
        let xml = r#"
        <feed>
          <entry>
            <title>[Hiring] Staff Rust Engineer (Remote)</title>
            <link href="https://www.reddit.com/r/rust/comments/xyz/hiring/?utm_source=rss" />
            <updated>2026-11-26T10:00:00+00:00</updated>
            <content type="html">Systems &amp; distributed backend role.</content>
          </entry>
        </feed>
        "#;
        let parsed = parse_reddit_feed_xml(xml, "r/rust");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].title, "[Hiring] Staff Rust Engineer (Remote)");
        assert_eq!(parsed[0].workplace_type.as_deref(), Some("remote"));
        assert_eq!(parsed[0].source_type, "reddit");
    }

    #[tokio::test]
    async fn scans_greenhouse_board_against_mock_server() {
        let app = Router::new().route(
            "/gh/acme/jobs",
            get(|| async {
                Json(serde_json::json!({
                    "jobs": [{
                        "title": "Senior Backend Engineer",
                        "absolute_url": "https://boards.greenhouse.io/acme/jobs/999",
                        "location": { "name": "Remote - US" },
                        "updated_at": "2026-11-25T12:00:00Z",
                        "content": "Build Rust services"
                    }]
                }))
            }),
        );

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let scanner = ScannerClient::new().with_bases(
            format!("http://{addr}/gh"),
            format!("http://{addr}/ashby"),
            format!("http://{addr}/lever"),
        );
        let jobs = scanner
            .scan_ats_board("greenhouse", "Acme", "acme")
            .await
            .unwrap();
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].workplace_type.as_deref(), Some("remote"));
    }
}

#[cfg(test)]
mod guard_tests {
    use super::*;

    #[test]
    fn guard_flags_are_kept_only_for_flagged_postings() {
        let accepted = |flagged: bool| -> ScannedJob {
            serde_json::from_value::<SidecarAccepted>(serde_json::json!({
                "url": "https://jobs.example.com/1",
                "company": "Example Co",
                "title": "Platform Engineer",
                "guard": { "flags": { "flagged": flagged, "instructionCount": 1 } }
            }))
            .unwrap()
            .into_scanned()
        };
        assert!(accepted(true)
            .guard_flags_json
            .is_some_and(|json| json.contains("instructionCount")));
        assert_eq!(accepted(false).guard_flags_json, None);
    }
}
