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

The shader reads two fetches per pixel in object space (so the wear stays on a moving boat), pulls colour 20 per cent toward grey, and keeps moss and a dark stain in the band near the waterline. Pass `worn: false` to `createStylizedMaterial` to keep a surface clean.
