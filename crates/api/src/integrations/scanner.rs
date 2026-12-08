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
        Self { http }
    }

    /// Shared HTTP client for outbound board and feed fetches.
    pub fn http(&self) -> &reqwest::Client {
        &self.http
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

/// Matches the scanner's `MAX_FETCH_POSTINGS`.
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
