use serde::{Deserialize, Serialize};

use crate::error::AppError;

pub const DRIVE_API_BASE: &str = "https://www.googleapis.com/drive/v3";
pub const DRIVE_UPLOAD_BASE: &str = "https://www.googleapis.com/upload/drive/v3";

#[derive(Debug, Clone)]
pub struct DriveClient {
    http: reqwest::Client,
    api_base: String,
    upload_base: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriveFileRecord {
    pub id: String,
    pub name: String,
    #[serde(rename = "webViewLink")]
    pub web_view_link: Option<String>,
    #[serde(rename = "mimeType")]
    pub mime_type: Option<String>,
    #[serde(rename = "modifiedTime", default)]
    pub modified_time: Option<String>,
    /// JOB-16: the app's own tags (see [`AppTags`]).
    #[serde(rename = "appProperties", default)]
    pub app_properties: Option<std::collections::HashMap<String, String>>,
}

pub const CREATED_BY_KEY: &str = "created_by";
pub const CREATED_BY_VALUE: &str = "career-os";

impl DriveFileRecord {
    /// True for a file this app created and tagged (JOB-16). Such a file is
    /// output, never the owner's source material.
    pub fn is_app_created(&self) -> bool {
        self.app_properties
            .as_ref()
            .and_then(|p| p.get(CREATED_BY_KEY))
            .is_some_and(|v| v == CREATED_BY_VALUE)
    }
}

/// JOB-16: private `appProperties` stamped on every file the app creates, so
/// reads can tell the app's output from the owner's own files.
#[derive(Debug, Clone, Copy)]
pub struct AppTags<'a> {
    /// `resume`, `cover`, `profile` or `folder`.
    pub doc_type: &'a str,
    pub job_id: Option<&'a str>,
}

impl AppTags<'_> {
    fn to_json(self) -> serde_json::Value {
        let mut props = serde_json::Map::new();
        props.insert(CREATED_BY_KEY.into(), CREATED_BY_VALUE.into());
        props.insert("doc_type".into(), self.doc_type.into());
        if let Some(job_id) = self.job_id {
            props.insert("job_id".into(), job_id.into());
        }
        serde_json::Value::Object(props)
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveListResponse {
    #[serde(default)]
    files: Vec<DriveFileRecord>,
    #[serde(default)]
    next_page_token: Option<String>,
    #[serde(default)]
    incomplete_search: bool,
}

/// Guards against a server that keeps handing out page tokens.
const MAX_LIST_PAGES: usize = 100;

/// What Drive says about one file the app is linked to.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveFileMetadata {
    #[serde(default)]
    pub web_view_link: Option<String>,
    #[serde(default)]
    pub modified_time: Option<String>,
    #[serde(default)]
    pub trashed: bool,
}

impl Default for DriveClient {
    fn default() -> Self {
        Self::new()
    }
}

impl DriveClient {
    pub fn new() -> Self {
        Self {
            // A request that hangs would hold the profile docs write lock.
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .unwrap_or_default(),
            api_base: DRIVE_API_BASE.to_string(),
            upload_base: DRIVE_UPLOAD_BASE.to_string(),
        }
    }

    pub fn with_bases(mut self, api_base: String, upload_base: String) -> Self {
        self.api_base = api_base.trim_end_matches('/').to_string();
        self.upload_base = upload_base.trim_end_matches('/').to_string();
        self
    }

    /// The signed-in account's address, readable with the Drive scopes already granted.
    pub async fn account_email(&self, access_token: &str) -> Result<Option<String>, AppError> {
        #[derive(Deserialize)]
        struct About {
            user: Option<AboutUser>,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct AboutUser {
            email_address: Option<String>,
        }
        let resp = self
            .http
            .get(format!("{}/about", self.api_base))
            .bearer_auth(access_token)
            .query(&[("fields", "user(emailAddress)")])
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("drive about failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(AppError::Upstream(format!(
                "drive about returned {}",
                resp.status()
            )));
        }
        let about: About = resp
            .json()
            .await
            .map_err(|e| AppError::Upstream(format!("invalid drive about JSON: {e}")))?;
        Ok(about
            .user
            .and_then(|u| u.email_address)
            .filter(|e| !e.trim().is_empty()))
    }

    /// Every file in a folder, following all result pages. An error means the
    /// listing is not complete, so callers must not treat missing files as gone.
    pub async fn list_files_in_folder(
        &self,
        access_token: &str,
        folder_id: &str,
    ) -> Result<Vec<DriveFileRecord>, AppError> {
        let url = format!("{}/files", self.api_base);
        let q = format!("'{folder_id}' in parents and trashed = false");
        let mut files = Vec::new();
        let mut page_token: Option<String> = None;

        for _ in 0..MAX_LIST_PAGES {
            let mut query = vec![
                ("q", q.as_str()),
                (
                    "fields",
                    "nextPageToken,incompleteSearch,files(id,name,webViewLink,mimeType,modifiedTime,appProperties)",
                ),
                ("pageSize", "100"),
            ];
            if let Some(token) = page_token.as_deref() {
                query.push(("pageToken", token));
            }
            let resp = self
                .http
                .get(url.as_str())
                .bearer_auth(access_token)
                .query(&query)
                .send()
                .await
                .map_err(|e| AppError::Upstream(format!("drive list failed: {e}")))?;

            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Err(AppError::Upstream(format!(
                    "drive list returned {status}: {body}"
                )));
            }

            let parsed: DriveListResponse = resp
                .json()
                .await
                .map_err(|e| AppError::Upstream(format!("invalid drive list JSON: {e}")))?;
            if parsed.incomplete_search {
                return Err(AppError::Upstream(
                    "drive list was incomplete; try again".to_string(),
                ));
            }
            files.extend(parsed.files);
            page_token = parsed.next_page_token.filter(|t| !t.is_empty());
            if page_token.is_none() {
                return Ok(files);
            }
        }

        Err(AppError::Upstream(
            "drive list had too many pages".to_string(),
        ))
    }

    /// `None` when the file no longer exists or the app can no longer see it.
    pub async fn get_file_metadata(
        &self,
        access_token: &str,
        file_id: &str,
    ) -> Result<Option<DriveFileMetadata>, AppError> {
        let url = format!("{}/files/{file_id}", self.api_base);
        let resp = self
            .http
            .get(url.as_str())
            .bearer_auth(access_token)
            .query(&[("fields", "webViewLink,modifiedTime,trashed")])
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("drive lookup failed: {e}")))?;

        let status = resp.status();
        if status.as_u16() == 404 {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(AppError::Upstream(format!(
                "drive lookup returned {status}"
            )));
        }
        resp.json::<DriveFileMetadata>()
            .await
            .map(Some)
            .map_err(|e| AppError::Upstream(format!("invalid drive lookup JSON: {e}")))
    }

    /// A file's or folder's name, for showing it in confirm dialogs (EVO-2).
    /// `None` when it no longer exists or the app can't see it.
    pub async fn file_name(
        &self,
        access_token: &str,
        file_id: &str,
    ) -> Result<Option<String>, AppError> {
        #[derive(Deserialize)]
        struct Named {
            name: Option<String>,
        }
        let url = format!("{}/files/{file_id}", self.api_base);
        let resp = self
            .http
            .get(url.as_str())
            .bearer_auth(access_token)
            .query(&[("fields", "name")])
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("drive lookup failed: {e}")))?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(AppError::Upstream(format!(
                "drive lookup returned {status}"
            )));
        }
        resp.json::<Named>()
            .await
            .map(|n| n.name.filter(|n| !n.trim().is_empty()))
            .map_err(|e| AppError::Upstream(format!("invalid drive lookup JSON: {e}")))
    }

    /// Markdown export with no plain-text fallback, for callers that depend on
    /// headings surviving (profile docs use them to hold back TBD sections).
    pub async fn export_doc_markdown_only(
        &self,
        access_token: &str,
        file_id: &str,
    ) -> Result<String, AppError> {
        let url = format!("{}/files/{file_id}/export", self.api_base);
        let resp = self
            .http
            .get(url.as_str())
            .bearer_auth(access_token)
            .query(&[("mimeType", "text/markdown")])
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("drive export failed: {e}")))?;
        let status = resp.status();
        if !status.is_success() {
            return Err(AppError::Upstream(format!(
                "drive export returned {status}"
            )));
        }
        resp.text()
            .await
            .map_err(|e| AppError::Upstream(format!("drive export read failed: {e}")))
    }

    pub async fn upload_multipart_file(
        &self,
        access_token: &str,
        name: &str,
        mime_type: &str,
        folder_id: &str,
        tags: AppTags<'_>,
        bytes: &[u8],
    ) -> Result<DriveFileRecord, AppError> {
        self.upload_multipart_with_types(
            access_token,
            name,
            (mime_type, mime_type),
            folder_id,
            tags,
            bytes,
        )
        .await
    }

    /// Creates a folder at the top of My Drive. With the `drive.file` scope the
    /// app can then add Docs to it (JOB-15 onboarding).
    pub async fn create_folder(
        &self,
        access_token: &str,
        name: &str,
        tags: AppTags<'_>,
    ) -> Result<DriveFileRecord, AppError> {
        let url = format!("{}/files", self.api_base);
        let resp = self
            .http
            .post(url.as_str())
            .bearer_auth(access_token)
            .query(&[("fields", "id,name,webViewLink,mimeType")])
            .json(&serde_json::json!({
                "name": name,
                "mimeType": "application/vnd.google-apps.folder",
                "appProperties": tags.to_json()
            }))
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("drive folder create failed: {e}")))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let err_body: String = resp
                .text()
                .await
                .unwrap_or_default()
                .chars()
                .take(300)
                .collect();
            return Err(AppError::Upstream(format!(
                "drive folder create returned {status}: {err_body}"
            )));
        }
        resp.json::<DriveFileRecord>()
            .await
            .map_err(|e| AppError::Upstream(format!("invalid drive folder JSON: {e}")))
    }

    /// Creates a native editable Google Doc in Drive by uploading HTML converted to
    /// `application/vnd.google-apps.document` using the existing `drive.file` scope.
    /// JOB-16: always inside `folder_id` (never the top of My Drive), tagged.
    pub async fn create_google_doc_from_html(
        &self,
        access_token: &str,
        name: &str,
        folder_id: &str,
        tags: AppTags<'_>,
        html: &str,
    ) -> Result<DriveFileRecord, AppError> {
        self.upload_multipart_with_types(
            access_token,
            name,
            (
                "application/vnd.google-apps.document",
                "text/html; charset=UTF-8",
            ),
            folder_id,
            tags,
            html.as_bytes(),
        )
        .await
    }

    async fn upload_multipart_with_types(
        &self,
        access_token: &str,
        name: &str,
        (target_mime_type, content_mime_type): (&str, &str),
        folder_id: &str,
        tags: AppTags<'_>,
        bytes: &[u8],
    ) -> Result<DriveFileRecord, AppError> {
        let boundary = "career_os_drive_boundary_7f9a";
        let metadata = serde_json::json!({
            "name": name,
            "mimeType": target_mime_type,
            "parents": [folder_id],
            "appProperties": tags.to_json()
        });
        let meta_str =
            serde_json::to_string(&metadata).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;

        let mut body = Vec::with_capacity(meta_str.len() + bytes.len() + 256);
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta_str}\r\n--{boundary}\r\nContent-Type: {content_mime_type}\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

        let url = format!("{}/files", self.upload_base);
        let resp = self
            .http
            .post(url.as_str())
            .bearer_auth(access_token)
            .query(&[
                ("uploadType", "multipart"),
                ("fields", "id,name,webViewLink,mimeType"),
            ])
            .header(
                "Content-Type",
                format!("multipart/related; boundary={boundary}"),
            )
            .body(body)
            .send()
            .await
            .map_err(|e| AppError::Upstream(format!("drive upload failed: {e}")))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(AppError::Upstream(format!(
                "drive upload returned {status}: {err_body}"
            )));
        }

        resp.json::<DriveFileRecord>()
            .await
            .map_err(|e| AppError::Upstream(format!("invalid drive upload JSON: {e}")))
    }

    /// Exports a Google Doc as Markdown (`text/markdown`), falling back to `text/plain`
    /// if the Drive export endpoint rejects `text/markdown`.
    pub async fn export_doc_markdown(
        &self,
        access_token: &str,
        file_id: &str,
    ) -> Result<String, AppError> {
        let url = format!("{}/files/{file_id}/export", self.api_base);
        for mime in ["text/markdown", "text/plain"] {
            let resp = self
                .http
                .get(url.as_str())
                .bearer_auth(access_token)
                .query(&[("mimeType", mime)])
                .send()
                .await
                .map_err(|e| AppError::Upstream(format!("drive export failed: {e}")))?;

            if resp.status().is_success() {
                return resp
                    .text()
                    .await
                    .map_err(|e| AppError::Upstream(format!("drive export read failed: {e}")));
            }
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            if mime == "text/markdown" && status.as_u16() == 400 {
                continue;
            }
            return Err(AppError::Upstream(format!(
                "drive export returned {status}: {err_body}"
            )));
        }
        Err(AppError::Upstream(
            "drive export failed for all text formats".to_string(),
        ))
    }
}

pub fn google_doc_edit_url(record: &DriveFileRecord) -> String {
    record
        .web_view_link
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("https://docs.google.com/document/d/{}/edit", record.id))
}

fn escape_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            other => out.push(other),
        }
    }
    out
}

fn apply_delimited_tag(input: &str, marker: &str, open_tag: &str, close_tag: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find(marker) {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + marker.len()..];
        if let Some(end) = after_start.find(marker) {
            if end > 0 {
                out.push_str(open_tag);
                out.push_str(&after_start[..end]);
                out.push_str(close_tag);
                rest = &after_start[end + marker.len()..];
                continue;
            }
        }
        out.push_str(marker);
        rest = after_start;
    }
    out.push_str(rest);
    out
}

fn render_inline_markdown(raw: &str) -> String {
    let escaped = escape_html(raw);
    let bolded = apply_delimited_tag(&escaped, "**", "<strong>", "</strong>");
    apply_delimited_tag(&bolded, "*", "<em>", "</em>")
}

/// Converts simple ATS-friendly Markdown to self-contained, HTML-escaped markup
/// suitable for Drive's HTML -> Google Doc import.
pub fn markdown_to_doc_html(title: &str, markdown: &str) -> String {
    render_doc_html(title, markdown, true)
}

/// Like [`markdown_to_doc_html`], but every source line stays its own paragraph.
/// Profile docs need this: TBD lines are held back line by line, and a `tbd:`
/// line joined onto the one above would come back from Drive as a plain fact.
pub fn profile_markdown_to_doc_html(title: &str, markdown: &str) -> String {
    render_doc_html(title, markdown, false)
}

fn render_doc_html(title: &str, markdown: &str, join_lines: bool) -> String {
    let mut body = String::new();
    let mut in_list = false;
    let mut para_lines: Vec<String> = Vec::new();

    let flush_para = |buf: &mut Vec<String>, out: &mut String| {
        if !buf.is_empty() {
            out.push_str("<p>");
            out.push_str(&buf.join(" "));
            out.push_str("</p>\n");
            buf.clear();
        }
    };
    let close_list = |in_list: &mut bool, out: &mut String| {
        if *in_list {
            out.push_str("</ul>\n");
            *in_list = false;
        }
    };

    for raw_line in markdown.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            flush_para(&mut para_lines, &mut body);
            close_list(&mut in_list, &mut body);
            continue;
        }

        if trimmed == "---" || trimmed == "***" {
            flush_para(&mut para_lines, &mut body);
            close_list(&mut in_list, &mut body);
            body.push_str("<hr>\n");
            continue;
        }

        let heading = [
            ("h6", "###### "),
            ("h5", "##### "),
            ("h4", "#### "),
            ("h3", "### "),
            ("h2", "## "),
            ("h1", "# "),
        ]
        .into_iter()
        .find_map(|(tag, prefix)| trimmed.strip_prefix(prefix).map(|text| (tag, text)));

        if let Some((tag, text)) = heading {
            flush_para(&mut para_lines, &mut body);
            close_list(&mut in_list, &mut body);
            body.push_str(&format!(
                "<{tag}>{}</{tag}>\n",
                render_inline_markdown(text.trim())
            ));
            continue;
        }

        if let Some(item) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
        {
            flush_para(&mut para_lines, &mut body);
            if !in_list {
                body.push_str("<ul>\n");
                in_list = true;
            }
            body.push_str(&format!(
                "<li>{}</li>\n",
                render_inline_markdown(item.trim())
            ));
            continue;
        }

        close_list(&mut in_list, &mut body);
        para_lines.push(render_inline_markdown(trimmed));
        if !join_lines {
            flush_para(&mut para_lines, &mut body);
        }
    }

    flush_para(&mut para_lines, &mut body);
    close_list(&mut in_list, &mut body);

    format!(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>{}</title>\
         <style>body{{font-family:Arial,sans-serif;line-height:1.45;color:#111;max-width:760px;margin:0 auto;}}\
         h1{{font-size:18pt;margin:0 0 8pt;}}h2{{font-size:12pt;margin:14pt 0 4pt;border-bottom:1px solid #ddd;padding-bottom:2pt;}}\
         h3,h4{{font-size:10.5pt;margin:10pt 0 3pt;}}ul{{margin:4pt 0 8pt 18pt;padding:0;}}li{{margin:2pt 0;}}\
         p{{margin:4pt 0 6pt;}}hr{{border:none;border-top:1px solid #ddd;margin:10pt 0;}}</style></head>\
         <body>\n{body}</body></html>",
        escape_html(title)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post, Json, Router};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn file_name_reads_the_name_and_maps_404_to_none() {
        let app = Router::new()
            .route(
                "/files/folder-1",
                axum::routing::get(
                    |q: axum::extract::Query<std::collections::HashMap<String, String>>| async move {
                        assert_eq!(q.get("fields").map(String::as_str), Some("name"));
                        Json(serde_json::json!({ "name": "Career OS output" }))
                    },
                ),
            )
            .route(
                "/files/gone",
                axum::routing::get(|| async { axum::http::StatusCode::NOT_FOUND }),
            );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let client =
            DriveClient::new().with_bases(format!("http://{addr}"), format!("http://{addr}"));
        assert_eq!(
            client
                .file_name("tok", "folder-1")
                .await
                .unwrap()
                .as_deref(),
            Some("Career OS output")
        );
        assert_eq!(client.file_name("tok", "gone").await.unwrap(), None);
    }

    #[tokio::test]
    async fn uploads_multipart_related_artifact() {
        let app = Router::new().route(
            "/files",
            post(|body: String| async move {
                assert!(body.contains("career_os_drive_boundary_7f9a"));
                assert!(body.contains("Resume - Acme"));
                assert!(body.contains("hello pdf bytes"));
                Json(serde_json::json!({
                    "id": "drv-123",
                    "name": "Resume - Acme",
                    "webViewLink": "https://drive.google.com/file/d/drv-123/view",
                    "mimeType": "application/pdf"
                }))
            }),
        );

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let client =
            DriveClient::new().with_bases(format!("http://{addr}"), format!("http://{addr}"));
        let record = client
            .upload_multipart_file(
                "tok",
                "Resume - Acme",
                "application/pdf",
                "folder-1",
                AppTags {
                    doc_type: "resume",
                    job_id: None,
                },
                b"hello pdf bytes",
            )
            .await
            .unwrap();
        assert_eq!(record.id, "drv-123");
    }

    #[tokio::test]
    async fn lists_folder_with_modified_time_and_exports_markdown_with_fallback() {
        use axum::{extract::Query, http::StatusCode, response::IntoResponse, routing::get};
        use std::collections::HashMap;

        let app = Router::new()
            .route(
                "/files",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    assert!(q.get("q").unwrap().contains("'folder-xyz' in parents"));
                    assert!(q.get("fields").unwrap().contains("modifiedTime"));
                    Json(serde_json::json!({
                        "files": [{
                            "id": "doc-1",
                            "name": "Project Report A",
                            "webViewLink": "https://docs.google.com/document/d/doc-1/edit",
                            "mimeType": "application/vnd.google-apps.document",
                            "modifiedTime": "2026-11-28T12:00:00Z"
                        }]
                    }))
                }),
            )
            .route(
                "/files/doc-1/export",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    assert_eq!(q.get("mimeType").map(String::as_str), Some("text/markdown"));
                    "# Report A\n\n- Metric 1".into_response()
                }),
            )
            .route(
                "/files/doc-2/export",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    match q.get("mimeType").map(String::as_str) {
                        Some("text/markdown") => {
                            (StatusCode::BAD_REQUEST, "unsupported export").into_response()
                        }
                        Some("text/plain") => "Plain text fallback".into_response(),
                        _ => StatusCode::NOT_FOUND.into_response(),
                    }
                }),
            );

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let client =
            DriveClient::new().with_bases(format!("http://{addr}"), format!("http://{addr}"));
        let files = client
            .list_files_in_folder("tok", "folder-xyz")
            .await
            .unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(
            files[0].modified_time.as_deref(),
            Some("2026-11-28T12:00:00Z")
        );

        assert_eq!(
            client.export_doc_markdown("tok", "doc-1").await.unwrap(),
            "# Report A\n\n- Metric 1"
        );
        assert_eq!(
            client.export_doc_markdown("tok", "doc-2").await.unwrap(),
            "Plain text fallback"
        );
    }

    #[tokio::test]
    async fn folder_listing_follows_every_page_and_fails_when_incomplete() {
        use axum::{extract::Query, routing::get};
        use std::collections::HashMap;

        let app = Router::new().route(
            "/files",
            get(|Query(q): Query<HashMap<String, String>>| async move {
                let file = |id: &str| serde_json::json!({ "id": id, "name": id });
                if q["q"].contains("partial") {
                    return Json(serde_json::json!({ "files": [], "incompleteSearch": true }));
                }
                Json(match q.get("pageToken").map(String::as_str) {
                    None => serde_json::json!({ "files": [file("a")], "nextPageToken": "p2" }),
                    _ => serde_json::json!({ "files": [file("b")] }),
                })
            }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client =
            DriveClient::new().with_bases(format!("http://{addr}"), format!("http://{addr}"));

        let ids: Vec<String> = client
            .list_files_in_folder("tok", "folder")
            .await
            .unwrap()
            .into_iter()
            .map(|f| f.id)
            .collect();
        assert_eq!(ids, ["a", "b"]);
        assert!(client.list_files_in_folder("tok", "partial").await.is_err());
    }

    #[test]
    fn profile_html_keeps_each_line_separate() {
        let md = "A fact.\ntbd: undecided\n##### Deep";
        let joined = markdown_to_doc_html("t", md);
        assert!(joined.contains("<p>A fact. tbd: undecided</p>"));
        let split = profile_markdown_to_doc_html("t", md);
        assert!(split.contains("<p>A fact.</p>\n<p>tbd: undecided</p>\n<h5>Deep</h5>"));
    }

    #[test]
    fn markdown_to_doc_html_escapes_html_and_renders_blocks() {
        let html = markdown_to_doc_html(
            "Resume <Acme>",
            "# Candidate\n\n## Experience\n- Built **Rust** APIs & *SQLite* <script>alert(1)</script>\n\n---\n\nClosing line.\n",
        );
        assert!(html.contains("<title>Resume &lt;Acme&gt;</title>"));
        assert!(html.contains("<h1>Candidate</h1>"));
        assert!(html.contains("<h2>Experience</h2>"));
        assert!(html.contains("<li>Built <strong>Rust</strong> APIs &amp; <em>SQLite</em> &lt;script&gt;alert(1)&lt;/script&gt;</li>"));
        assert!(html.contains("<hr>"));
        assert!(html.contains("<p>Closing line.</p>"));
        assert!(!html.contains("<script>"));
    }

    #[tokio::test]
    async fn creates_google_doc_from_html_via_multipart() {
        let app = Router::new().route(
            "/files",
            post(|body: String| async move {
                assert!(body.contains("application/vnd.google-apps.document"));
                assert!(body.contains("Content-Type: text/html; charset=UTF-8"));
                assert!(body.contains("<h1>Resume</h1>"));
                assert!(body.contains("\"parents\":[\"out-folder\"]"));
                assert!(body.contains("\"created_by\":\"career-os\""), "{body}");
                assert!(body.contains("\"doc_type\":\"resume\""), "{body}");
                assert!(body.contains("\"job_id\":\"job-7\""), "{body}");
                Json(serde_json::json!({
                    "id": "gdoc-42",
                    "name": "Resume - Acme",
                    "webViewLink": "https://docs.google.com/document/d/gdoc-42/edit",
                    "mimeType": "application/vnd.google-apps.document"
                }))
            }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let client =
            DriveClient::new().with_bases(format!("http://{addr}"), format!("http://{addr}"));
        let rec = client
            .create_google_doc_from_html(
                "tok",
                "Resume - Acme",
                "out-folder",
                AppTags {
                    doc_type: "resume",
                    job_id: Some("job-7"),
                },
                "<html><body><h1>Resume</h1></body></html>",
            )
            .await
            .unwrap();
        assert_eq!(
            google_doc_edit_url(&rec),
            "https://docs.google.com/document/d/gdoc-42/edit"
        );
    }
}
