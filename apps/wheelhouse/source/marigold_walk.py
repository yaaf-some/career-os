"""Marigold normals + depth for every walk cut-out, cropped to the cut-out's bounding box.
usage: walk.py WHEELHOUSE_DIR PLATE_DIR GEN_OUT_DIR
Writes L/<name>-nrm.webp (RGB normal map) and L/<name>-dep.webp (grey, 255 = far) for each stop,
and L/<prop>-nrm.webp for the three props. Weights are cached in HF_HOME, a folder outside the repo (never in it).
"""
import json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
if not os.environ.get("HF_HOME"):  # the Marigold weights are ~4.7 GB: keep them OUTSIDE the repo
    sys.exit("set HF_HOME to a cache folder outside the repo before running this")
import numpy as np, torch, diffusers
from PIL import Image

W, PLATES, GEN = sys.argv[1:4]
meta = json.load(open(os.path.join(W, "L", "layers.json")))
src = {"landing": os.path.join(PLATES, "bellwatch-inbound.webp"), "end": os.path.join(PLATES, "millhaven-yard.webp")}
for n in ("hut", "shed", "boiler", "drawer", "loft", "lamp"):
    src[n] = os.path.join(GEN, n + ".png")

dev = "mps"
nrm = diffusers.MarigoldNormalsPipeline.from_pretrained("prs-eth/marigold-normals-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
dep = diffusers.MarigoldDepthPipeline.from_pretrained("prs-eth/marigold-depth-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
gen = lambda: torch.Generator("cpu").manual_seed(7)
STEPS = 4

def run(im):
    n = nrm(im, num_inference_steps=STEPS, ensemble_size=1, processing_resolution=768, generator=gen())
    d = dep(im, num_inference_steps=STEPS, ensemble_size=1, processing_resolution=768, generator=gen())
    torch.mps.synchronize()
    nv = nrm.image_processor.visualize_normals(n.prediction)[0].convert("RGB")
    dv = np.asarray(d.prediction[0, :, :, 0], dtype=np.float32)
    return nv, dv

def save(img, path, q):
    img.save(path, "WEBP", quality=q, method=6)
    print(os.path.basename(path), os.path.getsize(path) // 1024, "KB", flush=True)

for name, path in src.items():
    t0 = time.time()
    im = Image.open(path).convert("RGB").resize((1672, 941), Image.LANCZOS)
    nv, dv = run(im)
    x0, y0, x1, y1 = meta[name]["bbox"]
    box = (round(x0 * 1672), round(y0 * 941), round(x1 * 1672), round(y1 * 941))
    mid = Image.open(os.path.join(W, "L", name + "-mid.webp"))
    nv = nv.resize(im.size, Image.LANCZOS).crop(box).resize(mid.size, Image.LANCZOS)
    dv = (dv - dv.min()) / max(1e-6, dv.max() - dv.min())
    dimg = Image.fromarray((dv * 255).astype("uint8")).resize(im.size, Image.BILINEAR).crop(box)
    dimg = dimg.resize((mid.width // 2, mid.height // 2), Image.LANCZOS)
    save(nv, os.path.join(W, "L", name + "-nrm.webp"), 78)
    save(dimg, os.path.join(W, "L", name + "-dep.webp"), 80)
    print(name, "%.1fs" % (time.time() - t0), flush=True)

# props: the sprite itself on neutral grey
for name in ("crates", "post", "nets"):
    sp = Image.open(os.path.join(W, "L", name + ".webp")).convert("RGBA")
    bg = Image.new("RGB", sp.size, (216, 216, 216)); bg.paste(sp, mask=sp.split()[-1])
    big = bg.resize((sp.width * 2, sp.height * 2), Image.LANCZOS)
    nv, _ = run(big)
    save(nv.resize(sp.size, Image.LANCZOS), os.path.join(W, "L", name + "-nrm.webp"), 78)
print("all-done")
