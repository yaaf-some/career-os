//! The fact bank (EVO-10). The tailoring dossier is split into facts with
//! stable ids (`f_` + 8 hex of a SHA-256 over source, section and text). The
//! facts are stored in `profile_facts` and indexed in FTS5, and each tailor
//! run is offered only the facts relevant to its job.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, SqlitePool};
use utoipa::ToSchema;

use super::quotes::normalize;
use crate::{db::now_iso, profile::heading_level};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow, ToSchema)]
pub struct Fact {
    pub id: String,
    pub source_file: String,
    pub section: String,
    pub text: String,
    /// `meta` facts (years of experience, authorization, target roles) are always offered.
    pub kind: String,
}

/// Stable while the source, section and (normalized) text stay the same.
pub fn fact_id(source_file: &str, section: &str, text: &str) -> String {
    let mut h = Sha256::new();
    h.update(source_file.as_bytes());
    h.update([0]);
    h.update(section.as_bytes());
    h.update([0]);
    h.update(normalize(text).as_bytes());
    let digest = h.finalize();
    let hex: String = digest[..4].iter().map(|b| format!("{b:02x}")).collect();
    format!("f_{hex}")
}

/// Longest fact; longer lines are split into sentences.
const MAX_FACT_CHARS: usize = 320;

fn split_long(text: &str) -> Vec<String> {
    if text.chars().count() <= MAX_FACT_CHARS {
        return vec![text.to_string()];
    }
    let mut out = Vec::new();
    let mut current = String::new();
    for part in text.split_inclusive(". ") {
        if !current.is_empty() && current.chars().count() + part.chars().count() > MAX_FACT_CHARS {
            out.push(current.trim().to_string());
            current.clear();
        }
        current.push_str(part);
    }
    if !current.trim().is_empty() {
        out.push(current.trim().to_string());
    }
    out
}

/// Between the parts of a fact's heading path: `Experience › Initech: …`.
pub const PATH_SEP: &str = " \u{203a} ";
/// Longest heading kept in a path.
const MAX_HEADING_CHARS: usize = 120;

/// `section` without its last heading: where that heading's parents sit.
fn parent_path(section: &str) -> Option<&str> {
    section.rsplit_once(PATH_SEP).map(|(parent, _)| parent)
}

fn heading_text(line: &str) -> String {
    let text: String = line
        .trim_start_matches('#')
        .trim()
        .trim_end_matches(':')
        .trim_end()
        .chars()
        .take(MAX_HEADING_CHARS)
        .collect();
    // The separator belongs to the path alone.
    text.replace('\u{203a}', ">")
}

/// Parses `## Section (source_file: path)` blocks of the dossier into facts.
/// Text before the first block (the grounding rules) is not a fact.
///
/// Only a line with `(source_file:` starts a block. Every other Markdown
/// heading is content of its block: it is a fact itself, and it is added to
/// the `section` of every fact under it (`Experience › Initech: …`), so a
/// fact keeps its employer. A heading fact's own `section` ends with itself.
pub fn facts_from_dossier(dossier: &str) -> Vec<Fact> {
    let mut facts: Vec<Fact> = Vec::new();
    let mut seen = HashSet::new();
    let mut current: Option<(String, String)> = None;
    // The headings above the current line: their level and text.
    let mut headings: Vec<(usize, String)> = Vec::new();
    let mut label: Option<String> = None;
    let mut fenced = false;
    let mut kept_subheadings = 0usize;

    for raw in dossier.lines() {
        let trimmed = raw.trim();
        if let Some((section, rest)) = trimmed
            .strip_prefix("## ")
            .and_then(|header| header.split_once("(source_file:"))
        {
            current = Some((
                section.trim().to_string(),
                rest.trim().trim_end_matches(')').trim().to_string(),
            ));
            headings.clear();
            label = None;
            fenced = false;
            continue;
        }
        let Some((base, source)) = &current else {
            continue;
        };
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        // A `#` line inside a code block is code, not a heading.
        let level = (!fenced).then(|| heading_level(trimmed)).flatten();

        let (text, path) = if let Some(level) = level {
            label = None;
            let heading = heading_text(trimmed);
            headings.retain(|(above, _)| *above < level);
            if heading.is_empty() {
                continue;
            }
            kept_subheadings += usize::from(level == 2);
            headings.push((level, heading.clone()));
            (heading, path_of(base, &headings))
        } else {
            let indented = raw.starts_with(' ') || raw.starts_with('\t');
            let body = trimmed
                .trim_start_matches('#')
                .trim_start_matches(['-', '*', '\u{2022}'])
                .trim();
            if body.is_empty() {
                continue;
            }
            // `- Strong production:` followed by indented items: one fact per item.
            if body.ends_with(':') && !indented {
                label = Some(body.trim_end_matches(':').to_string());
                continue;
            }
            let text = match (&label, indented) {
                (Some(l), true) => format!("{l}: {body}"),
                _ => {
                    label = None;
                    body.to_string()
                }
            };
            (text, path_of(base, &headings))
        };

        for piece in split_long(&text) {
            if piece.chars().count() < 3 {
                continue;
            }
            let id = fact_id(source, &path, &piece);
            if seen.insert(id.clone()) {
                let kind = if base.starts_with("Candidate Meta") {
                    "meta"
                } else {
                    "fact"
                };
                facts.push(Fact {
                    id,
                    source_file: source.clone(),
                    section: path.clone(),
                    text: piece,
                    kind: kind.to_string(),
                });
            }
        }
    }
    // Counts only: headings and file names can hold private text.
    if kept_subheadings > 0 {
        tracing::warn!(
            subheadings = kept_subheadings,
            "profile text has `## ` subheadings; their lines are kept as content"
        );
    }
    facts
}

fn path_of(base: &str, headings: &[(usize, String)]) -> String {
    let mut path = base.to_string();
    for (_, heading) in headings {
        path.push_str(PATH_SEP);
        path.push_str(heading);
    }
    path
}

/// Replaces the stored fact bank and its FTS index with `facts`.
pub async fn refresh(pool: &SqlitePool, facts: &[Fact]) -> Result<(), sqlx::Error> {
    let now = now_iso();
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM profile_facts")
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM profile_facts_fts")
        .execute(&mut *tx)
        .await?;
    for (position, f) in facts.iter().enumerate() {
        sqlx::query(
            "INSERT INTO profile_facts (id, source_file, section, text, kind, position, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .bind(&f.id)
        .bind(&f.source_file)
        .bind(&f.section)
        .bind(&f.text)
        .bind(&f.kind)
        .bind(position as i64)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO profile_facts_fts (fact_id, section, text) VALUES (?1, ?2, ?3)")
            .bind(&f.id)
            .bind(&f.section)
            .bind(&f.text)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await
}

const STOPWORDS: &[&str] = &[
    "the",
    "and",
    "for",
    "with",
    "you",
    "your",
    "our",
    "are",
    "will",
    "that",
    "this",
    "from",
    "have",
    "has",
    "who",
    "what",
    "work",
    "team",
    "teams",
    "role",
    "about",
    "into",
    "their",
    "they",
    "able",
    "using",
    "use",
    "all",
    "can",
    "not",
    "but",
    "more",
    "other",
    "such",
    "also",
    "including",
    "years",
    "year",
    "experience",
    "strong",
    "skills",
    "ability",
    "help",
    "build",
    "building",
    "join",
    "company",
    "job",
    "per",
    "etc",
    "well",
    "new",
    "across",
    "within",
    "must",
    "plus",
    "nice",
    "bonus",
    "required",
    "requirements",
    "preferred",
    "responsibilities",
    "qualifications",
];

/// Up to `max` search terms: the title's words first, then the posting's most
/// frequent words. Only letters and digits, so FTS5 syntax never leaks in.
pub fn search_terms(title: &str, posting: &str, max: usize) -> Vec<String> {
    let words = |text: &str| -> Vec<String> {
        text.split(|c: char| !c.is_alphanumeric())
            .map(str::to_lowercase)
            .filter(|w| w.chars().count() >= 2 && !STOPWORDS.contains(&w.as_str()))
            .filter(|w| !w.chars().all(|c| c.is_ascii_digit()))
            .collect()
    };
    let mut out: Vec<String> = Vec::new();
    for w in words(title) {
        if !out.contains(&w) {
            out.push(w);
        }
    }
    let mut counts: HashMap<String, (usize, usize)> = HashMap::new();
    for (i, w) in words(posting).into_iter().enumerate() {
        if w.chars().count() < 3 {
            continue;
        }
        let e = counts.entry(w).or_insert((0, i));
        e.0 += 1;
    }
    let mut ranked: Vec<(String, (usize, usize))> = counts.into_iter().collect();
    ranked.sort_by(|a, b| b.1 .0.cmp(&a.1 .0).then(a.1 .1.cmp(&b.1 .1)));
    for (w, _) in ranked {
        if out.len() >= max {
            break;
        }
        if !out.contains(&w) {
            out.push(w);
        }
    }
    out.truncate(max);
    out
}

/// The dossier the fact bank is built from. Facts are then picked per job, so
/// this is larger than any prompt.
pub const SOURCE_CAP_CHARS: usize = 60_000;
/// Words taken from the title and posting to search the fact bank.
const FACT_SEARCH_TERMS: usize = 24;

/// The facts a tailor run offers for one job: refreshes the bank from `bank`,
/// then selects by the title and the cleaned posting. The tailor route and the
/// bench both use this, so the bench measures what the app does.
pub async fn offer_for_job(
    pool: &SqlitePool,
    bank: &[Fact],
    title: &str,
    posting: &str,
    top_k: usize,
) -> Result<Vec<Fact>, sqlx::Error> {
    refresh(pool, bank).await?;
    let terms = search_terms(
        title,
        &super::posting::prepare(posting, super::posting::POSTING_CAP_CHARS),
        FACT_SEARCH_TERMS,
    );
    select(pool, &terms, top_k).await
}

/// Meta facts, then the `k` facts that best match the terms (FTS5 `bm25`),
/// plus the heading facts above them (such as the employer's line). Both groups
/// are in dossier order, so facts keep their neighbours. With no terms or no
/// match, the first `k` facts.
pub async fn select(
    pool: &SqlitePool,
    terms: &[String],
    k: usize,
) -> Result<Vec<Fact>, sqlx::Error> {
    const COLS: &str = "id, source_file, section, text, kind";
    let all: Vec<Fact> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLS} FROM profile_facts ORDER BY position"
    )))
    .fetch_all(pool)
    .await?;
    let (meta, rest): (Vec<Fact>, Vec<Fact>) = all.into_iter().partition(|f| f.kind == "meta");

    let mut hits: HashSet<String> = HashSet::new();
    if !terms.is_empty() {
        let query = terms
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" OR ");
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT f.id FROM profile_facts_fts s \
             JOIN profile_facts f ON f.id = s.fact_id \
             WHERE profile_facts_fts MATCH ?1 AND f.kind != 'meta' \
             ORDER BY bm25(profile_facts_fts) LIMIT ?2",
        )
        .bind(query)
        .bind(k as i64)
        .fetch_all(pool)
        .await?;
        hits.extend(ids);
    }
    if hits.is_empty() {
        hits.extend(rest.iter().take(k).map(|f| f.id.clone()));
    }

    // Each heading above a hit, as the (file, section) its own fact has.
    let mut above: HashSet<(&str, &str)> = HashSet::new();
    for fact in rest.iter().filter(|f| hits.contains(&f.id)) {
        let mut section = fact.section.as_str();
        while let Some(parent) = parent_path(section) {
            above.insert((fact.source_file.as_str(), section));
            section = parent;
        }
    }
    let is_heading_above = |f: &Fact| {
        above.contains(&(f.source_file.as_str(), f.section.as_str()))
            && f.section.ends_with(&format!("{PATH_SEP}{}", f.text))
    };
    let picked: Vec<Fact> = rest
        .iter()
        .filter(|f| hits.contains(&f.id) || is_heading_above(f))
        .cloned()
        .collect();
    Ok(meta.into_iter().chain(picked).collect())
}

/// The short id one run's prompt shows for the fact at `position`: `F1`,
/// `F2`, ... A small model mistypes look-alike hashes (`f_c6c67f96` came back
/// as `f_c6c67f95`); a short number it copies.
pub fn alias(position: usize) -> String {
    format!("F{}", position + 1)
}

/// The stable id behind an alias from this run's `offered` list. Brackets, case
/// and leading zeros are forgiven, since none can change which fact is meant.
pub fn resolve_alias<'a>(raw: &str, offered: &'a [Fact]) -> Option<&'a str> {
    let digits = raw
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim()
        .strip_prefix(['F', 'f'])?;
    if !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let number: usize = digits.parse().ok()?;
    offered.get(number.checked_sub(1)?).map(|f| f.id.as_str())
}

/// The facts as a tailor prompt lists them. A line names where the facts under
/// it come from, once for each run of facts from one place: repeating a heading
/// path on every fact would not fit the context. Each fact shows a short id for
/// this run (`F1`), never its stored id.
pub fn render_for_prompt(facts: &[Fact]) -> String {
    let mut lines = Vec::new();
    let mut place = None;
    for (position, f) in facts.iter().enumerate() {
        let here = (f.section.as_str(), f.source_file.as_str());
        if place != Some(here) {
            lines.push(format!("From {} \u{b7} {}:", f.section, f.source_file));
            place = Some(here);
        }
        lines.push(format!(
            "[{}] {}",
            alias(position),
            f.text.replace('\n', " ")
        ));
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_pool;

    const DOSSIER: &str = "TAILORING GROUNDING RULES (STRICT):\n- Cite only facts.\n\n\
        ## Candidate Meta (source_file: profile/targeting.yml)\n\
        - Years of experience: 6\n\
        - Target roles: Platform Engineer\n\n\
        ## Experience (source_file: profile/experience.md)\n\
        ### Example Co \u{2014} Platform Engineer (2021\u{2013}2024)\n\
        - Migrated 40 services to Kubernetes, cutting deploy time by 60%.\n\
        - Built a Rust ingestion pipeline handling 2,000 events per second.\n\n\
        ## Verified Skills (source_file: profile/skills.yml)\n\
        - Strong production:\n  * Kubernetes\n  * PostgreSQL\n\
        - Working hands-on:\n  * Terraform\n\n\
        ## Project: Garden Bot (source_file: profile/projects/garden.md)\n\
        A hobby robot that waters plants using a Raspberry Pi and Python.\n";

    #[test]
    fn dossier_becomes_facts_with_stable_ids() {
        let facts = facts_from_dossier(DOSSIER);
        let texts: Vec<&str> = facts.iter().map(|f| f.text.as_str()).collect();
        assert!(!texts.iter().any(|t| t.contains("Cite only")));
        assert!(texts.contains(&"Years of experience: 6"));
        assert!(texts.contains(&"Example Co \u{2014} Platform Engineer (2021\u{2013}2024)"));
        assert!(texts.contains(&"Strong production: Kubernetes"));
        assert!(texts.contains(&"Working hands-on: Terraform"));
        assert_eq!(
            facts.iter().filter(|f| f.kind == "meta").count(),
            2,
            "{facts:?}"
        );
        let k8s = facts
            .iter()
            .find(|f| f.text.starts_with("Migrated 40"))
            .unwrap();
        assert_eq!(k8s.source_file, "profile/experience.md");
        assert_eq!(
            k8s.section,
            "Experience \u{203a} Example Co \u{2014} Platform Engineer (2021\u{2013}2024)"
        );
        assert!(k8s.id.starts_with("f_") && k8s.id.len() == 10);

        // Same text, same id; whitespace and case do not matter; any change does.
        let again = facts_from_dossier(DOSSIER);
        assert_eq!(facts, again);
        assert_eq!(
            fact_id("a", "b", "Hello  World"),
            fact_id("a", "b", "hello world")
        );
        assert_ne!(fact_id("a", "b", "Hello"), fact_id("a", "c", "Hello"));
    }

    /// An experience file with a `## ` heading per employer, which the parser
    /// once read as the start of a block that had no source.
    const TWO_EMPLOYERS: &str = "\
        ## Experience (source_file: profile/experience.md)\n\
        # Experience\n\
        ## Initech: Senior Platform Engineer (2021 to 2025)\n\
        - Operated 12 Kubernetes clusters.\n\
        - Ran the on-call rotation.\n\
        ## Hooli: Backend Engineer (2018 to 2021)\n\
        - Built billing APIs in Python.\n\
        - Ran the on-call rotation.\n\
        ### Tooling\n\
        ```sh\n\
        # a comment in code, not a heading\n\
        ```\n\
        - Wrote the release script.\n\
        ## Synced Project Report: Report (source_file: project_doc:Report)\n\
        # Cluster upgrade at Initech\n\
        ## What went well\n\
        - No downtime.\n";

    const INITECH: &str =
        "Experience \u{203a} Experience \u{203a} Initech: Senior Platform Engineer (2021 to 2025)";
    const HOOLI: &str =
        "Experience \u{203a} Experience \u{203a} Hooli: Backend Engineer (2018 to 2021)";

    fn in_section<'a>(facts: &'a [Fact], section: &str) -> Vec<&'a str> {
        facts
            .iter()
            .filter(|f| f.section == section)
            .map(|f| f.text.as_str())
            .collect()
    }

    #[test]
    fn lines_under_subheadings_are_kept_with_their_heading_path() {
        let facts = facts_from_dossier(TWO_EMPLOYERS);
        assert_eq!(
            in_section(&facts, INITECH),
            [
                "Initech: Senior Platform Engineer (2021 to 2025)",
                "Operated 12 Kubernetes clusters.",
                "Ran the on-call rotation.",
            ]
        );
        // The same line under the other employer is its own fact.
        assert_eq!(
            in_section(&facts, HOOLI),
            [
                "Hooli: Backend Engineer (2018 to 2021)",
                "Built billing APIs in Python.",
                "Ran the on-call rotation.",
            ]
        );
        // A `#` line in a code block is a line, not a heading.
        assert_eq!(
            in_section(&facts, &format!("{HOOLI} \u{203a} Tooling")),
            [
                "Tooling",
                "a comment in code, not a heading",
                "Wrote the release script.",
            ]
        );
        let report: Vec<(&str, &str)> = facts
            .iter()
            .filter(|f| f.source_file == "project_doc:Report")
            .map(|f| (f.section.as_str(), f.text.as_str()))
            .collect();
        assert_eq!(
            report.last(),
            Some(&(
                "Synced Project Report: Report \u{203a} Cluster upgrade at Initech \u{203a} \
                 What went well",
                "No downtime."
            ))
        );
        let ids: HashSet<&str> = facts.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids.len(), facts.len());
    }

    #[test]
    fn a_heading_cannot_forge_a_path() {
        let facts = facts_from_dossier(
            "## Experience (source_file: profile/experience.md)\n\
             ## Initech \u{203a} Hooli\n- Shipped it.\n",
        );
        assert_eq!(facts[1].section, "Experience \u{203a} Initech > Hooli");
    }

    #[tokio::test]
    async fn selected_facts_keep_dossier_order_and_bring_their_headings() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        refresh(&pool, &facts_from_dossier(TWO_EMPLOYERS))
            .await
            .unwrap();
        // The later fact is the better match; it still comes second.
        let terms = ["release", "script", "kubernetes"].map(String::from);
        let picked = select(&pool, &terms, 2).await.unwrap();
        let texts: Vec<&str> = picked.iter().map(|f| f.text.as_str()).collect();
        assert_eq!(
            texts,
            [
                "Experience",
                "Initech: Senior Platform Engineer (2021 to 2025)",
                "Operated 12 Kubernetes clusters.",
                "Hooli: Backend Engineer (2018 to 2021)",
                "Tooling",
                "Wrote the release script.",
            ]
        );
    }

    #[test]
    fn long_lines_split_into_sentences() {
        let line = "This is one sentence that goes on for a while. ".repeat(20);
        let parts = split_long(line.trim());
        assert!(parts.len() > 1);
        assert!(parts.iter().all(|p| p.chars().count() <= MAX_FACT_CHARS));
    }

    #[test]
    fn search_terms_put_the_title_first_and_drop_noise() {
        let terms = search_terms(
            "Senior Platform Engineer",
            "We use Kubernetes daily. Kubernetes and Terraform. You will join the team. 2024",
            6,
        );
        assert_eq!(&terms[..3], ["senior", "platform", "engineer"]);
        assert_eq!(terms[3], "kubernetes");
        assert!(terms.contains(&"terraform".to_string()));
        assert!(!terms
            .iter()
            .any(|t| t == "the" || t == "2024" || t == "team"));
    }

    #[tokio::test]
    async fn fts5_is_compiled_in_and_picks_relevant_facts() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let facts = facts_from_dossier(DOSSIER);
        refresh(&pool, &facts).await.unwrap();
        // A second refresh replaces, never duplicates.
        refresh(&pool, &facts).await.unwrap();
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM profile_facts_fts")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count as usize, facts.len());

        let terms = search_terms("Kubernetes Engineer", "kubernetes migration", 10);
        let picked = select(&pool, &terms, 2).await.unwrap();
        let meta = picked.iter().filter(|f| f.kind == "meta").count();
        assert_eq!(meta, 2);
        // The two best matches, plus the heading above one under the employer.
        assert!((4..=5).contains(&picked.len()), "{picked:?}");
        assert!(!picked.iter().any(|f| f.text.contains("Raspberry")));

        // No matching terms: dossier order.
        let fallback = select(&pool, &["zzzz".into()], 1).await.unwrap();
        assert_eq!(fallback.len(), 3);
        let rendered = render_for_prompt(&fallback);
        assert!(rendered.starts_with("From Candidate Meta \u{b7} profile/targeting.yml:\n[F1] "));
        assert!(!rendered.contains(&fallback[0].id));
    }

    #[test]
    fn aliases_map_back_to_this_runs_facts_only() {
        let offered = facts_from_dossier(DOSSIER);
        for raw in ["F2", "f2", " [F2] ", "F02"] {
            assert_eq!(
                resolve_alias(raw, &offered),
                Some(offered[1].id.as_str()),
                "{raw}"
            );
        }
        let past_the_end = alias(offered.len());
        for raw in [
            "F0",
            past_the_end.as_str(),
            "2",
            "F",
            "F2x",
            "F+2",
            "F-1",
            "f_a",
            "",
        ] {
            assert_eq!(resolve_alias(raw, &offered), None, "{raw:?}");
        }
    }
}
