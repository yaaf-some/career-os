# EVO-32 · iPhone polish: profile layout and docs editor

**Phase:** 3 · **Status:** open · **Blocked by:** none · **Blocks:** nothing
**Absorbs:** EVO-33

## Why
The owner tested the installed PWA on an iPhone (2026-12-02) and hit two defects: Profile sections have
mismatched widths and the page does not fit the screen; the docs editor is cramped, its textarea
auto-expands awkwardly, and the keyboard covers the caret. This is the app's primary device.

## Done when
- [ ] `/profile` fits portrait in one column: consistent section widths and insets, no horizontal scroll, nothing overflowing.
- [ ] The editor gets room on narrow screens (full-height sheet or full-screen mode), grows smoothly while typing, keeps the caret visible above the iOS keyboard.
- [ ] Light and dark both checked; desktop unchanged or better.
- [ ] Both verified on a real iPhone, installed PWA.

## Where it lives
- `web/src/features/profile/` — FilesView, profile-docs
- `web/src/index.css` — the 16px iOS field rule, safe-area insets
- `web/src/components/ui/` — the sheet primitive

## Verify
```bash
npm test
```
Plus a viewport check at iPhone size asserting `document.documentElement.scrollWidth <= innerWidth` on
`/profile`, and a manual pass on the device.

## Notes
- Likely causes: fixed widths, `min-w-*`, long unbroken strings, nested containers with different padding. Use `min-w-0` and `break-words`.
- Follow `docs/ui-contract.md`: one card width per column, 4/8px grid, no nested bordered cards, `min-h-*` not fixed heights.
- Check `visualViewport` and keyboard overlap; the 16px field font rule is already in `index.css`.
