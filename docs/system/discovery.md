# Discovery

AI-led discovery: the nightly run, suggestions queue and dedupe (EVO-18).

> Code facts here were checked against `crates/api`, `web/` and `scanner/` when this file was split out of `docs/architecture.md`. Index: [README.md](README.md).

## Discovery (being built)

See [ADR-008](../adr/ADR-008-ai-led-discovery.md) and [trust.md](../trust.md) section 5. Code: `crates/api/src/discovery/`. Work in progress and the next slices: `project/tasks/ai-discovery/TASK.md`.

- **Built:** the fetch rules (`policy.rs`), the targets file's `discovery:` block and filter (`settings.rs`, `filter.rs`), API clients for four sources (`sources/`: Adzuna, Arbeitnow, Himalayas, Hacker News), the Common Crawl ATS index (`ats_index.rs`), the ATS board probe (`probe.rs`), the hit store behind the posting guard (`hits.rs`), storage (`store.rs`), the nightly run (`runner.rs`) and the queue routes (`routes/discovery.rs`). **The nightly run reads only the sources switched on in `discovery.sources`:** Himalayas, Arbeitnow and HN Who is Hiring. Their hits pass the posting guard and are stored in `discovery_hits` with a suggestion each. The nightly run calls the Common Crawl ATS index and the board probe only when `discovery.sources.ats_index` is on. The owner's defaults (`DiscoverySources::default`, 2026-12-08) are Himalayas, HN and the ATS index on; Arbeitnow and Adzuna off. Adzuna needs an admin key and is not in the nightly run yet. The master switch, `discovery.enabled`, stays off until the targets file turns it on. `--discovery-dry-run` reads the same APIs once and saves nothing. There is no web page for the queue yet.
- **Nightly run:** with `DISCOVERY_ENABLED=true`, the scheduler waits for `DISCOVERY_START_UTC`, then runs each user whose targets turn discovery on, one after another, until the window (`DISCOVERY_WINDOW_MINUTES`) closes. No request may start after that. A missed start, or a restart during the window, waits for the next night. Each run is a `discovery_runs` row with counts per source. Every night, for each active user, old suggestions expire (30 days) and old hits are deleted (90 days); that needs the kill switch on.
- **Storage:** migration `0012_discovery.sql` adds `discovery_source_state`, `discovery_runs`, `discovery_queries`, `discovery_boards`, `discovery_hits`, `discovery_suggestions` and `jobs.discovered_via`, in each user's database.
- **Queue:** `GET /api/discovery` returns the open suggestions, the last run and each source's state. `POST /api/discovery/suggestions/{id}/approve` and `/reject` decide one; a second decision gets `409 SUGGESTION_CLOSED`. At most 30 job, 10 board and 5 query suggestions are added a night.
- **Dedupe:** a job whose ATS posting or URL key is already saved isn't suggested, and approving one saved since then links it. The same company, title and place only mark a possible duplicate. A suggestion's key stays after any decision, so it never returns.
