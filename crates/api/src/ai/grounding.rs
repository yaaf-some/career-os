//! The fact-ID gate for tailoring (EVO-10). Every resume item cites fact ids
//! that were offered to this run. Every number and name it states must appear
//! in the facts it cites. Cover letter paragraphs may also name the target
//! company and title. A miss becomes a flag, and a flagged run creates no Docs.
//!
//! What it catches: invented employers, titles, dates, metrics, products and
//! technologies. What it does not: a soft claim reworded beyond its facts
//! ("led" for "helped"), or a name at the very start of a sentence that is
//! written like an ordinary word.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{
    facts::Fact,
    quotes::normalize,
    tasks::{TailorItem, TailorOutput},
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GroundingFlag {
    /// `resume` or `cover_letter`.
    pub doc: String,
    /// The item's text (shortened).
    pub item: String,
    pub reason: String,
}

/// Capitalised words that are not claims.
const STOPLIST: &[&str] = &[
    "i",
    "i'm",
    "i've",
    "i'd",
    "i'll",
    "dear",
    "sincerely",
    "regards",
    "best",
    "hiring",
    "manager",
    "managers",
    "team",
    "thank",
    "thanks",
    "you",
    "your",
    "hello",
    "hi",
    "yours",
    "truly",
    "kind",
    "warm",
    "warmly",
    "resume",
    "cover",
    "letter",
    "experience",
    "summary",
    "skills",
    "projects",
    "education",
    "highlights",
    "the",
    "a",
    "an",
    "and",
    "or",
    "of",
    "in",
    "on",
    "at",
    "to",
    "for",
    "with",
    "as",
    "by",
    "my",
    "our",
    "this",
    "that",
    "it",
    "is",
    "am",
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
    "jan",
    "feb",
    "mar",
    "apr",
    "jun",
    "jul",
    "aug",
    "sep",
    "sept",
    "oct",
    "nov",
    "dec",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "present",
    "today",
    "role",
    "position",
    "company",
    "candidate",
];

/// Digit runs, thousands separators removed: `$2,000` -> `2000`, `3.5` -> `3.5`.
fn numbers(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = text.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let between_digits = |c: char| {
            matches!(c, ',' | '.')
                && i > 0
                && chars[i - 1].is_ascii_digit()
                && chars.get(i + 1).is_some_and(|n| n.is_ascii_digit())
        };
        if c.is_ascii_digit() {
            current.push(c);
        } else if between_digits(c) {
            if c == '.' {
                current.push('.');
            }
        } else if !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

/// Words that read as names: capitalised mid-sentence, or with a capital
/// after the first letter (`PostgreSQL`, `iOS`), or all capitals (`AWS`).
fn names(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut sentence_start = true;
    for raw in text.split_whitespace() {
        let ends_sentence = raw.ends_with(['.', '!', '?', ':', ';']);
        let word = raw
            .trim_matches(|c: char| !c.is_alphanumeric() && !matches!(c, '+' | '#'))
            .trim_end_matches("'s")
            .trim_end_matches("\u{2019}s");
        let letters: Vec<char> = word.chars().filter(|c| c.is_alphabetic()).collect();
        if !letters.is_empty() {
            let first_upper = word.chars().next().is_some_and(char::is_uppercase);
            let inner_upper = word.chars().skip(1).any(char::is_uppercase);
            let all_caps = letters.len() >= 2 && letters.iter().all(|c| c.is_uppercase());
            let is_name = inner_upper || all_caps || (first_upper && !sentence_start);
            if is_name && !STOPLIST.contains(&word.to_lowercase().as_str()) {
                out.push(word.to_string());
            }
        }
        sentence_start = ends_sentence;
    }
    out
}

/// Numbers and names in `text` that `source` (normalized) does not contain.
fn unsupported(text: &str, source: &str) -> Vec<String> {
    let source_numbers: HashSet<String> = numbers(source).into_iter().collect();
    let mut missing: Vec<String> = Vec::new();
    for n in numbers(text) {
        if !source_numbers.contains(&n) && !missing.contains(&n) {
            missing.push(n);
        }
    }
    for name in names(text) {
        let norm = normalize(&name);
        if !source.contains(&norm) && !missing.contains(&name) {
            missing.push(name);
        }
    }
    missing
}

fn short(text: &str) -> String {
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() <= 120 {
        one_line
    } else {
        format!("{}\u{2026}", one_line.chars().take(119).collect::<String>())
    }
}

/// Checks a tailor output against the facts offered to the run.
pub fn check_tailor(
    out: &TailorOutput,
    offered: &[Fact],
    company: &str,
    title: &str,
) -> Vec<GroundingFlag> {
    let by_id: HashMap<&str, &Fact> = offered.iter().map(|f| (f.id.as_str(), f)).collect();
    let target = normalize(&format!("{company} {title}"));
    let all_offered = normalize(
        &offered
            .iter()
            .map(|f| f.text.as_str())
            .collect::<Vec<_>>()
            .join("\n"),
    );
    let mut flags = Vec::new();

    let mut check_item = |doc: &str, item: &TailorItem, may_skip_ids: bool| {
        let text = item.text.trim();
        if text.is_empty() {
            return;
        }
        let mut flag = |reason: String| {
            flags.push(GroundingFlag {
                doc: doc.into(),
                item: short(text),
                reason,
            })
        };
        let mut cited = Vec::new();
        for id in &item.fact_ids {
            match by_id.get(id.trim()) {
                Some(f) => cited.push(f.text.as_str()),
                None => flag(format!(
                    "cites {}, which is not one of the offered facts",
                    id.trim()
                )),
            }
        }
        let extra = if may_skip_ids { target.as_str() } else { "" };
        if item.fact_ids.is_empty() {
            if !may_skip_ids {
                flag("cites no fact".into());
                return;
            }
            let missing = unsupported(text, extra);
            if !missing.is_empty() {
                flag(format!(
                    "states facts but cites none: {}",
                    missing.join(", ")
                ));
            }
            return;
        }
        let source = format!("{}\n{extra}", normalize(&cited.join("\n")));
        let missing = unsupported(text, &source);
        if !missing.is_empty() {
            flag(format!("not in the cited facts: {}", missing.join(", ")));
        }
    };

    for item in out.resume.sections.iter().flat_map(|s| &s.items) {
        check_item("resume", item, false);
    }
    for p in &out.cover_letter.paragraphs {
        check_item("cover_letter", p, true);
    }

    // Titles cite nothing: they may use the target job and any offered fact.
    let titles_source = format!("{all_offered}\n{target}");
    for (doc, t) in [
        ("resume", &out.resume.title),
        ("cover_letter", &out.cover_letter.title),
    ] {
        let missing = unsupported(t, &titles_source);
        if !missing.is_empty() {
            flags.push(GroundingFlag {
                doc: doc.into(),
                item: short(t),
                reason: format!("title names {}", missing.join(", ")),
            });
        }
    }
    flags
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::tasks::{TailorCover, TailorResume, TailorSection};

    fn fact(id: &str, text: &str) -> Fact {
        Fact {
            id: id.into(),
            source_file: "profile/experience.md".into(),
            section: "Experience".into(),
            text: text.into(),
            kind: "fact".into(),
        }
    }

    fn offered() -> Vec<Fact> {
        vec![
            fact(
                "f_a",
                "Example Co \u{2014} Platform Engineer (2021\u{2013}2024)",
            ),
            fact(
                "f_b",
                "Migrated 40 services to Kubernetes, cutting deploy time by 60%.",
            ),
            fact(
                "f_c",
                "Built a Rust pipeline handling 2,000 events per second.",
            ),
        ]
    }

    fn item(ids: &[&str], text: &str) -> TailorItem {
        TailorItem {
            fact_ids: ids.iter().map(|s| s.to_string()).collect(),
            text: text.into(),
        }
    }

    fn output(resume: Vec<TailorItem>, cover: Vec<TailorItem>) -> TailorOutput {
        TailorOutput {
            reasoning: "r".into(),
            resume: TailorResume {
                title: "Resume \u{2014} Acme \u{2014} Staff Engineer".into(),
                sections: vec![TailorSection {
                    heading: "Experience".into(),
                    items: resume,
                }],
            },
            cover_letter: TailorCover {
                title: "Cover Letter \u{2014} Acme".into(),
                paragraphs: cover,
            },
        }
    }

    #[test]
    fn clean_output_has_no_flags() {
        let out = output(
            vec![
                item(&["f_a"], "Platform Engineer at Example Co, 2021 to 2024."),
                item(
                    &["f_b"],
                    "Moved 40 services onto Kubernetes and cut deploy time by 60%.",
                ),
                item(
                    &["f_c"],
                    "Wrote a Rust pipeline for 2000 events per second.",
                ),
            ],
            vec![
                item(&[], "Dear Hiring Team at Acme,"),
                item(
                    &["f_b"],
                    "I would bring my Kubernetes work to the Staff Engineer role at Acme.",
                ),
                item(&[], "Sincerely,"),
            ],
        );
        let flags = check_tailor(&out, &offered(), "Acme", "Staff Engineer");
        assert!(flags.is_empty(), "{flags:#?}");
    }

    #[test]
    fn invented_claims_and_bad_ids_are_flagged() {
        let out = output(
            vec![
                item(&["f_b"], "Migrated 45 services to Kubernetes."),
                item(&["f_a"], "Platform Engineer at Globex since 2019."),
                item(&["f_c"], "Built a Rust pipeline on AWS Lambda."),
                item(&[], "Strong communicator."),
                item(&["f_zzz"], "Led teams."),
            ],
            vec![item(&[], "I led the Terraform rollout at Initech.")],
        );
        let flags = check_tailor(&out, &offered(), "Acme", "Staff Engineer");
        let reasons: Vec<String> = flags
            .iter()
            .map(|f| format!("{}: {}", f.doc, f.reason))
            .collect();
        assert_eq!(
            reasons,
            [
                "resume: not in the cited facts: 45",
                "resume: not in the cited facts: 2019, Globex",
                "resume: not in the cited facts: AWS, Lambda",
                "resume: cites no fact",
                "resume: cites f_zzz, which is not one of the offered facts",
                "cover_letter: states facts but cites none: Terraform, Initech",
            ],
            "{flags:#?}"
        );
    }

    #[test]
    fn a_fact_from_another_item_does_not_count() {
        // Kubernetes is offered (f_b) but this item cites only f_c.
        let out = output(
            vec![item(&["f_c"], "Built a Rust pipeline on Kubernetes.")],
            vec![item(&[], "Hello,")],
        );
        let flags = check_tailor(&out, &offered(), "Acme", "Staff Engineer");
        assert_eq!(flags.len(), 1);
        assert_eq!(flags[0].reason, "not in the cited facts: Kubernetes");
    }

    #[test]
    fn titles_may_only_name_the_job_and_offered_facts() {
        let mut out = output(
            vec![item(&["f_b"], "Migrated 40 services.")],
            vec![item(&[], "Hello,")],
        );
        out.resume.title = "Resume for Globex".into();
        let flags = check_tailor(&out, &offered(), "Acme", "Staff Engineer");
        assert_eq!(flags.len(), 1);
        assert_eq!(flags[0].reason, "title names Globex");
    }

    #[test]
    fn token_extraction() {
        assert_eq!(
            numbers("$2,000 and 3.5x in 2021, v2."),
            ["2000", "3.5", "2021", "2"]
        );
        assert_eq!(
            names("Led the PostgreSQL move. Then iOS and AWS work at Acme's lab."),
            ["PostgreSQL", "iOS", "AWS", "Acme"]
        );
    }
}
