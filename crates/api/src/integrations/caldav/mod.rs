//! Self-hosted CalDAV (RustiCal) HTTP client (`VEVENT` and `VTODO`).

pub mod ics;
pub mod xml;

use std::time::Duration;

use reqwest::{
    header::{HeaderName, HeaderValue},
    Method, StatusCode,
};

use crate::{config::CaldavConfig, error::AppError};

use xml::{
    mkcalendar_body, multiget_body, parse_collection_meta, parse_etag_list,
    parse_multiget_responses, CaldavItemRef, CaldavObject, PROPFIND_CTAG_BODY, PROPFIND_ETAGS_BODY,
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MULTIGET_BATCH_SIZE: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CollectionKind {
    Events,
    Todos,
}

impl CollectionKind {
    fn component_name(self) -> &'static str {
        match self {
            Self::Events => "VEVENT",
            Self::Todos => "VTODO",
        }
    }

    fn display_name(self) -> &'static str {
        match self {
            Self::Events => "Career OS Interviews",
            Self::Todos => "Career OS Follow-ups",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PutOutcome {
    Saved { href: String, etag: Option<String> },
    PreconditionFailed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeleteOutcome {
    Deleted,
    PreconditionFailed,
}

#[derive(Clone)]
pub struct CaldavClient {
    http: reqwest::Client,
    base_url: Option<String>,
    username: Option<String>,
    password: Option<String>,
    events_collection: String,
    todos_collection: String,
}

impl std::fmt::Debug for CaldavClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CaldavClient")
            .field("base_url", &self.base_url)
            .field("username", &self.username)
            .field("password", &self.password.as_ref().map(|_| "[redacted]"))
            .field("events_collection", &self.events_collection)
            .field("todos_collection", &self.todos_collection)
            .finish()
    }
}

impl Default for CaldavClient {
    fn default() -> Self {
        Self::new_unconfigured()
    }
}

impl CaldavClient {
    pub fn new_unconfigured() -> Self {
        Self::from_config(&CaldavConfig::default())
    }

    pub fn from_config(cfg: &CaldavConfig) -> Self {
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            http,
            base_url: cfg.url.clone(),
            username: cfg.username.clone(),
            password: cfg.password.clone(),
            events_collection: cfg.events_collection.clone(),
            todos_collection: cfg.todos_collection.clone(),
        }
    }

    pub fn is_configured(&self) -> bool {
        self.base_url.is_some()
            && self.username.is_some()
            && self.password.is_some()
            && !self.events_collection.is_empty()
            && !self.todos_collection.is_empty()
            && self.events_collection != self.todos_collection
    }

    fn require_creds(&self) -> Result<(&str, &str, &str), AppError> {
        let (Some(base), Some(user), Some(pass)) = (
            self.base_url.as_deref(),
            self.username.as_deref(),
            self.password.as_deref(),
        ) else {
            return Err(AppError::ConflictCode(
                "CALDAV_NOT_CONFIGURED",
                "CalDAV is not configured; run scripts/rustical-init.sh, or set RADICALE_URL, RADICALE_USERNAME, and RADICALE_PASSWORD".into(),
            ));
        };
        Ok((base, user, pass))
    }

    fn collection_slug(&self, kind: CollectionKind) -> &str {
        match kind {
            CollectionKind::Events => &self.events_collection,
            CollectionKind::Todos => &self.todos_collection,
        }
    }

    /// A short stable name for the server this client talks to (address and
    /// user), used to notice when the server was swapped.
    pub fn server_fingerprint(&self) -> String {
        use sha2::{Digest, Sha256};
        let raw = format!(
            "{}|{}",
            self.base_url
                .as_deref()
                .unwrap_or_default()
                .trim_end_matches('/'),
            self.username.as_deref().unwrap_or_default()
        );
        Sha256::digest(raw.as_bytes())
            .iter()
            .take(8)
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    /// The path part of the base address, without a trailing slash: empty for
    /// `http://radicale:5232`, `/caldav/principal` for RustiCal.
    fn base_prefix(&self) -> String {
        self.base_url
            .as_deref()
            .and_then(|b| reqwest::Url::parse(b).ok())
            .map(|u| u.path().trim_end_matches('/').to_string())
            .unwrap_or_default()
    }

    pub fn collection_path(&self, kind: CollectionKind) -> Result<String, AppError> {
        let (_, user, _) = self.require_creds()?;
        Ok(format!(
            "{}/{}/{}/",
            self.base_prefix(),
            user,
            self.collection_slug(kind)
        ))
    }

    fn collection_url(&self, kind: CollectionKind) -> Result<String, AppError> {
        let (base, user, _) = self.require_creds()?;
        Ok(format!("{base}/{user}/{}/", self.collection_slug(kind)))
    }

    pub fn item_path(&self, kind: CollectionKind, uid: &str) -> Result<String, AppError> {
        let safe_uid = sanitize_uid_filename(uid)?;
        let col_path = self.collection_path(kind)?;
        Ok(format!("{col_path}{safe_uid}.ics"))
    }

    fn resolve_href_url(&self, href: &str) -> Result<String, AppError> {
        let (base, _, _) = self.require_creds()?;
        let base_parsed = reqwest::Url::parse(base)
            .map_err(|e| AppError::Upstream(format!("invalid Radicale base URL: {e}")))?;
        let joined = base_parsed
            .join(href)
            .map_err(|e| AppError::Upstream(format!("invalid CalDAV href {href}: {e}")))?;
        if joined.origin() != base_parsed.origin() {
            return Err(AppError::Upstream(format!(
                "refusing cross-origin CalDAV href: {href}"
            )));
        }
        Ok(joined.into())
    }

    async fn read_capped_text(&self, resp: reqwest::Response) -> Result<String, AppError> {
        if let Some(len) = resp.content_length() {
            if len as usize > MAX_RESPONSE_BYTES {
                return Err(AppError::Upstream(
                    "CalDAV response exceeded 16 MiB cap".into(),
                ));
            }
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| AppError::Upstream(format!("reading CalDAV response failed: {e}")))?;
        if bytes.len() > MAX_RESPONSE_BYTES {
            return Err(AppError::Upstream(
                "CalDAV response exceeded 16 MiB cap".into(),
            ));
        }
        String::from_utf8(bytes.to_vec())
            .map_err(|e| AppError::Upstream(format!("CalDAV response was not valid UTF-8: {e}")))
    }

    async fn send_dav(
        &self,
        method: Method,
        url: &str,
        body: Option<String>,
        headers: &[(&str, &str)],
    ) -> Result<reqwest::Response, AppError> {
        let (_, user, pass) = self.require_creds()?;
        let mut req = self.http.request(method, url).basic_auth(user, Some(pass));
        for (k, v) in headers {
            let name = HeaderName::from_bytes(k.as_bytes())
                .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
            let val =
                HeaderValue::from_str(v).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
            req = req.header(name, val);
        }
        if let Some(b) = body {
            req = req.body(b);
        }
        req.send()
            .await
            .map_err(|e| AppError::Upstream(format!("CalDAV request failed: {e}")))
    }

    pub async fn ensure_collection(&self, kind: CollectionKind) -> Result<(), AppError> {
        let url = self.collection_url(kind)?;
        let propfind = Method::from_bytes(b"PROPFIND").unwrap();
        let resp = self
            .send_dav(
                propfind,
                &url,
                Some(PROPFIND_CTAG_BODY.to_string()),
                &[
                    ("Depth", "0"),
                    ("Content-Type", "application/xml; charset=utf-8"),
                ],
            )
            .await?;

        if resp.status() == StatusCode::UNAUTHORIZED || resp.status() == StatusCode::FORBIDDEN {
            return Err(AppError::Upstream(format!(
                "Radicale rejected credentials ({})",
                resp.status()
            )));
        }
        if resp.status() == StatusCode::NOT_FOUND {
            let mkcalendar = Method::from_bytes(b"MKCALENDAR").unwrap();
            let mk_body = mkcalendar_body(kind.display_name(), kind.component_name());
            let create = self
                .send_dav(
                    mkcalendar,
                    &url,
                    Some(mk_body),
                    &[("Content-Type", "application/xml; charset=utf-8")],
                )
                .await?;
            if !(create.status().is_success() || create.status() == StatusCode::METHOD_NOT_ALLOWED)
            {
                let status = create.status();
                let text = self.read_capped_text(create).await.unwrap_or_default();
                return Err(AppError::Upstream(format!(
                    "MKCALENDAR {} returned {status}: {text}",
                    kind.component_name()
                )));
            }
            return Ok(());
        }
        if !resp.status().is_success() && resp.status() != StatusCode::MULTI_STATUS {
            let status = resp.status();
            let text = self.read_capped_text(resp).await.unwrap_or_default();
            return Err(AppError::Upstream(format!(
                "PROPFIND {} returned {status}: {text}",
                kind.component_name()
            )));
        }
        Ok(())
    }

    pub async fn ensure_collections(&self) -> Result<(), AppError> {
        self.ensure_collection(CollectionKind::Events).await?;
        self.ensure_collection(CollectionKind::Todos).await?;
        Ok(())
    }

    pub async fn get_ctag(&self, kind: CollectionKind) -> Result<Option<String>, AppError> {
        let url = self.collection_url(kind)?;
        let propfind = Method::from_bytes(b"PROPFIND").unwrap();
        let resp = self
            .send_dav(
                propfind,
                &url,
                Some(PROPFIND_CTAG_BODY.to_string()),
                &[
                    ("Depth", "0"),
                    ("Content-Type", "application/xml; charset=utf-8"),
                ],
            )
            .await?;
        if resp.status() != StatusCode::MULTI_STATUS && !resp.status().is_success() {
            let status = resp.status();
            let body = self.read_capped_text(resp).await.unwrap_or_default();
            return Err(AppError::Upstream(format!(
                "PROPFIND ctag returned {status}: {body}"
            )));
        }
        let xml_text = self.read_capped_text(resp).await?;
        let meta = parse_collection_meta(&xml_text)?;
        Ok(meta.ctag.or(meta.sync_token))
    }

    pub async fn list_etags(&self, kind: CollectionKind) -> Result<Vec<CaldavItemRef>, AppError> {
        let url = self.collection_url(kind)?;
        let propfind = Method::from_bytes(b"PROPFIND").unwrap();
        let resp = self
            .send_dav(
                propfind,
                &url,
                Some(PROPFIND_ETAGS_BODY.to_string()),
                &[
                    ("Depth", "1"),
                    ("Content-Type", "application/xml; charset=utf-8"),
                ],
            )
            .await?;
        if resp.status() != StatusCode::MULTI_STATUS && !resp.status().is_success() {
            let status = resp.status();
            let body = self.read_capped_text(resp).await.unwrap_or_default();
            return Err(AppError::Upstream(format!(
                "PROPFIND etags returned {status}: {body}"
            )));
        }
        let xml_text = self.read_capped_text(resp).await?;
        parse_etag_list(&xml_text)
    }

    pub async fn fetch_multiget(
        &self,
        kind: CollectionKind,
        hrefs: &[String],
    ) -> Result<Vec<CaldavObject>, AppError> {
        if hrefs.is_empty() {
            return Ok(Vec::new());
        }
        let url = self.collection_url(kind)?;
        let report = Method::from_bytes(b"REPORT").unwrap();
        let mut out = Vec::new();
        for chunk in hrefs.chunks(MULTIGET_BATCH_SIZE) {
            let resp = self
                .send_dav(
                    report.clone(),
                    &url,
                    Some(multiget_body(chunk)),
                    &[
                        ("Depth", "1"),
                        ("Content-Type", "application/xml; charset=utf-8"),
                    ],
                )
                .await?;
            if resp.status() != StatusCode::MULTI_STATUS && !resp.status().is_success() {
                let status = resp.status();
                let body = self.read_capped_text(resp).await.unwrap_or_default();
                return Err(AppError::Upstream(format!(
                    "REPORT calendar-multiget returned {status}: {body}"
                )));
            }
            let xml_text = self.read_capped_text(resp).await?;
            out.extend(parse_multiget_responses(&xml_text)?);
        }
        Ok(out)
    }

    pub async fn put_ics(
        &self,
        kind: CollectionKind,
        href: Option<&str>,
        uid: &str,
        ics_body: &str,
        if_match: Option<&str>,
    ) -> Result<PutOutcome, AppError> {
        let item_href = match href.filter(|h| !h.trim().is_empty()) {
            Some(existing) => existing.to_string(),
            None => self.item_path(kind, uid)?,
        };
        let url = self.resolve_href_url(&item_href)?;
        let mut headers = vec![("Content-Type", "text/calendar; charset=utf-8")];
        if let Some(etag) = if_match.filter(|e| !e.trim().is_empty()) {
            headers.push(("If-Match", etag));
        }

        let resp = self
            .send_dav(Method::PUT, &url, Some(ics_body.to_string()), &headers)
            .await?;

        if resp.status() == StatusCode::PRECONDITION_FAILED {
            return Ok(PutOutcome::PreconditionFailed);
        }
        if !resp.status().is_success() {
            let status = resp.status();
            let body = self.read_capped_text(resp).await.unwrap_or_default();
            return Err(AppError::Upstream(format!(
                "PUT {item_href} returned {status}: {body}"
            )));
        }

        let etag = resp
            .headers()
            .get(reqwest::header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        Ok(PutOutcome::Saved {
            href: item_href,
            etag,
        })
    }

    pub async fn delete_ics(
        &self,
        kind: CollectionKind,
        href: Option<&str>,
        uid: &str,
        if_match: Option<&str>,
    ) -> Result<DeleteOutcome, AppError> {
        let item_href = match href.filter(|h| !h.trim().is_empty()) {
            Some(existing) => existing.to_string(),
            None => self.item_path(kind, uid)?,
        };
        let url = self.resolve_href_url(&item_href)?;
        let mut headers = Vec::new();
        if let Some(etag) = if_match.filter(|e| !e.trim().is_empty()) {
            headers.push(("If-Match", etag));
        }
        let resp = self.send_dav(Method::DELETE, &url, None, &headers).await?;
        if resp.status() == StatusCode::PRECONDITION_FAILED {
            return Ok(DeleteOutcome::PreconditionFailed);
        }
        if resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::GONE
            || resp.status().is_success()
        {
            return Ok(DeleteOutcome::Deleted);
        }
        let status = resp.status();
        let body = self.read_capped_text(resp).await.unwrap_or_default();
        Err(AppError::Upstream(format!(
            "DELETE {item_href} returned {status}: {body}"
        )))
    }
}

fn sanitize_uid_filename(uid: &str) -> Result<String, AppError> {
    let trimmed = uid.trim();
    if trimmed.is_empty()
        || trimmed.len() > 200
        || trimmed == "."
        || trimmed == ".."
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '@'))
    {
        return Err(AppError::BadRequest(
            "CalDAV UID contains unsupported path characters".into(),
        ));
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };

    use axum::{
        body::Bytes,
        extract::{Request, State},
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
        Router,
    };
    use tokio::net::TcpListener;

    use super::*;

    #[derive(Default)]
    struct MockCaldavState {
        collections: HashMap<String, String>,
        items: HashMap<String, (String, String)>,
        ctag_seq: u64,
        methods_seen: Vec<String>,
    }

    async fn mock_handler(
        State(st): State<Arc<Mutex<MockCaldavState>>>,
        headers: HeaderMap,
        req: Request,
    ) -> Response {
        let method = req.method().as_str().to_string();
        let path = req.uri().path().to_string();
        let body_bytes: Bytes = axum::body::to_bytes(req.into_body(), 1024 * 1024)
            .await
            .unwrap_or_default();
        let body_str = String::from_utf8_lossy(&body_bytes).to_string();

        let mut s = st.lock().unwrap();
        s.methods_seen.push(format!("{method} {path}"));

        match method.as_str() {
            "PROPFIND" => {
                if !s.collections.contains_key(&path) {
                    return StatusCode::NOT_FOUND.into_response();
                }
                let depth = headers
                    .get("depth")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("0");
                if depth == "0" {
                    let comp = s.collections.get(&path).cloned().unwrap_or_default();
                    let ctag = format!("\"ctag-{}\"", s.ctag_seq);
                    let xml = format!(
                        r#"<?xml version="1.0"?>
<multistatus xmlns="DAV:" xmlns:CS="http://calendarserver.org/ns/" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <response>
    <href>{path}</href>
    <propstat>
      <prop>
        <CS:getctag>{ctag}</CS:getctag>
        <C:supported-calendar-component-set><C:comp name="{comp}"/></C:supported-calendar-component-set>
      </prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>
</multistatus>"#
                    );
                    (StatusCode::MULTI_STATUS, xml).into_response()
                } else {
                    let mut responses = String::new();
                    for (href, (etag, _)) in &s.items {
                        if href.starts_with(&path) {
                            responses.push_str(&format!(
                                "<response><href>{href}</href><propstat><prop><getetag>{etag}</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response>"
                            ));
                        }
                    }
                    let xml = format!(
                        r#"<?xml version="1.0"?><multistatus xmlns="DAV:">{responses}</multistatus>"#
                    );
                    (StatusCode::MULTI_STATUS, xml).into_response()
                }
            }
            "MKCALENDAR" => {
                let comp = if body_str.contains("VTODO") {
                    "VTODO"
                } else {
                    "VEVENT"
                };
                s.collections.insert(path, comp.to_string());
                s.ctag_seq += 1;
                StatusCode::CREATED.into_response()
            }
            "PUT" => {
                let if_match = headers.get("if-match").and_then(|v| v.to_str().ok());
                if let Some(expected) = if_match {
                    let current = s.items.get(&path).map(|(e, _)| e.as_str());
                    if current != Some(expected) {
                        return StatusCode::PRECONDITION_FAILED.into_response();
                    }
                }
                s.ctag_seq += 1;
                let etag = format!("\"etag-{}\"", s.ctag_seq);
                s.items.insert(path, (etag.clone(), body_str));
                ([(axum::http::header::ETAG, etag)], StatusCode::CREATED).into_response()
            }
            "REPORT" => {
                let mut responses = String::new();
                for (href, (etag, data)) in &s.items {
                    if body_str.contains(href) {
                        responses.push_str(&format!(
                            "<response><href>{href}</href><propstat><prop><getetag>{etag}</getetag><C:calendar-data>{data}</C:calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response>"
                        ));
                    }
                }
                let xml = format!(
                    r#"<?xml version="1.0"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">{responses}</multistatus>"#
                );
                (StatusCode::MULTI_STATUS, xml).into_response()
            }
            "DELETE" => {
                if let Some(expected) = headers.get("if-match").and_then(|v| v.to_str().ok()) {
                    let current = s.items.get(&path).map(|(e, _)| e.as_str());
                    if current != Some(expected) {
                        return StatusCode::PRECONDITION_FAILED.into_response();
                    }
                }
                s.ctag_seq += 1;
                if s.items.remove(&path).is_some() {
                    StatusCode::NO_CONTENT.into_response()
                } else {
                    StatusCode::NOT_FOUND.into_response()
                }
            }
            _ => StatusCode::METHOD_NOT_ALLOWED.into_response(),
        }
    }

    #[test]
    fn collection_paths_keep_the_base_address_prefix() {
        let cfg = |base: &str| CaldavConfig {
            url: Some(base.to_string()),
            username: Some("owner".into()),
            password: Some("secret".into()),
            ..CaldavConfig::default()
        };
        let plain = CaldavClient::from_config(&cfg("http://radicale:5232"));
        assert_eq!(
            plain.collection_path(CollectionKind::Events).unwrap(),
            "/owner/interviews/"
        );
        let rustical = CaldavClient::from_config(&cfg("http://rustical:4000/caldav/principal/"));
        assert_eq!(
            rustical.collection_path(CollectionKind::Todos).unwrap(),
            "/caldav/principal/owner/followups/"
        );
        assert_eq!(
            rustical.item_path(CollectionKind::Events, "abc").unwrap(),
            "/caldav/principal/owner/interviews/abc.ics"
        );
        // Another address or user is a different server.
        assert_ne!(plain.server_fingerprint(), rustical.server_fingerprint());
        assert_eq!(
            plain.server_fingerprint(),
            CaldavClient::from_config(&cfg("http://radicale:5232/")).server_fingerprint()
        );
    }

    #[tokio::test]
    async fn client_provisions_puts_lists_fetches_handles_412_and_deletes() {
        let mock_state = Arc::new(Mutex::new(MockCaldavState::default()));
        let app = Router::new()
            .fallback(mock_handler)
            .with_state(mock_state.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let cfg = CaldavConfig {
            url: Some(format!("http://{addr}")),
            username: Some("demo_user".into()),
            password: Some("super-secret".into()),
            ..CaldavConfig::default()
        };
        let client = CaldavClient::from_config(&cfg);
        assert!(client.is_configured());
        assert!(!format!("{client:?}").contains("super-secret"));

        client.ensure_collections().await.unwrap();
        {
            let s = mock_state.lock().unwrap();
            assert_eq!(
                s.collections
                    .get("/demo_user/interviews/")
                    .map(String::as_str),
                Some("VEVENT")
            );
            assert_eq!(
                s.collections
                    .get("/demo_user/followups/")
                    .map(String::as_str),
                Some("VTODO")
            );
        }

        let put_res = client
            .put_ics(
                CollectionKind::Events,
                None,
                "evt-1",
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n",
                None,
            )
            .await
            .unwrap();
        let PutOutcome::Saved { href, etag } = put_res else {
            panic!("expected PutOutcome::Saved");
        };
        assert_eq!(href, "/demo_user/interviews/evt-1.ics");
        assert!(etag.is_some());

        // Stale ETag yields PreconditionFailed (412).
        let conflict = client
            .put_ics(
                CollectionKind::Events,
                Some(&href),
                "evt-1",
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n",
                Some("\"stale-etag\""),
            )
            .await
            .unwrap();
        assert_eq!(conflict, PutOutcome::PreconditionFailed);

        let refs = client.list_etags(CollectionKind::Events).await.unwrap();
        assert_eq!(refs.len(), 1);
        let fetched = client
            .fetch_multiget(CollectionKind::Events, &[refs[0].href.clone()])
            .await
            .unwrap();
        assert_eq!(fetched.len(), 1);
        assert!(fetched[0].calendar_data.contains("BEGIN:VCALENDAR"));

        let del = client
            .delete_ics(
                CollectionKind::Events,
                Some(&href),
                "evt-1",
                etag.as_deref(),
            )
            .await
            .unwrap();
        assert_eq!(del, DeleteOutcome::Deleted);
        assert!(client
            .list_etags(CollectionKind::Events)
            .await
            .unwrap()
            .is_empty());
    }
}
