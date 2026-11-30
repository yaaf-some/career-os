# ADR-008: AI-led discovery

- **Status:** Accepted (2026-11-30, EVO-18). Being built one PR at a time; "Planned" marks what doesn't exist yet. The design is in `project/changes/EVO-18-ai-discovery/spec.md`.

## Context

The app only reads job boards the owner has saved. Discovery looks for new boards and jobs at night. What it reads is written by strangers: API rows, forum comments and, later, web pages, search results and job-alert mail. [ADR-007](ADR-007-local-only-ai.md)'s model is small and easy to mislead. Looking also sends something out: the roles and places searched for.

## Decision

**Code navigates, the model only reads.** Code picks every source and builds every request. A model call has no tools, and **model output never becomes a URL**. Planned: the local model classifies hits and reads free text under ADR-007's schema and quote checks, and may propose search queries. A proposed query has a fixed shape, is shown exactly as it would be sent, and runs only once approved.

**Nothing is saved as yours without approval.** What discovery finds waits as a suggestion in the user's own database. Only the owner's approval adds a job to `jobs` or a board to `sources`, or lets a proposed query run. A rejected suggestion keeps its key, so it never returns.

**Off by default.** A nightly run needs `DISCOVERY_ENABLED` and the user's `discovery.enabled`. Each source has its own switch.

**Pages and APIs have different rules.** A page is fetched only if the deny list, `robots.txt` (RFC 9309) and the host's limits allow it. A documented API follows its own terms, so `robots.txt` isn't read for it; the deny list, the address check, pacing and back-off still apply, and it follows no redirect. Both send an honest user agent with no personal contact, and no login or cookie. The only credentials are keys for APIs that issue them.

**Narrow link following (planned).** Code may fetch, once, a search result or one link it took from a post or comment, and nothing deeper. From there, only an ATS board rebuilt on a fixed host from a checked name. A page fetch may follow up to 3 redirects, each hop checked again. These are the only changes to [ADR-006](ADR-006-in-process-scanner.md)'s "no redirects" and "never follows links".

**Isolation for the search engine and the browser (planned).** SearXNG, and a headless browser if one is built, run on internal Docker networks. Their only way out is a small proxy, this repository's binary with no volumes and no `.env`, which dials only public addresses.

**One run at a time, with a deadline.** A run starts at a set UTC time. Users run one after another, and no request starts after the window closes. A missed start, or a restart during the window, waits for the next night, so a restart can't start the nightly caps again.

## Consequences

**Positive**

- Injected text can at worst mislabel a hit or make a bad job look good. It can't run anything, send anything or save anything.
- The only way from fetched text to the pipeline is a button the owner presses.

**Trade-offs and residual risks**

- The owner has to review the queue. Nothing arrives by itself, and a suggestion nobody decides on expires after 30 days.
- Job sites and search services see the roles and places searched, from the home IP.
- The owner can approve a fake job or a phishing link. The queue shows plain text and the link's host (planned, with the web page).
- An approved job is scored like any posting, so its text reaches the local model, under the same limits as any other posting.
