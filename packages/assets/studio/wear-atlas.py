"""Packs the CC0 wear texture the game samples on every painted model.

Run: WEAR_SRC=<folder holding the 1K ambientCG downloads> WEAR_OUT=<png> blender -b --factory-startup -P wear-atlas.py

Four tileable 256 px greyscale sources go into one RGBA PNG (sources and licence in docs/studio/wear-textures.md):
  R  rust mottling      ambientCG Rust009
  G  weathered grain    ambientCG Planks037A
  B  moss and algae     ambientCG Moss002
  A  grime and chipping ambientCG PaintedWood007B
Each channel is stretched to use its full range so the shader can threshold it.
"""

import os

import bpy

SRC = os.environ["WEAR_SRC"]
OUT = os.environ["WEAR_OUT"]
SIZE = 256
SOURCES = ["Rust009", "Planks037A", "Moss002", "PaintedWood007B"]


def luma(name):
    path = os.path.join(SRC, name, f"{name}_1K-JPG_Color.jpg")
    img = bpy.data.images.load(path)
    img.scale(SIZE, SIZE)
    px = list(img.pixels)
    out = [0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2] for i in range(0, len(px), 4)]
    lo, hi = sorted(out)[len(out) // 50], sorted(out)[-len(out) // 50]
    span = max(hi - lo, 1e-4)
    return [min(1.0, max(0.0, (v - lo) / span)) for v in out]


chans = [luma(n) for n in SOURCES]
atlas = bpy.data.images.new("wear", SIZE, SIZE, alpha=True, float_buffer=False)
atlas.colorspace_settings.name = "Non-Color"
atlas.pixels = [chans[c][i] if c < 3 else chans[3][i] for i in range(SIZE * SIZE) for c in range(4)]
atlas.file_format = "PNG"
atlas.filepath_raw = OUT
atlas.save()
print("wear atlas", OUT)
