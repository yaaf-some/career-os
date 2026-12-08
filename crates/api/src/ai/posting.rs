//! Deterministic posting clean-up before a posting reaches the model (local AI):
//! drop EEO, benefits, about-us, privacy and how-to-apply blocks, drop repeated
//! lines, and cap the length. Lines that mention pay are always kept.

use std::collections::HashSet;

use super::AiTask;

/// The posting budget for most tasks: about 1.5k tokens.
pub const POSTING_CAP_CHARS: usize = 6_000;

/// The budget for `jd-extract` (fit engine): about 3k tokens. The row records `truncated`.
pub const EXTRACT_POSTING_CAP_CHARS: usize = 12_000;

/// The posting budget for a task.
pub fn posting_cap(task: AiTask) -> usize {
    match task {
        AiTask::JdExtract => EXTRACT_POSTING_CAP_CHARS,
        _ => POSTING_CAP_CHARS,
    }
}

/// Headings that open a block the model does not need.
const BOILERPLATE_HEADINGS: &[&str] = &[
    "benefits",
    "perks",
    "about us",
    "about the company",
    "who we are",
    "our values",
    "our culture",
    "life at",
    "why join",
    "why work",
    "what we offer",
    "equal opportunity",
    "equal employment",
    "eeo",
    "diversity",
    "privacy",
    "how to apply",
    "application process",
    "accommodation",
    "e-verify",
    "disclaimer",
];

/// Headings that start a block worth keeping (they end a skipped block).
const KEEP_HEADINGS: &[&str] = &[
    "responsibilit",
    "requirement",
    "qualification",
    "what you",
    "you will",
    "you'll",
    "about the role",
    "the role",
    "role overview",
    "skills",
    "experience",
    "nice to have",
    "bonus",
    "preferred",
    "compensation",
    "salary",
    "pay",
    "location",
    "who you are",
    "tech stack",
    "our stack",
];

/// Single lines dropped wherever they appear.
const BOILERPLATE_PHRASES: &[&str] = &[
    "equal opportunity employer",
    "without regard to race",
    "reasonable accommodation",
    "e-verify",
    "privacy notice",
    "privacy policy",
    "applicant privacy",
];

/// Lines about pay survive inside a dropped block: comp is a fact we score.
fn mentions_pay(lower: &str) -> bool {
    lower.contains('$')
        || lower.contains("salary")
        || lower.contains("compensation")
        || lower.contains("pay range")
        || lower.contains("base pay")
}

/// A short line that reads like a section heading.
fn heading_text(line: &str) -> Option<String> {
    let t = line
        .trim()
        .trim_start_matches('#')
        .trim()
        .trim_matches('*')
        .trim();
    if t.is_empty() || t.chars().count() > 60 || t.split_whitespace().count() > 7 {
        return None;
    }
    let ends_colon = t.ends_with(':');
    let ends_sentence = t.ends_with('.') || t.ends_with('!') || t.ends_with('?');
    let starts_upper = t.chars().next().is_some_and(|c| c.is_uppercase());
    (ends_colon || (!ends_sentence && starts_upper) || line.trim_start().starts_with('#'))
        .then(|| t.trim_end_matches(':').to_lowercase())
}

fn matches_any(text: &str, list: &[&str]) -> bool {
    list.iter().any(|k| {
        if k.len() <= 4 {
            // Short keys (`eeo`, `pay`) must be whole words.
            text.split(|c: char| !c.is_alphanumeric() && c != '-')
                .any(|w| w == *k)
        } else {
            text.contains(k)
        }
    })
}

/// The posting without boilerplate blocks, repeated lines or blank runs.
pub fn strip_boilerplate(text: &str) -> String {
    let mut out: Vec<&str> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut skipping = false;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            if out.last().is_some_and(|l| !l.is_empty()) {
                out.push("");
            }
            continue;
        }
        let lower = line.to_lowercase();
        if let Some(h) = heading_text(line) {
            if matches_any(&h, BOILERPLATE_HEADINGS) && !matches_any(&h, KEEP_HEADINGS) {
                skipping = true;
                continue;
            }
            if skipping && (matches_any(&h, KEEP_HEADINGS) || line.ends_with(':')) {
                skipping = false;
            }
        }
        if skipping && !mentions_pay(&lower) {
            continue;
        }
        if BOILERPLATE_PHRASES.iter().any(|p| lower.contains(p)) {
            continue;
        }
        if !seen.insert(lower) {
            continue;
        }
        out.push(line);
    }
    while out.last().is_some_and(|l| l.is_empty()) {
        out.pop();
    }
    out.join("\n")
}

/// A posting after clean-up and the cap.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prepared {
    pub text: String,
    /// True when the cap cut text that was left after clean-up.
    pub truncated: bool,
}

/// Stripped and capped at `cap` characters (on a line boundary when possible).
pub fn prepare_capped(text: &str, cap: usize) -> Prepared {
    let stripped = strip_boilerplate(text);
    if stripped.chars().count() <= cap {
        return Prepared {
            text: stripped,
            truncated: false,
        };
    }
    let cut: String = stripped.chars().take(cap).collect();
    let text = match cut.rfind('\n') {
        Some(at) if at > cap / 2 => cut[..at].to_string(),
        _ => cut,
    };
    Prepared {
        text,
        truncated: true,
    }
}

/// `prepare_capped` without the flag.
pub fn prepare(text: &str, cap: usize) -> String {
    prepare_capped(text, cap).text
}

#[cfg(test)]
mod tests {
    use super::*;

    const POSTING: &str = "Senior Platform Engineer\n\
        We are hiring a platform engineer.\n\
        \n\
        Responsibilities:\n\
        - Run Kubernetes clusters\n\
        - Run Kubernetes clusters\n\
        \n\
        Requirements\n\
        - 5+ years with Go\n\
        \n\
        Benefits\n\
        - Unlimited PTO\n\
        - Gym stipend\n\
        - Salary range: $150,000 - $190,000\n\
        \n\
        About Us\n\
        Example Co makes widgets for everyone.\n\
        \n\
        Nice to have:\n\
        - Rust\n\
        \n\
        Example Co is an equal opportunity employer and considers applicants without regard to race.\n\
        How to apply\n\
        Send your CV to the portal.\n";

    #[test]
    fn boilerplate_goes_requirements_and_pay_stay() {
        let out = strip_boilerplate(POSTING);
        for kept in [
            "Senior Platform Engineer",
            "Responsibilities:",
            "- Run Kubernetes clusters",
            "- 5+ years with Go",
            "Salary range: $150,000 - $190,000",
            "Nice to have:",
            "- Rust",
        ] {
            assert!(out.contains(kept), "missing {kept:?} in:\n{out}");
        }
        for dropped in [
            "Unlimited PTO",
            "Gym stipend",
            "makes widgets",
            "equal opportunity",
            "Send your CV",
        ] {
            assert!(!out.contains(dropped), "kept {dropped:?} in:\n{out}");
        }
        assert_eq!(out.matches("Run Kubernetes clusters").count(), 1);
        assert!(!out.contains("\n\n\n"));
    }

    #[test]
    fn prepare_caps_on_a_line_boundary() {
        let long = (0..500)
            .map(|i| format!("- requirement number {i}"))
            .collect::<Vec<_>>()
            .join("\n");
        let out = prepare(&long, 1_000);
        assert!(out.chars().count() <= 1_000);
        assert!(out.ends_with(|c: char| c.is_ascii_digit()));
        assert_eq!(prepare("short", 1_000), "short");
    }

    #[test]
    fn jd_extract_gets_twice_the_budget_and_reports_the_cut() {
        let long = (0..400)
            .map(|i| format!("- requirement number {i}"))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(long.chars().count() > POSTING_CAP_CHARS);
        assert!(long.chars().count() < EXTRACT_POSTING_CAP_CHARS);
        assert_eq!(posting_cap(AiTask::JdExtract), 12_000);
        for task in [
            AiTask::JobScore,
            AiTask::JobEval,
            AiTask::Tailor,
            AiTask::DocDigest,
        ] {
            assert_eq!(posting_cap(task), 6_000);
        }

        let extract = prepare_capped(&long, posting_cap(AiTask::JdExtract));
        assert!(!extract.truncated);
        assert_eq!(extract.text.lines().count(), 400);

        let score = prepare_capped(&long, posting_cap(AiTask::JobScore));
        assert!(score.truncated);
        assert!(score.text.chars().count() <= POSTING_CAP_CHARS);

        let short = prepare_capped("Short posting", 6_000);
        assert_eq!(
            short,
            Prepared {
                text: "Short posting".into(),
                truncated: false
            }
        );
    }
}
