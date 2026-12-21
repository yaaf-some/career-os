"""Texture step of the WaterLine sea props kit (the shapes come from seaprops.studio.mjs, via Sculta).

Input: Sculta's parts GLB. One mesh per (prop, paint region), named `<prop>__<region>_<chunk>`.
Output: one GLB, one hand-painted 1024 px atlas, one material (plus a lit copy for lamp glass). Every
prop becomes one mesh `sp_<prop>` with its origin on the waterline (z = 0 in Blender, y = 0 in the game),
so the game can place, bob and merge them into a single draw call. Units are game units.

Look: the approved Field Notes plates (Bellwatch, Millhaven yard, Two working shores, Signs on the
water). Broad faceted planes, painted gouache texture rather than flat colour, warm lamps, worn timber,
rust-red and cream paint, wet dark waterlines, moss on rock. See docs/design/sea-props.md.

Per face: the paint region picks the atlas cell (planar projection, x/z for the net and flags); rocks
choose moss, weed or basalt by face (flat high caps moss, the tide line weed). Vertex colour COLOR_0:
rgb = baked ambient occlusion and wet waterline darkening (grey), a = 1, so the file reads right in
any glTF viewer. Lamp glass uses the material `seaprops_lamp` (same atlas, emissive); the game lights
those faces after dusk. Atlas alpha cuts the net.

Run (the build does this): blender -b --factory-startup -P texture.py, with SEAPROPS_IN (Sculta
parts GLB) and SEAPROPS_OUT set; SEAPROPS_ATLAS_PNG also writes the atlas for review.
"""

import math
import os
import random

import bpy  # first: the bpy wheel only exposes bmesh and mathutils after it loads
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

IN = os.environ["SEAPROPS_IN"]
OUT = os.environ["SEAPROPS_OUT"]
ATLAS_PNG = os.environ.get("SEAPROPS_ATLAS_PNG")  # optional: also write the atlas for review
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(20261220)

# --------------------------------------------------------------------------------------------
# 1. The painted atlas: 4 x 4 cells of 256 px, each painted like gouache with brush strokes.
# --------------------------------------------------------------------------------------------
ATLAS = 1024
CELL = 256
GUTTER = 12
REGIONS = [
    "wood", "wood_wet", "rust_paint", "cream_paint",
    "iron", "bronze", "rope", "cork",
    "glass_float", "net", "basalt", "moss",
    "lamp", "flag", "weed", "copper",
]
R = {name: i for i, name in enumerate(REGIONS)}

# Palette sampled by eye from the approved plates (dusk-lit, so slightly desaturated).
PAINT = {
    "wood": ((0.47, 0.34, 0.22), (0.62, 0.47, 0.29), (0.33, 0.24, 0.16)),
    "wood_wet": ((0.25, 0.21, 0.17), (0.35, 0.30, 0.22), (0.17, 0.15, 0.13)),
    "rust_paint": ((0.55, 0.20, 0.13), (0.68, 0.30, 0.17), (0.38, 0.14, 0.10)),
    "cream_paint": ((0.80, 0.74, 0.60), (0.88, 0.83, 0.70), (0.62, 0.57, 0.46)),
    "iron": ((0.15, 0.15, 0.15), (0.24, 0.22, 0.20), (0.09, 0.09, 0.10)),
    "bronze": ((0.58, 0.44, 0.20), (0.75, 0.60, 0.30), (0.36, 0.40, 0.30)),
    "rope": ((0.66, 0.57, 0.38), (0.78, 0.69, 0.48), (0.46, 0.39, 0.26)),
    "cork": ((0.72, 0.55, 0.33), (0.82, 0.66, 0.42), (0.55, 0.40, 0.24)),
    "glass_float": ((0.24, 0.45, 0.40), (0.42, 0.62, 0.52), (0.14, 0.28, 0.30)),
    "net": ((0.30, 0.38, 0.34), (0.42, 0.50, 0.44), (0.20, 0.27, 0.25)),
    "basalt": ((0.20, 0.23, 0.26), (0.30, 0.33, 0.35), (0.12, 0.14, 0.17)),
    "moss": ((0.25, 0.31, 0.16), (0.34, 0.39, 0.20), (0.17, 0.22, 0.12)),
    "lamp": ((1.00, 0.74, 0.36), (1.00, 0.86, 0.55), (0.90, 0.55, 0.22)),
    "flag": ((0.66, 0.18, 0.13), (0.86, 0.80, 0.66), (0.50, 0.13, 0.10)),
    "weed": ((0.16, 0.19, 0.13), (0.24, 0.27, 0.17), (0.10, 0.12, 0.10)),
    "copper": ((0.29, 0.47, 0.40), (0.40, 0.58, 0.48), (0.20, 0.33, 0.29)),
}

img = np.zeros((ATLAS, ATLAS, 4), dtype=np.float32)
img[..., 3] = 1.0
yy, xx = np.mgrid[0:CELL, 0:CELL].astype(np.float32)


def stroke(cell, cx, cy, length, width, angle, color, alpha, soft=0.35):
    """One gouache dab: an elongated ellipse with a soft rim, alpha-blended into the cell."""
    ca, sa = math.cos(angle), math.sin(angle)
    for ox in (-CELL, 0, CELL):  # wrap so every cell tiles
        for oy in (-CELL, 0, CELL):
            dx = xx - (cx + ox)
            dy = yy - (cy + oy)
            u = (dx * ca + dy * sa) / (length * 0.5)
            v = (-dx * sa + dy * ca) / (width * 0.5)
            d = u * u + v * v
            m = np.clip((1.0 - d) / soft, 0.0, 1.0) * alpha
            if m.max() <= 0:
                continue
            m = m[..., None]
            cell[..., :3] = cell[..., :3] * (1 - m) + np.array(color, dtype=np.float32) * m


def jitter(c, amount=0.05):
    return tuple(max(0.0, min(1.0, ch + rng.uniform(-amount, amount))) for ch in c)


def paint_cell(name):
    base, light, dark = PAINT[name]
    cell = np.zeros((CELL, CELL, 4), dtype=np.float32)
    cell[..., :3] = base
    cell[..., 3] = 1.0
    grain = name in ("wood", "wood_wet")
    if name == "flag":
        # Red and cream halves like the Millhaven berth pennant, painted, not printed.
        cell[:, : CELL // 2, :3] = PAINT["flag"][0]
        cell[:, CELL // 2 :, :3] = PAINT["flag"][1]
        for _ in range(90):
            x = rng.uniform(0, CELL)
            col = jitter(PAINT["flag"][0] if x < CELL / 2 else PAINT["flag"][1], 0.06)
            stroke(cell, x, rng.uniform(0, CELL), rng.uniform(30, 70), rng.uniform(6, 14), math.pi / 2 + rng.uniform(-0.2, 0.2), col, 0.35)
        return cell
    if name == "net":
        # Knotted mesh: diagonal twine lines, transparent between them.
        cell[..., 3] = 0.0
        pitch = 22.0
        a = (xx + yy) % pitch
        b = (xx - yy) % pitch
        line = np.minimum(np.minimum(a, pitch - a), np.minimum(b, pitch - b))
        twine = np.clip(1.6 - line, 0.0, 1.0)
        knots = np.clip(3.2 - np.hypot(np.minimum(a, pitch - a), np.minimum(b, pitch - b)), 0.0, 1.0)
        cover = np.maximum(twine, knots)
        cell[..., 3] = cover
        shade = 0.85 + 0.3 * np.sin(xx * 0.07) * np.cos(yy * 0.05)
        cell[..., :3] = np.array(base)[None, None, :] * shade[..., None]
        return cell
    n = 160 if grain else 220
    for _ in range(n):
        pick = rng.random()
        col = light if pick < 0.33 else dark if pick < 0.6 else base
        col = jitter(col, 0.04)
        if grain:
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(70, 160), rng.uniform(3, 9), math.pi / 2 + rng.uniform(-0.06, 0.06), col, rng.uniform(0.25, 0.5), 0.5)
        elif name in ("basalt",):
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(26, 70), rng.uniform(10, 26), rng.uniform(-0.5, 0.5) + (math.pi / 2 if rng.random() < 0.4 else 0), col, rng.uniform(0.2, 0.42), 0.25)
        elif name == "rope":
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(16, 30), rng.uniform(5, 9), 0.7, col, rng.uniform(0.3, 0.55), 0.4)
        else:
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(20, 60), rng.uniform(8, 22), rng.uniform(-0.6, 0.6), col, rng.uniform(0.18, 0.4), 0.3)
    if name == "rust_paint":
        # Rust drips and worn edges show the iron under the paint.
        for _ in range(26):
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(40, 110), rng.uniform(2, 5), math.pi / 2, jitter((0.32, 0.16, 0.09), 0.03), rng.uniform(0.3, 0.55), 0.6)
    if name == "cream_paint":
        for _ in range(30):
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(30, 90), rng.uniform(2, 5), math.pi / 2, jitter((0.50, 0.34, 0.22), 0.03), rng.uniform(0.2, 0.4), 0.6)
    if name == "lamp":
        # Bright core with glazing bars, so a lit lamp reads as a lantern, not a bulb.
        g = np.exp(-(((xx - CELL / 2) / 90) ** 2 + ((yy - CELL / 2) / 110) ** 2))
        cell[..., :3] = cell[..., :3] * (0.75 + 0.35 * g[..., None])
        bars = ((xx % 64) < 5) | ((yy % 86) < 5)
        cell[bars, :3] = (0.20, 0.13, 0.08)
    if name == "basalt":
        # Narrow pale highlights along columns, like the wet basalt in board A.
        for _ in range(18):
            stroke(cell, rng.uniform(0, CELL), rng.uniform(0, CELL), rng.uniform(60, 120), rng.uniform(2, 4), math.pi / 2 + rng.uniform(-0.1, 0.1), jitter((0.42, 0.46, 0.48), 0.03), rng.uniform(0.25, 0.45), 0.6)
    return cell


for name, idx in R.items():
    cell = paint_cell(name)
    cx, cy = idx % 4, idx // 4
    img[cy * CELL : (cy + 1) * CELL, cx * CELL : (cx + 1) * CELL] = cell

# Blender images are stored bottom row first.
atlas = bpy.data.images.new("seaprops_atlas", ATLAS, ATLAS, alpha=True)
atlas.pixels.foreach_set(np.ascontiguousarray(img[::-1]).ravel())
atlas.file_format = "PNG"
atlas.pack()
if ATLAS_PNG:
    atlas.filepath_raw = ATLAS_PNG
    atlas.save()


def region_uv(region, s, t):
    """Map local (s, t) in 0..1 into a region's cell, inside its gutter."""
    idx = R[region]
    cx, cy = idx % 4, idx // 4
    inner = (CELL - 2 * GUTTER) / ATLAS
    u0 = (cx * CELL + GUTTER) / ATLAS
    # glTF/Blender UV v runs bottom-up; atlas rows were written top-down.
    v0 = 1.0 - ((cy + 1) * CELL - GUTTER) / ATLAS
    return (u0 + max(0.0, min(1.0, s)) * inner, v0 + max(0.0, min(1.0, t)) * inner)




# --------------------------------------------------------------------------------------------
# 2. Import Sculta's parts, UV each face into the atlas, bake AO + wet waterline into COLOR_0.
# --------------------------------------------------------------------------------------------
bpy.ops.import_scene.gltf(filepath=IN)

mat = bpy.data.materials.new("seaprops")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes["Principled BSDF"]
tex = nt.nodes.new("ShaderNodeTexImage")
tex.image = atlas
tex.interpolation = "Linear"
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
bsdf.inputs["Roughness"].default_value = 0.85

# Lamp glass: the same atlas, emissive, so viewers and the game both know which faces are lit.
lamp_mat = mat.copy()
lamp_mat.name = "seaprops_lamp"
lbsdf = lamp_mat.node_tree.nodes["Principled BSDF"]
ltex = next(n for n in lamp_mat.node_tree.nodes if n.type == "TEX_IMAGE")
lamp_mat.node_tree.links.new(ltex.outputs["Color"], lbsdf.inputs["Emission Color"])
lbsdf.inputs["Emission Strength"].default_value = 1.0


def split_name(name):
    """`can_buoy__rust_paint_0.001` -> ('can_buoy', 'rust_paint')."""
    prop, rest = name.split("__", 1)
    region = max((r for r in REGIONS if rest.startswith(r)), key=len)
    return prop, region


def face_region(prop, region, poly):
    """Rocks are one basalt part; the paint rule picks moss caps and the weed band per face."""
    if prop.startswith("rock_"):
        zc = poly.center.z
        if poly.normal.z > 0.78 and zc > 0.2:
            return "moss"
        if zc < 0.06:
            return "weed"
    return region


props = {}
for o in list(bpy.data.objects):
    if o.type == "MESH":
        props.setdefault(split_name(o.name)[0], []).append(o)

report = []
for prop, parts in props.items():
    pts = [v.co for o in parts for v in o.data.vertices]
    lo = Vector(tuple(min(p[k] for p in pts) for k in range(3)))
    hi = Vector(tuple(max(p[k] for p in pts) for k in range(3)))
    span = max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z, 1e-3)
    for o in parts:
        _, region0 = split_name(o.name)
        pl = [v.co for v in o.data.vertices]  # net and flag fill their whole cell: use this part's own box
        plo = Vector(tuple(min(p[k] for p in pl) for k in range(3)))
        phi = Vector(tuple(max(p[k] for p in pl) for k in range(3)))
        me = o.data
        uv = me.uv_layers.new(name="UVMap")
        me.materials.clear()
        me.materials.append(mat)
        me.materials.append(lamp_mat)
        for poly in me.polygons:
            region = face_region(prop, region0, poly)
            n = poly.normal
            ax = max(range(3), key=lambda k: abs(n[k]))
            poly.material_index = 1 if region == "lamp" else 0
            poly.use_smooth = False  # flat shading keeps the broad painted planes of the plates
            for li in poly.loop_indices:
                co = me.vertices[me.loops[li].vertex_index].co
                if region in ("net", "flag"):
                    s, t = (co.x - plo.x) / max(phi.x - plo.x, 1e-3), (co.z - plo.z) / max(phi.z - plo.z, 1e-3)
                else:
                    rel = (co - lo) / span  # planar projection on the dominant axis, scaled to the prop
                    s, t = (rel.y, rel.z) if ax == 0 else (rel.x, rel.z) if ax == 1 else (rel.x, rel.y)
                uv.data[li].uv = region_uv(region, s, t)
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = f"sp_{prop}"
    ob.data.name = ob.name
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bvh = BVHTree.FromBMesh(bm)
    dirs = []
    rr = random.Random(5)
    while len(dirs) < 28:
        d = Vector((rr.uniform(-1, 1), rr.uniform(-1, 1), rr.uniform(-0.2, 1)))
        if 0.1 < d.length <= 1:
            dirs.append(d.normalized())
    col = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    cache = {}
    for poly in me.polygons:
        n = poly.normal
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            key = (vi, poly.index)
            if key not in cache:
                co = me.vertices[vi].co
                origin = co + n * 0.004
                hits = 0
                for d in dirs:
                    if d.dot(n) <= 0:
                        d = -d
                    if bvh.ray_cast(origin, d, span * 0.8)[0] is not None:
                        hits += 1
                ao = 1.0 - 0.75 * hits / len(dirs)
                # Wet band: darker just above the waterline, as the plates paint every pile.
                wet = 1.0 - 0.28 * max(0.0, 1.0 - abs(co.z - 0.02) / 0.07)
                cache[key] = max(0.18, min(1.0, ao * wet))
            a = cache[key]
            col.data[li].color = (a, a, a, 1.0)
    bm.free()
    if not any(p.material_index == 1 for p in me.polygons):
        me.materials.pop()  # a prop without lamp glass keeps one material
    report.append((prop, len(me.polygons)))

for prop, faces in report:
    print(f"PROP {prop} faces={faces}")

bpy.ops.export_scene.gltf(
    filepath=os.path.abspath(OUT),
    export_format="GLB",
    use_selection=False,
    export_apply=True,
    export_yup=True,
    export_materials="EXPORT",
    export_image_format="AUTO",
    export_vertex_color="ACTIVE",
    export_all_vertex_colors=False,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
    export_draco_mesh_compression_enable=False,
)
print("RAW_GLB", OUT)
