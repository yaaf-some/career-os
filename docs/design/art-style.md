# WaterLine art direction · The A/B/C hybrid

**Supporting A/B/C studies · updated December 20, 2026** · [Roadmap](waterline-roadmap.md) · [GitHub #547](https://github.com/yaaf-some/career-os/issues/547)

The owner-approved concept books in private Field Notes take priority over this guide where they conflict. Start with **Bell Marsh** for mood. From a low, heavy trawler, the player should see a clear route between Bellwatch's stilt village and Millhaven’s working shore. Warm windows pick out both shores through layers of spray and cloud. Near the hull, rocks show through green water. Farther out, the reflections disappear into ink.

![C · Bell Marsh. A fogbound bay with overhanging cliffs, bell tower, wheeled shipyard and stout trawler](art-references/C-bell-marsh.png)

## Which board decides what?

Use these original boards for palette, weather and geology alongside the approved concept books. Do not reproduce an old composition where the books changed the layout. Use the same geography, boat and architecture through every change in weather. The left panel shows sailing. Read the right panels from top to bottom for Settings Town, Content Town and the trawler.

| Element | Direction | What should read at play size |
| --- | --- | --- |
| Bay geography | **C** | Waterfalls descend behind mossy overhangs. Mist separates near rock from distant walls. Keep open water between the towns. |
| Geological shapes | **A** | Angular basalt columns break into uneven ledges, shadowed clefts and irregular pine crowns. Avoid a uniform ring of terraces. |
| Lighthouse town | **C + A** | A compact, inhabited town entirely on pilings over tidal water. The bell gallery stands above connected bridges and a low lit berth. Cliffs are separate background, never a foundation. |
| Working town | **C + A** | Millhaven is considerably larger, with a long working shore, connected docks and sheds, a wheel dipping into the water, a crane and a distinct public berth. |
| Boat | **C + A** | C’s broad hull, high bow, curved cabin and low work deck carry A’s winch, ropes, fenders and gear. Preserve the amber windows and approved small steam chimney; wake remains along the boat’s path. |
| Water | **A + B** | B’s luminous translucent shallows give way to A’s deep blue and an almost unreflective abyss. A faint ripple can suggest movement. |
| Sunsets | **B** | A low coral sun casts a broken gold path across cool violet water. Use Bay at Dusk for framing. |
| Rain and storms | **A** | Blue-grey rain, dark headlands, wind-driven wakes and a legible beam. Both towns still offer a bearing home. |
| Morning fog | **C** | Low cloud threads through ledges and spray. Amber lamps and their reflections survive the haze. Use this also for overcast mornings. |

## Light, material and scale

![A · Last Watch. Rain, angular basalt and a fishing fleet’s working waterfront](art-references/A-last-watch.png)

Use broad, moderately faceted planes for silhouettes. Put the finest detail where the camera comes close. Wet basalt catches a narrow highlight, moss hangs from ledges, oxidised copper breaks up roofs, and worn timber and rope show how the boat is used. Keep the shapes readable when those details fade.

![B · Sunken Sun. Bright shallow shelves under a coral sunset](art-references/B-sunken-sun.png)

Borrow B’s light and shallow-water colour. Retain the northern working coast, conifers and timber buildings through sunset. Let the solar cycle change the light continuously. Keep wake, reflection, spray and chimney smoke responsive to motion and weather.

![Bay at Dusk. Portrait framing with a curved wake, open central passage and two destinations](art-references/bay-at-dusk.png)

Bay at Dusk remains the sunset **composition** reference. Its boat colours and simplified architecture are secondary to the approved concept books. Match the low foreground hull, breathing room ahead and warm route between cool headlands. Keep the voyage entirely on the surface. Rock contact must line up with the visible waterline.

## Review visual changes

1. Open the corresponding approved Field Notes concept and full-size [reference PNGs](art-references/README.md) as needed. Name the concept and reference in the PR without publishing the private material. Keep concept art out of the runtime bundle.
2. Pair live before and after frames at matched camera, clock, weather and viewport. Compare `cove-dusk` with B and Bay at Dusk, `storm` with A, `harbour` and `boat-closeup` with C and A. Inspect `cove-day` and `cove-night` for contrast. Capture morning fog separately until a dedicated preset exists.
3. At phone size with labels hidden, identify the bow, both destinations and a fishing cue. Check both tablet orientations. Show a moving turn for motion changes. Report differences and untested devices.
4. Follow [ADR-050](../adr/ADR-050-waterline-v2-cove-and-assets.md) and the [roadmap](waterline-roadmap.md) for renderer and device checks. Preserve touch, Reduce Motion, silent cues and direct job access. Get owner approval before changing the hybrid.

## Historical studies

The remaining notes record earlier decisions and prompts. Use the approved concepts and current guidance above for new work.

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
