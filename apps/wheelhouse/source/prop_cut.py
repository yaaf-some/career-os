"""Cut standalone props (flat grey backdrop) into RGBA WebP sprites.
usage: prop_cut.py OUT_DIR NAME=PATH [NAME=PATH ...]
Writes OUT_DIR/NAME.webp (cropped to the subject, longest side 640 px) and appends
{NAME: [w, h]} (pixels of the sprite) to OUT_DIR/props.json.
"""
import json, os, sys
import numpy as np
from PIL import Image
from rembg import new_session, remove

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
meta_path = os.path.join(out, "props.json")
meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
session = new_session("isnet-general-use")

for arg in sys.argv[2:]:
    name, path = arg.split("=", 1)
    im = Image.open(path).convert("RGB")
    cut = remove(im, session=session, post_process_mask=True)
    a = np.array(cut.split()[-1])
    ys, xs = np.where(a > 24)
    cut = cut.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
    s = 640 / max(cut.size)
    cut = cut.resize((round(cut.width * s), round(cut.height * s)), Image.LANCZOS)
    for q in (82, 72, 62, 52):
        cut.save(os.path.join(out, name + ".webp"), "WEBP", quality=q, method=6)
        if os.path.getsize(os.path.join(out, name + ".webp")) <= 200_000:
            break
    meta[name] = [cut.width, cut.height]
    print(name, cut.size, os.path.getsize(os.path.join(out, name + ".webp")), "bytes q", q)

json.dump(meta, open(meta_path, "w"))
