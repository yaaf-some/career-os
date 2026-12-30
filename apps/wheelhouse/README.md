# WaterLine Wheelhouse

Historical standalone studio-status/painting prototype, previously published as a Claude artifact. This is not the normal game at `apps/web/` or the current one live-aboard boat design. Its old three-level and classic views are retained as experiments, not active development scope; see [current product contract](../../docs/design/waterline-spec.md).

- **The normal view (default): three levels in one tall picture.** Drag or scroll to climb, use the
  ladder buttons or the arrow keys, tap a thing to lean in, Back (or Escape) to lean out.
  - Main room: the lantern-shift painting. Board for project chits, window for the harbour report,
    notes for shipment blockers, desk for the day book. The catch table only leans in for now.
    The lamp changes light and the music note toggles sound.
  - Loft (top) and boat shed (bottom): plain dashed placeholders until their paintings are picked.
    Each thing has a one-word name. Chart, bench and boat only lean in; the boat cannot set sail
    from here.
  - No explaining lines in this view (the owner's rule, 2026-12-24): no hints, captions or
    descriptions of what a thing does unless the owner asks for one.
  - `hut-tower.js` builds the levels. `apps/web/e2e/wheelhouse.spec.ts` is the check.
  - Reduce Motion stops the lamp and zoom.
  - `H/lantern-shift.webp` is the 852 × 1846 WebP of option A from PR #718 (38a8d9d1).
- **The foreman's hut (`?classic=1`).** One painted first-person interior where a dock worker plans the day, with no walking:
  a chalk task board with pinned chits (merged chits move to the done side), a log book you flip page by page (one day
  per page), a clipboard with today's shipment (current stage and what is blocking it), and a window onto the living
  harbour (boats arriving are new work, the weather is CI health). Files: `hut.js` (state, room and paper cards), `hut-words.js` (short copy and live jottings),
  `hut-ink.js` (seeded canvas lettering), `hut-surfaces.js` (cached textures on lit meshes), `hut-scene.js`
  (WebGL: the harbour, lamp lighting from Marigold normals, depth-shifted look), `hut.css`, art in `H/`.
- **The older walk (`?walk=1`).** An interactive walk along the painted waterfront (Bellwatch to Millhaven).
  Files: `style.css`, `content.js` (walk copy and shared defaults), `geo.js`, `app.js`, `scene.js`.

A WebGL scene (Three.js r187, vendored in `vendor/`) draws the painting; hut cards pair canvas handwriting
with searchable, screen-reader HTML. The same HTML supplies the room lettering in `?flat=1` or if rendering fails.
The paper art in `H/paper-*.webp` falls back to gradients. The page reads the db doc `board/state` (read only) over built-in defaults.
The hut also understands optional fields `ci` (`green`/`amber`/`red`), `boats` (0-3), `stage` (number),
`blocked` (list of strings) and `jobs` (`[{id, tag, title, state, done, body[]}]`) on top of `stamp`, `log`,
`landed`, `dock`, `nOpen`, `nMerged`.

- `index.html` (shell; the walk's markup sits in a `<template>`), `boot.js` (picks the mode)
- Walk: `style.css`, `content.js` (all text), `geo.js` (plate geometry), `app.js` (walk, sheets, sound), `scene.js` (WebGL)
- `L/` layer plates (`*-back.webp`, `*-mid.webp`, `clean-back.webp`, `layers.json`), `p/` Field Notes plates, `models/` GLB assets
- `source/` how the art was made: `cut.py` (rembg depth cuts), `trawler.py` (Blender), `gen/` (image prompts)

Plates marked "new" were generated for this scene and are **new, unapproved concept art**. Only the Bellwatch,
Millhaven and trawler-aft boards are approved art.

## Inside the classic hut

Tap the brass desk lamp for first light or blue hour, the sill bell for sound, and the hanging
wooden tag for the older walk. The pennant and chalk slate report CI. A change catches the bell
with a glint. Tap a chit, clipboard, book or window to read it. On narrow screens tap the light
at the edge, swipe or use the arrow keys to pan. Tab reaches the controls and zone shortcuts.

Untried objects glow. New or changed chits catch chalk dust until opened. The guide light favours
those slips, a blocked shipment, today's log and open work. Reduced motion keeps lighting still,
stops the flag and page movement, and makes navigation immediate. The flat fallback keeps plain controls.

Local storage holds `wl-hut-theme`, `wl-hut-sound`, `wl-hut-seen` (used objects),
`wl-hut-chits` (last opened states by ID) and `wl-hut-ci` (last reported colour).
With storage disabled these choices last for the session.

Serve locally with any static server (the page needs HTTP, not `file://`). No secrets or personal data live here.
