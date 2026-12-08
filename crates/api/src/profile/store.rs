//! Confined disk store for `{DATA_DIR}/profile/` Markdown documents (live docs editor).
//!
//! Enforces strict key/slug allowlists, symlink checks across every path
//! segment inside `DATA_DIR`, YAML frontmatter preservation, SHA-256 optimistic
//! concurrency, and atomic same-directory writes.

use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

use chrono::{DateTime, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use utoipa::ToSchema;

use super::{
    count_tbd_lines,
    yaml::{json_to_yaml, parse_yaml_to_json},
    MarkdownFrontmatter,
};
use crate::{db::new_id, error::AppError};

pub const IDENTITY_KEY: &str = "identity";
pub const EXPERIENCE_KEY: &str = "experience";
pub const PSYCH_KEY: &str = "psych-and-vibe";
pub const PSYCH_KEY_ALIAS: &str = "psych_and_vibe";
pub const PROJECT_KEY_PREFIX: &str = "project:";
const LEGACY_PROJECT_KEY_PREFIX: &str = "projects/";
const MAX_SLUG_LEN: usize = 80;
const MAX_DOC_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocTarget {
    Core {
        key: &'static str,
        filename: &'static str,
        default_title: &'static str,
        never_in_resumes: bool,
    },
    Project {
        slug: String,
    },
}

impl DocTarget {
    pub fn canonical_key(&self) -> String {
        match self {
            Self::Core { key, .. } => (*key).to_string(),
            Self::Project { slug } => format!("{PROJECT_KEY_PREFIX}{slug}"),
        }
    }

    pub fn legacy_keys(&self) -> Vec<String> {
        match self {
            Self::Core { key: PSYCH_KEY, .. } => {
                vec![PSYCH_KEY.to_string(), PSYCH_KEY_ALIAS.to_string()]
            }
            Self::Core { key, .. } => vec![(*key).to_string()],
            Self::Project { slug } => vec![
                format!("{LEGACY_PROJECT_KEY_PREFIX}{slug}"),
                format!("{PROJECT_KEY_PREFIX}{slug}"),
            ],
        }
    }

    pub fn category(&self) -> &'static str {
        match self {
            Self::Core { .. } => "profile",
            Self::Project { .. } => "project",
        }
    }

    pub fn slug(&self) -> Option<&str> {
        match self {
            Self::Core { .. } => None,
            Self::Project { slug } => Some(slug.as_str()),
        }
    }

    pub fn filename(&self) -> String {
        match self {
            Self::Core { filename, .. } => (*filename).to_string(),
            Self::Project { slug } => format!("{slug}.md"),
        }
    }

    pub fn rel_path(&self) -> String {
        match self {
            Self::Core { filename, .. } => format!("profile/{filename}"),
            Self::Project { slug } => format!("profile/projects/{slug}.md"),
        }
    }

    pub fn default_title(&self) -> String {
        match self {
            Self::Core { default_title, .. } => (*default_title).to_string(),
            Self::Project { slug } => slug.clone(),
        }
    }

    pub fn never_in_resumes(&self) -> bool {
        match self {
            Self::Core {
                never_in_resumes, ..
            } => *never_in_resumes,
            Self::Project { .. } => false,
        }
    }

    pub fn is_project(&self) -> bool {
        matches!(self, Self::Project { .. })
    }

    fn file_path(&self, data_dir: &Path) -> PathBuf {
        let profile_dir = data_dir.join("profile");
        match self {
            Self::Core { filename, .. } => profile_dir.join(filename),
            Self::Project { slug } => profile_dir.join("projects").join(format!("{slug}.md")),
        }
    }
}

/// Validates a project doc slug: `^[a-z0-9][a-z0-9_-]{0,79}$`.
pub fn is_valid_project_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_SLUG_LEN {
        return false;
    }
    let first_ok = matches!(bytes[0], b'a'..=b'z' | b'0'..=b'9');
    let rest_ok = bytes[1..]
        .iter()
        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'));
    first_ok && rest_ok
}

/// Resolves an editable profile or project doc key, rejecting traversal,
/// config files (`targeting.yml`, `skills.yml`), and invalid characters.
pub fn parse_doc_key(raw: &str) -> Result<DocTarget, StoreError> {
    if raw.is_empty()
        || raw.contains('\0')
        || raw.contains('\\')
        || raw.contains("..")
        || raw.starts_with('/')
    {
        return Err(StoreError::InvalidKey(format!(
            "invalid profile doc key: {raw}"
        )));
    }
    match raw {
        IDENTITY_KEY => Ok(DocTarget::Core {
            key: IDENTITY_KEY,
            filename: "identity.md",
            default_title: "Identity",
            never_in_resumes: false,
        }),
        EXPERIENCE_KEY => Ok(DocTarget::Core {
            key: EXPERIENCE_KEY,
            filename: "experience.md",
            default_title: "Experience",
            never_in_resumes: false,
        }),
        PSYCH_KEY | PSYCH_KEY_ALIAS => Ok(DocTarget::Core {
            key: PSYCH_KEY,
            filename: "psych-and-vibe.md",
            default_title: "Communication & Style",
            never_in_resumes: true,
        }),
        _ => {
            let slug = raw
                .strip_prefix(PROJECT_KEY_PREFIX)
                .or_else(|| raw.strip_prefix(LEGACY_PROJECT_KEY_PREFIX))
                .ok_or_else(|| StoreError::InvalidKey(format!("unknown profile doc key: {raw}")))?;
            if !is_valid_project_slug(slug) {
                return Err(StoreError::InvalidKey(format!(
                    "project slug must match ^[a-z0-9][a-z0-9_-]{{0,79}}$: {slug}"
                )));
            }
            Ok(DocTarget::Project {
                slug: slug.to_string(),
            })
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema, PartialEq, Eq)]
pub struct WritableStatus {
    pub writable: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema, PartialEq, Eq)]
pub struct ConflictInfo {
    pub current_hash: String,
    pub body_markdown: String,
    pub frontmatter_yaml: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{0}")]
    InvalidKey(String),
    #[error("{0}")]
    InvalidInput(String),
    #[error("{0}")]
    SymlinkRejected(String),
    #[error("{0}")]
    ReadOnly(String),
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    AlreadyExists(String),
    #[error("document was modified on disk since it was loaded")]
    Conflict(ConflictInfo),
    #[error("profile file error: {0}")]
    Io(#[from] io::Error),
}

impl From<StoreError> for AppError {
    fn from(err: StoreError) -> Self {
        match err {
            StoreError::InvalidKey(msg) | StoreError::InvalidInput(msg) => {
                AppError::BadRequest(msg)
            }
            StoreError::SymlinkRejected(msg) => AppError::ConflictCode("SYMLINK_REJECTED", msg),
            StoreError::ReadOnly(msg) => AppError::ConflictCode("DOCS_READ_ONLY", msg),
            StoreError::NotFound(msg) => AppError::NotFound(msg),
            StoreError::AlreadyExists(msg) => AppError::ConflictCode("PROJECT_EXISTS", msg),
            StoreError::Conflict(info) => AppError::ConflictCode(
                "DOC_CONFLICT",
                format!(
                    "document changed on disk (current hash {})",
                    info.current_hash
                ),
            ),
            StoreError::Io(e) => AppError::Internal(anyhow::anyhow!(e)),
        }
    }
}

#[derive(Debug, Clone)]
pub struct DiskDoc {
    pub key: String,
    pub title: String,
    pub category: String,
    pub slug: Option<String>,
    pub filename: String,
    pub rel_path: String,
    pub markdown: String,
    pub frontmatter_yaml: Option<String>,
    pub frontmatter: MarkdownFrontmatter,
    pub body_markdown: String,
    pub content_sha256: String,
    pub updated_at: Option<String>,
    pub exists_on_disk: bool,
    pub tbd_count: usize,
    pub never_in_resumes: bool,
}

#[derive(Debug, Default)]
pub struct WriteDocInput {
    pub body_markdown: String,
    pub frontmatter_yaml: Option<String>,
    pub status: Option<String>,
    pub expected_hash: Option<String>,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub(crate) fn check_not_symlink(path: &Path) -> Result<(), StoreError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(StoreError::SymlinkRejected(format!(
            "refusing symlink at {}",
            path.display()
        ))),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(StoreError::Io(e)),
    }
}

fn validate_target_paths(data_dir: &Path, target: &DocTarget) -> Result<PathBuf, StoreError> {
    check_not_symlink(data_dir)?;
    let profile_dir = data_dir.join("profile");
    check_not_symlink(&profile_dir)?;
    if target.is_project() {
        check_not_symlink(&profile_dir.join("projects"))?;
    }
    let file_path = target.file_path(data_dir);
    check_not_symlink(&file_path)?;
    Ok(file_path)
}

fn probe_dir(dir: &Path) -> Result<(), io::Error> {
    let probe = dir.join(format!(
        ".careeros-write-check.{}.{}",
        std::process::id(),
        new_id()
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)?;
    let write_res = file.write_all(b"");
    drop(file);
    let _ = fs::remove_file(&probe);
    write_res
}

/// Probes actual writeability of `{DATA_DIR}/profile/` without leaving files
/// or creating `profile/` if it does not exist yet.
pub fn probe_writable(data_dir: &Path) -> WritableStatus {
    if check_not_symlink(data_dir).is_err() {
        return WritableStatus {
            writable: false,
            reason: Some("Symlink rejected on DATA_DIR".to_string()),
        };
    }
    let profile_dir = data_dir.join("profile");
    if check_not_symlink(&profile_dir).is_err() {
        return WritableStatus {
            writable: false,
            reason: Some("Symlink rejected on DATA_DIR/profile".to_string()),
        };
    }
    let projects_dir = profile_dir.join("projects");
    if check_not_symlink(&projects_dir).is_err() {
        return WritableStatus {
            writable: false,
            reason: Some("Symlink rejected on DATA_DIR/profile/projects".to_string()),
        };
    }

    let check_dir = if profile_dir.is_dir() {
        profile_dir.as_path()
    } else if data_dir.is_dir() {
        data_dir
    } else {
        return WritableStatus {
            writable: false,
            reason: Some(format!(
                "Mount /data writable by UID 65532 ({} does not exist)",
                data_dir.display()
            )),
        };
    };

    if let Err(err) = probe_dir(check_dir) {
        return WritableStatus {
            writable: false,
            reason: Some(format!("Mount /data writable by UID 65532 ({err})")),
        };
    }

    if projects_dir.is_dir() {
        if let Err(err) = probe_dir(&projects_dir) {
            return WritableStatus {
                writable: false,
                reason: Some(format!(
                    "Mount /data/profile/projects writable by UID 65532 ({err})"
                )),
            };
        }
    }

    WritableStatus {
        writable: true,
        reason: None,
    }
}

pub struct SplitMarkdown {
    pub raw_prefix: Option<String>,
    pub frontmatter_yaml: Option<String>,
    pub frontmatter: MarkdownFrontmatter,
    pub body_markdown: String,
}

/// Splits optional leading YAML frontmatter (`---\n...\n---\n`) while keeping
/// the exact raw prefix untouched for lossless round-trip edits.
pub fn split_frontmatter(raw: &str) -> Result<SplitMarkdown, String> {
    let offset = if raw.starts_with('\u{feff}') {
        '\u{feff}'.len_utf8()
    } else {
        0
    };
    let normalized = &raw[offset..];
    let after_open = if let Some(rest) = normalized.strip_prefix("---\n") {
        rest
    } else if let Some(rest) = normalized.strip_prefix("---\r\n") {
        rest
    } else {
        return Ok(SplitMarkdown {
            raw_prefix: None,
            frontmatter_yaml: None,
            frontmatter: MarkdownFrontmatter::default(),
            body_markdown: normalized.to_string(),
        });
    };

    let open_len = normalized.len() - after_open.len();
    let close = after_open
        .find("\n---\n")
        .map(|idx| (idx, 5usize))
        .or_else(|| after_open.find("\n---\r\n").map(|idx| (idx, 6usize)))
        .or_else(|| {
            after_open
                .strip_suffix("\n---")
                .map(|head| (head.len(), 4usize))
        });

    if let Some((end_idx, marker_len)) = close {
        let fm_yaml = &after_open[..end_idx];
        let fm = serde_json::from_value::<MarkdownFrontmatter>(parse_yaml_to_json(fm_yaml)?)
            .map_err(|err| err.to_string())?;
        let prefix_end = offset + open_len + end_idx + marker_len;
        let raw_prefix = raw[..prefix_end].to_string();
        let rest = &after_open[end_idx + marker_len..];
        let body = rest
            .strip_prefix("\r\n")
            .or_else(|| rest.strip_prefix('\n'))
            .unwrap_or(rest)
            .to_string();
        return Ok(SplitMarkdown {
            raw_prefix: Some(raw_prefix),
            frontmatter_yaml: Some(fm_yaml.to_string()),
            frontmatter: fm,
            body_markdown: body,
        });
    }

    Ok(SplitMarkdown {
        raw_prefix: None,
        frontmatter_yaml: None,
        frontmatter: MarkdownFrontmatter::default(),
        body_markdown: normalized.to_string(),
    })
}

fn modified_iso(path: &Path) -> Option<String> {
    let modified = fs::metadata(path).ok()?.modified().ok()?;
    let dt: DateTime<Utc> = modified.into();
    Some(dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

fn disk_doc_from_bytes(
    target: &DocTarget,
    path: &Path,
    bytes: &[u8],
) -> Result<DiskDoc, StoreError> {
    let sha256 = sha256_hex(bytes);
    let raw = String::from_utf8(bytes.to_vec()).map_err(|_| {
        StoreError::InvalidInput(format!("{} is not valid UTF-8", target.rel_path()))
    })?;
    let split = split_frontmatter(&raw).map_err(|err| {
        StoreError::InvalidInput(format!(
            "invalid frontmatter in {}: {err}",
            target.rel_path()
        ))
    })?;
    let title = split
        .frontmatter
        .name
        .clone()
        .or_else(|| split.frontmatter.title.clone())
        .unwrap_or_else(|| target.default_title());
    let updated_at = split
        .frontmatter
        .updated_at
        .clone()
        .or_else(|| modified_iso(path));
    let tbd_count = if split.frontmatter.status.as_deref() == Some("tbd") {
        split
            .body_markdown
            .lines()
            .filter(|l| !l.trim().is_empty())
            .count()
            .max(1)
    } else {
        count_tbd_lines(&split.body_markdown)
    };

    Ok(DiskDoc {
        key: target.canonical_key(),
        title,
        category: target.category().to_string(),
        slug: target.slug().map(str::to_string),
        filename: target.filename(),
        rel_path: target.rel_path(),
        markdown: raw,
        frontmatter_yaml: split.frontmatter_yaml,
        frontmatter: split.frontmatter,
        body_markdown: split.body_markdown,
        content_sha256: sha256,
        updated_at,
        exists_on_disk: true,
        tbd_count,
        never_in_resumes: target.never_in_resumes(),
    })
}

fn missing_core_doc(target: &DocTarget) -> DiskDoc {
    DiskDoc {
        key: target.canonical_key(),
        title: target.default_title(),
        category: target.category().to_string(),
        slug: None,
        filename: target.filename(),
        rel_path: target.rel_path(),
        markdown: String::new(),
        frontmatter_yaml: None,
        frontmatter: MarkdownFrontmatter::default(),
        body_markdown: String::new(),
        content_sha256: String::new(),
        updated_at: None,
        exists_on_disk: false,
        tbd_count: 0,
        never_in_resumes: target.never_in_resumes(),
    }
}

/// Reads one profile or project doc from disk after symlink verification.
pub fn read_doc(data_dir: &Path, key: &str) -> Result<DiskDoc, StoreError> {
    let target = parse_doc_key(key)?;
    let path = validate_target_paths(data_dir, &target)?;
    match fs::read(&path) {
        Ok(bytes) => disk_doc_from_bytes(&target, &path, &bytes),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if target.is_project() {
                Err(StoreError::NotFound(format!(
                    "project doc {} not found",
                    target.canonical_key()
                )))
            } else {
                Ok(missing_core_doc(&target))
            }
        }
        Err(e) => Err(StoreError::Io(e)),
    }
}

/// Lists core profile docs (`identity`, `experience`, `psych-and-vibe`) and
/// valid project docs under `{DATA_DIR}/profile/projects/*.md`.
pub fn list_docs(data_dir: &Path) -> Result<(Vec<DiskDoc>, Vec<String>), StoreError> {
    check_not_symlink(data_dir)?;
    let profile_dir = data_dir.join("profile");
    check_not_symlink(&profile_dir)?;
    let projects_dir = profile_dir.join("projects");
    check_not_symlink(&projects_dir)?;

    let mut docs = Vec::new();
    let mut warnings = Vec::new();

    for core_key in [IDENTITY_KEY, EXPERIENCE_KEY, PSYCH_KEY] {
        match read_doc(data_dir, core_key) {
            Ok(doc) => docs.push(doc),
            Err(StoreError::SymlinkRejected(msg)) => return Err(StoreError::SymlinkRejected(msg)),
            Err(err) => warnings.push(err.to_string()),
        }
    }

    if projects_dir.is_dir() {
        let mut entries: Vec<PathBuf> = fs::read_dir(&projects_dir)?
            .filter_map(|e| e.ok().map(|ent| ent.path()))
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("md"))
            .collect();
        entries.sort();

        for path in entries {
            if let Err(err) = check_not_symlink(&path) {
                warnings.push(err.to_string());
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if !is_valid_project_slug(stem) {
                warnings.push(format!(
                    "ignored project file with invalid slug: {}",
                    path.display()
                ));
                continue;
            }
            let key = format!("{PROJECT_KEY_PREFIX}{stem}");
            match read_doc(data_dir, &key) {
                Ok(doc) => docs.push(doc),
                Err(err) => warnings.push(err.to_string()),
            }
        }
    }

    Ok((docs, warnings))
}

fn ensure_writable(data_dir: &Path) -> Result<(), StoreError> {
    let status = probe_writable(data_dir);
    if !status.writable {
        return Err(StoreError::ReadOnly(status.reason.unwrap_or_else(|| {
            "Mount /data writable by UID 65532".to_string()
        })));
    }
    Ok(())
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), StoreError> {
    let parent = path
        .parent()
        .ok_or_else(|| StoreError::InvalidInput("missing parent directory".into()))?;
    fs::create_dir_all(parent).map_err(map_write_io_err)?;
    check_not_symlink(parent)?;
    check_not_symlink(path)?;

    let fname = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("doc.md");
    let tmp_path = parent.join(format!(".{fname}.tmp.{}", new_id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp_path)
        .map_err(map_write_io_err)?;
    let write_res = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(map_write_io_err(err));
    }
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(map_write_io_err(err));
    }
    Ok(())
}

fn map_write_io_err(err: io::Error) -> StoreError {
    if matches!(
        err.kind(),
        io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
    ) {
        StoreError::ReadOnly(format!("Mount /data writable by UID 65532 ({err})"))
    } else {
        StoreError::Io(err)
    }
}

fn format_frontmatter_prefix(yaml_body: &str) -> Result<String, StoreError> {
    let trimmed = yaml_body.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let val = parse_yaml_to_json(trimmed)
        .map_err(|e| StoreError::InvalidInput(format!("invalid frontmatter YAML: {e}")))?;
    if !val.is_object() {
        return Err(StoreError::InvalidInput(
            "frontmatter YAML must be a mapping".to_string(),
        ));
    }
    serde_json::from_value::<MarkdownFrontmatter>(val)
        .map_err(|e| StoreError::InvalidInput(format!("invalid frontmatter fields: {e}")))?;
    Ok(format!("---\n{trimmed}\n---\n"))
}

fn update_frontmatter_status(
    existing_yaml: Option<&str>,
    status: &str,
) -> Result<String, StoreError> {
    if !matches!(status, "verified" | "draft" | "tbd") {
        return Err(StoreError::InvalidInput(
            "status must be verified, draft, or tbd".to_string(),
        ));
    }
    let mut json = match existing_yaml {
        Some(raw) if !raw.trim().is_empty() => parse_yaml_to_json(raw)
            .map_err(|e| StoreError::InvalidInput(format!("invalid existing frontmatter: {e}")))?,
        _ => serde_json::Value::Object(serde_json::Map::new()),
    };
    let map = json
        .as_object_mut()
        .ok_or_else(|| StoreError::InvalidInput("frontmatter must be a mapping".into()))?;
    map.insert(
        "status".to_string(),
        serde_json::Value::String(status.to_string()),
    );
    let dumped = json_to_yaml(&json)
        .map_err(|e| StoreError::InvalidInput(format!("failed serializing frontmatter: {e}")))?;
    Ok(format!("---\n{}---\n", dumped))
}

fn compose_markdown(prefix: &str, body_markdown: &str) -> String {
    let normalized_body = body_markdown.replace("\r\n", "\n");
    let trimmed_end = normalized_body.trim_end_matches('\n');
    let mut out = String::new();
    if !prefix.is_empty() {
        out.push_str(prefix);
        if !out.ends_with('\n') {
            out.push('\n');
        }
        if !trimmed_end.is_empty() {
            out.push('\n');
        }
    }
    if !trimmed_end.is_empty() {
        out.push_str(trimmed_end);
        out.push('\n');
    }
    out
}

/// Atomically writes an existing core or project doc, preserving raw YAML
/// frontmatter unless `frontmatter_yaml` or `status` is explicitly supplied,
/// and enforcing `expected_hash` optimistic concurrency.
pub fn write_doc(data_dir: &Path, key: &str, req: WriteDocInput) -> Result<DiskDoc, StoreError> {
    if req.body_markdown.len() > MAX_DOC_BYTES {
        return Err(StoreError::InvalidInput(
            "document exceeds 512 KB limit".to_string(),
        ));
    }
    let target = parse_doc_key(key)?;
    let path = validate_target_paths(data_dir, &target)?;
    ensure_writable(data_dir)?;

    let existing_bytes = match fs::read(&path) {
        Ok(b) => Some(b),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(StoreError::Io(e)),
    };

    if target.is_project() && existing_bytes.is_none() {
        return Err(StoreError::NotFound(format!(
            "project doc {} not found",
            target.canonical_key()
        )));
    }

    let existing_doc = match existing_bytes.as_deref() {
        Some(bytes) => {
            let doc = disk_doc_from_bytes(&target, &path, bytes)?;
            let split = split_frontmatter(&doc.markdown)
                .map_err(|e| StoreError::InvalidInput(format!("invalid frontmatter: {e}")))?;
            Some((doc, split))
        }
        None => None,
    };

    if let Some(expected) = req.expected_hash.as_deref() {
        match &existing_doc {
            Some((doc, _)) if doc.content_sha256 != expected => {
                return Err(StoreError::Conflict(ConflictInfo {
                    current_hash: doc.content_sha256.clone(),
                    body_markdown: doc.body_markdown.clone(),
                    frontmatter_yaml: doc.frontmatter_yaml.clone(),
                    updated_at: doc.updated_at.clone(),
                }));
            }
            None if !expected.is_empty() => {
                return Err(StoreError::Conflict(ConflictInfo {
                    current_hash: String::new(),
                    body_markdown: String::new(),
                    frontmatter_yaml: None,
                    updated_at: None,
                }));
            }
            _ => {}
        }
    }

    let prefix = if let Some(fm_yaml) = req.frontmatter_yaml.as_deref() {
        let mut p = format_frontmatter_prefix(fm_yaml)?;
        if let Some(status) = req.status.as_deref() {
            let inner = if p.is_empty() { None } else { Some(fm_yaml) };
            p = update_frontmatter_status(inner, status)?;
        }
        p
    } else if let Some(status) = req.status.as_deref() {
        let current_yaml = existing_doc
            .as_ref()
            .and_then(|(d, _)| d.frontmatter_yaml.as_deref());
        update_frontmatter_status(current_yaml, status)?
    } else {
        existing_doc
            .as_ref()
            .and_then(|(_, split)| split.raw_prefix.clone())
            .unwrap_or_default()
    };

    let final_md = compose_markdown(&prefix, &req.body_markdown);
    atomic_write(&path, final_md.as_bytes())?;
    read_doc(data_dir, &target.canonical_key())
}

/// Creates `{DATA_DIR}/profile/projects/<slug>.md` with valid serialized YAML
/// frontmatter, rejecting duplicates, invalid slugs, and symlinks.
pub fn create_project_doc(
    data_dir: &Path,
    slug: &str,
    title: Option<&str>,
    body_markdown: Option<&str>,
) -> Result<DiskDoc, StoreError> {
    if !is_valid_project_slug(slug) {
        return Err(StoreError::InvalidKey(format!(
            "project slug must match ^[a-z0-9][a-z0-9_-]{{0,79}}$: {slug}"
        )));
    }
    let target = DocTarget::Project {
        slug: slug.to_string(),
    };
    let path = validate_target_paths(data_dir, &target)?;
    ensure_writable(data_dir)?;

    if path.exists() {
        return Err(StoreError::AlreadyExists(format!(
            "project doc {slug} already exists"
        )));
    }

    let display_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(slug);
    let fm_value = serde_json::json!({
        "title": display_title,
    });
    let fm_yaml = json_to_yaml(&fm_value)
        .map_err(|e| StoreError::InvalidInput(format!("failed serializing title: {e}")))?;
    let prefix = format!("---\n{fm_yaml}---\n");
    let body = body_markdown
        .filter(|b| !b.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("# {display_title}\n\n## One-Liner\n\n"));

    let final_md = compose_markdown(&prefix, &body);
    atomic_write(&path, final_md.as_bytes())?;
    read_doc(data_dir, &target.canonical_key())
}

/// Deletes `{DATA_DIR}/profile/projects/<slug>.md` after symlink & slug checks.
pub fn delete_project_doc(data_dir: &Path, slug: &str) -> Result<(), StoreError> {
    if !is_valid_project_slug(slug) {
        return Err(StoreError::InvalidKey(format!(
            "project slug must match ^[a-z0-9][a-z0-9_-]{{0,79}}$: {slug}"
        )));
    }
    let target = DocTarget::Project {
        slug: slug.to_string(),
    };
    let path = validate_target_paths(data_dir, &target)?;
    ensure_writable(data_dir)?;

    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Err(StoreError::NotFound(format!(
            "project doc {slug} not found"
        ))),
        Err(e) => Err(map_write_io_err(e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("career-os-store-{name}-{}", new_id()));
        fs::create_dir_all(dir.join("profile/projects")).unwrap();
        dir
    }

    #[test]
    fn key_validation_rejects_traversal_config_and_bad_slugs() {
        assert!(parse_doc_key("identity").is_ok());
        assert!(parse_doc_key("experience").is_ok());
        assert_eq!(
            parse_doc_key("psych_and_vibe").unwrap().canonical_key(),
            "psych-and-vibe"
        );
        assert_eq!(
            parse_doc_key("project:alpha-1_beta")
                .unwrap()
                .canonical_key(),
            "project:alpha-1_beta"
        );

        for bad in [
            "",
            "targeting",
            "targeting.yml",
            "skills",
            "skills.yml",
            "../identity",
            "project:../evil",
            "project:Alpha",
            "project:a/b",
            "project:a\\b",
            "project:a.md",
            "project:-bad",
            "identity\0",
            &format!("project:{}", "a".repeat(81)),
        ] {
            assert!(parse_doc_key(bad).is_err(), "{bad:?} should be rejected");
        }
    }

    #[test]
    fn preserves_raw_frontmatter_and_detects_conflicts() {
        let root = temp_dir("frontmatter");
        let raw = "---\n# comment\nstatus: draft\nuse_in: [tailor, eval]\n---\n\n# Identity\n\nOriginal.\n";
        fs::write(root.join("profile/identity.md"), raw).unwrap();

        let loaded = read_doc(&root, "identity").unwrap();
        assert_eq!(loaded.body_markdown, "# Identity\n\nOriginal.\n");

        let saved = write_doc(
            &root,
            "identity",
            WriteDocInput {
                body_markdown: "# Identity\n\nUpdated.\n".into(),
                frontmatter_yaml: None,
                status: None,
                expected_hash: Some(loaded.content_sha256.clone()),
            },
        )
        .unwrap();
        assert!(saved
            .markdown
            .starts_with("---\n# comment\nstatus: draft\nuse_in: [tailor, eval]\n---\n\n"));
        assert!(saved.markdown.ends_with("# Identity\n\nUpdated.\n"));

        // Stale hash triggers Conflict with disk contents.
        let err = write_doc(
            &root,
            "identity",
            WriteDocInput {
                body_markdown: "Overwrite?".into(),
                frontmatter_yaml: None,
                status: None,
                expected_hash: Some(loaded.content_sha256),
            },
        )
        .unwrap_err();
        match err {
            StoreError::Conflict(info) => {
                assert_eq!(info.current_hash, saved.content_sha256);
                assert!(info.body_markdown.contains("Updated."));
            }
            other => panic!("expected Conflict, got {other:?}"),
        }

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_symlinks_across_all_components() {
        let root = temp_dir("symlink");
        let outside = temp_dir("outside");
        fs::write(outside.join("secret.md"), "secret").unwrap();
        symlink(
            outside.join("secret.md"),
            root.join("profile/projects/evil.md"),
        )
        .unwrap();

        let err = read_doc(&root, "project:evil").unwrap_err();
        assert!(matches!(err, StoreError::SymlinkRejected(_)), "{err:?}");

        let err = delete_project_doc(&root, "evil").unwrap_err();
        assert!(matches!(err, StoreError::SymlinkRejected(_)), "{err:?}");

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(outside);
    }

    #[test]
    fn create_project_serializes_tricky_titles_safely() {
        let root = temp_dir("yaml-title");
        let created = create_project_doc(
            &root,
            "my-proj",
            Some("Platform: \"Alpha\" #1\nnext: inject"),
            Some("Built it."),
        )
        .unwrap();
        assert_eq!(created.title, "Platform: \"Alpha\" #1\nnext: inject");
        assert_eq!(created.body_markdown, "Built it.\n");
        let _ = fs::remove_dir_all(root);
    }
}
