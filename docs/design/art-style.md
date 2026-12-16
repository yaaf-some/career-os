# WaterLine visual benchmark — Bay at Dusk

**Owner approved 2026-12-16 · [WaterLine #547](https://github.com/yaaf-some/career-os/issues/547).**
Open the [full-size PNG](art-references/bay-at-dusk.png) before designing, building or reviewing the game.
This board governs art direction wherever earlier studies, briefs or prompts disagree.
It is concept art for a living 3D scene. Keep it out of the runtime bundle.

![Portrait sailing view on the left. On the right, the hillside bell lighthouse, working shipyard and red trawler at sunset.](art-references/bay-at-dusk.png)

## What to preserve

- **Left panel · sailing.** A heavy boat low in the portrait frame, a curved wake, clear water ahead and two distinct destinations. Tall, moss-capped basalt cliffs enclose one large bay. Match collision to visible rock. Waterfalls and mist separate the planes.
- **Water.** Sail farther from shelter to move from translucent green shallows through deep blue to an ink-dark abyss. Stay on the surface throughout. A reflection fading or a single ripple is enough to suggest unease. No dive, reel-depth control or overt monster reveal.
- **Upper right · Settings Town.** A tall timber beacon with an exposed bronze bell, narrow hillside stairs, pitched roofs and a lit landing. Its vertical silhouette should guide the player home.
- **Middle right · Content Town.** A low waterfront of oxblood sheds, exposed boat ribs, a crane and a red waterwheel. Keep the working pier readable from offshore.
- **Lower right · trawler.** A stout red hull with a charcoal belly, ochre rail, ivory wheelhouse, curved copper-green roof, striped stack, stern winch and amber lamp. Preserve its weight and recognisable silhouette even when small.
- **Light and form.** Moderately faceted planes and restrained detail. At dusk, coral light reflects across cool water and violet cliffs. At other hours and in rain, preserve the contrast between welcoming lamps and uncertain water. Keep the solar cycle.

## Review a change

For stage changes follow AGENTS.md and [ADR-050](../adr/ADR-050-waterline-v2-cove-and-assets.md).
Compare `cove-dusk` with the left panel, `harbour` with the two towns and `boat-closeup` with the trawler.
Inspect day, night and storm too. At phone size, can you pick out the bow, the way home and the transition to deep water?
Include relevant before/after frames and explain deviations in the PR. A clean console alone cannot establish visual quality.
Keep touch, reduced motion and rendering budgets intact. Ask the owner before replacing this benchmark.

## Historical studies

The remaining notes record earlier decisions and prompts. Use the board above for new work.

### Earlier direction

The calm of *Alto's Odyssey* and *Monument Valley* meets the tactile seafaring atmosphere of *Dredge*:
cosy aboard, uneasy beyond. Character comes from sculpted low/mid-poly silhouette, real moving water,
warm point-light pools, and distance haze — never baked cutouts or messy texture clutter.

### Original 3D rules (ADR-048, amended by ADR-050)

- **Camera & framing:** Elevated **~28° zoomed-out 3/4 view** sized for narrow iPhone screens:
  sky/stars/sun/moon and distant Harbour silhouette sit across the upper band, while the sculpted
  wooden trawler, V-wake foam, spaced bobbing buoys, and translucent underwater life read cleanly
  below. The camera stays above water.
- **Sculpted geometry (no bare boxes, no sliced PNGs):** Build props procedurally in `three.js`
  (`LatheGeometry`, `ExtrudeGeometry`, lofted hulls, beveled cliffs/docks, boathouse, tapered lighthouse
  with rotating volumetric beam, buoys, glass bottles, kelp, reef stones, schooling fish, and a
  multi-segment spline-animated leviathan). Retires `boat-night-*.webp` cutouts and `W4f`–`W6f`.
- **TSL Gerstner ocean & light:** Subdivided wave mesh (`>= 48×48`) with analytical normals,
  Beer-Lambert depth absorption (`shallow sea-glass teal` → `deep abyss`), hull & shore contact foam
  rings, specular glints, warm boat lantern pools (`amber` default, `tallow`, `hearth`, `copper`),
  exponential horizon haze/fog, and a subtle fine paper grain.
- **Full solar progression & leviathan mood:** Sunny sea-glass daytime (clear reefs, gulls, darting
  fish shoals; faint deep shadow only) shifting continuously through dusk into misty lantern-lit night
  where the abyssal leviathan patrols calmly past reefs below and rises slightly with overdue swell.
- **Keep clean restraint:** Never bloom, glossy photoreal materials, harsh UI boxes over the water,
  boat damage, stamina/fuel/currency, or catch penalties. Subtle cozy boat/Harbour visual milestones
  unlock purely from applications sent.

### Palette and mood studies

Studies 1–2 document earlier palette experiments.

- Clean geometric silhouettes, no outlines, smooth gradients.
- Depth from layered haze: far things are paler and smaller.
- Few colours per light. At night: deep teal, dusk violet-blue, pale mist, and warm lamp accents
  (`amber`, `tallow`, `hearth`, `copper`) for lantern and lit windows. By day: soft sea-glass teal
  water, pale blue-grey sky fading to warm pale mist at the horizon, muted slate land, and warm ochre
  wood on the boat and Harbour docks.
- Never: gloss, bloom, lens flare, neon, photorealism, fine clutter, or lettering baked into the art.

### Earlier tools

1. **Procedural `three/webgpu` + `three/tsl` geometry & shaders** (`apps/web/src/app/world/stage/`) —
   with budgeted hero meshes under ADR-050.
2. **Google AI Studio** (`art-references/`): Historical Studies 1–2 kept strictly for colour/mood
   inspiration; no further 4:3 cutout frames (`W4f`–`W6f`) required.

Getting the files out: AI Studio saves each chat to the Owner's Google Drive, and an image attached to
a prompt is saved there as its own file, byte for byte. So a frame is exported by attaching it to the
prompt box (a short page script scales it to 1920 px first), downloading that file from Drive, and
removing the attachment before the next run.

## Study 1: the Boat at night

Nano Banana 3 in Google AI Studio, aspect 9:16, 2K, grounding off. The approved result is
`art-references/study-1-c-flat-haze.jpg` from the earlier flat-art phase.

```text
Concept frame for a calm, moody indie game, portrait phone screen. Scene: night at sea. In the lower
third, a small wooden fishing boat seen from the side, one warm lantern hanging from a short mast, a
lone figure fishing with a line in the water. The boat is cosy and safe. Beyond it: dark calm water, a
faint moon reflection, low mist, and far off a lighthouse on a strange headland with only two lit
windows. Something very large and barely visible may lie deep under the water. Uneasy and quiet, never
frightening. Leave open calm water and sky for interface elements. Style: minimalist flat-shape mobile
game art in the spirit of Alto's Odyssey and Monument Valley: clean geometric silhouettes, smooth
two-tone gradients, layered atmospheric haze for depth, a very fine paper grain, no outlines. Limited
palette: deep teal, dusk violet-blue, pale mist, and one warm amber used only for lantern and windows.
No gloss, no bloom, no lens flare, no neon, no photorealism, no glossy 3D look, no fine clutter, no text
or lettering, no borders, no UI.
```

## Study 2: the Boat, wide, by night and day, in layers

Nano Banana 3 in Google AI Studio (2026-12-15), aspect 4:3, 4K (4672×3504), grounding off, thinking
medium, one chat in turn order. The Owner approved `art-references/study-2-a-night-wide.jpg` and
`art-references/study-2-b-day-wide.jpg` on the phone; use them as the references for later scenes.

**Night, wide** (background opaque, `study-1-c-flat-haze.jpg` attached). Approved: it keeps study 1-c's
look, and the phone and iPad crops both hold the boat, lantern and lighthouse.

```text
Use the attached image as the style and scene reference: keep its exact art style, palette, boat,
lantern, figure, lighthouse headland and mood. Repaint the same night scene as a wide 4:3 landscape
frame for a calm, moody indie game that must also crop to a tall portrait phone screen. Keep the
composition's vertical layout the same as the reference: sky with a faint crescent moon in the upper
part, the misty horizon with the lighthouse on a strange headland with only two lit windows, the small
wooden fishing boat with one warm lantern on a short mast and a lone figure fishing in the lower third,
and dark water below with something very large and barely visible deep under the water. Keep the boat,
figure, lantern and the fishing line in the central third of the width, so a narrow portrait crop of
the centre still holds the whole story. Extend the scene to the left and right with more of the same
calm sea, soft mist banks, a few low distant rocks and open sky: quiet extra width, nothing that
competes with the boat. Leave open calm water and sky for interface elements. Style: minimalist
flat-shape mobile game art in the spirit of Alto's Odyssey and Monument Valley: clean geometric
silhouettes, smooth two-tone gradients, layered atmospheric haze for depth, a very fine paper grain, no
outlines. Limited palette: deep teal, dusk violet-blue, pale mist, and one warm amber used only for the
lantern and the lighthouse windows. No gloss, no bloom, no lens flare, no neon, no photorealism, no
glossy 3D look, no fine clutter, no text or lettering, no borders, no UI.
```

**Day, first try** (`study-2-c-day-shape.jpg`). Not chosen: same layout, but the creature is plain to
see, the reason study 1-b was turned down.

```text
Now paint exactly the same frame and composition in daytime, late morning, so the two frames can
crossfade in the game. Same boat, figure, lantern (unlit), headland, lighthouse, rocks and horizon line
in the same places. Calm, slightly hazy daylight; a soft pale sun glow high in the sky instead of the
moon; no stars. The deep shape under the water stays barely visible, now as a faint darker shadow. Day
palette in the same flat style: soft sea-glass teal water, pale blue-grey sky fading to warm pale mist
at the horizon, muted slate headland, and only a small touch of warm sand or ochre on the boat and the
lighthouse. Keep it calm and a little uneasy, never bright or cheerful. Same style rules: minimalist
flat shapes, clean geometric silhouettes, smooth two-tone gradients, layered atmospheric haze, a very
fine paper grain, no outlines. No gloss, no bloom, no lens flare, no neon, no photorealism, no glossy 3D
look, no fine clutter, no text or lettering, no borders, no UI.
```

**Day, fainter shape** (`study-2-d-day-faint-shape.jpg`, run after the layer test). Not chosen: the
water is darker, but the creature is still plain to see.

```text
Back to full scenes, opaque. Repaint the daytime frame from earlier in this chat, keeping everything
identical (composition, boat, figure, unlit lantern, headland, lighthouse, rocks, sun, palette), with
one change: the deep shape under the water must be barely visible, as in the night frame or fainter:
only a vague, very low-contrast darker mass deep down, its outline lost in the water, so a viewer might
miss it at first glance. The underwater area should also be a little deeper and darker at the bottom of
the frame so the shape sinks into it. Same style rules: minimalist flat shapes, smooth two-tone
gradients, layered haze, very fine paper grain, no outlines, no gloss, no bloom, no text, no borders,
no UI.
```

**Day, nothing under the water** (`study-2-b-day-wide.jpg`). Approved. Small flaw: the lighthouse
window is still lit by day.

```text
Repaint the daytime frame from earlier in this chat once more, keeping everything identical to the
night frame's layout (composition, boat, figure, unlit lantern, headland, lighthouse, rocks, sun, day
palette), with one change: there is no creature or deep shape under the water at all. The underwater
area is only calm deep water: a soft two-tone gradient from sea-glass teal just below the surface to
deep teal at the bottom, a few faint pale light shafts from the surface, and the fishing line fading
into the depth. Nothing else below the surface. Same style rules: minimalist flat shapes, smooth
two-tone gradients, layered haze, very fine paper grain, no outlines, no gloss, no bloom, no lens flare,
no text, no borders, no UI.
```

**Layer test** (background transparent, the 1920 px night frame attached; `study-2-e-layer-test.jpg`).

```text
Layer test. Split the attached night frame into separate full-canvas layers for a parallax scene, each
a separate image of the same size with a transparent background, keeping every element exactly where it
is in the frame and changing nothing about the art: 1) sky with the moon (opaque, fills the frame), 2)
far mist banks and the far headland with the lighthouse and distant rocks, 3) the sea surface with its
reflections and the near mist, 4) the boat with the figure, lantern, rod and fishing line, 5) the
underwater area with the deep shape. Fill any area hidden behind a front layer with matching background
so layers can slide past each other. No text, no labels, no borders.
```

Result: in one run, five full-canvas 4K images in the order asked. The sky came back as an opaque JPEG
and the other four as PNGs with real transparency (alpha from 0 to 255, soft edges kept). Stacked back
in the order sky, far, sea surface, below, boat, they match the original closely (mean difference about
4 of 255; 2.9% of pixels differ by more than 24). What was lost: the lantern's reflection on the water,
and a few small rocks and the foot of the headland, hidden under the sea surface layer's mist. Verdict:
layer splitting works with no API key and is good enough for parallax; ask for each reflection to stay
with its object and for thinner near mist, or clean up by hand. The 4K PNGs are 14 to 21 MB each, so
scale them down before they become game assets.
