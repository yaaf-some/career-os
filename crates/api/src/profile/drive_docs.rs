//! Profile prose kept as Google Docs (`profile_docs`), laid over the files.
//!
//! `markdown` always holds the last copy that could be trusted: the file text at
//! the moment the Doc was created, then each good export. A failed or suspicious
//! export only records `last_error`. Document bodies are never logged.

use std::collections::HashSet;

use sqlx::{FromRow, SqlitePool};
use tokio::sync::Mutex;

use super::{
    heading_level, strip_tbd_sections, LoadedProfile, MarkdownFrontmatter, ProfileFileRecord,
    ProfileFileStatus,
};
use crate::{db::now_iso, error::AppError, state::AppState};

pub const IDENTITY_KEY: &str = "identity";
pub const EXPERIENCE_KEY: &str = "experience";
pub const PSYCH_KEY: &str = "psych-and-vibe";
const PROJECT_KEY_PREFIX: &str = "projects/";
const PROJECT_TITLE_PREFIX: &str = "Career OS profile: Project ";
const WIP_TITLE_SUFFIX: &str = " [WIP]";

/// A `last_error` with this prefix means the export was readable but looked
/// wrong, so the user may choose to use it anyway.
pub const HELD_BACK_PREFIX: &str = "Held back: ";

/// Serializes creating, syncing, relabelling and unlinking, so a double tap or
/// a scheduled sync can't create a second Doc or write over an unlinked row.
pub static WRITE_LOCK: Mutex<()> = Mutex::const_new(());

#[derive(Clone, FromRow)]
pub struct ProfileDocRow {
    pub file_key: String,
    pub drive_file_id: String,
    pub drive_url: String,
    pub title: String,
    pub status: String,
    pub markdown: String,
    pub drive_modified_time: Option<String>,
    pub synced_at: String,
    pub last_error: Option<String>,
}

pub async fn load_rows(pool: &SqlitePool) -> Result<Vec<ProfileDocRow>, sqlx::Error> {
    sqlx::query_as::<_, ProfileDocRow>(
        "SELECT file_key, drive_file_id, drive_url, title, status, markdown,
                drive_modified_time, synced_at, last_error
         FROM profile_docs ORDER BY file_key",
    )
    .fetch_all(pool)
    .await
}

/// The profile file a key stands for, or `None` if the key isn't one of ours.
pub fn path_for_key(key: &str) -> Option<String> {
    match key {
        IDENTITY_KEY | EXPERIENCE_KEY | PSYCH_KEY => Some(format!("profile/{key}.md")),
        _ => {
            let stem = key.strip_prefix(PROJECT_KEY_PREFIX)?;
            (!stem.is_empty() && !stem.contains(['/', '\\'])).then(|| format!("profile/{key}.md"))
        }
    }
}

fn key_for_path(path: &str) -> Option<String> {
    let key = path.strip_prefix("profile/")?.strip_suffix(".md")?;
    path_for_key(key).map(|_| key.to_string())
}

/// The prose documents of a profile with their keys, in reading order.
pub fn prose_records(profile: &LoadedProfile) -> Vec<(String, &ProfileFileRecord)> {
    [
        &profile.identity,
        &profile.experience,
        &profile.psych_and_vibe,
    ]
    .into_iter()
    .flatten()
    .chain(&profile.projects)
    .filter_map(|rec| key_for_path(&rec.path).map(|key| (key, rec)))
    .collect()
}

fn project_name(record: &ProfileFileRecord) -> &str {
    record.name.strip_suffix(".md").unwrap_or(&record.name)
}

/// The title of the Doc made for a file. A project title keeps the name and the
/// WIP flag, so both survive if the file is later removed from the Mac.
pub fn doc_title(key: &str, record: &ProfileFileRecord) -> String {
    match key {
        IDENTITY_KEY => "Career OS profile: Identity".to_string(),
        EXPERIENCE_KEY => "Career OS profile: Experience".to_string(),
        PSYCH_KEY => "Career OS profile: Voice and vibe (never in resumes)".to_string(),
        _ => {
            let wip = if record.frontmatter.wip == Some(true) {
                WIP_TITLE_SUFFIX
            } else {
                ""
            };
            format!("{PROJECT_TITLE_PREFIX}{}{wip}", project_name(record))
        }
    }
}

fn record_from_title(key: &str, path: &str, title: &str) -> ProfileFileRecord {
    let mut name = key.strip_prefix(PROJECT_KEY_PREFIX).unwrap_or(key);
    let mut wip = None;
    if let Some(rest) = title.strip_prefix(PROJECT_TITLE_PREFIX) {
        name = match rest.strip_suffix(WIP_TITLE_SUFFIX) {
            Some(stripped) => {
                wip = Some(true);
                stripped
            }
            None => rest,
        };
    }
    ProfileFileRecord {
        name: name.to_string(),
        path: path.to_string(),
        frontmatter: MarkdownFrontmatter {
            wip,
            ..MarkdownFrontmatter::default()
        },
        body: String::new(),
    }
}

/// Maps any frontmatter status onto the stored ones. Anything mentioning TBD is
/// treated as TBD, which keeps it out of resumes.
pub fn normalize_status(raw: Option<&str>) -> &'static str {
    let lower = raw.unwrap_or_default().trim().to_ascii_lowercase();
    match lower.as_str() {
        "verified" => "verified",
        "draft" => "draft",
        s if s.contains("tbd") => "tbd",
        _ => "unspecified",
    }
}

fn overlay(profile: &mut LoadedProfile, row: &ProfileDocRow) {
    let Some(path) = path_for_key(&row.file_key) else {
        return;
    };
    let slot = match row.file_key.as_str() {
        IDENTITY_KEY => profile.identity.take(),
        EXPERIENCE_KEY => profile.experience.take(),
        PSYCH_KEY => profile.psych_and_vibe.take(),
        _ => profile
            .projects
            .iter()
            .position(|p| p.path == path)
            .map(|i| profile.projects.remove(i)),
    };
    let mut record = slot.unwrap_or_else(|| record_from_title(&row.file_key, &path, &row.title));
    let status = (row.status != "unspecified").then(|| row.status.clone());
    let updated_at = row
        .drive_modified_time
        .clone()
        .unwrap_or_else(|| row.synced_at.clone());
    record.frontmatter.status = status;
    record.frontmatter.updated_at = Some(updated_at.clone());
    record.body = row.markdown.trim().to_string();

    match profile.files.iter_mut().find(|f| f.path == path) {
        Some(file) => {
            file.status = row.status.clone();
            file.updated_at = Some(updated_at);
        }
        None => profile.files.push(ProfileFileStatus {
            name: record.name.clone(),
            path: path.clone(),
            status: row.status.clone(),
            updated_at: Some(updated_at),
            use_in: record.frontmatter.use_in.clone(),
        }),
    }
    if row.last_error.is_some() {
        profile.warnings.push(format!(
            "{path}: the linked Google Doc did not sync; using the last good copy"
        ));
    }

    match row.file_key.as_str() {
        IDENTITY_KEY => profile.identity = Some(record),
        EXPERIENCE_KEY => profile.experience = Some(record),
        PSYCH_KEY => profile.psych_and_vibe = Some(record),
        _ => {
            profile.projects.push(record);
            profile.projects.sort_by(|a, b| a.path.cmp(&b.path));
        }
    }
    profile.loaded = true;
}

/// Replaces file-based prose with the last good copy of each linked Google Doc.
/// Without linked docs the profile is unchanged.
pub async fn apply(pool: &SqlitePool, profile: &mut LoadedProfile) {
    match load_rows(pool).await {
        Ok(rows) => {
            for row in &rows {
                overlay(profile, row);
            }
        }
        // A linked Doc may say TBD where the old file doesn't, so falling back
        // to the files here could put undecided text into a resume.
        Err(err) => {
            tracing::error!(error = %err, "could not read linked profile docs");
            profile.identity = None;
            profile.experience = None;
            profile.psych_and_vibe = None;
            profile.projects.clear();
            profile.loaded = profile.targeting.is_some() || profile.skills.is_some();
            profile.warnings.push(
                "linked Google Docs could not be read, so no profile text is in use".to_string(),
            );
        }
    }
}

fn unescape_markdown(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match chars.peek() {
            Some(next) if c == '\\' && next.is_ascii_punctuation() => {
                out.push(*next);
                chars.next();
            }
            _ => out.push(c),
        }
    }
    out
}

/// Splits a list line into a normalized marker (`- ` or `1. `) and its text.
fn split_list_marker(line: &str) -> Option<(String, &str)> {
    for bullet in ["- ", "* ", "+ ", "• "] {
        if let Some(rest) = line.strip_prefix(bullet) {
            return Some(("- ".to_string(), rest.trim_start()));
        }
    }
    let digits = line.bytes().take_while(u8::is_ascii_digit).count();
    let rest = line.get(digits..)?;
    let rest = rest
        .strip_prefix(". ")
        .or_else(|| rest.strip_prefix(") "))?;
    (digits > 0).then(|| (format!("{}. ", &line[..digits]), rest.trim_start()))
}

/// `Some("tbd: …")` when text is a TBD note, however it was bolded or quoted.
fn as_tbd_note(text: &str) -> Option<String> {
    let plain: String = text
        .chars()
        .filter(|c| !matches!(c, '*' | '_' | '`'))
        .collect();
    let plain = plain.trim_start();
    plain
        .get(..4)
        .filter(|head| head.eq_ignore_ascii_case("tbd:"))
        .map(|_| format!("tbd:{}", &plain[4..]))
}

/// One line of Google's export, or `None` to drop it.
fn normalize_line(raw: &str) -> Option<String> {
    let mut line = raw.trim_end();
    // A trailing lone backslash is a hard line break.
    if line.ends_with('\\') && !line.ends_with("\\\\") {
        line = line[..line.len() - 1].trim_end();
    }
    let text = line.trim_start();
    let indent = &line[..line.len() - text.len()];

    if text.starts_with('[') && (text.contains("]: <data:") || text.contains("]: data:")) {
        return None;
    }
    if text == "* * *" {
        return Some("---".to_string());
    }

    if text.starts_with('#') {
        let hashes = text.bytes().take_while(|b| *b == b'#').count();
        let rest = &text[hashes..];
        // An empty heading would end a TBD section early.
        if rest.trim().trim_matches('*').trim().is_empty() {
            return None;
        }
        if hashes > 6 || !rest.starts_with(' ') {
            return Some(unescape_markdown(text));
        }
        let mut title = unescape_markdown(rest.trim());
        if let Some(anchor) = title.rfind(" {#").filter(|_| title.ends_with('}')) {
            title.truncate(anchor);
        }
        let title = title
            .strip_prefix("**")
            .and_then(|t| t.strip_suffix("**"))
            .filter(|t| !t.contains("**"))
            .unwrap_or(&title)
            .trim();
        return (!title.is_empty()).then(|| format!("{} {title}", "#".repeat(hashes)));
    }

    // `\#` is a literal hash in ordinary text. Keep it literal, because a false
    // heading would end a TBD section early. A typed "## TBD" still starts one.
    if let Some(literal) = text.strip_prefix('\\').filter(|t| t.starts_with('#')) {
        let plain = unescape_markdown(text);
        if heading_level(&plain).is_some() && plain.to_ascii_lowercase().contains("tbd") {
            return Some(plain);
        }
        return Some(format!("\\{}", unescape_markdown(literal)));
    }

    let plain = unescape_markdown(text);
    Some(match split_list_marker(&plain) {
        Some((marker, rest)) => match as_tbd_note(rest) {
            Some(note) => format!("{indent}- {note}"),
            None => format!("{indent}{marker}{rest}"),
        },
        None => match as_tbd_note(&plain) {
            Some(note) => format!("{indent}{note}"),
            None => format!("{indent}{plain}"),
        },
    })
}

/// Turns Google Docs' Markdown export back into the Markdown the rest of the app
/// reads: no backslash escapes, `- ` bullets and plain headings, so that
/// [`strip_tbd_sections`] works on it as it does on a file.
pub fn normalize_google_markdown(raw: &str) -> String {
    let text = raw
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace(['\r', '\u{b}', '\u{2028}', '\u{2029}'], "\n")
        .replace('\u{a0}', " ");
    let mut out: Vec<String> = Vec::new();
    for line in text.lines().filter_map(normalize_line) {
        let blank = line.is_empty();
        if !(blank && out.last().is_none_or(String::is_empty)) {
            out.push(line);
        }
    }
    out.join("\n").trim().to_string()
}

fn has_headings(markdown: &str) -> bool {
    markdown
        .lines()
        .any(|l| heading_level(l.trim_start()).is_some())
}

fn non_empty_lines(markdown: &str) -> usize {
    markdown.lines().filter(|l| !l.trim().is_empty()).count()
}

/// How many non-empty lines are held back as TBD.
pub fn held_back_lines(markdown: &str) -> usize {
    non_empty_lines(markdown).saturating_sub(non_empty_lines(&strip_tbd_sections(markdown)))
}

/// Lines that mention TBD yet survive filtering, with formatting ignored so the
/// file's Markdown and Google's compare equal.
fn used_tbd_mentions(markdown: &str) -> HashSet<String> {
    strip_tbd_sections(markdown)
        .lines()
        .map(|line| {
            line.chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
                .to_lowercase()
        })
        .filter(|line| line.contains("tbd"))
        .collect()
}

/// Decides whether an export may replace the last good copy. `accept` is the
/// user saying a held-back version really is what they wrote.
fn check_export(raw: &str, next: &str, previous: &str, accept: bool) -> Result<(), String> {
    let head: String = raw.trim_start().chars().take(15).collect();
    let head = head.to_ascii_lowercase();
    if head.starts_with("<!doctype") || head.starts_with("<html") {
        return Err("Google returned a web page instead of the document.".to_string());
    }
    if next.trim().is_empty() {
        return Err("The Google Doc exported as empty.".to_string());
    }
    if accept {
        return Ok(());
    }
    if has_headings(previous) && !has_headings(next) {
        return Err(format!(
            "{HELD_BACK_PREFIX}the new version has no headings, so TBD sections can't be told apart. Use Heading styles in the Doc."
        ));
    }
    let already_used = used_tbd_mentions(previous);
    if used_tbd_mentions(next)
        .iter()
        .any(|line| !already_used.contains(line))
    {
        return Err(format!(
            "{HELD_BACK_PREFIX}a line that mentions TBD is not marked as TBD, so the text around it would count as fact. Check that TBD titles still use a Heading style."
        ));
    }
    let (old_len, new_len) = (previous.trim().chars().count(), next.chars().count());
    if old_len >= 200 && new_len * 2 < old_len {
        return Err(format!(
            "{HELD_BACK_PREFIX}the new version is much shorter than the last copy ({new_len} characters, was {old_len}). It may be cut off."
        ));
    }
    Ok(())
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DocSyncOutcome {
    pub updated: i64,
    pub unchanged: i64,
    pub failed: i64,
}

enum Fetched {
    Unchanged {
        url: Option<String>,
    },
    Updated {
        url: Option<String>,
        modified: Option<String>,
        markdown: String,
    },
}

fn short_error(err: &AppError) -> String {
    err.to_string().chars().take(300).collect()
}

async fn fetch_doc(
    state: &AppState,
    token: &str,
    row: &ProfileDocRow,
    accept: bool,
) -> Result<Fetched, String> {
    let meta = state
        .drive
        .get_file_metadata(token, &row.drive_file_id)
        .await
        .map_err(|e| short_error(&e))?
        .ok_or("The Google Doc was deleted, or Career OS can no longer open it.")?;
    if meta.trashed {
        return Err("The Google Doc is in the Drive trash.".to_string());
    }
    if !accept
        && row.last_error.is_none()
        && row.drive_modified_time.is_some()
        && row.drive_modified_time == meta.modified_time
    {
        return Ok(Fetched::Unchanged {
            url: meta.web_view_link,
        });
    }
    let raw = state
        .drive
        .export_doc_markdown_only(token, &row.drive_file_id)
        .await
        .map_err(|e| short_error(&e))?;
    let markdown = normalize_google_markdown(&raw);
    check_export(&raw, &markdown, &row.markdown, accept)?;
    Ok(Fetched::Updated {
        url: meta.web_view_link,
        modified: meta.modified_time,
        markdown,
    })
}

/// Pulls linked Docs (all, or just `only_key`). A Doc that can't be trusted
/// keeps its last good copy and records why.
pub async fn sync_linked(
    state: &AppState,
    token: &str,
    only_key: Option<&str>,
    accept: bool,
) -> Result<DocSyncOutcome, AppError> {
    let _guard = WRITE_LOCK.lock().await;
    let mut outcome = DocSyncOutcome::default();
    for row in load_rows(&state.pool).await? {
        if only_key.is_some_and(|k| k != row.file_key) {
            continue;
        }
        match fetch_doc(state, token, &row, accept).await {
            Ok(Fetched::Unchanged { url }) => {
                sqlx::query(
                    "UPDATE profile_docs SET drive_url = COALESCE(?1, drive_url), synced_at = ?2
                     WHERE file_key = ?3",
                )
                .bind(url)
                .bind(now_iso())
                .bind(&row.file_key)
                .execute(&state.pool)
                .await?;
                outcome.unchanged += 1;
            }
            Ok(Fetched::Updated {
                url,
                modified,
                markdown,
            }) => {
                sqlx::query(
                    "UPDATE profile_docs
                     SET drive_url = COALESCE(?1, drive_url), drive_modified_time = ?2,
                         markdown = ?3, synced_at = ?4, last_error = NULL
                     WHERE file_key = ?5",
                )
                .bind(url)
                .bind(modified)
                .bind(markdown)
                .bind(now_iso())
                .bind(&row.file_key)
                .execute(&state.pool)
                .await?;
                outcome.updated += 1;
            }
            Err(reason) => {
                tracing::warn!(key = %row.file_key, error = %reason, "profile doc sync failed");
                sqlx::query("UPDATE profile_docs SET last_error = ?1 WHERE file_key = ?2")
                    .bind(&reason)
                    .bind(&row.file_key)
                    .execute(&state.pool)
                    .await?;
                outcome.failed += 1;
            }
        }
    }
    Ok(outcome)
}

/// Removes cached project docs that are no longer in the projects folder. Call
/// only with the ids from a complete listing.
pub async fn prune_project_docs(pool: &SqlitePool, keep: &[String]) -> Result<u64, sqlx::Error> {
    let keep = serde_json::json!(keep).to_string();
    let result = sqlx::query(
        "DELETE FROM project_docs WHERE drive_file_id NOT IN (SELECT value FROM json_each(?1))",
    )
    .bind(keep)
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What Google's export does to punctuation and bullets.
    fn like_google(markdown: &str) -> String {
        markdown
            .lines()
            .map(|line| {
                let (head, rest) = match line.split_once(' ') {
                    Some((h, r)) if !h.is_empty() && h.chars().all(|c| c == '#') => {
                        (format!("{h} "), r)
                    }
                    Some(("-", r)) => ("* ".to_string(), r),
                    _ => (String::new(), line),
                };
                let escaped: String = rest
                    .chars()
                    .flat_map(|c| {
                        "\\`*_{}[]()#+-.!~>=|"
                            .contains(c)
                            .then_some('\\')
                            .into_iter()
                            .chain([c])
                    })
                    .collect();
                format!("{head}{escaped}")
            })
            .collect::<Vec<_>>()
            .join("\r\n\r\n")
    }

    const SOURCE: &str = "# Experience\n\n## Sample Co (2024-2026)\n- Built a self-serve CI/CD tool_chain for 3+ teams.\n- tbd: exact savings figure\n- `tbd`: second figure\n\n## Ideas (`status: tbd`)\n- Secret plan.\n\n### Nested\nAlso secret.\n\n## Skills\ntbd: undecided line\nRust and SQLite.";

    #[test]
    fn google_export_keeps_headings_and_tbd_filtering() {
        let normalized = normalize_google_markdown(&like_google(SOURCE));
        assert!(!normalized.contains('\\'), "{normalized}");
        let headings: Vec<&str> = normalized.lines().filter(|l| l.starts_with('#')).collect();
        assert_eq!(
            headings,
            [
                "# Experience",
                "## Sample Co (2024-2026)",
                "## Ideas (`status: tbd`)",
                "### Nested",
                "## Skills"
            ]
        );
        let used = strip_tbd_sections(&normalized);
        let squeeze = |s: &str| {
            s.lines()
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join("\n")
        };
        assert_eq!(squeeze(&used), squeeze(&strip_tbd_sections(SOURCE)));
        for secret in ["savings", "second figure", "Secret", "undecided"] {
            assert!(!used.contains(secret), "{secret} leaked");
        }
        assert!(check_export("x", &normalized, SOURCE, false).is_ok());
    }

    #[test]
    fn google_quirks_cannot_leak_tbd_text() {
        let raw = "## **Open TBD questions** {#h.abc}\n\n\\# of reports: 5\n\n#\n\n## \n\nsecret one\n\n## **Facts**\n\n*   **TBD:** secret two\n\n1\\. *tbd*: secret three\n\n**tbd**: secret four\\\nkept fact\n\n\\## TBD typed by hand\n\nsecret five\n\n[image1]: <data:image/png;base64,AAAA>";
        let normalized = normalize_google_markdown(raw);
        let used = strip_tbd_sections(&normalized);
        assert!(!used.contains("secret"), "{used}");
        assert!(used.contains("## Facts"));
        assert!(used.contains("kept fact"));
        assert!(!normalized.contains("base64"));
    }

    #[test]
    fn suspicious_exports_are_held_back_until_accepted() {
        let previous = format!("## Facts\n{}", "A real sentence. ".repeat(30));
        let hard = |raw: &str| check_export(raw, &normalize_google_markdown(raw), &previous, true);
        assert!(hard("  \n").is_err());
        assert!(hard("<!DOCTYPE html><title>Sign in</title>").is_err());

        for next in ["## Facts\nShort.".to_string(), "x ".repeat(400)] {
            let err = check_export(&next, &next, &previous, false).unwrap_err();
            assert!(err.starts_with(HELD_BACK_PREFIX), "{err}");
            assert!(check_export(&next, &next, &previous, true).is_ok());
        }
        // A TBD title that lost its heading style would turn into facts.
        let before = "## Facts\nok\n## TBD ideas\nmaybe";
        let after = "## Facts\nok\nTBD ideas\nmaybe";
        assert!(check_export(after, after, before, false).is_err());
        // Another section still being marked must not hide the one that isn't.
        let before = "## A (tbd)\nfirst\n## B (tbd)\nsecond\n## Facts\ntbd: third";
        let after = "## A (tbd)\nfirst\n## Facts\nB (tbd)\nsecond\ntbd: third";
        assert!(check_export(after, after, before, false).is_err());
        assert!(check_export(before, before, before, false).is_ok());
    }

    #[test]
    fn keys_cover_only_profile_files() {
        assert_eq!(
            path_for_key("projects/alpha").as_deref(),
            Some("profile/projects/alpha.md")
        );
        for bad in ["targeting", "projects/", "projects/../x", "../identity", ""] {
            assert!(path_for_key(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_project_title_keeps_its_name_and_wip_without_the_file() {
        let mut rec = record_from_title("projects/a", "profile/projects/a.md", "x");
        rec.name = "Project Alpha".into();
        rec.frontmatter.wip = Some(true);
        let title = doc_title("projects/a", &rec);
        let back = record_from_title("projects/a", "profile/projects/a.md", &title);
        assert_eq!(back.name, "Project Alpha");
        assert_eq!(back.frontmatter.wip, Some(true));
    }
}
