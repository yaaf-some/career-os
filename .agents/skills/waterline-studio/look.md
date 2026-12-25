# Look bible

The owner's direction (2026-12-21): the game was too smooth and play-dough. Target is Dredge: intense, dreary, old, worn.

## The three concept boards (read one only when the task is about that mood)

Local mirror: `~/Code/career-os-field-notes-v46/concept-art/` (webp; convert with `sips -s format png <in> --out <out.png>` to view). Each `original-*-full.webp` is a full board.

| Board | Mood | Key features |
|---|---|---|
| A Last Watch | rain-dark basalt, storm | rain streaks, white lighthouse with beam on the cliff and stairs, rust-red working sheds, crane, net and floats |
| B Sunken Sun | coral sunset, violet water | white arched hillside village, coral cliffs, umbrella pines, red-tiled roofs, awnings, teal and cream fishing boat |
| C Bell Marsh | green fog and marsh | hanging moss on cliffs and piers, dense fog, green copper roofs, bell buoy on a moss float, waterfalls, murky green water |
| Bay at Dusk | combined benchmark | bell tower, working harbour, red trawler |

Every board also shows: faceted turquoise shallows, a dark deep-water pool offshore, local ripples where a fish rises, glowing windows reflected as broken amber paths, a moored boat tied with rope and tyres.

## Rules

- Grade: lower saturation, murkier greens and greys, darker values and heavier fog at dusk and night; less clean pastel.
- Water: dark, heavy, low contrast, not glossy; small sun and moon glints on crests, not a grid or a mirror.
- Surfaces: grime, soot, rust streaks under metal, salt and water stain and moss at the waterline, chipped faded paint, weathered planks, stronger AO in cavities. All of it from CC0 scans.
- Shape: slight bevels and irregularity; nothing perfectly rounded or moulded.
- Night: a real starfield and a moon, moonlight on the scene and a soft reflection path on the water.
- Life: drifting mist, lantern flicker, gulls, fish ripples, a slow-blinking buoy light, fireflies over marsh, rain streaks in storms.

## CC0 sources and logging

Use only CC0 material: [ambientCG](https://ambientcg.com) (API: `https://ambientcg.com/api/v2/full_json?type=Material&q=<term>`; download `https://ambientcg.com/get?file=<Id>_1K-JPG.zip` with plain curl) and [Poly Haven](https://polyhaven.com) (public API). Keep 1K files under `~/Code/career-os-native-tools/textures/`, never in the repo. Add each used texture's name, URL and licence (CC0 1.0) to `docs/studio/wear-textures.md` in the same PR. Never imitate a browser to get a download; no accounts or credentials.

## What counts as done for a look change

One shot at 393 portrait and one at 1920 for day, dusk, night and storm where the change applies, opened and described, with `errors: []`; before and after where you changed existing art; the concept board it matches named.
