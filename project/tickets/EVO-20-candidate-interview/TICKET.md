# EVO-20 · Candidate interview and a fuller profile

**Phase:** 2 · **Status:** open · **Blocked by:** EVO-11, EVO-18 · **Blocks:** tailoring quality

## Why
The app does not really know who the owner is. Gates, rubric weights and tailoring prompts are tuned against
a thin profile, so "fit" is partly guesswork and drafts have too few grounded facts to cite.

## Done when
- [ ] A structured interview covers experience and the evidence behind each claim, skills at honest levels, projects (career-os, stator), interests, constraints, role-family breadth.
- [ ] Every fact is stored in `DATA_DIR` with an ID — never in git — and the owner approves each one.
- [ ] The targets file is retuned from the new profile.
- [ ] A rerun of triage and tailoring on recent jobs shows the change.

## Where it lives
- `crates/api/src/profile/` — facts, targets
- `web/src/features/profile/` — the interview surface
- `DATA_DIR` — the dossier (outside the repo)

## Verify
```bash
cargo test -p career-os-api profile
```
Manual: every stored fact traces to an owner-approved answer; zero fabrication.

## Notes
- Positioning: ahead-of-the-curve early career (platform, IaC, Kubernetes, AI infrastructure, local LLM harnesses), always grounded in real evidence.
