# Wheelhouse assets and effects

## The foreman's hut (default mode)
- `H/foreman.webp` (188 KB, 1672x941 RGBA): the interior, painted with Codex image generation (`source/gen/foreman.sh`, prompt `source/gen/prompts/foreman.txt`) from the approved Bellwatch and Millhaven plates plus the hut plate as style references. The window panes were painted flat chroma green; `source/foreman_prep.py` keys them to transparent (with despill) so the live harbour shows through. The blank surfaces take canvas lettering from `hut-surfaces.js`. Each mesh samples the plate's depth and lamp shader before the glow and grain passes. Each page uses its own inverse homography.
- `H/foreman-nrm.webp` (42 KB) and `H/foreman-dep.webp` (5 KB, half size): Marigold normals and depth of the interior (same script; the panes are filled with a dusk grey for the model). The room shader adds warm light from the two lamps where a surface faces them (only the change from flat, so the painted light stays) and shifts near and far things differently as you look (mouse on desktop, drag on phone). `?flat=1` turns normals and depth off.
- The window spans (612,122) to (1087,530). Lamps sit at (490,292) and (1445,432). The rig carries transparent buttons and searchable fallback text.

| Painting pixels | Top left | Top right | Bottom left | Bottom right |
| --- | --- | --- | --- | --- |
| Slate | 55,178 | 425,178 | 55,540 | 425,540 |
| Clipboard | 1228,198 | 1380,198 | 1228,438 | 1380,438 |
| Left page | 1210,578 | 1348,575 | 1200,672 | 1345,672 |
| Right page | 1355,570 | 1500,585 | 1348,672 | 1525,672 |
| Sill | 745,590 | 1057,590 | 745,635 | 1057,635 |

- Layout: narrow screens show the painting at full height and you look between Board, Window and Desk (tap the pills, drag, or arrow keys); wide screens show the whole painting (top and bottom edges fade into the room if the screen is taller).
- The harbour (`hut-scene.js`): the approved Bellwatch plate behind the window with the water rippled by a shader, lamp glows, the moored trawler (`L/trawler-mid.webp`) bobbing, up to three boats sliding in along the far water (one per open pull request, same sprite, smaller and dimmed), drifting fog, and rain when CI is red. First light crossfades to the first-light bay plate. `ci` green: thin mist; amber: hazy with light rain; red: storm with rain.
- Weights for Marigold are 4.7 GB: set `HF_HOME` to a folder outside the repo before running the scripts in `source/`.
- Not done yet: the harbour has one boat sprite (the trawler), so arrivals look alike; the log book on the desk shows only the first lines (tap for the real pages); no sound.

## Where things sit
- Runtime art: `L/*.webp` (depth layers, 200 KB or smaller each) and `p/*.webp` (Field Notes plates).
- Sources, one folder per asset with a version: `source/<asset>/v<N>/`.
  - `source/trawler/v1/`: `trawler-painting.png` (full-size master), `prompt.txt`, and the first-pass Blender model (`blender_trawler*.py/.glb`, **unused**: it did not hold up beside the plates).
  - `source/gen/`: prompts and runner for the generated plates; `source/cut.py`: rembg depth cutter (`NOFILL=1` keeps open gaps such as rigging).
- Painted assets are generated with Codex image generation, using the approved plates as style references, then cut with rembg.
- Labelled in-scene as "New concept art · unapproved" except the Bellwatch and Millhaven plates.

## Effects, described so they can be rebuilt in any engine
Each is a small shader or sprite rule driven by one time value.
- **Water ripple (back plates):** below the horizon, offset the texture x by `sin(v*150 + t*1.25 + x*26) * (0.0014 + depth*0.0045)` and y by `sin(v*95 - t*0.85 + x*21) * 0.0016`; add warm glints where `sin*sin` peaks, only on bright pixels.
- **Reflection:** a copy of the subject mirrored about its waterline, 30% of its height, ripple `sin(q*70 - t*1.3)` growing with distance, alpha fading as `(1-q)^1.6`, tinted cool.
- **Sway (trawler rigging):** shift x by `sin(t*1.1 + y*3) * 0.0035 * h^2` where `h` is height above the rail.
- **Rock and bob (trawler):** rotate about the waterline by `sin(0.8t)*0.018 + sin(0.31t)*0.012`, bob `sin(1.1t)*1.6 + sin(0.43t)*0.9` px.
- **Lamp flicker:** additive soft sprite, opacity `0.82 + 0.12 sin(6t) + 0.06 sin(14t)` per lamp with its own phase.
- **Steam and smoke:** 7-8 soft sprites per source, life = `(t*0.08*rate + phase) % 1`; rise, drift right, grow, alpha `sin(life*pi)*0.5`.
- **Foam wake:** two wide thin sprites at the hull's waterline, alpha pulsing 0.18 to 0.42.
- **Fog:** two tiled soft-noise bands (behind and in front) drifting at different speeds and parallax.
- **Parallax:** back plates move at 0.55 of the walk, subjects at 1.0, front fog at 1.35.

## Desktop layout (checked at 1920x1080 and 1440x900 as well as phone sizes)
- `geo.js` marks screens wider than 1.2:1 as `wide`: plates are sized to span the full width (allowing for each plate's off-centre shift), the baseline drops to 97% of the height so water fills to the bottom edge, props are 1.25x, and the trawler comes forward as a moored foreground boat (rendered in front of the buildings). Portrait sizes are unchanged.

## Walk props (v1)
- Sprites: `L/crates.webp`, `L/post.webp`, `L/nets.webp` (RGBA, 640 px long side, sizes in `L/props.json`). Prompts: `source/gen/prompts/props-common.txt` + `prop-*.txt`, runner `source/gen/props.sh`, cutter `source/prop_cut.py`. Full-size masters stay in the private tools folder (not in git).
- Painted with Codex image generation from the approved plates as style references; labelled with the other new art as unapproved.
- Placed between stops (`PROPS` in `scene.js`), standing in the water like the piles in the plates, 1.12x parallax, each with a reflection.
- Life: crate raft bobs and rocks (`sin(0.9t)*2.2 px`, `sin(0.7t)*0.012 rad`); net and rope ends sway in the shader (`x += (0.6 sin(1.3t + ph + 4y) + 0.4 sin(2.7t + 2ph)) * amp * h^2`, `h` = distance below the hang point, amp 0.011 to 0.012); lantern glow flickers like the plate lamps.
- Marigold test (`source/marigold_run.py`, venv and weights kept in the private tools folder): `prs-eth/marigold-normals-v1-1` fp16 on MPS, about 2.6 GB of weights, 4 steps, one image 768 px long side in roughly 3 s on the M2 (depth the same). `L/trawler-nrm.webp` (35 KB) is its normal map of the trawler; `litMat` in `scene.js` adds lamp light and a dusk key that rolls with the rock, only as a change from flat so the painted light stays. `?flat=1` turns it off for comparison. Verdict: reads as paint, not CG, but the lift is small at phone size.
- Walk-wide rollout (`source/marigold_walk.py`, about 7 s per plate for normals plus depth on the M2): every cut-out has `L/<stop>-nrm.webp` (normal map, about 20 KB) and `L/<stop>-dep.webp` (Marigold depth, 1 = far, half size, about 3 KB); the three props have `L/<prop>-nrm.webp`. `midMat` and `propMat` in `scene.js` add lamp light and the dusk key from the normals (only the change from flat), and shift the cut-out by `(near - 0.35) * look` using the depth, where `look` is the eased lean from dragging the walk and, on desktop, the mouse. Strength is capped at about 1% of the width. `?flat=1` turns normals, depth and the trawler lighting all off. Reduced motion holds `look` at zero.
- Final checks: `declutter()` in `app.js` flips overlapping hotspot labels below their pin and nudges them sideways (boiler, shed, end on phone). Approved-plate backs parallax at 1.0 and the back layer crossfades with the farther plate held opaque under the nearer one, which removed the blur smear where the cut-out left holes. Checked in Chromium and WebKit at 390x844 and 1440x900 (and Chromium at 1920x1080), lit and `?flat=1`; WebKit phone frame time about 17 ms (60 fps).
- Mid-walk fixes: each stop's cut-out (`fade` uniform in `midMat`) and the shed chalkboard (`--vis`) are gone by the halfway point, so a subject never floats over the next stop's back plate; a plate's side fade widens by 0.2 as it slides off its stop, so its edge never shows as a seam; labels slide back inside 50 px of the screen edges once the walk settles (`keepLabelsOnScreen`, clear of the nav arrows).
- Cut-out edges: `source/defringe.py` (run in the private tools venv; pymatting) erodes the matte 1 px, feathers it and re-estimates the edge colour from the subject, which removed the pale halo (trawler) and dark outline (other cut-outs). Applied to every `L/*-mid.webp` and the three prop sprites, same sizes so the normal and depth maps still line up.
- Tried and dropped: clean backdrop plates for landing/end made with Codex (it removed the towns and piers); Comfy Tatami (needs a 20.5 GB int8 Qwen-Image-Edit checkpoint; this Mac has 16 GB, and it makes flat tileable maps, not maps for painted scenes).
