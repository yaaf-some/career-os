"""Clean the edge of RGBA cut-outs: erode the matte a little, feather it, and replace the
edge colours with the colour of the nearby subject (pymatting foreground estimation), which
removes the pale halo and dark outline that rembg leaves from the old background.
usage: defringe.py FILE.webp [FILE.webp ...]   (rewrites in place, same size)
Run in the private tools venv (pymatting + rembg are installed there).
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter
from pymatting import estimate_foreground_ml

ERODE = 3      # MinFilter size (3 = 1 px)
FEATHER = 0.8  # gaussian radius on the new matte

for path in sys.argv[1:]:
    im = Image.open(path).convert("RGBA")
    rgb = np.asarray(im.convert("RGB")).astype(np.float64) / 255.0
    a = im.getchannel("A")
    a2 = a.filter(ImageFilter.MinFilter(ERODE)).filter(ImageFilter.GaussianBlur(FEATHER))
    alpha = np.asarray(a2).astype(np.float64) / 255.0
    fg = estimate_foreground_ml(rgb, alpha)
    out = np.dstack([np.clip(fg, 0, 1), alpha])
    res = Image.fromarray((out * 255 + 0.5).astype("uint8"), "RGBA")
    # transparent pixels carry no colour
    for q in (88, 80, 72, 64):
        res.save(path, "WEBP", quality=q, method=6)
        if os.path.getsize(path) <= 200_000:
            break
    print(path, res.size, os.path.getsize(path))
