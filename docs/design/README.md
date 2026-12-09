# Design brief

What the app should feel like and who it is for. The enforceable rules (tokens, type, spacing, accessibility) are in [`../ui-contract.md`](../ui-contract.md) and are checked by tests; this brief is the intent behind them. When the two disagree, the contract wins until this brief is changed on purpose.

## Audience

One person: the owner, searching for early-career cloud, DevOps, SRE, platform and customer-facing technical roles. They use the app daily, in short sessions, and want to decide quickly: is this worth my time, what should I do next, what did I already do. No onboarding, no team features, no empty marketing states.

## Direction (decided)

Tactile and calm, in the spirit of Apple, Craft and Arc: a tinted frame, a raised neutral canvas, one chosen accent, warm paper in light and monochrome in dark. The system type stack, no webfonts. The look is a product decision already encoded in `web/src/index.css` and the contract tests.

## Voice

Plain, short, specific. Say what happened and what to do next ("Scan finished: 12 new, 3 worth a look"), not how the system feels. No exclamation marks, no emoji, no "AI-powered" language. A score always shows its reason (ADR-015, ADR-022): a number without evidence does not appear.

## Principles

1. **Decide fast.** The first screen answers "what needs me today". Detail is one tap away, never in the way.
2. **Evidence over claims.** Anything the app asserts (fit, gaps, company facts) shows where it came from.
3. **The human decides.** The app drafts and ranks; it never applies, sends or discards on its own (ADR-020).
4. **Quiet by default.** Health, usage and errors are visible when something needs attention, not as permanent chrome.
5. **Phone and desktop are both first-class** (the PWA is installed on iOS), with the same actions on both.

## Anti-patterns (what makes a UI look generated)

Purple or blue-to-purple gradients; glows and glossy blobs; gradient text; emoji as labels; "New" sparkle badges; uppercase tracked micro-labels everywhere; pulsing elements; cards inside cards; uneven spacing; five accent colors. The `unslop` skill lists the full set and is the review lens for new screens.

## Screens today

Today, New (swipe triage), Saved (list and pipeline), Job (overview, fit, documents, activity), Profile, Sources, Settings. The old local-AI screen and its status chrome were removed on 2026-12-09: the AI tiers now run in the Worker and runners (ADR-020, ADR-025), and their status will return as a small usage panel (ADR-025), not a settings screen.

## Open decisions (owner)

These are not decided, and no screen should be redesigned until they are:

1. **Primary device.** Phone-first (quick triage in the day) or desktop-first (review and tailoring at a desk).
2. **Density and character.** A dense instrument (tables, keyboard-first), an editorial reading surface, or a workbench with panes.
3. **v1 screens.** Which of the current screens stay, merge or go, and where the usage panel and the evidence view live.

Next step when decided: one page per screen in this folder (purpose, data, states, empty and error copy), then build.
