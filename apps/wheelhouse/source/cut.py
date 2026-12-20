"""Cut a painted plate into depth layers.
usage: cut.py OUT_DIR NAME=PATH [NAME=PATH ...]
For each plate writes:
  NAME-back.webp  full plate with the subject softly filled (so parallax never shows a hole)
  NAME-mid.webp   RGBA subject cut-out, cropped to its bounding box
and appends bbox (fractions of the plate) to layers.json.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
from rembg import new_session, remove

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
meta_path = os.path.join(out, "layers.json")
meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
session = new_session("isnet-general-use")

for arg in sys.argv[2:]:
    name, path = arg.split("=", 1)
    im = Image.open(path).convert("RGB")
    W, H = im.size
    cut = remove(im, session=session, post_process_mask=True)
    a = np.array(cut.split()[-1]).astype(np.float32) / 255.0
    # tidy the matte: drop tiny specks, close pinholes
    m = Image.fromarray((a * 255).astype("uint8"))
    m = m.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    # fill interior holes (door gaps, windows): flood the outside, whatever is left unreached is subject
    from PIL import ImageDraw
    bw = m.point(lambda v: 255 if v > 128 else 0).convert("L")
    pad = Image.new("L", (W + 2, H + 2), 0); pad.paste(bw, (1, 1))
    ImageDraw.floodfill(pad, (0, 0), 128)
    outside = np.array(pad)[1:-1, 1:-1] == 128
    holes = (~outside) & (np.array(bw) == 0)
    arr = np.array(m); arr[holes] = 255
    m = Image.fromarray(arr)
    cut.putalpha(m)
    ys, xs = np.where(np.array(m) > 24)
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    mid = cut.crop((x0, y0, x1, y1))
    # back plate: blur the subject region heavily and paint it under, so the hole is soft colour not a ghost
    blur = im.filter(ImageFilter.GaussianBlur(28))
    mask = m.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.GaussianBlur(6))
    back = Image.composite(blur, im, mask)
    back.save(os.path.join(out, name + "-back.webp"), quality=80, method=6)
    mid.save(os.path.join(out, name + "-mid.webp"), quality=82, method=6)
    meta[name] = {"w": W, "h": H, "bbox": [x0 / W, y0 / H, x1 / W, y1 / H]}
    print(name, meta[name], os.path.getsize(os.path.join(out, name + "-mid.webp")) // 1024, "KB mid")

json.dump(meta, open(meta_path, "w"), indent=1)
