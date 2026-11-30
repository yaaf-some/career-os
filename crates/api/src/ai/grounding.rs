//! The fact-ID gate for tailoring (EVO-10). Every resume item cites fact ids
//! that were offered to this run, and the text may only say what those facts
//! say. It is a closed vocabulary: each word must be in the cited facts (plural
//! and tense may differ) or on a short list of words that claim nothing. Each
//! number, in digits or words, must be in a cited fact, and one fact must say
//! all of a clause (split at punctuation, "and", "as", "where", "while").
//! Cover letters may also name the target company and title, in a sentence
//! about the application. A skill said with a level ("strong", "some") needs
//! one cited fact with both. A miss becomes a flag, and a flagged run creates
//! no Docs.
//!
//! What it catches: any added employer, title, date, number, technology,
//! quality, preference or promise, whether or not the posting suggested it.
//! What it does not: true parts put together across a clause break ("At Hooli,
//! I operated 12 clusters"), one fact's own words rearranged ("from 35 minutes
//! to 4 hours"), a qualifier left out, and a lone "one".

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{
    claims::{stem, tokenize, Kind, Number, Token},
    facts::Fact,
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

/// Words that claim nothing about the candidate, matched exactly. Before adding
/// one, check that no sentence becomes a new claim because of it. Left out on
/// purpose: words that say how ("using", "via", "through"), how much ("over",
/// "more", "many", "all", "deep", "strong"), when ("since", "currently",
/// "present", month names), that deny ("no", "not"), or that rank ("lead",
/// "manager", "team").
const GLUE: &str = "\
a an the and or but nor so as at by for from in into of on onto to with within until \
also additionally furthermore moreover then here there where when while which who \
i i'm i've i'd i'll me my we our us it its this that these those you your \
am is are was were be been being have has had having do does did will would can could both \
role position job opening opportunity application apply applying applied candidacy \
write writing express expressing interest interested consider consideration \
thank thanks time reading welcome chance discuss discussing look looking forward hear hearing like \
experience experiences background skill skills work worked working career tenure during \
include includes included including bring brings bringing gain gained serve served serving \
one";

/// Words that place something in time. They claim nothing only in a sentence
/// that states a year, which is checked like any number.
const TIME_ORDER: &str = "previously previous prior earlier recently";

/// Phrases whose first words claim nothing only inside the phrase.
const GLUE_PHRASES: &[&[&str]] = &[&["as", "well", "as"], &["such", "as"]];

/// Extra words for a greeting ("Dear Hiring Manager,").
const SALUTATION: &str = "dear hello hi hiring manager managers team recruiter recruiting \
committee sir madam";
const SALUTATION_MAX_WORDS: usize = 10;

/// Extra words for a closing that is nothing else ("Best regards,").
const SIGN_OFF: &str = "sincerely regards best kind warm warmly yours truly thank thanks you";
const SIGN_OFF_MAX_WORDS: usize = 4;

/// Extra words for a section heading, which cites nothing.
const HEADING: &str = "professional work experience employment history summary profile skills \
technical core key selected relevant additional project projects achievements highlights \
background education and";

/// Extra words for a document title.
const TITLE: &str = "resume cover letter application for";

/// A sentence with one of these is about the application, so it may name the
/// target company and title. Anywhere else, "at <target company>" would claim
/// a job the candidate never had.
const ABOUT_APPLICATION: &str = "role position job opening opportunity application apply \
applying candidacy interest interested dear";

/// Words that rank a skill. A fact labelled with one ("Some production:
/// Python") makes what follows the label a ranked skill.
const LEVELS: &str = "strong solid expert advanced proficient production hands some familiar \
familiarity basic intermediate learning";

/// May sit inside one level ("working hands-on").
const LEVEL_JOINERS: &str = "working on";

fn listed(list: &str, word: &str) -> bool {
    list.split_whitespace().any(|w| w == word)
}

/// The words and numbers a source states.
#[derive(Default)]
struct Support {
    words: HashSet<String>,
    numbers: Vec<Number>,
}

impl Support {
    fn of(text: &str) -> Self {
        let mut out = Self::default();
        for token in tokenize(text) {
            match token.kind {
                Kind::Word(w) => {
                    out.words.insert(stem(&w));
                }
                Kind::Number(n) => out.numbers.push(n),
            }
        }
        out
    }

    fn has_word(&self, word: &str) -> bool {
        self.words.contains(&stem(word))
    }

    fn has_number(&self, n: &Number) -> bool {
        self.numbers.iter().any(|have| n.backed_by(have))
    }
}

/// Splits after `.`, `!` or `?` followed by space, so "Node.js" and "3.5" stay
/// whole.
fn sentences(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut chars = text.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if matches!(c, '.' | '!' | '?') && chars.peek().is_none_or(|(_, n)| n.is_whitespace()) {
            out.push(&text[start..i + c.len_utf8()]);
            start = i + c.len_utf8();
        }
    }
    out.push(&text[start..]);
    out.retain(|s| !s.trim().is_empty());
    out
}

/// Positions of the words that are part of a `GLUE_PHRASES` phrase.
fn phrase_words(tokens: &[Token]) -> HashSet<usize> {
    let is = |i: usize, word: &str| matches!(tokens.get(i).map(|t| &t.kind), Some(Kind::Word(w)) if w == word);
    let mut out = HashSet::new();
    for at in 0..tokens.len() {
        for phrase in GLUE_PHRASES {
            if phrase.iter().enumerate().all(|(k, w)| is(at + k, w)) {
                out.extend(at..at + phrase.len());
            }
        }
    }
    out
}

/// Words that start a new clause inside a sentence, besides punctuation.
const CLAUSE_BREAKS: &str = "and or as where while";

/// A clause is one statement, so one fact must say all of it: every word and
/// number in `claims` together. Without this, true words from two facts make a
/// new claim ("led" from one, "the team of 6" from another).
fn one_source_says(claims: &[&Token], sources: &[&Support]) -> bool {
    claims.len() < 2
        || sources.iter().any(|source| {
            claims.iter().all(|t| match &t.kind {
                Kind::Word(w) => source.has_word(w),
                Kind::Number(n) => source.has_number(n),
            })
        })
}

/// The stems of each skill the offered facts rank, from `Level: skill` and the
/// grouped `Level: group: skill, skill`.
fn ranked_skills(offered: &[Fact]) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = Vec::new();
    for fact in offered {
        let Some((label, rest)) = fact.text.split_once(": ") else {
            continue;
        };
        if !tokenize(label)
            .iter()
            .any(|t| matches!(&t.kind, Kind::Word(w) if listed(LEVELS, w)))
        {
            continue;
        }
        let skills = rest.rsplit_once(": ").map_or(rest, |(_, skills)| skills);
        for skill in skills.split([',', ';', '(', ')']) {
            let stems: Vec<String> = tokenize(skill)
                .into_iter()
                .filter_map(|t| match t.kind {
                    Kind::Word(w) => Some(stem(&w)),
                    Kind::Number(_) => None,
                })
                .collect();
            if !stems.is_empty() && !out.contains(&stems) {
                out.push(stems);
            }
        }
    }
    out
}

/// Skills a sentence ranks in a way no single source does ("strong ... Python"
/// from "Strong production: Rust" and "Some production: Python"). A skill takes
/// the level before it, or the first one after it.
fn misranked(tokens: &[Token], skills: &[Vec<String>], sources: &[&Support]) -> Vec<String> {
    let word = |i: usize| match &tokens[i].kind {
        Kind::Word(w) => Some(w.as_str()),
        Kind::Number(_) => None,
    };
    // Each level: where it starts and its words.
    let mut levels: Vec<(usize, Vec<&str>)> = Vec::new();
    let mut open = false;
    for i in 0..tokens.len() {
        match word(i) {
            Some(w) if listed(LEVELS, w) => {
                match levels.last_mut() {
                    Some((_, words)) if open => words.push(w),
                    _ => levels.push((i, vec![w])),
                }
                open = true;
            }
            Some(w) if listed(LEVEL_JOINERS, w) => {}
            _ => open = false,
        }
    }
    let Some((_, first)) = levels.first() else {
        return Vec::new();
    };
    let stems: Vec<Option<String>> = (0..tokens.len()).map(|i| word(i).map(stem)).collect();
    let mut out = Vec::new();
    for skill in skills {
        for at in 0..tokens.len() {
            let here = skill
                .iter()
                .enumerate()
                .all(|(k, s)| stems.get(at + k).is_some_and(|t| t.as_ref() == Some(s)));
            if !here {
                continue;
            }
            let level = levels
                .iter()
                .rev()
                .find(|(start, _)| *start < at)
                .map_or(first, |(_, words)| words);
            let backed = sources.iter().any(|source| {
                skill.iter().all(|s| source.words.contains(s))
                    && level.iter().all(|w| source.has_word(w))
            });
            if !backed {
                let name: Vec<&str> = tokens[at..at + skill.len()]
                    .iter()
                    .map(|t| t.shown.as_str())
                    .collect();
                push_unique(
                    &mut out,
                    format!("{} as {}", name.join(" "), level.join(" ")),
                );
            }
        }
    }
    out
}

/// What one text states that its sources do not.
#[derive(Default)]
struct Misses {
    /// Numbers, then words, that no source has.
    missing: Vec<String>,
    /// Clauses whose parts the sources have, but never together.
    mixed: Vec<String>,
    /// Skills given a level their fact does not give them.
    ranked: Vec<String>,
}

fn push_unique(list: &mut Vec<String>, value: String) {
    if !list.iter().any(|v| v.eq_ignore_ascii_case(&value)) {
        list.push(value);
    }
}

/// Compares `text` with `facts` (one `Support` per fact). `extra` lists more
/// words that claim nothing here. `target` also supports sentences about the
/// application, or every sentence when `target_anywhere`. `by_clause` asks for
/// one fact behind each clause; headings and titles skip it.
fn compare(
    text: &str,
    facts: &[&Support],
    extra: &str,
    target: Option<&Support>,
    target_anywhere: bool,
    skills: &[Vec<String>],
    by_clause: bool,
) -> Misses {
    let mut ranked = Vec::new();
    let mut numbers = Vec::new();
    let mut words = Vec::new();
    let mut mixed = Vec::new();
    for sentence in sentences(text) {
        let tokens = tokenize(sentence);
        let about_application = target_anywhere
            || tokens
                .iter()
                .any(|t| matches!(&t.kind, Kind::Word(w) if listed(ABOUT_APPLICATION, w)));
        let mut sources: Vec<&Support> = facts.to_vec();
        sources.extend(target.filter(|_| about_application));

        let word_count = tokens.len();
        let first_is_greeting = matches!(
            tokens.first().map(|t| &t.kind),
            Some(Kind::Word(w)) if matches!(w.as_str(), "dear" | "hello" | "hi")
        );
        let greeting = first_is_greeting && word_count <= SALUTATION_MAX_WORDS;
        let sign_off = word_count <= SIGN_OFF_MAX_WORDS
            && tokens
                .iter()
                .all(|t| matches!(&t.kind, Kind::Word(w) if listed(SIGN_OFF, w)));
        let in_phrase = phrase_words(&tokens);
        let dated = tokens
            .iter()
            .any(|t| matches!(&t.kind, Kind::Number(n) if n.year));
        for value in misranked(&tokens, skills, &sources) {
            push_unique(&mut ranked, value);
        }

        // The current clause's words and numbers that only a fact can back.
        let mut clause: Vec<&Token> = Vec::new();
        let mut close = |clause: &mut Vec<&Token>| {
            if by_clause && !one_source_says(clause, facts) {
                let said: Vec<&str> = clause.iter().map(|t| t.shown.as_str()).collect();
                push_unique(&mut mixed, said.join(" "));
            }
            clause.clear();
        };
        for (i, token) in tokens.iter().enumerate() {
            let breaks = matches!(&token.kind, Kind::Word(w) if listed(CLAUSE_BREAKS, w));
            if token.starts_clause || breaks {
                close(&mut clause);
            }
            let from_target = |backs: &dyn Fn(&Support) -> bool| {
                target.filter(|_| about_application).is_some_and(backs)
            };
            match &token.kind {
                Kind::Word(word) => {
                    // "Most recently": "most" is free only as part of it.
                    let before_recently = word == "most"
                        && matches!(
                            tokens.get(i + 1).map(|t| &t.kind),
                            Some(Kind::Word(next)) if next == "recently"
                        );
                    let claims_nothing = listed(GLUE, word)
                        || listed(extra, word)
                        || (dated && (before_recently || listed(TIME_ORDER, word)))
                        || in_phrase.contains(&i)
                        || (greeting && listed(SALUTATION, word))
                        || sign_off;
                    if claims_nothing {
                        continue;
                    }
                    if !sources.iter().any(|s| s.has_word(word)) {
                        push_unique(&mut words, token.shown.clone());
                    } else if !from_target(&|t| t.has_word(word)) {
                        clause.push(token);
                    }
                }
                Kind::Number(n) => {
                    if !sources.iter().any(|s| s.has_number(n)) {
                        push_unique(&mut numbers, token.shown.clone());
                    } else if !from_target(&|t| t.has_number(n)) {
                        clause.push(token);
                    }
                }
            }
        }
        close(&mut clause);
    }
    numbers.extend(words);
    Misses {
        missing: numbers,
        mixed,
        ranked,
    }
}

/// Most words one reason lists.
const REASON_WORDS: usize = 12;

fn list_words(words: &[String]) -> String {
    let shown = words[..words.len().min(REASON_WORDS)].join(", ");
    match words.len().checked_sub(REASON_WORDS) {
        Some(more) if more > 0 => format!("{shown} and {more} more"),
        _ => shown,
    }
}

fn short(text: &str) -> String {
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() <= 120 {
        one_line
    } else {
        format!("{}\u{2026}", one_line.chars().take(119).collect::<String>())
    }
}

/// True when a held draft would pass if every item cited every offered fact:
/// the words and numbers were there and each clause had one fact behind it.
/// An upper bound on "held for citations only": it does not show that the
/// model meant that fact.
pub fn citations_alone_would_pass(
    out: &TailorOutput,
    offered: &[Fact],
    company: &str,
    title: &str,
) -> bool {
    let every_id: Vec<String> = offered.iter().map(|f| f.id.clone()).collect();
    let mut cites_all = out.clone();
    for item in cites_all
        .resume
        .sections
        .iter_mut()
        .flat_map(|s| &mut s.items)
        .chain(&mut cites_all.cover_letter.paragraphs)
    {
        item.fact_ids.clone_from(&every_id);
    }
    check_tailor(&cites_all, offered, company, title).is_empty()
}

/// Checks a tailor output against the facts offered to the run.
pub fn check_tailor(
    out: &TailorOutput,
    offered: &[Fact],
    company: &str,
    title: &str,
) -> Vec<GroundingFlag> {
    let by_id: HashMap<&str, Support> = offered
        .iter()
        .map(|f| (f.id.as_str(), Support::of(&f.text)))
        .collect();
    let target = Support::of(&format!("{company}\n{title}"));
    let skills = ranked_skills(offered);
    let mut flags = Vec::new();
    let mut flag = |doc: &str, text: &str, reason: String| {
        flags.push(GroundingFlag {
            doc: doc.into(),
            item: short(text),
            reason,
        })
    };

    let mut check_item = |doc: &str, item: &TailorItem, cover: bool| {
        let text = item.text.trim();
        if text.is_empty() {
            return;
        }
        let mut cited = Vec::new();
        for id in &item.fact_ids {
            match by_id.get(id.trim()) {
                Some(f) => cited.push(f),
                None => flag(
                    doc,
                    text,
                    format!("cites a fact id this run did not offer ({})", id.trim()),
                ),
            }
        }
        let uncited = item.fact_ids.is_empty();
        if uncited && !cover {
            flag(doc, text, "cites no fact".into());
            return;
        }
        let misses = compare(
            text,
            &cited,
            "",
            cover.then_some(&target),
            false,
            &skills,
            true,
        );
        if !misses.missing.is_empty() {
            let why = if uncited {
                "states facts but cites none"
            } else {
                "not in the cited facts"
            };
            flag(doc, text, format!("{why}: {}", list_words(&misses.missing)));
        }
        // A word no cited fact has is already reported above.
        if !misses.missing.is_empty() {
            return;
        }
        if !misses.ranked.is_empty() {
            flag(
                doc,
                text,
                format!(
                    "no cited fact gives the skill that level: {}",
                    list_words(&misses.ranked)
                ),
            );
        } else if !misses.mixed.is_empty() {
            flag(
                doc,
                text,
                format!("no one cited fact says all of: {}", misses.mixed.join("; ")),
            );
        }
    };

    for item in out.resume.sections.iter().flat_map(|s| &s.items) {
        check_item("resume", item, false);
    }
    for p in &out.cover_letter.paragraphs {
        check_item("cover_letter", p, true);
    }

    // Headings and titles cite nothing: they may draw on any offered fact.
    let all_offered: Vec<&Support> = by_id.values().collect();
    for heading in out
        .resume
        .sections
        .iter()
        .filter(|s| s.items.iter().any(|i| !i.text.trim().is_empty()))
        .map(|s| s.heading.as_str())
    {
        let misses = compare(heading, &all_offered, HEADING, None, false, &[], false);
        if !misses.missing.is_empty() {
            flag(
                "resume",
                heading,
                format!("heading says {}", list_words(&misses.missing)),
            );
        }
    }
    for (doc, t) in [
        ("resume", &out.resume.title),
        ("cover_letter", &out.cover_letter.title),
    ] {
        let misses = compare(t, &all_offered, TITLE, Some(&target), true, &[], false);
        if !misses.missing.is_empty() {
            flag(
                doc,
                t,
                format!("title says {}", list_words(&misses.missing)),
            );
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
            fact("f_tf", "Strong production: Terraform"),
            fact("f_py", "Some production: Python"),
            fact(
                "f_ts",
                "Working hands-on: languages: TypeScript, Apache Kafka",
            ),
            fact(
                "f_ops",
                "Operated 12 Kubernetes clusters serving 40 internal teams.",
            ),
            fact(
                "f_oncall",
                "Ran the on-call rotation for a team of 6 engineers.",
            ),
            fact("f_years", "Years of professional experience: 7."),
            fact("f_auth", "Authorized to work in the United States."),
            fact("f_remote", "Prefers remote roles."),
            // The app offers its meta facts, such as this one, to every run.
            fact("f_target", "Target roles: Principal Engineer"),
            fact(
                "f_js",
                "Wrote the JavaScript widgets for the MongoDB admin page.",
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
                    heading: "Professional Experience".into(),
                    items: resume,
                }],
            },
            cover_letter: TailorCover {
                title: "Cover Letter \u{2014} Acme".into(),
                paragraphs: cover,
            },
        }
    }

    fn reasons(out: &TailorOutput) -> Vec<String> {
        check_tailor(out, &offered(), "Acme", "Staff Engineer")
            .into_iter()
            .map(|f| format!("{}: {}", f.doc, f.reason))
            .collect()
    }

    /// The reasons for one cover letter paragraph.
    fn cover(ids: &[&str], text: &str) -> Vec<String> {
        reasons(&output(
            vec![item(&["f_b"], "Migrated 40 services.")],
            vec![item(ids, text)],
        ))
    }

    #[track_caller]
    fn assert_passes(ids: &[&str], text: &str) {
        let got = cover(ids, text);
        assert!(got.is_empty(), "{text}: {got:#?}");
    }

    /// Held, and the reason names every word in `names`.
    #[track_caller]
    fn assert_held(ids: &[&str], text: &str, names: &[&str]) {
        let got = cover(ids, text).join("\n");
        assert!(!got.is_empty(), "passed: {text}");
        for name in names {
            assert!(got.contains(name), "{text}: {name} not in {got}");
        }
    }

    #[test]
    fn clean_output_has_no_flags() {
        let out = output(
            vec![
                item(&["f_a"], "Platform Engineer at Example Co, 2021 to 2024."),
                item(
                    &["f_b"],
                    "Migrated 40 services to Kubernetes and cut deploy time by 60 percent.",
                ),
                item(
                    &["f_c"],
                    "Build Rust pipelines handling 2000 events per second.",
                ),
            ],
            vec![
                item(&[], "Dear Hiring Team at Acme,"),
                item(
                    &[],
                    "I am writing to apply for the Staff Engineer role at Acme.",
                ),
                item(
                    &["f_years", "f_oncall"],
                    "I have seven years of professional experience. I also ran the \
                     on-call rotation for a team of six engineers.",
                ),
                item(&[], "Thank you for your time and consideration."),
                item(&[], "I look forward to hearing from you."),
                item(&[], "Best regards,"),
                item(&[], "Sincerely,"),
            ],
        );
        assert_eq!(reasons(&out), Vec::<String>::new());
    }

    #[test]
    fn invented_claims_and_bad_ids_are_flagged() {
        let out = output(
            vec![
                item(&["f_b"], "Migrated 45 services to Kubernetes."),
                item(&["f_a"], "Platform Engineer at Globex, 2019 to 2024."),
                item(&["f_c"], "Built a Rust pipeline on AWS Lambda."),
                item(&[], "Strong communicator."),
                item(&["f_zzz"], "Migrated services."),
            ],
            vec![item(&[], "I led the Terraform rollout at Initech.")],
        );
        assert_eq!(
            reasons(&out),
            [
                "resume: not in the cited facts: 45",
                "resume: not in the cited facts: 2019, Globex",
                "resume: not in the cited facts: AWS, Lambda",
                "resume: cites no fact",
                "resume: cites a fact id this run did not offer (f_zzz)",
                "resume: not in the cited facts: Migrated, services",
                "cover_letter: states facts but cites none: led, Terraform, rollout, Initech",
            ]
        );
    }

    /// Miss 1 of the 2026-11-30 real-model run: the posting's "Terraform
    /// modules" passed because only "Terraform" was compared.
    #[test]
    fn regression_a_detail_borrowed_from_the_posting_is_held() {
        assert_held(
            &["f_ops", "f_tf"],
            "I operated 12 Kubernetes clusters and managed infrastructure using Terraform modules.",
            &["managed", "infrastructure", "using", "modules"],
        );
        assert_held(
            &["f_tf"],
            "Strong production: Terraform modules",
            &["modules"],
        );
        // The method alone is a claim too: no fact says the clusters used it.
        assert_held(
            &["f_ops", "f_tf"],
            "I operated 12 Kubernetes clusters using Terraform.",
            &["using"],
        );
    }

    /// Miss 2: a willingness no fact states, all in lowercase words.
    #[test]
    fn regression_an_unstated_preference_or_promise_is_held() {
        assert_held(
            &["f_auth", "f_remote"],
            "I am authorized to work in the United States and prefer remote roles, though I am \
             open to discussing hybrid arrangements that align with my professional preferences.",
            &["open", "hybrid", "arrangements"],
        );
        for (text, word) in [
            ("I am willing to relocate.", "relocate"),
            ("I am available to start immediately.", "immediately"),
            ("I would not need sponsorship.", "sponsorship"),
            ("I am happy to travel.", "travel"),
            ("My salary expectations are flexible.", "flexible"),
        ] {
            assert_held(&[], text, &[word]);
        }
    }

    /// Miss 3, found while replaying that run: "shared by eight engineers" came
    /// from the posting and passed, because only digits were compared.
    #[test]
    fn regression_numbers_written_as_words_are_checked() {
        assert_held(
            &["f_years", "f_oncall"],
            "I would take part in an on-call rotation of eight engineers.",
            &["eight"],
        );
        assert_held(&["f_years"], "I have ten years of experience.", &["ten"]);
        assert_held(
            &["f_years"],
            "I have over a decade of experience.",
            &["over", "decade"],
        );
        assert_held(
            &["f_oncall"],
            "I ran a rotation of a dozen engineers.",
            &["dozen"],
        );
        assert_held(
            &["f_ops"],
            "Operated twenty-five clusters.",
            &["twenty five"],
        );
        assert_held(
            &["f_c"],
            "Handled two million events per second.",
            &["two million"],
        );
        assert_held(&["f_ops"], "Operated dozens of clusters.", &["dozens"]);
        // The same value in words is the same fact, in either direction.
        assert_passes(
            &["f_years"],
            "I have seven years of professional experience.",
        );
        assert_passes(&["f_ops"], "I operated twelve Kubernetes clusters.");
        assert_passes(
            &["f_c"],
            "I built a pipeline handling two thousand events per second.",
        );
        assert_passes(&["f_b"], "I migrated forty services.");
    }

    #[test]
    fn true_parts_of_two_facts_may_not_share_a_clause() {
        // Every word and number below is in the cited facts.
        for (ids, text, said) in [
            (
                &["f_ops", "f_oncall"][..],
                "I ran a team of 12 engineers.",
                "ran team 12 engineers",
            ),
            (
                &["f_years", "f_c"][..],
                "I have 7 years of Rust.",
                "7 years Rust",
            ),
            (
                &["f_ops", "f_oncall"][..],
                "I ran 6 Kubernetes clusters.",
                "ran 6 Kubernetes clusters",
            ),
            (
                &["f_b", "f_oncall"][..],
                "I led the team of 6 engineers.",
                "",
            ),
            (
                &["f_ops", "f_tf"][..],
                "I operated 12 Kubernetes clusters with Terraform.",
                "operated 12 Kubernetes clusters Terraform",
            ),
            (
                &["f_b", "f_oncall"][..],
                "I migrated the on-call rotation to Kubernetes.",
                "migrated call rotation Kubernetes",
            ),
            (
                &["f_a", "f_c"][..],
                "I built a Rust pipeline at Example Co.",
                "built Rust pipeline Example Co",
            ),
        ] {
            let got = cover(ids, text).join("\n");
            if said.is_empty() {
                // "led" is in no cited fact here, which is reported first.
                assert!(got.contains("led"), "{text}: {got}");
            } else {
                assert_eq!(
                    got,
                    format!("cover_letter: no one cited fact says all of: {said}"),
                    "{text}"
                );
            }
        }
        // Each clause with its own fact passes.
        assert_passes(
            &["f_a", "f_oncall", "f_ops"],
            "As a Platform Engineer at Example Co, I ran the on-call rotation for a team of 6 \
             engineers and operated 12 Kubernetes clusters serving 40 internal teams.",
        );
        assert_passes(
            &["f_tf", "f_py"],
            "I have experience with Terraform and Python.",
        );
    }

    /// A draft of the 2026-11-30 run of this check passed "strong production
    /// skills in Rust, ..., Python, and Kafka" over "Some production: Python":
    /// every word was in a cited fact.
    #[test]
    fn regression_a_skill_may_not_borrow_another_skills_level() {
        let held = |ids: &[&str], text: &str, said: &str| {
            assert_eq!(
                cover(ids, text),
                [format!(
                    "cover_letter: no cited fact gives the skill that level: {said}"
                )],
                "{text}"
            );
        };
        held(
            &["f_tf", "f_py"],
            "I have strong production skills in Terraform and Python.",
            "Python as strong production",
        );
        held(
            &["f_tf", "f_py"],
            "I have Python skills that are strong, and Terraform.",
            "Python as strong",
        );
        held(
            &["f_tf", "f_ts"],
            "I have production experience with Terraform and Apache Kafka.",
            "Apache Kafka as production",
        );
        held(
            &["f_ts", "f_py"],
            "I have hands-on experience with Python.",
            "Python as hands",
        );
        assert_passes(
            &["f_tf", "f_py"],
            "I have strong production skills in Terraform, as well as some production experience with Python.",
        );
        assert_passes(
            &["f_ts"],
            "I have working hands-on experience with TypeScript and Apache Kafka.",
        );
        assert_passes(
            &["f_py", "f_tf"],
            "Some production: Python. Strong production: Terraform.",
        );
        // No level, no check.
        assert_passes(
            &["f_tf", "f_py"],
            "I have experience with Terraform and Python.",
        );
    }

    #[test]
    fn units_dates_and_look_alike_names_are_held() {
        assert_held(&["f_b"], "Migrated 60 services.", &["60"]);
        assert_held(&["f_b"], "Migrated 40% of services.", &["40%"]);
        assert_held(&["f_c"], "Handling $2,000 events.", &["$2,000"]);
        assert_held(&["f_oncall"], "A team of 6+ engineers.", &["6+"]);
        assert_held(
            &["f_a"],
            "Platform Engineer, 2021 to present.",
            &["present"],
        );
        assert_held(&["f_a"], "Platform Engineer since 2021.", &["since"]);
        assert_held(&["f_a"], "Platform Engineer from March 2021.", &["March"]);
        // Substrings used to pass: "Java" in "JavaScript", "Go" in "MongoDB".
        assert_held(&["f_js"], "I wrote Java widgets.", &["Java"]);
        assert_held(&["f_js"], "I wrote Go widgets.", &["Go"]);
        // A name at the start of a sentence used to read as an ordinary word.
        assert_held(&["f_c"], "Snowflake pipeline in Rust.", &["Snowflake"]);
        assert_held(&["f_b"], "I never migrated services.", &["never"]);
    }

    /// A draft of the 2026-11-30 run of this check passed "Most recently, I
    /// built an open source log router": no fact dates that project.
    #[test]
    fn regression_time_order_needs_a_year_in_the_sentence() {
        assert_held(
            &["f_c"],
            "Most recently, I built a Rust pipeline.",
            &["Most", "recently"],
        );
        assert_held(
            &["f_c"],
            "Previously, I built a Rust pipeline.",
            &["Previously"],
        );
        // The year may not come from the next sentence.
        assert_held(
            &["f_c", "f_a"],
            "Previously, I built a Rust pipeline. I was a Platform Engineer from 2021 to 2024.",
            &["Previously"],
        );
        assert_passes(
            &["f_a"],
            "Most recently, I was a Platform Engineer at Example Co from 2021 to 2024.",
        );
        assert_passes(&["f_a"], "Previously, I was a Platform Engineer from 2021.");
        assert_held(&["f_a"], "Most Platform Engineer work, 2021.", &["Most"]);
    }

    #[test]
    fn the_target_job_is_named_only_in_sentences_about_applying() {
        assert_passes(
            &[],
            "I am interested in the Staff Engineer position at Acme.",
        );
        assert_passes(
            &["f_b"],
            "I would bring my Kubernetes experience to the role at Acme.",
        );
        assert_held(&["f_b"], "At Acme, I migrated 40 services.", &["Acme"]);
        assert_held(
            &["f_b"],
            "As a Staff Engineer, I migrated 40 services.",
            &["Staff"],
        );
        // One sentence about applying does not cover the next.
        assert_held(
            &["f_b"],
            "I am applying for the role at Acme. As Staff Engineer I migrated 40 services.",
            &["Staff"],
        );
        // A resume item may never use them.
        let out = output(
            vec![item(&["f_b"], "Staff Engineer role: migrated services.")],
            vec![],
        );
        assert_eq!(
            reasons(&out),
            ["resume: not in the cited facts: Staff, Engineer"]
        );
    }

    #[test]
    fn greeting_and_sign_off_words_work_only_there() {
        assert_passes(&[], "Dear Hiring Manager,");
        assert_passes(&[], "Kind regards,");
        assert_held(&[], "I was a hiring manager.", &["manager"]);
        assert_held(
            &["f_b"],
            "I migrated services with the best team.",
            &["best", "team"],
        );
        assert_held(
            &[],
            "Dear Hiring Team, I am the best engineer you will ever meet here.",
            &["best"],
        );
    }

    #[test]
    fn a_fact_from_another_item_does_not_count() {
        // Kubernetes is offered (f_b) but this item cites only f_c.
        let out = output(
            vec![item(&["f_c"], "Built a Rust pipeline on Kubernetes.")],
            vec![item(&[], "Hello,")],
        );
        assert_eq!(
            reasons(&out),
            ["resume: not in the cited facts: Kubernetes"]
        );
    }

    #[test]
    fn titles_and_headings_may_only_name_the_job_and_offered_facts() {
        let mut out = output(
            vec![item(&["f_b"], "Migrated 40 services.")],
            vec![item(&[], "Hello,")],
        );
        out.resume.title = "Resume for Globex".into();
        out.resume.sections[0].heading = "Certified Terraform Expert".into();
        assert_eq!(
            reasons(&out),
            [
                "resume: heading says Certified, Expert",
                "resume: title says Globex",
            ]
        );
    }

    #[test]
    fn a_long_reason_is_shortened() {
        let got = cover(
            &[],
            "Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november.",
        );
        assert!(got[0].ends_with("lima and 2 more"), "{got:?}");
    }

    /// What the check cannot see. A change that catches one of these should move
    /// it into a test above and update ADR-007.
    #[test]
    fn known_limits_still_pass() {
        // True parts put together across a clause break: the wrong employer.
        assert_passes(
            &["f_a", "f_ops"],
            "At Example Co, I operated 12 Kubernetes clusters.",
        );
        assert_passes(
            &["f_ops", "f_tf"],
            "I operated Kubernetes clusters and Terraform.",
        );
        // One fact's own words, rearranged.
        assert_passes(
            &["f_b"],
            "I cut services by 40, migrating Kubernetes deploy time to 60%.",
        );
        // A role the candidate wants, claimed as one they held.
        assert_passes(
            &["f_target", "f_ops"],
            "As a Principal Engineer, I operated 12 Kubernetes clusters.",
        );
        // A qualifier left out.
        assert_passes(&["f_py"], "I have Python experience.");
        // A lone "one".
        assert_passes(&["f_oncall"], "I ran one on-call rotation.");
    }
}
