//! Demo, e2e and test stand-in for the local model. Answers each task with
//! schema-valid JSON built from the request, so the whole harness runs.

use std::time::Instant;

use super::{AiError, AiProvider, AiTask, BoxFuture, ChatRequest, ChatResponse, ProviderStatus};

#[derive(Debug, Default, Clone)]
pub struct MockAiProvider;

/// The text between the posting delimiters, if any.
fn posting(user: &str) -> &str {
    let open = "<untrusted_job_description>\n";
    let start = user.find(open).map(|i| i + open.len());
    let end = user.rfind("\n</untrusted_job_description>");
    match (start, end) {
        (Some(s), Some(e)) if e >= s => &user[s..e],
        _ => "",
    }
}

/// `[F1] (Section · source) text` lines offered to a tailor run.
fn offered_facts(user: &str) -> Vec<(String, String)> {
    user.lines()
        .filter_map(|l| {
            let rest = l.strip_prefix('[')?;
            let (id, rest) = rest.split_once("] ")?;
            let text = rest.split_once(") ").map(|(_, t)| t).unwrap_or(rest);
            id.strip_prefix('F')
                .is_some_and(|n| n.parse::<usize>().is_ok())
                .then(|| (id.to_string(), text.to_string()))
        })
        .collect()
}

pub fn mock_reply(task: AiTask, user: &str) -> serde_json::Value {
    use serde_json::json;
    match task {
        AiTask::JobScore => json!({
            "reasoning": "Mock comparison of the posting with the profile.",
            "role_stack": 28, "level_reachability": 20, "vibe_culture": 18, "logistics_comp": 12,
            "dealbreaker_triggered": false, "dealbreaker_reason": "",
            "recommended_status": "pending_triage",
            "rationale": "Mock triage match on systems and backend scope.",
            "archetype": "Backend / Platform Engineer"
        }),
        AiTask::JobEval => json!({
            "reasoning": "Mock evaluation.",
            "overall_score": 4.2,
            "archetype": "Staff / Senior Systems Engineer",
            "blocks": {
                "A": "Strong match on Rust, SQLite, and distributed systems architecture.",
                "B": "Core skills align well; verify cloud deployment specifics.",
                "C": "Seniority scope matches candidate level.",
                "D": "Verify compensation band during recruiter screen.",
                "E": "Tailor CV bullets toward latency and reliability metrics.",
                "F": "Prepare architecture walkthrough story.",
                "G": "Standard posting integrity checks passed."
            },
            "report_md": "## Mock Evaluation\n\n- **Score:** 4.2 / 5.0\n- **Recommendation:** Shortlist for tailored application."
        }),
        AiTask::DocDigest => {
            let title = user
                .lines()
                .find_map(|l| l.trim().strip_prefix("PROJECT_DOC_TITLE:"))
                .map(str::trim)
                .unwrap_or("Project Report");
            json!({
                "reasoning": "Mock digest.",
                "title": title,
                "summary": "Mock summarized project report.",
                "stack": ["Kubernetes", "AWS"],
                "verified_claims": ["Mock verified engineering claim."],
                "role_tags": ["Platform Engineer"]
            })
        }
        AiTask::JdExtract => {
            let first = posting(user)
                .lines()
                .map(str::trim)
                .find(|l| !l.is_empty())
                .unwrap_or("");
            json!({
                "reasoning": "Mock extraction.",
                "role_title": {"value": first, "quote": first},
                "seniority": {"value": "unknown", "quote": ""},
                "min_years_exp": {"value": 0, "quote": ""},
                "locations": [],
                "work_mode": {"value": "unknown", "quote": ""},
                "authorization": [],
                "must_have_skills": [],
                "nice_to_have_skills": [],
                "signals": [],
                "pay": {"min": 0, "max": 0, "currency": "", "period": "unknown", "quote": ""},
                "red_flags": [],
                "summary_bullets": ["Mock summary of the posting."]
            })
        }
        AiTask::Tailor => {
            let facts = offered_facts(user);
            let items: Vec<serde_json::Value> = facts
                .iter()
                .take(3)
                .map(|(id, text)| json!({"fact_ids": [id], "text": text}))
                .collect();
            let mut paragraphs = vec![json!({"fact_ids": [], "text": "Dear Hiring Team,"})];
            if let Some((id, text)) = facts.first() {
                paragraphs.push(json!({"fact_ids": [id], "text": text}));
            }
            paragraphs.push(json!({"fact_ids": [], "text": "Sincerely,"}));
            json!({
                "reasoning": "Mock tailoring from the offered facts.",
                "resume": {"title": "", "sections": [{"heading": "Experience", "items": items}]},
                "cover_letter": {"title": "", "paragraphs": paragraphs}
            })
        }
    }
}

impl AiProvider for MockAiProvider {
    fn name(&self) -> &'static str {
        "mock"
    }

    fn model(&self) -> &str {
        "mock"
    }

    fn complete<'a>(&'a self, req: ChatRequest) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
        Box::pin(async move {
            let start = Instant::now();
            let user = req
                .messages
                .iter()
                .find(|m| m.role == "user")
                .map(|m| m.content.as_str())
                .unwrap_or_default();
            let content = mock_reply(req.task, user).to_string();
            let prompt_tokens = req
                .messages
                .iter()
                .map(|m| m.content.len() / 4)
                .sum::<usize>();
            Ok(ChatResponse {
                completion_tokens: Some((content.len() / 4) as u32),
                content,
                model: "mock".into(),
                prompt_tokens: Some(prompt_tokens as u32),
                latency_ms: start.elapsed().as_millis() as u64,
                truncated: false,
            })
        })
    }

    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        Box::pin(async {
            ProviderStatus {
                configured: true,
                reachable: true,
                provider: "mock".into(),
                model: "mock".into(),
                model_present: true,
                model_loaded: true,
                memory_bytes: None,
                busy: false,
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{
        engine::parse_output, DocDigestOutput, JdExtractOutput, JobEvalOutput, JobScoreOutput,
        TailorOutput,
    };

    #[test]
    fn every_mock_reply_passes_its_own_validation() {
        let user = "[F1] (Experience \u{b7} profile/experience.md) Built platform systems.\n\
                    PROJECT_DOC_TITLE: Garden\n\
                    <untrusted_job_description>\nPlatform Engineer\nMore text\n</untrusted_job_description>";
        let raw = |t| mock_reply(t, user).to_string();
        parse_output::<JobScoreOutput>(&raw(AiTask::JobScore)).unwrap();
        parse_output::<JobEvalOutput>(&raw(AiTask::JobEval)).unwrap();
        let digest = parse_output::<DocDigestOutput>(&raw(AiTask::DocDigest)).unwrap();
        assert_eq!(digest.title, "Garden");
        let extract = parse_output::<JdExtractOutput>(&raw(AiTask::JdExtract)).unwrap();
        assert_eq!(extract.role_title.quote, "Platform Engineer");
        assert_eq!(extract.pay.period, crate::ai::PayPeriod::Unknown);
        let tailor = parse_output::<TailorOutput>(&raw(AiTask::Tailor)).unwrap();
        assert_eq!(tailor.cited_ids(), ["F1"]);
    }
}
