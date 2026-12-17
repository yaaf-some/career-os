# Redesign plan (2026-12-15)

Before WaterLine work, read the [owner-approved A/B/C hybrid](art-style.md), inspect the [relevant boards](art-references/README.md) and check the [roadmap](waterline-roadmap.md). The hybrid governs conflicts with earlier briefs. Depth changes with distance sailed on the surface.

The outcome of grill rounds 7 to 12 (`waterline-grill.md`). **Filed as GitHub issues on 2026-12-15:**
E1 to E9 are #437 to #445, W1 to W12 are #446 to #457, and P1 to P5 are #458 to #462; the frames for
W4 to W6 are #502 to #504 (filed later the same day). The issues carry
the Agent brief text and the blocking links; this table is the overview.

## The design in brief

A living indie fishing world in front, a serious engine behind: slow, memorable, cosy aboard and
uneasy beyond (*Dredge*, *Sid Meier's Pirates!*, and *Creatures of the Deep* in mood and feel). One
continuous sculpted 3D sea bay links the four places: the Boat (mid-bay fishing grounds), the Harbour
(headland + docks with Lighthouse, Boathouse, Harbour office), Open water (drifting bottles), and Below
with the Seabed under it.
Pure procedural sculpted 3D geometry + `three/webgpu` TSL ocean, depth transparency, contact foam,
warm lantern light pools, and horizon fog (`art-style.md`, `ADR-044`, `ADR-048`) — zoomed out at an
elevated ~28° 3/4 view for portrait iPhone readability, with a bottom-third invisible floating joystick,
upper-two-thirds camera orbit, diegetic bobbing buoys, and a non-punishing *Dredge* timing-ring catch.
Light cozy boat/Harbour touches unlock from applications sent; zero damage, fuel, stamina, or currency.
Solar progression, search weather, and sound stay. iPhone first, iPad second. One Owner with two
addresses (`ADR-045`); a public Demo with made-up data (`ADR-043`).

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
| W1 | Art study 2: the Boat in layers, plus daytime | none | closed | Study 2 in `art-style.md` (kept as colour/mood reference after `ADR-048`) |
| W4f | Art study for Open water (#502) | W1 | closed (`superseded`) | Retired by `ADR-048` (pure procedural 3D bay) |
| W5f | Art study for the Harbour (#503) | W1 | closed (`superseded`) | Retired by `ADR-048` (pure procedural 3D bay) |
| W6f | Art study for Below and the Seabed (#504) | W1 | closed (`superseded`) | Retired by `ADR-048` (pure procedural 3D bay) |
| W2 | three.js test: the moving boat scene, live | W1 | closed (#447) | Built initial `WebGPURenderer` + `WebGL 2` budget-safe shell |
| W3 | Boat: fishing, catch, logbook, one job page | W2 | closed (#448) | Unified `Logbook`, `WetNote`, 4 lamp colours, `Chart`, Reduce Motion crossfade |
| W3b | Living 3D Boat & continuous bay (#526) | W3 | closed (#526) | Replaces sliced 2D PNG cutouts with ~28° zoomed-out sculpted 3D bay (`three/webgpu` + TSL Gerstner ocean, bottom-third floating joystick + upper camera orbit, V-wake, Harbour headland/lighthouse, deep abyssal leviathan, diegetic buoys, *Dredge* timing-ring catch, solar day/night base & cozy touches) |
| W3c | Frontier Core: `koota` ECS, 2D SDF islands, `128×128` TSL ocean, dry-hull mask & Thermal DRS | W3b | closed (#529) | `ADR-049`: modular `stage/engine/` + `stage/shaders/`, analytical 2D SDF archipelago & cove sheltering, 3-point wave slope tracking, `128×128` boat-following ocean, GPU probe, visibility pause, iOS PWA polish, CSP-safe `?debug` `TechInspector` |
| W3d | Frontier GPU: compute wake/sonar, compute boids, MRT half-res bloom & bay pulse | W3c | closed | `ADR-049`: `128×128` 30 Hz compute wake/sonar grid (with `64×64` WebGL 2 fallback), `320` `instancedArray` boids (1 draw call), single-pass MRT half-res selective HDR bloom, ACES + dithering + `PCFShadowMap`, quiet bottom-right bay pulse + auto pulses |
| W4 | Open water (#449) | W3d | closed (#449) | Drifting glass bottles seaward in the 3D bay, non-numeric urgency beacons, Chart/Places routing, Logbook nudges & 28-day keep/let-go |
| W5 | Harbour: Lighthouse, Boathouse, Harbour office (#450) | W4 | closed (#450) | Interactive 3D Lighthouse, Boathouse & Harbour office on headland/docks, independent MRT window urgency (ADR-046 keys first), dock milestones, paper station modals |
| W6 | Below and Seabed (#451) | W5 | closed (#451) | Smooth 3D Dive Below & Seabed camera (`0 -> 1 -> 2`), Reef Stones (`fit 50–64`), heavy iron Skill Weights (`1–49`) lifting inline tags into `WetNote`, sunken wreck & Seabed plaques with `SunkLog`, and Fresnel sunlight shafts |
| W7 | Living light and search weather (#452) | W3b | closed (#452) | Continuous solar light (`usePlace` + Chart light pin), calm vs overdue swell (`>= 3` due or `>= 7d` late) fog/cloud drift vs starry post-send nights, unlit daytime cabin/lighthouse, and leviathan depth response |
| W8 | Rare delights (#453) | W7 | `ready-for-agent` | 3D breaching whale's back, shooting star, or Harbour heron (~1 visit in 5, never during a catch) |
| W9 | Sound (#454) | W3d | `ready-for-agent` | Amended by `ADR-049`: pure procedural Web Audio synthesis (ocean lap, trawler hum, sonar chime, bump, seal bell); starts on first touch, mute control |
| W10 | iPad layout (#455) | W6 | `ready-for-agent` | Wide portrait/landscape 3D framing, joystick/orbit layout, and readable projected tags |
| W11 | Demo site (#456) | W6 | `ready-for-agent` | ADR-043; a subdomain never written into the repo; owner approval (infra) |
| W12 | Profile editor in the Boathouse, and edit any letter line (#457) | W5, P2 | `ready-for-agent` | Editor sits behind the passkey |

Every world switch ticket keeps the hidden place list (`<nav aria-label="Places">`), one-time ghost finger, living cues, Reduce Motion pure-opacity crossfade + accessible 1-tap controls, contrast checks, and lists the E2E tests it replaces/updates.

**Build order (updated 2026-12-16, `ADR-049`):** `W3b` (#526, closed), `W3c` (#529, closed), `W3d` (#530, closed), `W4` (#449, closed), `W5` (#450, closed), `W6` (#451, closed), `W7` (#452, closed), `W12`, `W9`, `W8`, `W10`, `W11`. Now that `W3c`–`W7` are built, `W8`–`W10` advance on top of the upgraded engine. P4 waits on `W11`.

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
