# Runbook: The reviewer agent on high-risk PRs

- **Owner:** owner
- **Service / Scope:** `.github/workflows/reviewer.yml`, `.github/scripts/review-agent.sh`
- **Automation Level:** Automated once turned on; off by default
- **Last Drilled:** never
- **Drill Status:** UNVERIFIED (the request and the review text are tested offline in `review-agent.test.sh`; no review has been posted yet)

## Purpose

A protected-path PR (CODEOWNERS, [change-control.md](change-control.md)) waits for the owner. The reviewer agent reads the PR's diff against `docs/trust.md` and posts one review with a written second opinion, so the owner starts from a list of what to look at, and the record shows that a second check was made. It never approves and never blocks: the review is a COMMENT, which Risk Gate and the ruleset do not count.

## What it does

- Runs on PRs to `main` that are high risk, after Risk has run on each push while the PR is ready for review. Drafts are skipped. To ask for a review of any one PR now, whatever its tier and drafts included: Actions → Reviewer agent → Run workflow, with the PR number.
- One review per commit: a push gets a new review, a re-run does not repeat one.
- The workflow starts from `workflow_run` (after Risk) or by hand, so the copy on `main` runs, never the PR's copy. (It used `pull_request_target` until GitHub began blocking that trigger by default on public repositories on 2026-12-02, after which every run ended in `startup_failure`.) Nothing from the PR is checked out or run: the diff is fetched through the GitHub API and sent to the model as text, with an instruction that it is data. The model gets no tools and no repository access, so a diff that tries to steer it can at worst change the words of a review that never counts as an approval.
- A diff over 400,000 bytes (about 100,000 tokens), or one GitHub refuses to return, is not reviewed, rather than reviewed in part. The run summary says why.
- The model's text is posted with any `@name` broken up, so it can never notify anyone.

## Cost

Each review is one paid model call on the owner's Anthropic API key. Its size is the diff plus `docs/trust.md` and the risk list in, and up to 16,000 tokens out. The run summary records the tokens each review used. It runs only on high-risk PRs, once per commit, so a busy week is a few dozen calls. Set a monthly spend limit on the key in the Claude Console, which is the hard stop, and pick the model with the price in mind (`REVIEWER_MODEL`).

## When

- Once, to turn it on (Steps 1 to 3).
- To turn it off: Step 4.

## Preconditions

- Risk tiers are in place on `main` (`.github/scripts/risk-tier.sh`; until it is there, the workflow does nothing).
- An Anthropic API key for this use alone, with a monthly spend limit, created by the owner in the Claude Console.

## Steps

1. Settings → Secrets and variables → Actions → Secrets → New repository secret: `REVIEWER_ANTHROPIC_API_KEY`, the key.
2. Same page, Variables: `REVIEWER_MODEL`, a current model ID from Anthropic's models page. Optional: `REVIEWER_EFFORT` (`low`, `medium` (default) or `high`).
3. Set the variable `REVIEWER_ENABLED` to `true`.
4. To turn it off, set `REVIEWER_ENABLED` to anything else, or delete it. To stop spending at once, revoke the key in the Claude Console.

## Verify

Open (or push to) a PR that touches a high-risk path. Within a few minutes the PR has a review that opens with "Reviewer agent: a second opinion on commit …", and the Reviewer agent run's summary shows the tokens used. A medium or low PR gets a summary line and no review.

## If a review looks wrong

It is a second opinion, not a gate: the owner's own review decides. A review that repeats instructions from the diff, praises the change for no reason, or says it was told to approve is a sign the diff tried to steer the model; treat the PR as suspect and read it closely.

## Rollback

Set `REVIEWER_ENABLED` to anything but `true`. Nothing else depends on it.
