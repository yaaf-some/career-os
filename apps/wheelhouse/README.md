# WaterLine Wheelhouse

An interactive walk along the painted waterfront (Bellwatch to Millhaven), published as a Claude artifact.
A WebGL scene (Three.js r187, vendored in `vendor/`) draws painted plates cut into depth layers; all reading
and interaction is HTML. The page reads the db doc `board/state` (read only) over built-in defaults.

- `index.html`, `style.css`, `content.js` (all text), `geo.js` (plate geometry), `app.js` (walk, sheets, sound), `scene.js` (WebGL)
- `L/` layer plates (`*-back.webp`, `*-mid.webp`, `clean-back.webp`, `layers.json`), `p/` Field Notes plates, `models/` GLB assets
- `source/` how the art was made: `cut.py` (rembg depth cuts), `trawler.py` (Blender), `gen/` (image prompts)

Plates marked "new" were generated for this scene and are **new, unapproved concept art**. Only the Bellwatch,
Millhaven and trawler-aft boards are approved art.

Serve locally with any static server (the page needs HTTP, not `file://`). No secrets or personal data live here.
