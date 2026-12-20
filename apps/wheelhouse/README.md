# WaterLine Wheelhouse

Published as a Claude artifact. Two modes, chosen by `boot.js`:

- **The foreman's hut (default).** One painted first-person interior where a dock worker plans the day, with no walking:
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

Serve locally with any static server (the page needs HTTP, not `file://`). No secrets or personal data live here.
