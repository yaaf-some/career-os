//! Title, location and experience filter (Step 2 of rust-scanner-cutover).
//!
//! Port of `scanner/src/filter.mjs`. Pure: no I/O. The built-in rules are the
//! Node module's; `profile/scanner_defaults.json` is checked against them in
//! the tests. Postings reach this module only after `posting_guard`.
//!
//! Differences from the Node module: the regex crate is Unicode-aware, so
//! `\b`, `\w` and `\s` also match non-ASCII letters and spaces where
//! JavaScript matches ASCII only. The Node lookbehind in `extractYoe` is a
//! manual split. Patterns are otherwise the Node literals, verbatim.

use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;
use serde_json::{json, Map, Value};

pub const DEFAULT_MAX_YOE: i64 = 4;

/// Why a posting was rejected. Serializes to the Node `reasonCode` strings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum ReasonCode {
    TitleMissing,
    TitleNotTarget,
    TitleExcludedSeniority,
    TitleExcludedDomain,
    LocationMissingStrict,
    LocationNonUs,
    LocationNotRemoteOrLaOc,
    YoeAboveMax,
}

impl ReasonCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TitleMissing => "TITLE_MISSING",
            Self::TitleNotTarget => "TITLE_NOT_TARGET",
            Self::TitleExcludedSeniority => "TITLE_EXCLUDED_SENIORITY",
            Self::TitleExcludedDomain => "TITLE_EXCLUDED_DOMAIN",
            Self::LocationMissingStrict => "LOCATION_MISSING_STRICT",
            Self::LocationNonUs => "LOCATION_NON_US",
            Self::LocationNotRemoteOrLaOc => "LOCATION_NOT_REMOTE_OR_LA_OC",
            Self::YoeAboveMax => "YOE_ABOVE_MAX",
        }
    }
}

/// A rejection: the code and the human-readable reason.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejection {
    pub code: ReasonCode,
    pub detail: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkplaceType {
    Remote,
    Hybrid,
    Onsite,
    Unknown,
}

impl WorkplaceType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Remote => "remote",
            Self::Hybrid => "hybrid",
            Self::Onsite => "onsite",
            Self::Unknown => "unknown",
        }
    }
}

// ---------------------------------------------------------------------------
// Built-in rules
// ---------------------------------------------------------------------------

/// Target role titles, in the Node order. Labels are `TARGET_TITLE_KEYWORDS`.
const TARGET_TITLE_SOURCES: [&str; 16] = [
    r"\bplatform\s+engineer(?:ing)?\b",
    r"\bdevops\b",
    r"\bdevsecops\b",
    r"\bsite\s+reliability\b",
    r"\bsre\b",
    r"\bcloud\s+(?:engineer|infrastructure|operations|ops|platform|systems)\b",
    r"\binfrastructure\s+(?:engineer|specialist|developer|sre)\b",
    r"\bkubernetes\b",
    r"\bk8s\b",
    r"\bbuild\s+(?:and|&)\s+release\b",
    r"\brelease\s+engineer(?:ing)?\b",
    r"\bci\s*/\s*cd\b",
    r"\bcloud\s+reliability\b",
    r"\bproduction\s+engineer(?:ing)?\b",
    r"\bsystems\s+engineer(?:ing)?\b",
    r"\bdeveloper\s+(?:infrastructure|platform|productivity)\b",
];

/// The `FILTER_DEFAULTS.targetTitleKeywords` labels, one per target pattern.
pub const TARGET_TITLE_KEYWORDS: [&str; 16] = [
    "Platform Engineer",
    "DevOps",
    "DevSecOps",
    "Site Reliability",
    "SRE",
    "Cloud (engineer, infrastructure, operations, platform, systems)",
    "Infrastructure (engineer, specialist, developer, SRE)",
    "Kubernetes",
    "K8s",
    "Build and Release",
    "Release Engineer",
    "CI/CD",
    "Cloud Reliability",
    "Production Engineer",
    "Systems Engineer",
    "Developer (infrastructure, platform, productivity)",
];

/// Out-of-band seniority, rejected unconditionally for the 0-4 YOE target.
const SENIORITY_SOURCES: [(&str, &str); 12] = [
    ("Staff", r"\bstaff\b"),
    ("Principal", r"\bprincipal\b"),
    ("Distinguished", r"\bdistinguished\b"),
    ("Fellow", r"\bfellow\b"),
    ("Manager", r"\bmanager\b"),
    ("Director", r"\bdirector\b"),
    ("Head of", r"\bhead\s+of\b"),
    ("VP", r"\bvp\b"),
    ("Vice President", r"\bvice\s+president\b"),
    ("Executive", r"\bchief\s+\w+\s+officer\b|\bcto\b|\bcio\b"),
    (
        "Lead",
        r"\bteam\s+lead\b|\btech(?:nical)?\s+lead\b|\bengineering\s+lead\b",
    ),
    ("Intern", r"\binterns?\b|\binternship\b|\bco-op\b"),
];

/// Non-software and wrong-domain title exclusions.
const DOMAIN_SOURCES: [(&str, &str); 14] = [
    ("Mechanical", r"\bmechanical\b"),
    ("Electrical", r"\belectrical\b"),
    ("Physical Infrastructure", r"\bphysical\s+infrastructure\b"),
    ("Network Infrastructure", r"\bnetwork\s+infrastructure\b"),
    (
        "Data Center Infrastructure",
        r"\bdata\s*center\s+infrastructure\b",
    ),
    ("Facilities", r"\bfacilities\b"),
    ("Documentation", r"\bdocumentation\b|\btechnical\s+writer\b"),
    (
        "Sales/Recruiting",
        r"\baccount\s+executive\b|\bsales\s+engineer\b|\brecruiter\b",
    ),
    (
        "Embedded/Hardware",
        r"\bembedded\b|\bfirmware\b|\bfpga\b|\basic\b",
    ),
    ("Mobile", r"\bios\b|\bandroid\b"),
    ("Web3/Crypto", r"\bblockchain\b|\bweb3\b|\bcrypto\b"),
    (
        "Legacy ERP/Mainframe",
        r"\bsalesforce\s+admin\b|\bsap\b|\boracle\s+ebs\b|\bmainframe\b|\bcobol\b",
    ),
    (
        "Aerospace/Defense Hardware",
        r"\b(?:aerospace|avionics|propulsion|guidance|gnc|mbse|spacecraft|satellite|flight\s+systems?|weapons?|munitions?)\b",
    ),
    ("IT Support/NOC", r"\b(?:helpdesk|it\s+support|noc)\b"),
];

const EXPLICIT_SW_INFRA_TITLE: &str = r"\b(?:platform|devops|devsecops|site\s+reliability|sre|cloud|infrastructure|kubernetes|k8s|build\s+(?:and|&)\s+release|release|ci\s*/\s*cd|production|developer\s+(?:infrastructure|platform|productivity))\b";

const JD_NON_SOFTWARE_SYSTEMS: &str = r"\b(?:aerospace|avionics|propulsion|spacecraft|satellite|mbse|sysml|matlab|simulink|flight\s+hardware|missile|radar\s+hardware|mechanical\s+systems|hardware\s+integration)\b";

const LA_SOURCES: [&str; 23] = [
    r"\blos\s+angeles\b",
    r"\bla,\s*ca\b",
    r"\bsanta\s+monica\b",
    r"\bculver\s+city\b",
    r"\bel\s+segundo\b",
    r"\bhawthorne\b",
    r"\bpasadena\b",
    r"\bburbank\b",
    r"\bglendale,\s*ca\b",
    r"\bplaya\s+vista\b",
    r"\bvenice,\s*ca\b",
    r"\bmarina\s+del\s+rey\b",
    r"\btorrance\b",
    r"\blong\s+beach,\s*ca\b",
    r"\binglewood\b",
    r"\bwest\s+hollywood\b",
    r"\bbeverly\s+hills\b",
    r"\bcentury\s+city\b",
    r"\bmanhattan\s+beach\b",
    r"\bredondo\s+beach\b",
    r"\bwoodland\s+hills\b",
    r"\bcalabasas\b",
    r"\bthousand\s+oaks\b",
];

const OC_SOURCES: [&str; 13] = [
    r"\borange\s+county\b",
    r"\birvine\b",
    r"\bcosta\s+mesa\b",
    r"\bnewport\s+beach\b",
    r"\banaheim\b",
    r"\bsanta\s+ana\b",
    r"\bhuntington\s+beach\b",
    r"\bfullerton\b",
    r"\btustin\b",
    r"\baliso\s+viejo\b",
    r"\blaguna\b",
    r"\blake\s+forest,\s*ca\b",
    r"\bmission\s+viejo\b",
];

const SOCAL_SOURCE: &str = r"\bsocal\b|\bsouthern\s+california\b";

const US_SOURCES: [&str; 8] = [
    r"\bunited\s+states\b",
    r"\bu\.s\.a?\.?\b",
    r"\busa\b",
    r"\bremote[\s,(/-]+us\b",
    r"\bus[\s,(/-]+remote\b",
    r"\bremote\s*\(?(?:united\s+states|us|usa|north\s+america)\)?",
    r"\b(?:pst|pdt|mst|mdt|cst|cdt|est|edt)\b",
    r"\bcalifornia\b",
];

/// Two-letter state codes after a comma. The Node pattern is case-sensitive.
const US_STATE_CODE: &str = r",\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b";

const NON_US_SOURCES: [&str; 23] = [
    r"\bunited\s+kingdom\b|\buk\b|\blondon\b|\bmanchester\b|\bedinburgh\b|\bbristol\b",
    r"\bcanada\b|\btoronto\b|\bvancouver\b|\bmontreal\b|\bottawa\b|\bcalgary\b|\bwaterloo\b",
    r"\bgermany\b|\bberlin\b|\bmunich\b|\bmünchen\b|\bhamburg\b|\bfrankfurt\b|\bdach\b",
    r"\bfrance\b|\bparis\b|\blyon\b",
    r"\bspain\b|\bmadrid\b|\bbarcelona\b",
    r"\bnetherlands\b|\bamsterdam\b|\brotterdam\b",
    r"\bireland\b|\bdublin\b",
    r"\bpoland\b|\bwarsaw\b|\bkrakow\b|\bkraków\b|\bwroclaw\b",
    r"\bindia\b|\bbengaluru\b|\bbangalore\b|\bhyderabad\b|\bmumbai\b|\bpune\b|\bchennai\b|\bdelhi\b|\bnoida\b|\bgurugram\b",
    r"\baustralia\b|\bsydney\b|\bmelbourne\b|\bbrisbane\b|\bperth\b",
    r"\bsingapore\b",
    r"\bjapan\b|\btokyo\b|\bosaka\b",
    r"\bchina\b|\bbeijing\b|\bshanghai\b|\bshenzhen\b|\bhong\s+kong\b",
    r"\bbrazil\b|\bs[aã]o\s+paulo\b",
    r"\bmexico\b|\bmexico\s+city\b|\bguadalajara\b",
    r"\bargentina\b|\bbuenos\s+aires\b",
    r"\bcolombia\b|\bbogot[aá]\b|\bmedell[ií]n\b",
    r"\bisrael\b|\btel\s+aviv\b",
    r"\bswitzerland\b|\bzurich\b|\bzürich\b|\bgeneva\b",
    r"\bsweden\b|\bstockholm\b|\bnorway\b|\boslo\b|\bdenmark\b|\bcopenhagen\b|\bfinland\b|\bhelsinki\b",
    r"\bitaly\b|\bmilan\b|\brome\b|\bportugal\b|\blisbon\b|\bporto\b",
    r"\beurope\b|\beu\s+only\b|\bemea\b|\bapac\b|\blatam\b|\bnew\s+zealand\b|\bauckland\b",
    r"\bkorea\b|\bseoul\b|\btaiwan\b|\btaipei\b|\bvietnam\b|\bphilippines\b|\bmanila\b",
];

const REMOTE_SIGNAL: &str = r"\b(?:remote|work\s+from\s+home|wfh|distributed|telecommute|anywhere\s+in\s+(?:the\s+)?(?:us|usa|united\s+states))\b";

const YOE_SKILL_WORDS: &str = "relevant|professional|industry|hands-on|production|work|software|engineering|devops|sre|cloud|platform|infrastructure|related|technical";

// ---------------------------------------------------------------------------
// Compiled patterns
// ---------------------------------------------------------------------------

/// Case-insensitive, as the Node `/i` flag.
fn ci(pattern: &str) -> Regex {
    Regex::new(&format!("(?i){pattern}")).expect("filter pattern is valid")
}

/// Case-sensitive.
fn cs(pattern: &str) -> Regex {
    Regex::new(pattern).expect("filter pattern is valid")
}

static TARGET_TITLES: LazyLock<Vec<Regex>> =
    LazyLock::new(|| TARGET_TITLE_SOURCES.iter().map(|p| ci(p)).collect());

static EXCLUDED_SENIORITY: LazyLock<Vec<(Regex, String)>> = LazyLock::new(|| {
    SENIORITY_SOURCES
        .iter()
        .map(|(label, p)| (ci(p), (*label).to_string()))
        .collect()
});

static EXCLUDED_DOMAINS: LazyLock<Vec<(Regex, String)>> = LazyLock::new(|| {
    DOMAIN_SOURCES
        .iter()
        .map(|(label, p)| (ci(p), (*label).to_string()))
        .collect()
});

static SYSTEMS_ENGINEER: LazyLock<Regex> = LazyLock::new(|| ci(r"\bsystems\s+engineer(?:ing)?\b"));
static EXPLICIT_SW_INFRA: LazyLock<Regex> = LazyLock::new(|| ci(EXPLICIT_SW_INFRA_TITLE));
static JD_NON_SOFTWARE: LazyLock<Regex> = LazyLock::new(|| ci(JD_NON_SOFTWARE_SYSTEMS));

static LA: LazyLock<Vec<Regex>> = LazyLock::new(|| LA_SOURCES.iter().map(|p| ci(p)).collect());
static OC: LazyLock<Vec<Regex>> = LazyLock::new(|| OC_SOURCES.iter().map(|p| ci(p)).collect());
static SOCAL: LazyLock<Regex> = LazyLock::new(|| ci(SOCAL_SOURCE));

static US_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    let mut all: Vec<Regex> = US_SOURCES.iter().map(|p| ci(p)).collect();
    all.push(cs(US_STATE_CODE));
    all
});

static NON_US_PATTERNS: LazyLock<Vec<Regex>> =
    LazyLock::new(|| NON_US_SOURCES.iter().map(|p| ci(p)).collect());

static REMOTE_SIGNAL_RE: LazyLock<Regex> = LazyLock::new(|| ci(REMOTE_SIGNAL));
static HYBRID_RE: LazyLock<Regex> = LazyLock::new(|| ci(r"\bhybrid\b"));
static ONSITE_RE: LazyLock<Regex> = LazyLock::new(|| ci(r"\b(?:on-?site|in-?office)\b"));

static PAREN_RE: LazyLock<Regex> = LazyLock::new(|| cs(r"\([^)]*\)"));
static CA_SUFFIX_RE: LazyLock<Regex> = LazyLock::new(|| cs(r",\s*(?:ca|california)\b"));
static NOISE_RE: LazyLock<Regex> =
    LazyLock::new(|| cs(r"\bgreater\b|\bmetro(?:politan)?\b|\barea\b"));
static WS_RE: LazyLock<Regex> = LazyLock::new(|| cs(r"\s+"));
static SPLIT_RE: LazyLock<Regex> = LazyLock::new(|| ci(r"\s*(?:/|&|\band\b)\s*"));
static GREATER_PREFIX_RE: LazyLock<Regex> = LazyLock::new(|| ci(r"^\s*greater\s+"));
static METRO_SUFFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| ci(r"\s+metro(?:politan)?(?:\s+area)?\s*$"));

/// `YOE_PATTERNS` in the Node order. Each has the min in group 1, and the max
/// in group 2 when it is a range.
static YOE_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    vec![
        ci(&format!(
            r"\b(?:at\s+least\s+|minimum\s+(?:of\s+)?)?([0-9]{{1,2}})\s*(?:-|–|—|to)\s*([0-9]{{1,2}})\+?\s*(?:years?|yrs?)\b(?:\s+of)?(?:\s+(?:{YOE_SKILL_WORDS})){{0,3}}\s+(?:experience|exp\b)"
        )),
        ci(&format!(
            r"\b(?:at\s+least\s+|minimum\s+(?:of\s+)?|min\.?\s+)?([0-9]{{1,2}})\s*(?:\+|plus|\s+or\s+more)?\s*(?:years?|yrs?)\b(?:\s+of)?(?:\s+(?:{YOE_SKILL_WORDS})){{0,3}}\s+(?:experience|exp\b)"
        )),
        ci(
            r"\b(?:at\s+least\s+|minimum\s+(?:of\s+)?)?([0-9]{1,2})\s*(?:\+|plus|\s+or\s+more)?\s*(?:years?|yrs?)\s+(?:in|working\s+(?:in|with|on))\s+(?:software|platform|devops|sre|site\s+reliability|cloud|infrastructure|systems|production)\b",
        ),
    ]
});

static PREFERRED_LINE: LazyLock<Regex> =
    LazyLock::new(|| ci(r"\b(?:preferred|nice\s+to\s+have|bonus|plus\s*:|desired)\b"));
static DEGREE_OR_COMPANY: LazyLock<Regex> = LazyLock::new(|| {
    ci(r"\b(?:degree|bachelor|master|founded|in\s+business|history|vesting|cliff)\b")
});
static EXPERIENCE_WORD: LazyLock<Regex> = LazyLock::new(|| ci(r"\bexperience\b"));
/// A sentence break: the punctuation, then the whitespace that the Node
/// lookbehind split consumed.
static SENTENCE_BREAK: LazyLock<Regex> = LazyLock::new(|| cs(r"[.!?]\s+"));

// ---------------------------------------------------------------------------
// Keyword lists and metro policy
// ---------------------------------------------------------------------------

/// Compile plain keyword strings (e.g. from `scanner_filters`) into
/// boundary-aware, case-insensitive matchers. Blank entries are skipped.
pub fn compile_keyword_patterns(list: &[String]) -> Vec<(Regex, String)> {
    list.iter()
        .filter_map(|item| {
            let label = item.trim();
            if label.is_empty() {
                return None;
            }
            let body = label
                .split_whitespace()
                .map(regex::escape)
                .collect::<Vec<_>>()
                .join(r"\s+");
            let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
            let prefix = if label.starts_with(is_word) {
                r"\b"
            } else {
                r"(?:^|[^A-Za-z0-9_])"
            };
            let suffix = if label.ends_with(is_word) {
                r"\b"
            } else {
                r"(?:$|[^A-Za-z0-9_])"
            };
            Some((ci(&format!("{prefix}{body}{suffix}")), label.to_string()))
        })
        .collect()
}

fn la_oc_patterns() -> Vec<Regex> {
    LA.iter()
        .chain(OC.iter())
        .cloned()
        .chain([SOCAL.clone()])
        .collect()
}

/// Names a user may give a metro area that stand for a whole built-in region.
fn region_alias(name: &str) -> Option<Vec<Regex>> {
    match name {
        "los angeles" | "los angeles county" | "la" | "l.a." => {
            Some(LA.iter().cloned().chain([SOCAL.clone()]).collect())
        }
        "orange county" | "oc" | "o.c." => {
            Some(OC.iter().cloned().chain([SOCAL.clone()]).collect())
        }
        "socal" | "southern california" => Some(la_oc_patterns()),
        _ => None,
    }
}

/// "Greater Los Angeles Area (hybrid), CA" -> "los angeles".
fn region_name(entry: &str) -> String {
    let lower = entry.to_lowercase();
    let s = PAREN_RE.replace_all(&lower, " ");
    let s = CA_SUFFIX_RE.replace_all(&s, " ");
    let s = NOISE_RE.replace_all(&s, " ");
    let s = WS_RE.replace_all(&s, " ");
    s.trim().to_string()
}

/// Matchers for one metro entry: a built-in region, or the words as written.
fn metro_entry_patterns(entry: &str) -> Vec<Regex> {
    if let Some(whole) = region_alias(&region_name(entry)) {
        return whole;
    }
    // "LA/OC" and "Los Angeles & Orange County" name two regions at once.
    let parts: Vec<&str> = SPLIT_RE.split(entry).filter(|p| !p.is_empty()).collect();
    if parts.len() > 1
        && parts
            .iter()
            .all(|p| region_alias(&region_name(p)).is_some())
    {
        return parts
            .iter()
            .filter_map(|p| region_alias(&region_name(p)))
            .flatten()
            .collect();
    }
    let stripped = PAREN_RE.replace_all(entry, " ");
    let stripped = GREATER_PREFIX_RE.replace(&stripped, "");
    let stripped = METRO_SUFFIX_RE.replace(&stripped, "");
    compile_keyword_patterns(&[stripped.trim().to_string()])
        .into_iter()
        .map(|(re, _)| re)
        .collect()
}

/// A resolved `location_policy`: Remote US (unless turned off) or the metros.
#[derive(Debug, Clone)]
pub struct LocationPolicy {
    pub remote_us: bool,
    pub metro: Vec<Regex>,
    pub label: String,
}

impl LocationPolicy {
    /// The built-in policy: Remote US or the LA/OC metro.
    pub fn default_policy() -> Self {
        Self {
            remote_us: true,
            metro: la_oc_patterns(),
            label: "Remote US or LA/OC metro".to_string(),
        }
    }
}

/// The first of two keys that is present and not `null`, like JS `a ?? b`.
pub(super) fn first_non_null<'a>(m: &'a Map<String, Value>, a: &str, b: &str) -> Option<&'a Value> {
    m.get(a)
        .filter(|v| !v.is_null())
        .or_else(|| m.get(b).filter(|v| !v.is_null()))
}

/// Turn a `location_policy` into matchers. Anything left unset keeps the
/// default. Metro names are text, never patterns.
pub fn resolve_location_policy(policy: Option<&Value>) -> LocationPolicy {
    let empty = Map::new();
    let cfg = policy.and_then(Value::as_object).unwrap_or(&empty);
    let remote_us = first_non_null(cfg, "remote_us", "remoteUs") != Some(&Value::Bool(false));
    let entries: Vec<String> = first_non_null(cfg, "metro_areas", "metroAreas")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let custom: Vec<Regex> = entries
        .iter()
        .flat_map(|entry| metro_entry_patterns(entry))
        .collect();
    let metros = if custom.is_empty() {
        "LA/OC metro".to_string()
    } else if entries.len() > 4 {
        format!("{} and {} more", entries[..4].join(", "), entries.len() - 4)
    } else {
        entries.join(", ")
    };
    let label = if remote_us {
        format!("Remote US or {metros}")
    } else {
        format!("{metros} only, no remote-only roles")
    };
    LocationPolicy {
        remote_us,
        metro: if custom.is_empty() {
            la_oc_patterns()
        } else {
            custom
        },
        label,
    }
}

/// The built-in rules as the app shows them. `profile/scanner_defaults.json`
/// must equal this; a test keeps them equal.
pub fn built_in_defaults() -> Value {
    json!({
        "maxYoe": DEFAULT_MAX_YOE,
        "strictLocation": true,
        "remoteUs": true,
        "targetTitleKeywords": TARGET_TITLE_KEYWORDS,
        "excludedSeniority": SENIORITY_SOURCES.iter().map(|(l, _)| *l).collect::<Vec<_>>(),
        "excludedDomains": DOMAIN_SOURCES.iter().map(|(l, _)| *l).collect::<Vec<_>>(),
        "metroAreas": ["Los Angeles", "Orange County"],
    })
}

// ---------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------

/// Custom title rules. An empty list keeps the built-in one.
#[derive(Debug, Clone, Default)]
pub struct TitleRules {
    pub target_keywords: Vec<String>,
    pub excluded_seniority: Vec<String>,
    pub excluded_domains: Vec<String>,
}

/// Target role, seniority and domain check. `jd_text` is used only for the
/// Systems Engineer check.
pub fn evaluate_title(
    title: &str,
    rules: &TitleRules,
    jd_text: Option<&str>,
) -> Result<(), Rejection> {
    let raw = title.trim();
    if raw.is_empty() {
        return Err(Rejection {
            code: ReasonCode::TitleMissing,
            detail: "Missing job title".to_string(),
        });
    }

    let custom_seniority = compile_keyword_patterns(&rules.excluded_seniority);
    let seniority = if custom_seniority.is_empty() {
        EXCLUDED_SENIORITY.as_slice()
    } else {
        custom_seniority.as_slice()
    };
    if let Some((_, label)) = seniority.iter().find(|(re, _)| re.is_match(raw)) {
        return Err(Rejection {
            code: ReasonCode::TitleExcludedSeniority,
            detail: format!("Title seniority excluded ({label}): \"{raw}\""),
        });
    }

    let custom_domains = compile_keyword_patterns(&rules.excluded_domains);
    let domains = if custom_domains.is_empty() {
        EXCLUDED_DOMAINS.as_slice()
    } else {
        custom_domains.as_slice()
    };
    if let Some((_, label)) = domains.iter().find(|(re, _)| re.is_match(raw)) {
        return Err(Rejection {
            code: ReasonCode::TitleExcludedDomain,
            detail: format!("Title domain excluded ({label}): \"{raw}\""),
        });
    }

    let custom_targets = compile_keyword_patterns(&rules.target_keywords);
    let matched = if custom_targets.is_empty() {
        TARGET_TITLES.iter().any(|re| re.is_match(raw))
    } else {
        custom_targets.iter().any(|(re, _)| re.is_match(raw))
    };
    if !matched {
        let detail = if custom_targets.is_empty() {
            format!("Title matches none of the built-in target keywords: \"{raw}\"")
        } else {
            format!("Title matches none of your target keywords: \"{raw}\"")
        };
        return Err(Rejection {
            code: ReasonCode::TitleNotTarget,
            detail,
        });
    }

    if let Some(jd) = jd_text.filter(|j| !j.trim().is_empty()) {
        if SYSTEMS_ENGINEER.is_match(raw)
            && !EXPLICIT_SW_INFRA.is_match(raw)
            && JD_NON_SOFTWARE.is_match(jd)
        {
            return Err(Rejection {
                code: ReasonCode::TitleExcludedDomain,
                detail: format!("Systems Engineer JD matched aerospace/hardware domain: \"{raw}\""),
            });
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Location
// ---------------------------------------------------------------------------

/// The workplace model: the posting's own value when it names one, else what
/// the location and title say.
pub fn infer_workplace_type(
    location: &str,
    title: &str,
    workplace_type: Option<&str>,
) -> WorkplaceType {
    match workplace_type.map(|w| w.trim().to_lowercase()).as_deref() {
        Some("remote") => return WorkplaceType::Remote,
        Some("hybrid") => return WorkplaceType::Hybrid,
        Some("onsite") => return WorkplaceType::Onsite,
        _ => {}
    }
    let combined = format!("{location} {title}");
    if HYBRID_RE.is_match(&combined) {
        WorkplaceType::Hybrid
    } else if REMOTE_SIGNAL_RE.is_match(&combined) {
        WorkplaceType::Remote
    } else if ONSITE_RE.is_match(&combined) {
        WorkplaceType::Onsite
    } else {
        WorkplaceType::Unknown
    }
}

#[derive(Debug, Clone)]
pub struct LocationDecision {
    pub rejection: Option<Rejection>,
    pub workplace: WorkplaceType,
}

/// Remote US or one of the metro areas. `strict` rejects a missing location.
pub fn evaluate_location(
    location: &str,
    title: &str,
    workplace_type: Option<&str>,
    strict: bool,
    policy: &LocationPolicy,
) -> LocationDecision {
    let loc = location.trim();
    let title = title.trim();
    let workplace = infer_workplace_type(loc, title, workplace_type);

    let in_metro = policy
        .metro
        .iter()
        .any(|re| re.is_match(loc) || re.is_match(title));
    let is_remote = workplace == WorkplaceType::Remote
        || REMOTE_SIGNAL_RE.is_match(loc)
        || REMOTE_SIGNAL_RE.is_match(title);
    let mentions_us = US_PATTERNS
        .iter()
        .any(|re| re.is_match(loc) || re.is_match(title));
    let non_us = NON_US_PATTERNS.iter().any(|re| re.is_match(loc));

    let ok = |workplace: WorkplaceType| LocationDecision {
        rejection: None,
        workplace,
    };
    let reject = |code: ReasonCode, detail: String, workplace: WorkplaceType| LocationDecision {
        rejection: Some(Rejection { code, detail }),
        workplace,
    };
    let remote_off = || {
        let shown = if loc.is_empty() { title } else { loc };
        reject(
            ReasonCode::LocationNotRemoteOrLaOc,
            format!(
                "Remote role outside your metro areas ({}): \"{shown}\"",
                policy.label
            ),
            WorkplaceType::Remote,
        )
    };

    if loc.is_empty() {
        if in_metro {
            return ok(workplace);
        }
        if is_remote && !policy.remote_us {
            return remote_off();
        }
        if is_remote && mentions_us {
            return ok(WorkplaceType::Remote);
        }
        if strict {
            return reject(
                ReasonCode::LocationMissingStrict,
                format!(
                    "Location missing under strict location rules ({})",
                    policy.label
                ),
                workplace,
            );
        }
        return ok(workplace);
    }

    if in_metro {
        return ok(workplace);
    }
    if non_us && !mentions_us {
        return reject(
            ReasonCode::LocationNonUs,
            format!("Non-US location rejected: \"{loc}\""),
            workplace,
        );
    }
    if is_remote {
        if !policy.remote_us {
            return remote_off();
        }
        if mentions_us || !non_us {
            return ok(WorkplaceType::Remote);
        }
        return reject(
            ReasonCode::LocationNonUs,
            format!("Non-US remote location rejected: \"{loc}\""),
            WorkplaceType::Remote,
        );
    }
    reject(
        ReasonCode::LocationNotRemoteOrLaOc,
        format!(
            "Location does not match your rules ({}): \"{loc}\"",
            policy.label
        ),
        workplace,
    )
}

// ---------------------------------------------------------------------------
// Experience
// ---------------------------------------------------------------------------

/// Required years of experience read from JD text.
#[derive(Debug, Clone, PartialEq)]
pub struct Yoe {
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub label: Option<String>,
}

/// Split a line into sentences: break after `.`, `!` or `?` and the whitespace
/// that follows, as the Node lookbehind split did.
fn sentences(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    for m in SENTENCE_BREAK.find_iter(line) {
        out.push(&line[start..m.start() + 1]);
        start = m.end();
    }
    out.push(&line[start..]);
    out
}

/// The lowest required years mention in `text`. Preferred, nice-to-have and
/// degree/company lines do not count.
pub fn extract_yoe(text: Option<&str>) -> Yoe {
    let Some(text) = text.filter(|t| !t.trim().is_empty()) else {
        return Yoe {
            min: None,
            max: None,
            label: None,
        };
    };

    let mut mentions: Vec<(i64, Option<i64>, String)> = Vec::new();
    for line in text.split('\n') {
        for piece in sentences(line) {
            let trimmed = piece.trim();
            if trimmed.is_empty() || PREFERRED_LINE.is_match(trimmed) {
                continue;
            }
            if DEGREE_OR_COMPANY.is_match(trimmed) && !EXPERIENCE_WORD.is_match(trimmed) {
                continue;
            }
            for pattern in YOE_PATTERNS.iter() {
                for caps in pattern.captures_iter(trimmed) {
                    let Ok(min) = caps[1].parse::<i64>() else {
                        continue;
                    };
                    let max = caps.get(2).and_then(|m| m.as_str().parse::<i64>().ok());
                    if !(0..=30).contains(&min) {
                        continue;
                    }
                    if max.is_some_and(|m| m < min || m > 40) {
                        continue;
                    }
                    let label = match max {
                        Some(max) => format!("{min}-{max} yrs"),
                        None => format!("{min}+ yrs"),
                    };
                    mentions.push((min, max, label));
                }
            }
        }
    }

    // Stable sort: the first of equal floors wins, as in the Node sort.
    mentions.sort_by_key(|(min, _, _)| *min);
    match mentions.into_iter().next() {
        Some((min, max, label)) => Yoe {
            min: Some(min as f64),
            max: max.map(|m| m as f64),
            label: Some(label),
        },
        None => Yoe {
            min: None,
            max: None,
            label: None,
        },
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct YoeDecision {
    pub rejection: Option<Rejection>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub label: Option<String>,
}

/// Reject a required minimum above `max_yoe`. The `min_override` and
/// `max_override` values, when given, replace what the text says.
pub fn evaluate_yoe(
    jd_text: Option<&str>,
    max_yoe: i64,
    min_override: Option<f64>,
    max_override: Option<f64>,
) -> YoeDecision {
    let extracted = extract_yoe(jd_text);
    let min = min_override.or(extracted.min);
    let max = max_override.or(extracted.max);
    let label = extracted.label.or_else(|| {
        min.map(|m| match max {
            Some(x) => format!("{m}-{x} yrs"),
            None => format!("{m}+ yrs"),
        })
    });

    let rejection = min.filter(|m| *m > max_yoe as f64).map(|_| Rejection {
        code: ReasonCode::YoeAboveMax,
        detail: format!(
            "Requires {} (exceeds max {max_yoe} YOE)",
            label.clone().unwrap_or_default()
        ),
    });
    YoeDecision {
        rejection,
        min,
        max,
        label,
    }
}

// ---------------------------------------------------------------------------
// Whole job
// ---------------------------------------------------------------------------

/// What `filter_job` reads from one posting.
#[derive(Debug, Clone, Default)]
pub struct JobInput<'a> {
    pub title: &'a str,
    pub location: Option<&'a str>,
    pub workplace_type: Option<&'a str>,
    pub jd_text: Option<&'a str>,
    pub yoe_min: Option<f64>,
    pub yoe_max: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct FilterOptions {
    /// `None` keeps `DEFAULT_MAX_YOE`.
    pub max_yoe: Option<i64>,
    pub strict_location: bool,
    pub skip_title_check: bool,
    pub rules: TitleRules,
    pub location: LocationPolicy,
}

impl Default for FilterOptions {
    fn default() -> Self {
        Self {
            max_yoe: None,
            strict_location: true,
            skip_title_check: false,
            rules: TitleRules::default(),
            location: LocationPolicy::default_policy(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Normalized {
    pub workplace_type: WorkplaceType,
    pub yoe_min: Option<f64>,
    pub yoe_max: Option<f64>,
    pub yoe_label: Option<String>,
}

impl Normalized {
    fn bare(workplace_type: WorkplaceType) -> Self {
        Self {
            workplace_type,
            yoe_min: None,
            yoe_max: None,
            yoe_label: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Decision {
    pub rejection: Option<Rejection>,
    pub normalized: Normalized,
}

impl Decision {
    pub fn accepted(&self) -> bool {
        self.rejection.is_none()
    }
}

/// Title, then location, then experience. The first failing check decides.
pub fn filter_job(job: &JobInput<'_>, opts: &FilterOptions) -> Decision {
    let jd = job.jd_text.unwrap_or("");
    let location = job.location.unwrap_or("");
    let workplace = infer_workplace_type(location, job.title, job.workplace_type);

    if !opts.skip_title_check {
        if let Err(rejection) = evaluate_title(job.title, &opts.rules, Some(jd)) {
            return Decision {
                rejection: Some(rejection),
                normalized: Normalized::bare(workplace),
            };
        }
    }

    let loc = evaluate_location(
        location,
        job.title,
        job.workplace_type,
        opts.strict_location,
        &opts.location,
    );
    if let Some(rejection) = loc.rejection {
        return Decision {
            rejection: Some(rejection),
            normalized: Normalized::bare(loc.workplace),
        };
    }

    let yoe = evaluate_yoe(
        Some(jd),
        opts.max_yoe.unwrap_or(DEFAULT_MAX_YOE),
        job.yoe_min,
        job.yoe_max,
    );
    Decision {
        rejection: yoe.rejection,
        normalized: Normalized {
            workplace_type: loc.workplace,
            yoe_min: yoe.min,
            yoe_max: yoe.max,
            yoe_label: yoe.label,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn title_code(title: &str) -> Option<ReasonCode> {
        evaluate_title(title, &TitleRules::default(), None)
            .err()
            .map(|r| r.code)
    }

    fn built_in_location(location: &str) -> LocationDecision {
        evaluate_location(location, "", None, true, &LocationPolicy::default_policy())
    }

    fn location_code(location: &str) -> Option<ReasonCode> {
        built_in_location(location).rejection.map(|r| r.code)
    }

    fn policy(value: Value) -> LocationPolicy {
        resolve_location_policy(Some(&value))
    }

    #[test]
    fn evaluate_title_accepts_target_platform_devops_sre_cloud_roles_and_rejects_seniority_domain_mismatches(
    ) {
        for title in [
            "Platform Engineer",
            "Junior DevOps Engineer",
            "Site Reliability Engineer II",
            "Cloud Infrastructure Engineer",
            "Kubernetes Engineer",
            "Release Engineer",
            "DevSecOps Engineer",
        ] {
            assert!(
                evaluate_title(title, &TitleRules::default(), None).is_ok(),
                "expected target title to pass: {title}"
            );
        }

        assert_eq!(title_code(""), Some(ReasonCode::TitleMissing));
        assert_eq!(
            title_code("Staff Platform Engineer"),
            Some(ReasonCode::TitleExcludedSeniority)
        );
        assert_eq!(
            title_code("Principal SRE"),
            Some(ReasonCode::TitleExcludedSeniority)
        );
        assert_eq!(
            title_code("Engineering Manager, DevOps"),
            Some(ReasonCode::TitleExcludedSeniority)
        );
        assert_eq!(
            title_code("DevOps Intern"),
            Some(ReasonCode::TitleExcludedSeniority)
        );
        assert_eq!(
            title_code("Network Infrastructure Engineer"),
            Some(ReasonCode::TitleExcludedDomain)
        );
        assert_eq!(
            title_code("iOS Platform Engineer"),
            Some(ReasonCode::TitleExcludedDomain)
        );
        assert_eq!(
            title_code("Account Executive"),
            Some(ReasonCode::TitleExcludedDomain)
        );
        assert_eq!(
            title_code("Frontend React Developer"),
            Some(ReasonCode::TitleNotTarget)
        );
    }

    #[test]
    fn evaluate_location_enforces_strict_remote_us_or_la_oc_metro_policy() {
        for loc in [
            "Remote - US",
            "Remote (United States)",
            "Remote",
            "Los Angeles, CA",
            "El Segundo, CA (Hybrid)",
            "Irvine, CA",
            "Santa Monica, CA",
            "Orange County, CA",
        ] {
            assert!(
                built_in_location(loc).rejection.is_none(),
                "expected location to pass: {loc}"
            );
        }

        assert_eq!(location_code(""), Some(ReasonCode::LocationMissingStrict));
        assert_eq!(location_code("London, UK"), Some(ReasonCode::LocationNonUs));
        assert_eq!(
            location_code("Remote - Canada"),
            Some(ReasonCode::LocationNonUs)
        );
        assert_eq!(
            location_code("Bengaluru, India"),
            Some(ReasonCode::LocationNonUs)
        );
        assert_eq!(
            location_code("New York, NY"),
            Some(ReasonCode::LocationNotRemoteOrLaOc)
        );
        assert_eq!(
            location_code("Austin, TX (Hybrid)"),
            Some(ReasonCode::LocationNotRemoteOrLaOc)
        );
    }

    #[test]
    fn evaluate_yoe_accepts_0_4_yoe_and_rejects_5_plus_required_years() {
        let ok = |text: &str| {
            evaluate_yoe(Some(text), DEFAULT_MAX_YOE, None, None)
                .rejection
                .is_none()
        };
        assert!(ok("Requires 2-4 years of experience with Kubernetes."));
        assert!(ok("Minimum 3+ years experience in DevOps."));
        assert!(ok("No years mentioned, just Terraform and AWS."));
        assert!(ok(
            "2+ years of experience required. Preferred: 6+ years in SRE."
        ));

        let too_senior = evaluate_yoe(
            Some("At least 5+ years of experience in cloud infrastructure."),
            DEFAULT_MAX_YOE,
            None,
            None,
        );
        assert_eq!(
            too_senior.rejection.as_ref().map(|r| r.code),
            Some(ReasonCode::YoeAboveMax)
        );
        assert_eq!(too_senior.min, Some(5.0));

        let range_too_high = evaluate_yoe(
            Some("5-8 years of DevOps experience required."),
            DEFAULT_MAX_YOE,
            None,
            None,
        );
        assert_eq!(
            range_too_high.rejection.as_ref().map(|r| r.code),
            Some(ReasonCode::YoeAboveMax)
        );
    }

    #[test]
    fn filter_job_applies_full_title_location_and_yoe_pipeline() {
        let ok = filter_job(
            &JobInput {
                title: "Platform Engineer II",
                location: Some("Remote - US"),
                jd_text: Some("1-3 years of experience managing AWS and Kubernetes."),
                ..Default::default()
            },
            &FilterOptions::default(),
        );
        assert!(ok.accepted());
        assert_eq!(ok.normalized.workplace_type, WorkplaceType::Remote);
        assert_eq!(ok.normalized.yoe_min, Some(1.0));
        assert_eq!(ok.normalized.yoe_max, Some(3.0));

        let rejected = filter_job(
            &JobInput {
                title: "Platform Engineer",
                location: Some("San Francisco, CA"),
                jd_text: Some("2 years of experience."),
                ..Default::default()
            },
            &FilterOptions::default(),
        );
        assert_eq!(
            rejected.rejection.map(|r| r.code),
            Some(ReasonCode::LocationNotRemoteOrLaOc)
        );
    }

    #[test]
    fn filter_job_rejects_aerospace_hardware_systems_engineer_and_applies_custom_scanner_filters() {
        let run = |title: &str, location: &str, jd: &str| {
            filter_job(
                &JobInput {
                    title,
                    location: Some(location),
                    jd_text: Some(jd),
                    ..Default::default()
                },
                &FilterOptions::default(),
            )
        };

        let aero_title = run(
            "Aerospace Systems Engineer",
            "El Segundo, CA",
            "2 years of experience.",
        );
        assert_eq!(
            aero_title.rejection.map(|r| r.code),
            Some(ReasonCode::TitleExcludedDomain)
        );

        let aero_jd = run(
            "Systems Engineer",
            "El Segundo, CA",
            "Support MBSE, SysML, and spacecraft propulsion integration. 2 years of experience.",
        );
        assert_eq!(
            aero_jd.rejection.map(|r| r.code),
            Some(ReasonCode::TitleExcludedDomain)
        );

        let cloud_systems = run(
            "Systems Engineer",
            "Remote - US",
            "Manage Linux, Kubernetes clusters, and CI/CD pipelines. 2 years of experience.",
        );
        assert!(cloud_systems.accepted());

        let custom = filter_job(
            &JobInput {
                title: "Developer Experience Engineer",
                location: Some("Remote - US"),
                jd_text: Some("2 years of experience."),
                ..Default::default()
            },
            &FilterOptions {
                rules: TitleRules {
                    target_keywords: vec!["Developer Experience Engineer".into()],
                    excluded_domains: vec!["Avionics".into()],
                    ..Default::default()
                },
                ..Default::default()
            },
        );
        assert!(custom.accepted());
    }

    #[test]
    fn a_location_policy_that_is_unset_or_empty_keeps_the_default_behaviour() {
        for value in [
            json!(null),
            json!({}),
            json!({ "metro_areas": [] }),
            json!({ "metro_areas": ["  "] }),
        ] {
            let p = if value.is_null() {
                resolve_location_policy(None)
            } else {
                policy(value)
            };
            assert!(evaluate_location("Remote - US", "", None, true, &p)
                .rejection
                .is_none());
            assert!(evaluate_location("Santa Monica, CA", "", None, true, &p)
                .rejection
                .is_none());
            assert!(evaluate_location("Austin, TX", "", None, true, &p)
                .rejection
                .is_some());
        }
    }

    #[test]
    fn naming_a_built_in_region_still_covers_its_cities() {
        let sets = [
            json!(["Los Angeles", "Orange County"]),
            json!(["Greater Los Angeles Area", "Orange County, CA"]),
            json!(["LA/OC"]),
            json!(["LA metro (hybrid ok)", "OC"]),
            json!(["SoCal"]),
        ];
        for metro_areas in sets {
            let p = policy(json!({ "metro_areas": metro_areas }));
            for loc in [
                "Santa Monica, CA",
                "Irvine, CA",
                "LA, CA",
                "Southern California",
            ] {
                assert!(
                    evaluate_location(loc, "", None, true, &p)
                        .rejection
                        .is_none(),
                    "{metro_areas}: {loc}"
                );
            }
            assert!(
                evaluate_location("New Orleans, LA", "", None, true, &p)
                    .rejection
                    .is_some(),
                "{metro_areas}"
            );
        }
    }

    #[test]
    fn a_custom_metro_list_replaces_the_built_in_one() {
        let p = policy(json!({ "metro_areas": ["Austin Metro Area", "Round Rock"] }));
        for loc in ["Austin, TX (Hybrid)", "Round Rock, TX", "Remote - US"] {
            assert!(
                evaluate_location(loc, "", None, true, &p)
                    .rejection
                    .is_none(),
                "{loc}"
            );
        }
        let rejected = evaluate_location("Irvine, CA", "", None, true, &p);
        let rejection = rejected
            .rejection
            .expect("Irvine is outside the custom metros");
        assert_eq!(rejection.code, ReasonCode::LocationNotRemoteOrLaOc);
        assert!(rejection
            .detail
            .contains("Remote US or Austin Metro Area, Round Rock"));
        assert!(!rejection.detail.contains("LA/OC"));
        assert_eq!(
            evaluate_location("London, UK", "", None, true, &p)
                .rejection
                .map(|r| r.code),
            Some(ReasonCode::LocationNonUs)
        );
        // Metro names are text, never patterns.
        assert!(evaluate_location(
            "Austin",
            "",
            None,
            true,
            &policy(json!({ "metro_areas": [".*"] }))
        )
        .rejection
        .is_some());
    }

    #[test]
    fn turning_remote_off_keeps_only_the_metro_areas() {
        let p = policy(json!({ "remote_us": false }));
        for (loc, workplace) in [
            ("Remote - US", None),
            ("New York, NY", Some("remote")),
            ("", Some("remote")),
        ] {
            for strict in [true, false] {
                let result = evaluate_location(loc, "", workplace, strict, &p);
                assert!(result.rejection.is_some(), "{loc} strict={strict}");
            }
        }
        assert!(
            evaluate_location("Remote - Los Angeles, CA", "", None, true, &p)
                .rejection
                .is_none()
        );
        assert!(evaluate_location("Irvine, CA (Hybrid)", "", None, true, &p)
            .rejection
            .is_none());
    }

    #[test]
    fn title_rejections_do_not_assume_a_particular_field_of_work() {
        let custom = evaluate_title(
            "Platform Engineer",
            &TitleRules {
                target_keywords: vec!["Product Designer".into()],
                ..Default::default()
            },
            None,
        )
        .expect_err("not a product designer");
        assert!(custom.detail.contains("your target keywords"));
        let built_in = evaluate_title("Product Designer", &TitleRules::default(), None)
            .expect_err("not a built-in target");
        assert!(built_in.detail.contains("built-in target keywords"));
        assert!(!custom.detail.contains("DevOps"));
        assert!(!built_in.detail.contains("DevOps"));
    }

    #[test]
    fn the_defaults_the_app_shows_match_the_scanner() {
        let shown: Value = serde_json::from_str(include_str!("../profile/scanner_defaults.json"))
            .expect("scanner_defaults.json parses");
        assert_eq!(shown, built_in_defaults());
        assert_eq!(TARGET_TITLE_KEYWORDS.len(), TARGET_TITLE_SOURCES.len());
        assert_eq!(TARGET_TITLES.len(), TARGET_TITLE_SOURCES.len());
    }

    #[test]
    fn keyword_patterns_skip_blanks_and_match_whole_words() {
        let compiled =
            compile_keyword_patterns(&["  ".into(), "Platform  Engineer ".into(), "C++".into()]);
        assert_eq!(compiled.len(), 2);
        assert!(compiled[0].0.is_match("Senior platform engineer, Remote"));
        assert!(!compiled[0].0.is_match("Platform Engineering Lead"));
        assert_eq!(compiled[1].1, "C++");
    }

    #[test]
    fn extract_yoe_uses_the_lowest_required_floor() {
        let yoe = extract_yoe(Some(
            "Requires 6 years of experience.\nAt least 2 years of experience.",
        ));
        assert_eq!(yoe.min, Some(2.0));
        assert_eq!(yoe.label.as_deref(), Some("2+ yrs"));
        let none = extract_yoe(Some("   "));
        assert_eq!(
            none,
            Yoe {
                min: None,
                max: None,
                label: None
            }
        );
    }
}
