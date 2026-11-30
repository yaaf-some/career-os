//! Which employer a fact belongs to, read from the heading path in its
//! `section`. The grounding check uses it to hold text that restates one
//! employer's fact where another employer is named.
//!
//! An entry is a heading under `Experience` that stands for a job: one with a
//! year, or one with a role title and no dated heading below it. Its names are
//! the other parts of that heading and of those above it ("Initech" in
//! "Initech: Senior Platform Engineer (2021 to 2025)", or in `## Initech` over
//! a dated role). Role titles and dates are not names: a draft says them about
//! other things too. A fact under no entry, such as one directly under the
//! file's title, belongs to no employer.

use std::collections::{BTreeSet, HashMap};

use super::{
    claims::{tokenize, Kind, Token},
    facts::{Fact, PATH_SEP},
};

/// The dossier block whose headings are jobs.
const EXPERIENCE: &str = "Experience";

/// A heading part with one of these is a role title, not an employer.
const ROLE_NOUNS: &str = "engineer developer manager intern internship analyst administrator \
admin architect consultant specialist lead director technician scientist designer sre devops \
programmer associate assistant officer coordinator founder researcher student instructor \
teacher tutor volunteer contractor freelancer";

/// A heading part made only of these says when or how, not who.
const WHEN_OR_HOW: &str = "jan january feb february mar march apr april may jun june jul july \
aug august sep sept september oct october nov november dec december present current now to \
since until from remote hybrid onsite on site full part time contract freelance spring \
summer fall autumn winter";

/// Dropped from the end of a name, so "Initech" matches "Initech Inc".
const COMPANY_SUFFIXES: &str = "inc corp corporation llc ltd limited gmbh co company plc";

/// May stand between two employers named together ("at Initech and Hooli").
const LIST_JOINERS: &str = "and or at";

/// The entries a draft's words point at: indexes into the entry list.
pub type EntrySet = BTreeSet<usize>;

/// Where a sentence names one or more employers.
#[derive(Debug)]
pub struct Mention {
    pub start: usize,
    pub end: usize,
    pub entries: EntrySet,
    /// As written, for flag messages.
    pub shown: String,
}

fn listed(list: &str, word: &str) -> bool {
    list.split_whitespace().any(|w| w == word)
}

fn word(token: &Token) -> Option<&str> {
    match &token.kind {
        Kind::Word(w) => Some(w),
        Kind::Number(_) => None,
    }
}

fn words(text: &str) -> Vec<String> {
    tokenize(text)
        .iter()
        .filter_map(|t| word(t).map(str::to_string))
        .collect()
}

/// The parts of a heading, as their words.
fn parts(heading: &str) -> Vec<Vec<String>> {
    heading
        .replace(" at ", "|")
        .replace(" - ", "|")
        .split([':', '|', '(', ')', ',', '@', '\u{2013}', '\u{2014}'])
        .map(words)
        .filter(|w| !w.is_empty())
        .collect()
}

fn is_generic(part: &[String], generic: &str) -> bool {
    part.iter().all(|w| listed(generic, w))
}

fn is_role(part: &[String]) -> bool {
    part.iter()
        .any(|w| listed(ROLE_NOUNS, w) || listed(ROLE_NOUNS, w.trim_end_matches('s')))
}

fn has_year(heading: &str) -> bool {
    tokenize(heading)
        .iter()
        .any(|t| matches!(&t.kind, Kind::Number(n) if n.year))
}

/// True when `name` is written out in `tokens` from `at`.
fn written_at(tokens: &[Token], at: usize, name: &[String]) -> bool {
    name.iter()
        .enumerate()
        .all(|(k, w)| tokens.get(at + k).and_then(word) == Some(w.as_str()))
}

fn contains(haystack: &[String], needle: &[String]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// The headings above an experience fact, outermost first, each with the path
/// down to it.
fn job_headings(fact: &Fact) -> impl Iterator<Item = (&str, String)> {
    let mut headings = fact.section.split(PATH_SEP);
    let experience = headings.next() == Some(EXPERIENCE);
    let mut path = EXPERIENCE.to_string();
    headings.filter(move |_| experience).map(move |heading| {
        path.push_str(PATH_SEP);
        path.push_str(heading);
        (heading, path.clone())
    })
}

/// The employers among the offered facts and the facts that belong to each.
#[derive(Debug, Default)]
pub struct Employers {
    /// Each name's words, with the entries it stands for.
    names: Vec<(Vec<String>, EntrySet)>,
    /// Fact id to its entries. A fact with none belongs to no employer.
    owners: HashMap<String, EntrySet>,
}

impl Employers {
    /// `generic` lists the words of headings that name nobody.
    pub fn of(offered: &[Fact], generic: &str) -> Self {
        let mut out = Self::default();
        // An entry is one heading in one file: (file, path down to it).
        let mut entries: Vec<(&str, String)> = Vec::new();

        // A part of a meta fact (home area, a target) never names an employer.
        let meta: Vec<Vec<String>> = offered
            .iter()
            .filter(|f| f.kind == "meta")
            .map(|f| words(&f.text))
            .collect();

        // Headings with a year, as (file, path down to it).
        let dated: Vec<(&str, String)> = offered
            .iter()
            .flat_map(|f| {
                job_headings(f)
                    .filter(|(heading, _)| has_year(heading))
                    .map(|(_, path)| (f.source_file.as_str(), path))
            })
            .collect();

        for fact in offered {
            // The parts of this heading and of those above it.
            let mut named: Vec<Vec<String>> = Vec::new();
            for (heading, path) in job_headings(fact) {
                let own = parts(heading);
                let has_role = own.iter().any(|p| is_role(p));
                named.extend(own.into_iter().filter(|p| !is_generic(p, generic)));
                // A title such as "Jane Doe, Platform Engineer" has a role but
                // no year, and dated jobs below it.
                let below = format!("{path}{PATH_SEP}");
                let is_entry = has_year(heading)
                    || (has_role
                        && !dated.iter().any(|(file, dated)| {
                            *file == fact.source_file && dated.starts_with(&below)
                        }));
                if !is_entry {
                    continue;
                }
                let key = (fact.source_file.as_str(), path);
                let at = entries.iter().position(|e| *e == key).unwrap_or_else(|| {
                    entries.push(key);
                    entries.len() - 1
                });
                out.owners.entry(fact.id.clone()).or_default().insert(at);
                for part in &named {
                    let mut name = part.clone();
                    while name.len() > 1 && name.last().is_some_and(|w| listed(COMPANY_SUFFIXES, w))
                    {
                        name.pop();
                    }
                    if is_role(&name)
                        || is_generic(&name, WHEN_OR_HOW)
                        || meta.iter().any(|m| contains(m, &name))
                    {
                        continue;
                    }
                    match out.names.iter_mut().find(|(n, _)| *n == name) {
                        Some((_, set)) => {
                            set.insert(at);
                        }
                        None => out.names.push((name, EntrySet::from([at]))),
                    }
                }
            }
        }

        // A project or report whose headings name an employer is that job's.
        for fact in offered {
            if fact.kind == "meta" || fact.section.split(PATH_SEP).next() == Some(EXPERIENCE) {
                continue;
            }
            let path = words(&fact.section);
            for (name, set) in &out.names {
                if contains(&path, name) {
                    out.owners.entry(fact.id.clone()).or_default().extend(set);
                }
            }
        }
        out
    }

    /// The entries `fact_id` belongs to; empty when it belongs to no employer.
    pub fn owners(&self, fact_id: &str) -> EntrySet {
        self.owners.get(fact_id).cloned().unwrap_or_default()
    }

    /// True when `tokens[at]` is part of a name, written out, of an employer
    /// in `owners`.
    pub fn names_one_of(&self, tokens: &[Token], at: usize, owners: &EntrySet) -> bool {
        self.names.iter().any(|(name, entries)| {
            !entries.is_disjoint(owners)
                && (0..name.len().min(at + 1)).any(|back| written_at(tokens, at - back, name))
        })
    }

    /// The places `tokens` name employers, in order. Employers named together
    /// ("Initech and Hooli") are one mention of both.
    pub fn mentions(&self, tokens: &[Token]) -> Vec<Mention> {
        let mut out: Vec<Mention> = Vec::new();
        let mut at = 0;
        while at < tokens.len() {
            // The longest name that starts here.
            let found = self
                .names
                .iter()
                .filter(|(name, _)| written_at(tokens, at, name))
                .max_by_key(|(name, _)| name.len());
            let Some((name, entries)) = found else {
                at += 1;
                continue;
            };
            let end = at + name.len();
            let shown = tokens[at..end]
                .iter()
                .map(|t| t.shown.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            match out.last_mut() {
                Some(last)
                    if tokens[last.end..at]
                        .iter()
                        .all(|t| word(t).is_some_and(|w| listed(LIST_JOINERS, w))) =>
                {
                    last.end = end;
                    last.entries.extend(entries);
                    last.shown = format!("{} and {shown}", last.shown);
                }
                _ => out.push(Mention {
                    start: at,
                    end,
                    entries: entries.clone(),
                    shown,
                }),
            }
            at = end;
        }
        out
    }
}
