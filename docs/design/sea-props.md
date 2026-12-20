# Sea props kit and the shared prop look

**Preview, not accepted art · December 20, 2026** · [Art guide](art-style.md) · builder `packages/assets/src/seaprops/seaprops.py`

The buoys, nets, rocks and markers that fill the water between Bellwatch and Millhaven. They show only with `?props=sea`; nothing in the default bay changes until the owner approves the look. The approved Field Notes plates lead (Signs on the water, Two working shores, Millhaven yard): Dredge-like, painted, never a photoreal ocean.

The second half of this note is the look every new prop model should share. It is short on purpose, so the trawler, shore and catch work can merge into it rather than start their own.

![The kit by day, rendered in Blender (Cycles) on a flat stand-in sea](lookdev/sea-props/kit-day.webp)

![The same kit at dusk with the lamps lit](lookdev/sea-props/kit-dusk.webp)

These two are kit sheets from Blender, not game frames. The game shades the same models with its own painterly material.

## What is in the kit

| Prop | In the bay | Triangles |
| --- | --- | --- |
| Can buoy (rust and cream, lit top) | gates into both towns | 230 |
| Bell buoy (iron cage, bell, lamp) | the fairway | 266 |
| Spar marker (leaning pole, pennant) | fishing grounds | 80 |
| Float line (corks, glass floats, net) | fishing grounds | 576 |
| Pot floats (pair) | fishing grounds | 180 |
| Mooring dolphin (three piles, lamp) | off both berths | 260 |
| Flotsam (crate, barrel) | adrift | 100 |
| Rocks A, B, C (columnar basalt, moss, weed) | against shores and stacks | 50 to 98 |

`engine/seaPropsLayout.ts` places 34 props (5,822 triangles). Floating props ride the swell; rocks and dolphins stand still. Rocks hug the shore so they never stand where the boat can sail. Floating props have no collision yet.

## The shared look for prop models

- **Shapes:** broad faceted planes, flat shading, chunky proportions readable at phone size. Detail only where the camera comes close.
- **Texture:** one hand-painted atlas per kit (1024 px, 4 × 4 cells, 12 px gutters), painted as gouache strokes, never flat colour or photo texture. WebP inside the GLB.
- **Palette** (base tones; each cell also has a light and a dark stroke): rust red `#8c3321`, cream `#ccbd99`, worn timber `#785738`, iron `#262626`, rope `#a89161`, cork `#b88c54`, basalt `#333b42`, moss `#404f29`, copper `#4a7866`, lamp glass `#ffbd5c`.
- **Shading in the game:** `createStylizedMaterial` (brush breakup, warm key and cool shadow, sky rim). Baked AO in vertex colour `COLOR_0` (grey), darkened in a wet band just above the waterline.
- **Lamps:** lamp glass on its own `<kit>_lamp` material in the file. The game turns it into a glow mask that lights after dusk with the player's lamp colour, like the harbour windows, and feeds the bloom.
- **Origins and units:** game units (the trawler is about 1.6 long), origin on the waterline.
- **Budget:** a whole kit is one draw call in the game (one geometry, one material, plus one shadow pass), and its GLB stays near 100 KB.

## Tools

All free and open source, run in the cloud with no GPU:

- Blender's Python module (`bpy` wheel, run headless) builds the meshes, paints the atlas with NumPy and bakes AO by ray casts. `pnpm assets build seaprops` runs it like any other Blender source.
- glTF Transform (meshopt compression, quantization, WebP through sharp) makes the one web file, as for every asset ([pipeline](../../packages/assets/README.md)).
- In the game, a small GLB reader (`stage/glbKit.ts`) and the meshopt decoder that ships with Three.js load it, so no second copy of Three.js comes with `GLTFLoader`.
