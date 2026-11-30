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
use crate::db::now_iso;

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

/// Parses `## Section (source_file: path)` blocks of the dossier into facts.
/// Text before the first block (the grounding rules) is not a fact.
pub fn facts_from_dossier(dossier: &str) -> Vec<Fact> {
    let mut facts = Vec::new();
    let mut seen = HashSet::new();
    let mut current: Option<(String, String)> = None;
    let mut label: Option<String> = None;

    for raw in dossier.lines() {
        let trimmed = raw.trim();
        if let Some(header) = trimmed.strip_prefix("## ") {
            current = header.split_once("(source_file:").map(|(section, rest)| {
                (
                    section.trim().to_string(),
                    rest.trim().trim_end_matches(')').trim().to_string(),
                )
            });
            label = None;
            continue;
        }
        let Some((section, source)) = &current else {
            continue;
        };
        if trimmed.is_empty() {
            continue;
        }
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
        for piece in split_long(&text) {
            if piece.chars().count() < 3 {
                continue;
            }
            let id = fact_id(source, section, &piece);
            if seen.insert(id.clone()) {
                let kind = if section.starts_with("Candidate Meta") {
                    "meta"
                } else {
                    "fact"
                };
                facts.push(Fact {
                    id,
                    source_file: source.clone(),
                    section: section.clone(),
                    text: piece,
                    kind: kind.to_string(),
                });
            }
        }
    }
    facts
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

/// Meta facts, then the `k` facts that best match the terms (FTS5 `bm25`).
/// With no terms or no match, the first `k` facts in dossier order.
pub async fn select(
    pool: &SqlitePool,
    terms: &[String],
    k: usize,
) -> Result<Vec<Fact>, sqlx::Error> {
    const COLS: &str = "f.id, f.source_file, f.section, f.text, f.kind";
    let mut out: Vec<Fact> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLS} FROM profile_facts f WHERE f.kind = 'meta' ORDER BY f.position"
    )))
    .fetch_all(pool)
    .await?;

    let mut hits: Vec<Fact> = Vec::new();
    if !terms.is_empty() {
        let query = terms
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" OR ");
        hits = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT {COLS} FROM profile_facts_fts s \
             JOIN profile_facts f ON f.id = s.fact_id \
             WHERE profile_facts_fts MATCH ?1 AND f.kind != 'meta' \
             ORDER BY bm25(profile_facts_fts) LIMIT ?2"
        )))
        .bind(query)
        .bind(k as i64)
        .fetch_all(pool)
        .await?;
    }
    if hits.is_empty() {
        hits = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT {COLS} FROM profile_facts f WHERE f.kind != 'meta' ORDER BY f.position LIMIT ?1"
        )))
        .bind(k as i64)
        .fetch_all(pool)
        .await?;
    }
    out.extend(hits);
    Ok(out)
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

/// How facts are shown to the model: `[F1] (Section · source) text`.
pub fn render_for_prompt(facts: &[Fact]) -> String {
    facts
        .iter()
        .enumerate()
        .map(|(position, f)| {
            format!(
                "[{}] ({} \u{b7} {}) {}",
                alias(position),
                f.section,
                f.source_file,
                f.text.replace('\n', " ")
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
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
        assert_eq!(k8s.section, "Experience");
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
        assert_eq!(picked.len(), 4);
        assert!(picked[2..]
            .iter()
            .all(|f| f.text.contains("Kubernetes") || f.text.contains("Engineer")));
        assert!(!picked.iter().any(|f| f.text.contains("Raspberry")));

        // No matching terms: dossier order.
        let fallback = select(&pool, &["zzzz".into()], 1).await.unwrap();
        assert_eq!(fallback.len(), 3);
        let rendered = render_for_prompt(&fallback);
        assert!(rendered.starts_with("[F1] (Candidate Meta"));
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
