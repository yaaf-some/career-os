# Redesign plan (2026-12-15)

The outcome of grill rounds 7 to 12 (`waterline-grill.md`). **Filed as GitHub issues on 2026-12-15:**
E1 to E9 are #437 to #445, W1 to W12 are #446 to #457, and P1 to P5 are #458 to #462; the frames for
W4 to W6 are #502 to #504 (filed later the same day). The issues carry
the Agent brief text and the blocking links; this table is the overview.

## The design in brief

A hobby game in front, a serious engine behind: slow, memorable, cosy aboard and uneasy beyond. The
boat, sea, fishing and logbook stay. Four places: the Boat (home), the Harbour (Lighthouse, Boathouse,
Harbour office), Open water, and Below with the Seabed under it; no place wider than the screen.
Flat shapes and haze in 2.5D (`art-style.md`), drawn with three.js (ADR-044). Sun and search weather
stay; sound is core. iPhone first, iPad second. One Owner with two addresses (ADR-045); a public Demo
with made-up data (ADR-043). The new world replaces the old one; they do not run side by side.

The engine's goal: a few fresh, good matches each day, and an application ready to send in under ten
minutes. Each person runs their own copy (a direction, not work to schedule now).

## Tickets

One PR each, off `main`. "Needs" lists what must merge or happen first. Labels are those in
`docs/agents/triage-labels.md`; world tickets also get `waterline`. Issue bodies follow the Agent brief
form (`.github/ISSUE_TEMPLATE/agent-brief.yml`) and carry `agent-brief`.

### Job engine (first, ahead of the art and three.js work)

| # | Ticket | Needs | Label | Notes |
|---|---|---|---|---|
| E1 | Mark senior and excluded titles as they arrive | none | `ready-for-agent` | Every path that saves a posting marks gated titles; feeds skip them before saving (decided 2026-12-15, to keep D1 writes low); can be brought back; complete the senior-title list |
| E2 | Read technical titles first, newest first | E1 | `ready-for-agent` | Other titles when allowance is left (built: `QUEUE_ORDER_SQL` in `extract/run.ts`) |
| E3 | The owner's location becomes a per-copy setting | none | `ready-for-agent` | Leaves the current files (`lib/visibility.ts`, the `usajobs` feed, `docs/runbooks/discovery.md`); history keeps it |
| E4 | Model test for job reading | E1 | `ready-for-agent` | `gpt-oss-20b`, `gemma-4-26b-a4b-it`, `glm-4.7-flash` against `gpt-oss-120b`; probe on a tiny input first; the golden-set recordings are not there yet |
| E5 | Reader pulls clearance, degree, years and pay | E2 | `ready-for-agent` | Each with a verbatim quote; the model only reads |
| E6 | Scoring rework | E3, E5 | `ready-for-agent` | Rules below |
| E7 | Labelled sample and score check | E6 | `ready-for-human` | Roles already applied to count as "yes"; the Owner marks about 20 more, mostly to find "no"s; labels stay outside the repo. The check runs locally against the private profile file, so it needs no live load |
| E8 | Load the profile, CV template and cover note template | E6 | `ready-for-human` | `tools/import-profile` from private files; live D1 write needs owner approval; every setting value is already answered and stays private |
| E9 | Rescore and cut the backlog to decent matches | E7, E8 | `ready-for-human` | Live D1 write, owner approval; the cut-off comes from the labels |

**E6 rules** (each value is a private per-copy setting):

- Code produces the score. The kind of work is checked first, senior roles are filtered, missing
  information no longer earns full marks, the culture part goes, and a requirement outside the tag
  vocabulary no longer counts for nothing.
- Clearance: when the copy holds none, drop only a posting that requires one already held. "Able to
  obtain" stays.
- Degree: "or equivalent experience" counts as met. A strict requirement is a stretch, not a drop.
- Pay: a posting that lists none is unknown, not a fail.
- Remote: drop a remote posting limited to a region that excludes the owner. Onsite and hybrid only
  within the owner's area.
- Required years above the owner's maximum stay a stretch.
- Platform and customer-facing role families rank equally.

### World

| # | Ticket | Needs | Label | Notes |
|---|---|---|---|---|
| W1 | Art study 2: the Boat in layers, plus daytime | none | `ready-for-human` | AI Studio from a desktop session; test transparency and layer splitting; painted with extra width at the sides for the iPad; the Owner approves the frame on the phone. Done 2026-12-15: study 2 in `art-style.md` |
| W4f | Art study for Open water (#502) | W1 | `ready-for-human` | As W1, for the frame W4 waits on |
| W5f | Art study for the Harbour (#503) | W1 | `ready-for-human` | As W1, for the frame W5 waits on |
| W6f | Art study for Below and the Seabed (#504) | W1 | `ready-for-human` | As W1, for the frame W6 waits on |
| W2 | three.js test: the moving boat scene, live | W1 | built 2026-12-15, iPhone test pending | First change of the switch. Poster while loading; first-load JS ≤ 160 KB gzip and renderer chunk ≤ 420 KB, or say why; WebGL 2 fallback on the phone; no reload over a few minutes |
| W3 | Boat: fishing, catch, logbook, one job page | W2 | `ready-for-agent` | The posting, stage, CV, letter, interview prep and remove move into the job's logbook page; 3–4 warm lamp colours, amber default; book serif on paper; the chart stays aboard; builds the Reduce Motion crossfade (never built) |
| W4 | Open water | W3, W4f | `needs-info` | Sent jobs, follow-ups, the 28-day "keep waiting or let go" |
| W5 | Harbour: Lighthouse, Boathouse, Harbour office | W4, W5f | `needs-info` | Lit windows: unread postings, a board never scanned, low allowance; missing template; unopened reply. The daily key check (ADR-046) moves from the Ice house to the Lighthouse, ahead of the allowance |
| W6 | Below and Seabed | W5, W6f | `needs-info` | Near misses (fit 50–64) on stones, skill weights (fit 1–49) below |
| W7 | Living light and search weather | W3 | `ready-for-agent` | Calm with nothing due; swell and low cloud with 3+ follow-ups due or one 7+ days late; clear and starry the night after a send |
| W8 | Rare delights | W7 | `ready-for-agent` | Whale's back, shooting star or heron; about one visit day in five, once a day at most, never during a catch |
| W9 | Sound | W3 | `ready-for-agent` | Starts on first touch, mute; public-domain recordings only; music later if its rights are confirmed |
| W10 | iPad layout | W6 | `ready-for-agent` | Portrait and landscape; scenes painted with extra width from W1 |
| W11 | Demo site | W6 | `ready-for-agent` | ADR-043; a subdomain never written into the repo; owner approval (infra) |
| W12 | Profile editor in the Boathouse, and edit any letter line | W5, P2 | `ready-for-agent` | Editor sits behind the passkey |

Every switch ticket (W2–W6) says which e2e tests it replaces and needs an Owner-approved frame before
code. It keeps the hidden place list, the one-time ghost finger, the living cues and the contrast
checks; W3 builds the Reduce Motion crossfade, which the old world never had. A failed iPhone test
reverts the change and the old world returns.

**Build order (Owner-approved 2026-12-15):** W2, W3, W4, W5, W6, W12, W7, W9, W8, W10, W11. W7 and W9
need only W3, so they can be built while a place's frame waits for approval. From W2 the old Port is
gone, so until W5 its boards, templates and key check have no screen: the widget keeps the key check
and the templates have the API fallback (`docs/runbooks/tailoring.md`). P4 waits on W11, so it comes
last of the security tickets.

### Security and platform

| # | Ticket | Needs | Label | Notes |
|---|---|---|---|---|
| P1 | Second sign-in address | none | `ready-for-agent` | Owner approval (Access, secret). `access.ts` compares one string; both Access policies and `TF_VAR_allowed_email`; Conformance asserts exactly one identity; fix "one identity/user" wording in charter, `trust.md`, `costs.md` |
| P2 | Passkey re-check before owner changes | none | `ready-for-agent` | ADR-029 part 2; owner approval (Access) |
| P3 | AI Gateway in front of Workers AI | none | `ready-for-agent` | Logs and rate limits only; Guardrails off |
| P4 | Threat model, runbooks, AI guardrail tests, and the Demo's security page | W11, P2, P3 | `ready-for-agent` | |
| P5 | Examine Recraft | none | `ready-for-agent` | Research only; no account without the owner |

R2 for art sources is added when a ticket first needs it.

## Left out

Job-alert email intake, outbound email, calendar, contacts and job notes.
