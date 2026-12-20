"""Prepare the foreman's hut interior for the game.
usage: foreman_prep.py SRC_PNG OUT_DIR   (run in the private tools marigold venv with HF_HOME set outside the repo)
Writes OUT_DIR/foreman.webp      RGBA: the window panes (chroma green in the painting) keyed to transparent,
       OUT_DIR/foreman-nrm.webp  Marigold normals (RGB, never colour managed),
       OUT_DIR/foreman-dep.webp  Marigold depth, 255 = far, half size.
"""
import os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
if not os.environ.get("HF_HOME"):  # the Marigold weights are ~4.7 GB: keep them OUTSIDE the repo
    sys.exit("set HF_HOME to a cache folder outside the repo before running this")
import numpy as np
from PIL import Image, ImageFilter

SRC, OUT = sys.argv[1:3]
os.makedirs(OUT, exist_ok=True)
im = Image.open(SRC).convert("RGB")
a = np.asarray(im).astype(np.float32)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
spill = g - np.maximum(r, b)              # how green the pixel is beyond red/blue
key = np.clip((spill - 25.0) / 60.0, 0, 1)  # 1 = pure key colour
alpha = 1.0 - key
# despill: pull leftover green on the frame edge back to the neighbouring channels
g2 = np.where(spill > 0, np.minimum(g, np.maximum(r, b) + 6), g)
rgb = np.dstack([r, g2, b])
# soften the matte a hair so the mullion edges are not jagged
am = Image.fromarray((alpha * 255).astype("uint8")).filter(ImageFilter.GaussianBlur(0.7))
rgba = np.dstack([np.clip(rgb, 0, 255), np.asarray(am)]).astype("uint8")
res = Image.fromarray(rgba, "RGBA")
for q in (80, 74, 68, 62, 56):
    res.save(os.path.join(OUT, "foreman.webp"), "WEBP", quality=q, method=6)
    if os.path.getsize(os.path.join(OUT, "foreman.webp")) <= 200_000:
        break
print("foreman.webp", os.path.getsize(os.path.join(OUT, "foreman.webp")) // 1024, "KB q", q, flush=True)
ys, xs = np.where(alpha < 0.5)
print("window bbox", xs.min(), ys.min(), xs.max(), ys.max(), flush=True)

# marigold wants a real picture behind the panes: a flat dusk grey-blue, not neon green
fill = np.where((alpha < 0.5)[..., None], np.array([92, 112, 128], dtype=np.float32), a).astype("uint8")
pic = Image.fromarray(fill, "RGB")

import torch, diffusers
dev = "mps"
nrm = diffusers.MarigoldNormalsPipeline.from_pretrained("prs-eth/marigold-normals-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
dep = diffusers.MarigoldDepthPipeline.from_pretrained("prs-eth/marigold-depth-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
gen = lambda: torch.Generator("cpu").manual_seed(7)
t0 = time.time()
n = nrm(pic, num_inference_steps=4, ensemble_size=1, processing_resolution=768, generator=gen())
d = dep(pic, num_inference_steps=4, ensemble_size=1, processing_resolution=768, generator=gen())
torch.mps.synchronize()
nv = nrm.image_processor.visualize_normals(n.prediction)[0].convert("RGB").resize(pic.size, Image.LANCZOS)
dv = np.asarray(d.prediction[0, :, :, 0], dtype=np.float32)
dv = (dv - dv.min()) / max(1e-6, dv.max() - dv.min())
dimg = Image.fromarray((dv * 255).astype("uint8")).resize((pic.width // 2, pic.height // 2), Image.LANCZOS)
nv.save(os.path.join(OUT, "foreman-nrm.webp"), "WEBP", quality=78, method=6)
dimg.save(os.path.join(OUT, "foreman-dep.webp"), "WEBP", quality=80, method=6)
for f in ("foreman-nrm.webp", "foreman-dep.webp"):
    print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, "KB")
print("marigold %.1fs" % (time.time() - t0))
print("all-done")
