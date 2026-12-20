"""WaterLine sea props kit: buoys, nets, rocks and markers for the open water between the towns.

One GLB, one hand-painted 1024 px atlas, one material (plus a lit copy of it for lamp glass). Every prop is its own mesh, with its origin on
the waterline (z = 0 in Blender, y = 0 in the game), so the game can place, bob and merge them into a
single draw call. Units are game units (the trawler is about 1.6 long).

Look: the approved Field Notes plates (Bellwatch, Millhaven yard, Two working shores, Signs on the
water). Broad faceted planes, painted gouache texture rather than flat colour, warm lamps, worn timber,
rust-red and cream paint, wet dark waterlines, moss on rock. See docs/design/sea-props.md.

Vertex colour COLOR_0: rgb = baked ambient occlusion and wet waterline darkening (grey), a = 1, so the
file reads right in any glTF viewer. Lamp glass uses the material `seaprops_lamp` (same atlas, emissive);
the game merges both into its single draw and lights those faces after dusk. Atlas alpha cuts the net.

Run: blender -b -P seaprops.py -- out.glb   (or python with the `bpy` wheel: python seaprops.py -- out.glb)
"""

import math
import os
import random
import sys

import bpy  # first: the bpy wheel only exposes bmesh and mathutils after it loads
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

OUT = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "seaprops.glb"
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
# 2. Geometry helpers. Every part is tagged with a paint region per face.
# --------------------------------------------------------------------------------------------
class Part:
    def __init__(self):
        self.bm = bmesh.new()
        self.region = self.bm.faces.layers.int.new("region")
        self.glow = self.bm.faces.layers.int.new("glow")

    def tag(self, faces, region, glow=0):
        for f in faces:
            f[self.region] = R[region]
            f[self.glow] = glow
        return faces

    def lathe(self, profile, sides, region, matrix=Matrix(), cap_top=True, cap_bottom=True, glow=0, phase=0.0, regions=None):
        """profile: [(radius, z)] bottom to top. regions: optional per-band region list."""
        bm = self.bm
        rings = []
        for (r, z) in profile:
            ring = []
            for i in range(sides):
                a = 2 * math.pi * i / sides + phase
                ring.append(bm.verts.new(matrix @ Vector((r * math.cos(a), r * math.sin(a), z))))
            rings.append(ring)
        faces = []
        for k in range(len(rings) - 1):
            band = []
            for i in range(sides):
                a, b = rings[k][i], rings[k][(i + 1) % sides]
                c, d = rings[k + 1][(i + 1) % sides], rings[k + 1][i]
                if a.co == d.co or b.co == c.co:
                    continue
                band.append(bm.faces.new((a, b, c, d)))
            self.tag(band, regions[k] if regions else region, glow)
            faces += band
        if cap_bottom and profile[0][0] > 1e-4:
            faces.append(self.tag([bm.faces.new(list(reversed(rings[0])))], regions[0] if regions else region, glow)[0])
        if cap_top and profile[-1][0] > 1e-4:
            faces.append(self.tag([bm.faces.new(rings[-1])], regions[-1] if regions else region, glow)[0])
        return faces

    def cyl(self, r0, r1, z0, z1, sides, region, matrix=Matrix(), glow=0, phase=0.0):
        return self.lathe([(r0, z0), (r1, z1)], sides, region, matrix, glow=glow, phase=phase)

    def box(self, size, region, matrix=Matrix(), glow=0):
        bm = self.bm
        sx, sy, sz = (s * 0.5 for s in size)
        vs = [bm.verts.new(matrix @ Vector((x, y, z))) for z in (-sz, sz) for y in (-sy, sy) for x in (-sx, sx)]
        quads = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
        return self.tag([bm.faces.new([vs[i] for i in q]) for q in quads], region, glow)

    def strip(self, points, width, up, region, double=True):
        """A ribbon along points (flag, net), duplicated back to back so FrontSide still shows both."""
        return self.sheet([list(points), [q - up * width for q in points]], region, double)

    def sheet(self, grid, region, double=True):
        """grid[row][col] of Vectors -> quads (net). Back faces are separate vertices with flipped winding."""
        bm = self.bm
        faces = []
        # The back copy sits a hair behind the front, so no renderer sees two faces in one plane.
        n = (grid[0][1] - grid[0][0]).cross(grid[1][0] - grid[0][0])
        n = n.normalized() * 0.002 if n.length > 1e-9 else Vector((0, 0, 0))
        for side in (0, 1) if double else (0,):
            vs = [[bm.verts.new(p - n * side) for p in row] for row in grid]
            for r in range(len(grid) - 1):
                for c in range(len(grid[0]) - 1):
                    q = (vs[r][c], vs[r][c + 1], vs[r + 1][c + 1], vs[r + 1][c])
                    faces.append(bm.faces.new(q if side == 0 else tuple(reversed(q))))
        return self.tag(faces, region)

    def rock(self, radius, height, seed, matrix=Matrix(), squash=0.55, points=7):
        """Faceted basalt: a convex hull over a few columnar rings, near-vertical sides, a top cut
        in broad tilted planes and a wider foot below the waterline. `points` = column facets."""
        r = random.Random(seed)
        bm = self.bm
        pts = []
        tilt = Vector((r.uniform(-0.25, 0.25), r.uniform(-0.25, 0.25)))
        levels = ((-0.45, 1.12), (0.0, 1.0), (0.45, 0.93), (0.8, 0.8), (1.0, 0.55))
        for k in range(points):
            a0 = 2 * math.pi * k / points + r.uniform(-0.18, 0.18)
            col_r = r.uniform(0.82, 1.06)
            col_h = r.uniform(0.7, 1.08)
            for (h, shrink) in levels:
                a = a0 + r.uniform(-0.05, 0.05)
                rad = radius * col_r * shrink
                x, y = rad * math.cos(a), rad * math.sin(a) * squash * 1.6
                z = h * height * (col_h if h > 0.5 else 1.0)
                if h > 0.5:  # the cap leans, so light breaks across it in two or three planes
                    z += (x * tilt.x + y * tilt.y)
                pts.append(bm.verts.new(matrix @ Vector((x, y, z))))
        res = bmesh.ops.convex_hull(bm, input=pts)
        faces = [g for g in res["geom"] if isinstance(g, bmesh.types.BMFace)]
        for v in res.get("geom_interior", []):
            if isinstance(v, bmesh.types.BMVert):
                bm.verts.remove(v)
        for f in faces:
            n = f.normal
            zc = f.calc_center_median().z
            if n.z > 0.78 and zc > 0.2:  # moss only on the flattest high caps
                reg = "moss"
            elif zc < 0.06:
                reg = "weed"
            else:
                reg = "basalt"
            f[self.region] = R[reg]
            f[self.glow] = 0
        return faces


def finish(part, name):
    """Fix outward normals on closed parts; back-to-back sheets (net, flag) keep their winding."""
    bm = part.bm
    closed = [f for f in bm.faces if f[part.region] not in (R["net"], R["flag"])]
    bmesh.ops.recalc_face_normals(bm, faces=closed)
    mesh = bpy.data.meshes.new(name)
    # Flat shading keeps the broad painted planes of the plates.
    bm.to_mesh(mesh)
    for p in mesh.polygons:
        p.use_smooth = False
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    regions = [0] * len(mesh.polygons)
    glows = [0] * len(mesh.polygons)
    mesh.attributes["region"].data.foreach_get("value", regions)
    mesh.attributes["glow"].data.foreach_get("value", glows)
    return obj, regions, glows


# --------------------------------------------------------------------------------------------
# 3. The props. z = 0 is the waterline; a floating prop's ballast hangs below it.
# --------------------------------------------------------------------------------------------
PROPS = []  # (name, part, notes)


def T(x=0, y=0, z=0):
    return Matrix.Translation((x, y, z))


def rot(axis, deg):
    return Matrix.Rotation(math.radians(deg), 4, axis)


# 3.1 Can buoy: a rust-red channel marker with a cream band and a caged lantern.
p = Part()
p.lathe(
    [(0.02, -0.16), (0.16, -0.12), (0.19, 0.02), (0.19, 0.12), (0.17, 0.30), (0.12, 0.40), (0.05, 0.43)],
    9, "rust_paint", regions=["iron", "weed", "rust_paint", "cream_paint", "rust_paint", "rust_paint"],
)
for i in range(3):  # cage legs
    a = 2 * math.pi * i / 3 + 0.3
    leg = T(0.09 * math.cos(a), 0.09 * math.sin(a), 0.40) @ rot("X", 0) @ Matrix.Rotation(-0.25, 4, Vector((-math.sin(a), math.cos(a), 0)))
    p.cyl(0.012, 0.012, 0.0, 0.26, 4, "iron", leg)
p.cyl(0.075, 0.07, 0.62, 0.68, 6, "lamp", glow=1)
p.lathe([(0.09, 0.68), (0.05, 0.73), (0.012, 0.76)], 6, "iron")
p.cyl(0.11, 0.11, 0.60, 0.625, 6, "iron")
PROPS.append(("can_buoy", p))

# 3.2 Bell buoy: a broad float with a tripod tower and a bronze bell, Bellwatch's sound at sea.
p = Part()
p.lathe([(0.03, -0.14), (0.26, -0.09), (0.30, 0.03), (0.27, 0.11), (0.12, 0.15)], 10, "rust_paint", regions=["iron", "weed", "rust_paint", "rust_paint"])
for i in range(3):
    a = 2 * math.pi * i / 3
    base = Vector((0.2 * math.cos(a), 0.2 * math.sin(a), 0.12))
    top = Vector((0.04 * math.cos(a), 0.04 * math.sin(a), 0.78))
    d = top - base
    m = Matrix.Translation(base) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    p.cyl(0.016, 0.013, 0.0, d.length, 4, "iron", m)
for z, r in ((0.36, 0.15), (0.62, 0.08)):
    p.lathe([(r, z), (r, z + 0.03)], 6, "rust_paint", cap_top=False, cap_bottom=False)
p.lathe([(0.0, 0.44), (0.085, 0.45), (0.075, 0.5), (0.05, 0.58), (0.02, 0.6)], 8, "bronze")
p.cyl(0.05, 0.045, 0.78, 0.83, 6, "lamp", glow=1)
p.lathe([(0.065, 0.83), (0.02, 0.88)], 6, "iron", cap_bottom=True)
PROPS.append(("bell_buoy", p))

# 3.3 Spar marker: a leaning withy pole with a cork float and the red and cream pennant of the berth.
p = Part()
lean = rot("Y", 8)
p.lathe([(0.07, -0.05), (0.09, 0.02), (0.07, 0.09)], 7, "cork", lean)
p.cyl(0.018, 0.012, -0.2, 0.92, 5, "wood_wet", lean)
p.lathe([(0.021, 0.30), (0.021, 0.34)], 5, "rope", lean, cap_top=False, cap_bottom=False)
pts = [lean @ Vector((0.0 + i * 0.07, 0.0, 0.9 - (i * 0.012) + 0.012 * math.sin(i * 1.7))) for i in range(5)]
p.strip(pts, 0.13, Vector((0.0, 0.0, 1.0)), "flag")
PROPS.append(("spar_marker", p))

# 3.4 Float line: corks and two netted glass floats holding a drift net that sags into the water.
p = Part()
n_corks = 7
line = []
for i in range(n_corks):
    x = -0.75 + 1.5 * i / (n_corks - 1)
    y = 0.08 * math.sin(i * 0.9)
    line.append(Vector((x, y, 0.0)))
    p.lathe([(0.03, -0.03), (0.055, 0.0), (0.03, 0.035)], 6, "cork", T(x, y, 0) @ rot("Y", 90))
for x, y in ((-0.95, 0.05), (0.95, -0.04)):
    g = p.lathe([(0.01, -0.07), (0.075, -0.03), (0.085, 0.03), (0.05, 0.09), (0.01, 0.11)], 7, "glass_float", T(x, y, 0))
    p.lathe([(0.088, -0.0), (0.088, 0.02)], 7, "rope", T(x, y, 0), cap_top=False, cap_bottom=False)
rope_pts = [Vector((-0.95, 0.05, 0.02))] + [v + Vector((0, 0, 0.02)) for v in line] + [Vector((0.95, -0.04, 0.02))]
for a, b in zip(rope_pts, rope_pts[1:]):
    d = b - a
    m = Matrix.Translation(a) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    p.cyl(0.008, 0.008, 0.0, d.length, 4, "rope", m)
grid = []
for r in range(4):
    row = []
    for c in range(9):
        t = c / 8
        x = -0.78 + 1.56 * t
        y = 0.08 * math.sin(c * 0.9 * 6 / 8) + 0.05 * r * math.sin(t * math.pi)
        z = 0.06 - 0.12 * r - 0.06 * r * math.sin(t * math.pi)
        row.append(Vector((x, y, z)))
    grid.append(row)
p.sheet(grid, "net")
PROPS.append(("float_line", p))

# 3.5 Pot floats: a pair of painted pot markers on sticks, the kind that mark a line of creels.
p = Part()
for (x, y, tilt, reg) in ((0.0, 0.0, 6, "cream_paint"), (0.22, 0.12, -9, "rust_paint")):
    m = T(x, y, 0) @ rot("X", tilt)
    p.lathe([(0.02, -0.06), (0.07, -0.03), (0.075, 0.03), (0.05, 0.07), (0.015, 0.08)], 7, reg, m, regions=["weed", reg, reg, reg])
    p.cyl(0.011, 0.008, 0.06, 0.34, 4, "wood", m)
    p.box((0.05, 0.004, 0.035), "flag", m @ T(0.028, 0, 0.31))
PROPS.append(("pot_floats", p))

# 3.6 Rocks: awash basalt with moss caps and a dark weed band at the tide line.
for i, (rad, h, sq) in enumerate(((0.55, 0.42, 0.62), (0.34, 0.62, 0.7), (0.8, 0.26, 0.5))):
    p = Part()
    p.rock(rad, h, 11 + i * 7, squash=sq)
    if i == 2:  # a low reef shelf gets a smaller companion stone
        p.rock(0.26, 0.22, 99, T(0.62, 0.25, 0), squash=0.8, points=6)
    PROPS.append((f"rock_{'abc'[i]}", p))

# 3.7 Mooring dolphin: three piles lashed together, a lamp on a bracket, as on the plates' berths.
p = Part()
for i, (x, y, top) in enumerate(((0.0, 0.0, 0.78), (0.13, 0.06, 0.68), (0.05, 0.14, 0.6))):
    p.cyl(0.07, 0.065, -0.25, 0.05, 6, "wood_wet", T(x, y, 0), phase=i)
    p.cyl(0.065, 0.06, 0.05, top, 6, "wood", T(x, y, 0), phase=i)
    p.lathe([(0.062, top), (0.035, top + 0.025)], 6, "wood_wet", T(x, y, 0), phase=i)
for z in (0.22, 0.48):
    p.lathe([(0.17, z), (0.17, z + 0.04)], 7, "rope", T(0.06, 0.07, 0), cap_top=False, cap_bottom=False)
p.box((0.2, 0.025, 0.025), "iron", T(-0.08, 0.0, 0.72))
p.cyl(0.035, 0.032, 0.6, 0.67, 6, "lamp", T(-0.16, 0.0, 0), glow=1)
p.lathe([(0.05, 0.67), (0.012, 0.71)], 6, "iron", T(-0.16, 0.0, 0))
PROPS.append(("mooring_dolphin", p))

# 3.8 Flotsam: a half-sunk crate and a barrel adrift, lost from a Millhaven lighter.
p = Part()
p.box((0.24, 0.2, 0.18), "wood", T(0, 0, 0.0) @ rot("Z", 14) @ rot("X", 9))
p.box((0.25, 0.03, 0.02), "wood_wet", T(0, 0, 0.09) @ rot("Z", 14))
p.lathe([(0.075, -0.1), (0.09, 0.0), (0.075, 0.1)], 8, "wood", T(0.28, 0.12, 0.0) @ rot("X", 84), regions=["wood", "wood"])
for z in (-0.06, 0.06):
    p.lathe([(0.088, z), (0.088, z + 0.018)], 8, "iron", T(0.28, 0.12, 0.0) @ rot("X", 84), cap_top=False, cap_bottom=False)
PROPS.append(("flotsam", p))

# --------------------------------------------------------------------------------------------
# 4. UVs into the atlas, baked AO and wet waterline into COLOR_0, lamp glass on its own material.
# --------------------------------------------------------------------------------------------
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


def bake(obj, regions, glows):
    mesh = obj.data
    uv = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bvh = BVHTree.FromBMesh(bm)
    lo = Vector((min(v.co.x for v in mesh.vertices), min(v.co.y for v in mesh.vertices), min(v.co.z for v in mesh.vertices)))
    hi = Vector((max(v.co.x for v in mesh.vertices), max(v.co.y for v in mesh.vertices), max(v.co.z for v in mesh.vertices)))
    span = max((hi - lo).x, (hi - lo).y, (hi - lo).z, 1e-3)
    dirs = []
    rr = random.Random(5)
    while len(dirs) < 28:
        d = Vector((rr.uniform(-1, 1), rr.uniform(-1, 1), rr.uniform(-0.2, 1)))
        if 0.1 < d.length <= 1:
            dirs.append(d.normalized())
    ao_cache = {}
    for poly in mesh.polygons:
        n = poly.normal
        region = REGIONS[regions[poly.index]]
        ax = max(range(3), key=lambda k: abs(n[k]))
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            co = mesh.vertices[vi].co
            # Planar projection on the face's dominant axis, scaled to the prop's size.
            rel = (co - lo) / span
            if ax == 0:
                s, t = rel.y, rel.z
            elif ax == 1:
                s, t = rel.x, rel.z
            else:
                s, t = rel.x, rel.y
            if region in ("net", "flag"):
                s, t = (co.x - lo.x) / max(hi.x - lo.x, 1e-3), (co.z - lo.z) / max(hi.z - lo.z, 1e-3)
            uv.data[li].uv = region_uv(region, s, t)
            key = (vi, poly.index)
            if key not in ao_cache:
                origin = co + n * 0.004
                hits = 0
                for d in dirs:
                    if d.dot(n) <= 0:
                        d = -d
                    hit = bvh.ray_cast(origin, d, span * 0.8)
                    if hit[0] is not None:
                        hits += 1
                ao = 1.0 - 0.75 * hits / len(dirs)
                # Wet band: darker just above the waterline, as the plates paint every pile.
                wet = 1.0 - 0.28 * max(0.0, 1.0 - abs(co.z - 0.02) / 0.07)
                ao_cache[key] = max(0.18, min(1.0, ao * wet))
            a = ao_cache[key]
            col.data[li].color = (a, a, a, 1.0)
    bm.free()
    mesh.materials.append(mat)
    if any(glows):
        mesh.materials.append(lamp_mat)
        for poly in mesh.polygons:
            poly.material_index = 1 if glows[poly.index] else 0


report = []
for name, part in PROPS:
    tris_est = sum(len(f.verts) - 2 for f in part.bm.faces)
    obj, regions, glows = finish(part, f"sp_{name}")
    bake(obj, regions, glows)
    report.append((name, tris_est))

for name, tris in report:
    print(f"PROP {name} tris={tris}")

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
