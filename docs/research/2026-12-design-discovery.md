# Design discovery, 2026-12-09

Four research passes feeding the ground-up rebuild ([../design/concept.md](../design/concept.md)): award-winning mobile design, UX philosophy and interaction research, the iOS PWA toolbox, and the job-search tool landscape. This is a digest, not the raw reports. **Evidence grades:** **[V]** the source was opened and read; **[U]** seen only in search snippets, secondhand, or the researcher's own judgment. Nothing marked [U] should be treated as fact; it is a lead to test on the owner's own phone.

## 1. What the best apps do (transferable patterns)
- **One line per item, in fixed slots (Flighty).** "Airport boards have one line per flight… they've had 50 years of figuring out what's important"; the aim is "almost boringly obvious". [V, Apple Behind the Design: Flighty] → rows with title, company, fit chip and one decisive fact in the same place every time.
- **Design for the bad moment (Flighty).** Assume the user is glancing, offline, stressed. → Today is ordered by what is about to go wrong, not by recency. [V]
- **Swipe is an accelerator, buttons are the path.** Hidden gestures are hard to remember (Nielsen Norman Group) [V]; WCAG 2.5.7 requires a single-pointer alternative to any drag [V]; Smashing 2013 says explain only the key gestures [V]. Destructive actions should commit on release, not mid-drag, and motion should be interruptible (Rauno Freiberg) [V].
- **Motion that gets out of the way.** Animation on a frequently repeated action starts to feel slow; removing it made the tool feel faster (Freiberg) [V]. → card exit about 150 ms; richer motion only for rare moments (stage change, approving a draft).
- **Triage has a third outcome.** Superhuman treats "needs more time" as a first-class state; Mailbox's swipe-left was snooze [secondary, V]. → "Look closer" resurfaces later, with a reason.
- **Speed and a defined end.** Superhuman targets about 100 ms (secondary [U]) and tells users to triage in two passes [U]. → optimistic updates, preload the next card, a real "all clear" end state, no infinite scroll.
- **Whitespace, bold type, restrained colour, a dimmed list behind an open item (Things 3)** [V, MacStories]; Today split into daytime and evening [V].
- **Perceptually uniform colour (Linear moved to LCH)** [V]; colour alone is not enough, add shape or label (Halide, secondary [U]).
- **Avoid:** badges on every row, avatar-led rows, streaks and vanity stats, counts that cannot clear, confirm dialogs, infinite feeds, bare scores, sparkle iconography, chat-bubble UI for documents.

## 2. Rules from UX research
1. Primary actions in the lower half. Thumb-zone maps are from 2013 to 2016 phones; treat as a heuristic and test on the owner's device. [V secondary: Smashing 2016; Hoober's exact figures U]
2. A visible button is the primary path; swipe layers on top. [V: Nielsen Norman Group, WCAG 2.5.7]
3. Replace confirmation with undo (Raskin). Keep skipped items reversible from a list as well as a toast, for VoiceOver users. [V: A List Apart]
4. Two levels of disclosure at most. [V: Nielsen Norman Group]
5. Specific labels ("Gap: no Kubernetes production experience", never "Details"): information scent. [V]
6. One posting at a time with a progress line is plausible, but the choice-overload literature has a near-zero mean effect, so test it. [U, abstract only]
7. Fit explanation: a verdict, 2 to 3 reasons, 1 to 2 gaps, honest confidence; never a bare number. **But** explanations can raise acceptance of wrong answers (Bansal et al., CHI 2021) [V], and forcing functions reduce over-reliance though users dislike them (Buçinca et al.) [V]. → quick triage keeps reasons short; **draft approval forces the owner to check each claim** against its fact.
8. Quiet by default; one place asks for attention. [U, Case's calm technology via snippets]
9. At most four tabs with text labels. [U; the Apple page returned a stub]
10. Reading: single column, comfortable measure, Dynamic Type. [U, convention]
11. Motion for cause and continuity; honour reduced motion. [U]
12. Every state is a designed screen; AI scorer failure shows "unscored", never an invented score. [judgment]
13. Haptics are a bonus, never a dependency. [U]
14. Touch targets at least 44 px (WCAG minimum 24). [V for WCAG 2.5.8]
15. Honest small wins, never a rejection count. [U, abstracts only]

**Where the evidence is weak (test with the owner, do not assume):** choice overload and one-card versus list; swipe versus buttons (no controlled study found); whether reasons help or bias the owner's judgment; thumb reach on the real phone; haptics, digest cadence and motivational tone.

**Open conflict between sources:** one agent recommends against Tinder-style card stacks for a deliberate decision (a list with a peek sheet compares better); the UX and landscape agents lean toward one card at a time for speed. Unresolved: prototype both.

## 3. The toolbox (iOS PWA, current as researched)
- **Bottom sheet with detents:** Base UI Drawer (`@base-ui/react` 1.9.0, MIT, React 19 peer) [V], already a dependency; docs list snap points, swipe direction, nested drawers and iOS workarounds. Vaul is **unmaintained** per its README [V]: avoid.
- **Swipe rows and cards:** hand-rolled Pointer Events with `touch-action: pan-y` (about 60 lines), or `@use-gesture/react` 10.3.1 [V]. Beware edge swipes against iOS back-swipe.
- **Springs:** skip `motion` at first (about 33 kB gzip; about 5 kB with `LazyMotion` and `m`, per its docs [V]); CSS `linear()` easing and the Web Animations API cover most uses.
- **Transitions:** View Transitions through TanStack Router's `viewTransition` option [V]; progressive enhancement. Safari version history is [U]; iOS stops transitions on swipe-back [V, WebKit]. Keep under 300 ms and gate on reduced motion.
- **Popovers and menus:** Base UI, or Popover API and CSS anchor positioning (Safari 26.0) [V, WebKit].
- **Scroll-driven animation:** decorative only (Safari 26.0) [V]. **`interpolate-size`:** avoid; use grid-template-rows 0fr to 1fr. [V partly]
- **Haptics:** the hidden `<input type="checkbox" switch>` trick works from iOS 17.4 [V], but one README claims Apple patched it in 26.5 [U]. Never depend on it; one wrapper that fails silently.
- **Push:** Declarative Web Push is available for Home Screen apps from iOS and iPadOS 18.4 [V, WebKit]; JSON payload with a required `navigate` URL and optional `app_badge`; no silent push. The Worker must send the declarative format.
- **Storage and offline:** persist TanStack Query to IndexedDB, call `navigator.storage.persist()`, precache only the app shell, never cache authenticated API responses in the service worker (Access sessions plus stale data). [V for quota and eviction policy, WebKit]
- **Small stuff:** Sonner 2.0.8 and cmdk 1.1.1 are MIT and React 19 compatible [V] but both optional (cmdk is desktop only). Hand-written inline SVG for sparklines and score bars. `text-wrap: pretty` shipped in Safari 26.0 [V]. axe-core plus a manual VoiceOver pass for accessibility. Skip shadcn as a package.
- **Budget:** about 100 to 150 kB gzip for the first route is the researcher's estimate [U]; measure with `vite build` instead.
- **Not researched:** Badging API, Web Share Target and file handling on iOS. Do not assume a share-sheet "save job" path exists.

## 4. Job-search landscape (weakest pass: almost all [U], several vendor sources)
Themes that recur, not measured facts: silence and ghosting hurt more than rejection; trackers get abandoned; context is lost by callback time; ghost and reposted jobs; application floods; auto-apply backfires and is distrusted; ATS "scores" are distrusted because the vendor's number is not the employer's. Product ideas worth keeping from it:
- **Gate-fail cards that explain themselves** with a one-tap "the gate was wrong" override that feeds the rules.
- **A "Screen" pile for companies** (Hey-style): approve a company once and its roles flow in, or block it for good.
- **Dedupe by canonical key** with every source and the earliest-seen date on one card.
- **Freshness and ghost-risk chip** with reasons (age, repost count, identical text for 60+ days).
- **Application receipt:** freeze the posting text, document version and cited fact ids at the moment of applying.
- **"Why this callback" recall card:** role, score reasons, facts cited, last action.
- **Quiet state:** applications with no reply for 21 days move to Quiet, confirmed in a batch, reopened if the company resurfaces.
- **Follow-up queue:** a daily short list with a drafted note citing facts; the owner copies it out; nothing is sent.
- **Low-energy five-minute session:** only decisions that are due.
- **Gap trends:** which gaps recur across gated or passed roles, to steer what to learn.
Not covered by any pass: Wellfound, Otta, Himalayas, Indeed mobile, real user voices (Reddit), interview-prep usage, adjacent domains. A second pass is needed before leaning on any claim about what users want.

## Addendum, 2026-12-09: what gives award winners personality without overwhelm
The owner found the "device" prototype too calm and its 3D shadows too heavy. A second look at winners, read and screenshotted in WebKit at phone size:
- **Concentrate, don't spread.** (Not Boring) Habits, a 2022 Apple Design Award winner, uses "fairly off-the-shelf" standard controls and puts everything into one interaction, the checkbox: a hold, 3D animation, sound, haptics and particles, "maybe six or seven things", where games use two or three times that. The prototype did the reverse (3D on every control, a flat payoff).
- **One loud colour on a calm ground.** The Lando Norris site (OFF+BRAND, listed as Awwwards Site of the Year 2025; unconfirmed against the official list) puts a single electric lime on off-white and deep olive, with a serif and a heavy sans mixed. Things keeps a white interface but gives each place its own coloured icon.
- **Confident type.** Flighty's site leads with a headline that fills the screen; Moonlitt (2026 winner, Interaction) leads with one deep colour field and plain bold type.
- **A real-world analogy.** Flighty models its boards on airport signage ("they've had 50 years of figuring out what's important"); Habits frames 66 days as a 66-level game.
- **Routine is "boringly obvious"; fun lives in rewards.** Flighty's playful surface is Passport, shareable stats, not the flight list.
- **Go wide first.** Flighty sketches 20 ideas per concept before choosing.
Applied: the next look is flat (no heavy shadows), uses stronger colour, and puts its energy into the tick and the send moment. Three directions (one loud colour, a colour per place, a full colour field) were mocked for the owner to choose.

## Sources worth keeping (opened)
Apple Behind the Design: (Not Boring) Habits (`developer.apple.com/news/?id=9ab1g4r3`); notboring.software, flighty.com, culturedcode.com/things, landonorris.com and moonlitt.app as rendered in WebKit on 2026-12-09.
Apple Behind the Design: Flighty (`developer.apple.com/news/?id=970ncww4`); Apple Design Awards 2025 and 2026 pages; Freiberg, Invisible Details of Interaction Design (`every.to/p/invisible-details-of-interaction-design`); Linear, How we redesigned the Linear UI (`linear.app/now/how-we-redesigned-the-linear-ui`); MacStories, Things 3 review; Smashing, Gesture-Driven Interface (2013) and The Thumb Zone (2016); Nielsen Norman Group on progressive disclosure and information scent; WCAG 2.2 Understanding pages for target size and dragging movements; A List Apart, Never Use a Warning When you Mean Undo; Bansal et al., arXiv 2006.14779; Buçinca et al., arXiv 2102.09692; WebKit blog posts for Safari 26.0, 18.4, Declarative Web Push and the storage policy update; Base UI Drawer docs; the npm registry pages for the libraries named above.
