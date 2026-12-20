# Shared scene spec: Bellwatch at dusk

One solid scene per engine, portrait phone, no game logic. Stylised look (Dredge-like), not a physical ocean.

- Sky: dusk gradient, low sun near the horizon between two cliff headlands, warm rim to violet top.
- Water: stylised, dark teal, small wave displacement, warm sun glitter, foam/wake behind the trawler.
- Bellwatch: bell tower on stilts at the end of a pier; pier stretch with 5-6 warm lamps (emissive + point glow).
- Steam trawler: the real GLB (`assets/trawler.glb`, Blender-converted from the repo's meshopt export), travelling slowly along a path, with a smoke puff column.
- Fog: exponential, blue-violet, thickens with distance. Distant shore and waterfalls on the cliffs.
- Camera: slow drift (low, near the water, looking past the trawler at Bellwatch). Touch/drag = look around (yaw/pitch, clamped), eases back.
- Target: portrait 393x852 points, 60 fps, MSAA or cheap AA, no shadows required.
- Look references: `apps/wheelhouse/p/bellwatch-2.webp`, `apps/wheelhouse/p/bellwatch-inbound.webp`.

## Scoring sheet

frame time and stability, memory, app size, view distance headroom, closeness to look (screenshots),
agent-friendliness (text files, CLI builds, headless), web export. See `RESULTS.md`.
