//! Versioned prompt files (`crates/api/prompts/<task>/v<N>[.<family>].md`) and
//! the JSON schema per task. Files are compiled in; see `prompts/README.md`.

use std::sync::LazyLock;

use super::{model_family, AiTask};

#[derive(Debug, Clone, PartialEq)]
pub struct Prompt {
    pub task: AiTask,
    pub version: u32,
    /// Set for a per-model-family override.
    pub family: Option<String>,
    pub think: bool,
    pub temperature: f32,
    pub num_predict: u32,
    /// The system prompt. `{{name}}` placeholders are filled by the caller.
    pub system: String,
}

impl Prompt {
    /// What the audit row records, e.g. `tailor/v1` or `tailor/v1.gemma4`.
    pub fn id(&self) -> String {
        match &self.family {
            Some(f) => format!("{}/v{}.{f}", self.task.as_str(), self.version),
            None => format!("{}/v{}", self.task.as_str(), self.version),
        }
    }

    /// The system prompt with `{{name}}` placeholders filled in.
    pub fn render(&self, vars: &[(&str, String)]) -> String {
        let mut out = self.system.clone();
        for (name, value) in vars {
            out = out.replace(&format!("{{{{{name}}}}}"), value);
        }
        out
    }
}

/// Every prompt file. A new file must be added here.
const SOURCES: &[(AiTask, &str, &str)] = &[
    (
        AiTask::JdExtract,
        "jd-extract/v1.md",
        include_str!("../../prompts/jd-extract/v1.md"),
    ),
    (
        AiTask::JobScore,
        "job-score/v1.md",
        include_str!("../../prompts/job-score/v1.md"),
    ),
    (
        AiTask::JobScore,
        "job-score/v2.md",
        include_str!("../../prompts/job-score/v2.md"),
    ),
    (
        AiTask::JobEval,
        "job-eval/v1.md",
        include_str!("../../prompts/job-eval/v1.md"),
    ),
    (
        AiTask::DocDigest,
        "doc-digest/v1.md",
        include_str!("../../prompts/doc-digest/v1.md"),
    ),
    (
        AiTask::Tailor,
        "tailor/v1.md",
        include_str!("../../prompts/tailor/v1.md"),
    ),
    (
        AiTask::Tailor,
        "tailor/v2.md",
        include_str!("../../prompts/tailor/v2.md"),
    ),
    (
        AiTask::Tailor,
        "tailor/v3.md",
        include_str!("../../prompts/tailor/v3.md"),
    ),
];

/// The forced output schema for a task (Ollama `format`).
pub fn schema(task: AiTask) -> &'static str {
    match task {
        AiTask::JdExtract => include_str!("../../prompts/jd-extract/schema.json"),
        AiTask::JobScore => include_str!("../../prompts/job-score/schema.json"),
        AiTask::JobEval => include_str!("../../prompts/job-eval/schema.json"),
        AiTask::DocDigest => include_str!("../../prompts/doc-digest/schema.json"),
        AiTask::Tailor => include_str!("../../prompts/tailor/schema.json"),
    }
}

static PROMPTS: LazyLock<Vec<Prompt>> = LazyLock::new(|| {
    SOURCES
        .iter()
        .map(|(task, name, text)| {
            parse(*task, text).unwrap_or_else(|err| panic!("prompt file {name}: {err}"))
        })
        .collect()
});

pub fn all() -> &'static [Prompt] {
    &PROMPTS
}

/// The newest prompt for `task`: a family override for `model` if one exists,
/// otherwise the newest generic file.
pub fn select(task: AiTask, model: &str) -> &'static Prompt {
    let family = model_family(model);
    let newest = |want_family: bool| {
        PROMPTS
            .iter()
            .filter(|p| p.task == task)
            .filter(|p| match &p.family {
                Some(f) => want_family && f.eq_ignore_ascii_case(family),
                None => !want_family,
            })
            .max_by_key(|p| p.version)
    };
    newest(true)
        .or_else(|| newest(false))
        .unwrap_or_else(|| panic!("no generic prompt file for task {}", task.as_str()))
}

/// Splits `---` front matter from the body and reads its keys.
pub fn parse(task: AiTask, text: &str) -> Result<Prompt, String> {
    let text = text.replace("\r\n", "\n");
    let rest = text
        .strip_prefix("---\n")
        .ok_or("missing front matter (the file must start with ---)")?;
    let (front, body) = rest
        .split_once("\n---\n")
        .ok_or("front matter is not closed with ---")?;

    let mut version = None;
    let mut family = None;
    let mut think = None;
    let mut temperature = None;
    let mut num_predict = None;
    for line in front.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let (key, value) = line
            .split_once(':')
            .ok_or_else(|| format!("bad front matter line: {line}"))?;
        let value = value.trim();
        let bad = |what: &str| format!("{key}: expected {what}, got {value:?}");
        match key.trim() {
            "version" => version = Some(value.parse::<u32>().map_err(|_| bad("a number"))?),
            "family" => family = Some(value.to_string()),
            "think" => think = Some(value.parse::<bool>().map_err(|_| bad("true or false"))?),
            "temperature" => temperature = Some(value.parse::<f32>().map_err(|_| bad("a number"))?),
            "num_predict" => num_predict = Some(value.parse::<u32>().map_err(|_| bad("a number"))?),
            other => return Err(format!("unknown front matter key: {other}")),
        }
    }
    let system = body.trim().to_string();
    if system.is_empty() {
        return Err("empty prompt body".into());
    }
    Ok(Prompt {
        task,
        version: version.ok_or("missing version")?,
        family,
        think: think.ok_or("missing think")?,
        temperature: temperature.ok_or("missing temperature")?,
        num_predict: num_predict.ok_or("missing num_predict")?,
        system,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_task_has_a_generic_prompt_and_a_schema_with_reasoning_first() {
        for task in AiTask::ALL {
            let p = select(task, "qwen3.5:9b");
            assert_eq!(p.task, task);
            assert!(p.family.is_none());
            assert!(p.num_predict >= 256, "{}", p.id());
            assert!(p.system.contains("JSON"), "{}", p.id());

            let raw = schema(task);
            let parsed: serde_json::Value = serde_json::from_str(raw).expect("schema is JSON");
            assert_eq!(parsed["type"], "object");
            // Property order matters (the model writes `reasoning` first), so it is
            // checked on the raw text, which is what Ollama receives.
            let props_at = raw.find("\"properties\"").unwrap();
            let first_key = raw[props_at..].split('"').nth(3).unwrap();
            assert_eq!(first_key, "reasoning", "{}", task.as_str());
            let required: Vec<&str> = parsed["required"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap())
                .collect();
            let props: Vec<&String> = parsed["properties"].as_object().unwrap().keys().collect();
            assert_eq!(required.len(), props.len(), "{}", task.as_str());
        }
    }

    #[test]
    fn job_score_has_its_weight_placeholders() {
        let p = select(AiTask::JobScore, "any");
        let rendered = p.render(&[
            ("role_stack", "35".into()),
            ("level_reachability", "25".into()),
            ("vibe_culture", "20".into()),
            ("logistics_comp", "20".into()),
        ]);
        assert!(rendered.contains("role_stack: 0 to 35"));
        assert!(!rendered.contains("{{"));
    }

    #[test]
    fn front_matter_parsing_and_override_choice() {
        let ok = parse(
            AiTask::Tailor,
            "---\nversion: 2\nfamily: gemma4\nthink: true\ntemperature: 0.3\nnum_predict: 900\n---\nSay JSON.\n",
        )
        .unwrap();
        assert_eq!(ok.id(), "tailor/v2.gemma4");
        assert!(ok.think);
        assert_eq!(ok.num_predict, 900);

        for bad in [
            "no front matter",
            "---\nversion: 1\n",
            "---\nversion: x\nthink: false\ntemperature: 0.1\nnum_predict: 1\n---\nbody",
            "---\nversion: 1\nthink: false\ntemperature: 0.1\n---\nbody",
            "---\nversion: 1\nthink: false\ntemperature: 0.1\nnum_predict: 1\ncolor: red\n---\nbody",
            "---\nversion: 1\nthink: false\ntemperature: 0.1\nnum_predict: 1\n---\n   ",
        ] {
            assert!(parse(AiTask::Tailor, bad).is_err(), "{bad}");
        }

        // No overrides ship yet: every family falls back to the generic file.
        assert_eq!(select(AiTask::Tailor, "gemma4:e4b").id(), "tailor/v3");
        assert_eq!(select(AiTask::JobEval, "unknown-model").id(), "job-eval/v1");
    }
}
