# Wear textures

Every painted model in the game samples one shared wear texture (`apps/web/public/textures/wear.png`, 256 px, 235 KB) in `stylizedMaterial.ts`. It gives weathered grain, grime, rust bleed and waterline moss without changing any GLB's size.

The texture is four greyscale channels packed by `packages/assets/studio/wear-atlas.py` (Blender, headless) from 1K colour maps downloaded from ambientCG into `career-os-native-tools/textures/` (not in the repo):

| Channel | Use | Source | Licence |
|---|---|---|---|
| R | rust mottling | [Rust009](https://ambientcg.com/a/Rust009) | CC0 1.0 |
| G | weathered grain | [Planks037A](https://ambientcg.com/a/Planks037A) | CC0 1.0 |
| B | moss and algae | [Moss002](https://ambientcg.com/a/Moss002) | CC0 1.0 |
| A | grime and chipped paint | [PaintedWood007B](https://ambientcg.com/a/PaintedWood007B) | CC0 1.0 |

Also fetched but not packed: Metal064. To rebuild: `WEAR_SRC=<textures folder> WEAR_OUT=apps/web/public/textures/wear.png blender -b --factory-startup -P packages/assets/studio/wear-atlas.py`.

The shader reads two fetches per pixel in dominant-axis object space (vertical rain streaks stay pinned to moving boats and diagonal walls never collapse), pulls colour 32 per cent toward grey with a cool slate tint, adds peeling paint chips with a pale lip on painted surfaces, and applies continuous world-elevation wet darkening, salt crust and moss near the waterline. Pass `worn: false` to `createStylizedMaterial` to keep a surface clean.
