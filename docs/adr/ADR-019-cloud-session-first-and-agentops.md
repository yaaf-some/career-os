# ADR-019: Cloud-session-first development and agent operations

- **Status:** accepted, 2026-12-09
- **Extends:** ADR-018 (CI-driven infra)

## Context
Development happens in Claude cloud sessions with a human in the loop. The desktop or Remote Control session exists only for administrative work that a configured cloud session cannot do: creating credentials, dashboard-only settings, and local logins. The first live bootstrap exposed what this needs. A plan job reported success on a failed plan, Deploy raced the infra apply, and the cloud GitHub proxy rejects GraphQL, so `gh pr create` and `gh pr merge` do not work there.

## Decision
1. **Cloud sessions develop; the desktop session administers.** Everything a cloud session needs lives in the repo (`AGENTS.md`, `.claude/`, runbooks) or in GitHub (secrets, environments, variables). Local-only state, such as a CLI login or a `.env`, is never a dependency.
2. **Pull requests and merges from cloud use REST** (`gh api`), with bodies from a file. No GraphQL-backed `gh` subcommands.
3. **A pipeline that can lie is a bug.** Every CI step that pipes a command must fail when the command fails. Checks assert on the plan as data (no unexpected destroys or replaces) and on live state after apply, not just on exit codes.
4. **Permission tiers:** read and plan; branch write with a draft PR; no agent writes for `infra/` and deploy beyond a PR. Apply stays behind the owner's `infra-apply` approval. A scheduled or fired prompt is never approval for an owner-stop action (AGENTS.md rule 5).
5. **Agent operations live inside this repo** under `.claude/` and `docs/agentops/`, laid out so they can be extracted into a plugin later. No separate repo for now.
6. **Staying current is automated and reviewed:** a scheduled job collects feeds (Claude Code releases, Anthropic status and release notes, model deprecations, docs index) and opens an issue; a human reads it. No LLM in the collection step.
7. **Infrastructure testing is tiered** (see the roadmap): static checks and mocked plan tests on every PR; plan-JSON assertions; a sandbox apply against a separate free Cloudflare account on `infra/` changes and nightly; a read-only conformance check after every apply; scheduled drift detection with a clean baseline.

## Consequences
- (+) Any cloud session can pick up work from the repo alone; failures are caught before the approval gate, not after.
- (+) Blast radius is physical: the sandbox token cannot reach production, and drift and conformance tokens are read-only.
- (−) A second Cloudflare account and its token are owner admin work. Zone-scoped resources (DNS, DNSSEC, WAF, zone settings) cannot be sandboxed without a second domain, so they stay plan-only plus the conformance check.
- (−) Several claims remain unverified (see the research digest) and must be measured before relying on them.
