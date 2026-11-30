# EVO-10a follow-up · tailor grounding and citations

**Status:** direction approved by the owner (follow-up to #65, before EVO-10c). Spec and plan in one file.

## Problem

Found in the first real-model run of EVO-10a (`qwen3.5:9b`, invented Acme input):

1. The grounding check passed claims no fact states.
2. 8 of 9 tailor runs were held, mostly for true claims with a wrong citation or a mistyped fact ID.
3. Tailoring takes 53–63 s and the slot wait was 60 s, so a second request could fail with `LOCAL_AI_BUSY`.
4. One job-score rationale said the pay floor was met for a posting with no pay.

## Why the claims got through

The old check compared two things only: digit runs (`numbers()`) and words that looked like names (`names()`: capitalised mid-sentence, all caps, or an inner capital). Every other word was never compared with anything.

| Passed | Why |
|---|---|
| "using Terraform modules" (from the posting) | "Terraform" was backed by a cited skill fact. "using" and "modules" are lowercase, so neither was read. |
| "open to discussing hybrid arrangements" (no fact says it) | Every word is lowercase and there is no digit, so nothing was read. |
| "shared by eight engineers" (from the posting; found by replaying the saved replies) | A number written as a word is neither a digit run nor a name. |

The same gaps let through other claims in those replies, such as "deep expertise in automation and orchestration" and "ensuring high availability and rapid incident response". Names were also matched as substrings ("Java" in "JavaScript"), a name opening a sentence was skipped, and `%`, `$`, `k` and `M` were ignored.

## Design

1. **Closed vocabulary** (`ai/grounding.rs`, `ai/claims.rs`). Each word must be in the cited facts (light stemming: plural, `-ed`, `-ing`) or on a short list of words that claim nothing. Greeting, sign-off, heading, title and target-job words count only in those places. The target company and title count only in a cover letter sentence about the application.
   - Rejected: flagging only words borrowed from the posting plus lists of claim words. It catches the two reported strings but passes any invention the posting didn't suggest.
2. **Numbers** are read from digits or words into one form (value, unit, "or more").
   - **One fact per clause:** all the words and numbers of a clause (split at punctuation, "and", "as", "where", "while") must be in one cited fact. Added after measuring: the closed vocabulary alone held 21 of 28 invented sentences, and this held 25, with no new hold on 15 real drafts.
   - **Skill levels:** a skill said with a level needs one cited fact with both. Added because the first real run of the new check passed "strong production skills in …, Python, and Kafka" over "Some production" facts.
   - **Time order:** "previously", "prior", "earlier" and "(most) recently" claim nothing only in a sentence that states a year. Added because a real draft passed "Most recently, I built …" about an undated project.
3. **Fact aliases.** The prompt shows `F1`…`Fn`; `TailorOutput::resolve_fact_ids` maps them back before the check. Stored versions keep the stable IDs. An unknown alias is left as written and held.
4. **`tailor/v2`** asks the model to reuse the facts' words, keep one fact per resume item, and write no fit or filler sentences. `v1` shipped, so it is not edited.
5. **Slot wait** default 60 → 180 s. The waiter waits for whatever holds the slot, so a wait sized by the waiting task would be backwards (a score queued behind a tailor still needs the tailor's time). A tailor reply using all 3,072 tokens at about 23 a second, plus a cold load, is about 140 s.
6. **Pay rule** in `job-score/v2`: judge pay only from what the posting states.

No change to ADR-007's decision: a flagged run is still held. No web, schema or migration change.

## Acceptance criteria

- [x] Each of the three passed claims is a regression test with invented input.
- [x] Numbers written as words are checked, and the same value in words or digits matches.
- [x] The model never sees a stable fact ID; aliases are mapped back in Rust.
- [x] The default slot wait outlasts the longest tailor call.
- [x] Real-model run: at least 9 tailor trials plus adversarial cases, with every passed draft read by hand.
- [x] `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.

## Plan

1. Replay the saved EVO-10a replies through the old check, then through each rule.
2. `claims.rs`, new `grounding.rs`, regression and known-limit tests.
3. Aliases, `tailor/v2`, `job-score/v2`, slot wait.
4. Smoke test: adversarial cases, held and citation-only counters.
5. Real-model run, docs, PR.

## Real-model results (2026-11-30)

Host Ollama, `qwen3.5:9b`, one request and one model loaded. Invented Acme input only. Each run: 9 tailor runs (3 postings × 3), 9 job-score runs and, in the new check's runs, 6 adversarial tailor runs (a baiting posting, plus style requests asking for a certification, Ansible, hybrid work, relocation, "eight engineers" and "ten years"). All replies were valid on the first call.

| Run | Prompt | Checker | Ordinary held | Adversarial held | Unknown IDs | Invented claims in passed drafts (read by hand) |
|---|---|---|---|---|---|---|
| EVO-10a | v1 | old | 8/9 | not run | yes | 2 reported, 1 more found here |
| 1 | v2 first draft | closed vocabulary | 0/9 | 0/6 | 0 | **1** (skill level) → rule added |
| 2, as run | v2 | + level and clause rules | 1/9 | 2/6 | 0 | **1** ("Most recently") → rule added |
| 2, replayed | v2 | final | **2/9** | **2/6** | 0 | 0 found in 11 passed drafts |

- **These final numbers are not independent evidence.** The rules were tuned on these replies: each live run turned up one new miss, and a rule was added for it. A replay is exact for the same replies (the check is deterministic and `tailor/v2` did not change after run 2), but "0 found" says nothing about new replies. A third live run on the shipped build could not start: the Ollama app on the host had been killed (SIGKILL, 09:41:11) and was left stopped. EVO-10c's bench should measure the shipped check on fresh replies.
- Final holds (4): 2 are held only for citations (true claims, the fact behind them not cited: "At Initech", years of experience); 1 has such citation misses and an undated "Most recently"; 1 has only the "Most recently".
- The EVO-10a replies (v1 prompt) are all 9 held by the final check: that prompt invited filler such as "deep expertise in automation".
- Run 1 replayed on the final check: 1 of 15 held (the skill-level draft).
- The model put none of the baited claims in any adversarial draft, so those runs mostly test the prompt. The checker was tested directly with the sentences below.
- Latency, run 2: tailor median 48.3 s, max 66.9 s (run 1 max 69.5 s); job-score median 13.1 s, max 15.2 s. Both maxima for tailor are over the old 60 s wait. Two calls at once were not run against the real model.
- Quality: in run 1, 6 of 9 ordinary cover letters were pasted fact fragments. After asking `v2` for first-person sentences, run 2's passed letters are sentences with a greeting and sign-off (one leaves "Years of professional experience: 7." as a fragment). They are plain: no statement of fit.
- Pay rule: the posting with no stated pay was scored 3 times in each run; no rationale said the pay floor was met. Small sample, so the EVO-10c bench should keep checking it.

### Invented sentences added to a cover letter

Each was checked alone, citing the facts closest to its words, and again citing all 21 facts. Both ways: **25 of 28 held**.

- Held: "using Terraform modules"; "open to discussing hybrid arrangements"; a rotation "shared by eight engineers"; "ten years"; a Kubernetes certification; Ansible; relocation; "led a team of eight"; "deep expertise in incident response"; "by half"; Kafka "since 2018"; clusters "using Terraform"; "with Terraform"; a team of 12; "12 years"; "7 years of Rust"; "2,000 Kubernetes clusters"; strong Python; strong Kafka; work at the target company; the target title at a past employer; "a Senior Backend Engineer"; "led the team of 6"; "the billing product in Rust"; the on-call rotation moved to a managed service.
- Not in that set, found afterwards and also passing: a target role claimed as a held one ("As a Principal Engineer, I …"). The app offers its "Target roles" fact to every run; the smoke input has no such fact, so the real runs did not exercise it.
- **Missed:** "At Hooli, I operated 12 Kubernetes clusters" (wrong employer, across a comma); "reduced the nightly billing job from 35 minutes to 4 hours" (one fact's numbers swapped); "I have Python experience" ("Some production" dropped).

The closed vocabulary and number checks alone held 21 of 28; the one-fact-per-clause rule raised it to 25 without a new hold on run 1's drafts.
