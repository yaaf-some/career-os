"""Marigold normals (and depth) on a few wheelhouse images, on MPS. Prints model load and seconds per image.
usage: run.py OUT_DIR NAME=PATH[@x0,y0,x1,y1] ...
Weights are cached in HF_HOME, which must be a folder outside the repo.
"""
import os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
if not os.environ.get("HF_HOME"):  # the Marigold weights are ~4.7 GB: keep them OUTSIDE the repo
    sys.exit("set HF_HOME to a cache folder outside the repo before running this")
import torch, diffusers
from PIL import Image

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
dev = "mps"
t0 = time.time()
normals = diffusers.MarigoldNormalsPipeline.from_pretrained("prs-eth/marigold-normals-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
print("load normals %.1fs" % (time.time() - t0), flush=True)
depth = None
if os.environ.get("DEPTH"):
    t0 = time.time()
    depth = diffusers.MarigoldDepthPipeline.from_pretrained("prs-eth/marigold-depth-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
    print("load depth %.1fs" % (time.time() - t0), flush=True)

STEPS = int(os.environ.get("STEPS", "4"))
for arg in sys.argv[2:]:
    name, spec = arg.split("=", 1)
    path, _, box = spec.partition("@")
    im = Image.open(path).convert("RGB")
    if box:
        im = im.crop(tuple(int(v) for v in box.split(",")))
    s = 768 / max(im.size)
    if s < 1:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    im.save(os.path.join(out, name + "-in.png"))
    t0 = time.time()
    r = normals(im, num_inference_steps=STEPS, ensemble_size=1, processing_resolution=768, generator=torch.Generator("cpu").manual_seed(7))
    torch.mps.synchronize()
    dt = time.time() - t0
    normals.image_processor.visualize_normals(r.prediction)[0].save(os.path.join(out, name + "-normal.png"))
    print("%s normals %.1fs (%d steps, %dx%d)" % (name, dt, STEPS, im.width, im.height), flush=True)
    if depth is not None:
        t0 = time.time()
        d = depth(im, num_inference_steps=STEPS, ensemble_size=1, processing_resolution=768, generator=torch.Generator("cpu").manual_seed(7))
        torch.mps.synchronize()
        depth.image_processor.visualize_depth(d.prediction)[0].save(os.path.join(out, name + "-depth.png"))
        print("%s depth %.1fs" % (name, time.time() - t0), flush=True)
