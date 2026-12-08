# Roadmap

Live plan for career-os. Work is named by slug. The queue is `project/queue.json`; this file is the human-readable view of it. Retired legacy and JOB ids are mapped in `project/archive/` (legacy id map) and are not used for new work.

## Ready

- `ai-discovery`: store fetched posting text and discovery hits behind the Rust posting guard. Plan in progress; the guard exists, so the real remaining work is the nightly API-source slice.
- `ai-bench-routing`: frozen golden set and local model routing bench. Blocked on the owner's golden set location and the local model path (see `project/STATE.md`).

## Done

- `fit-shadow-run`, `fit-scheduler`, `fit-picks-quality`, `fit-routes`, `fit-bench`, `fit-readers-ui`: the fit engine, shadow run, routes, bench and readers.
- `rust-scanner-cutover`: in-process Rust scanner; Node sidecar retired.
- `tailnet-edge`: tailnet-native TLS, loopback-only port, forged-header refusal.
- `google-teardown`: Google paths and dependencies removed.
- `runbook-system`: runbook standard and three drilled runbooks (archived by #197).

## Not planned

- Application Studio, candidate interview, company scout, mobile polish, hybrid AI backend. Cut or deferred; reopen only with a new slug and a written task.
