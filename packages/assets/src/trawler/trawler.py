"""WaterLine steam trawler, v2: built in headless Blender from the approved concept painting
(apps/wheelhouse/source/trawler/v1/trawler-painting.png).

Look target: Dredge-like painted low poly, not CG. Every face is flat shaded, edges that catch
light get one chunky bevel, colour lives in per-face vertex colours (plank tones, moss, grime, a
painted top light, baked ambient occlusion) and nothing is metallic or glossy. No textures: the
game shades the body with its painterly brush material (ADR-050), which keeps the hero texture-free.

Axes and units are the game's: +X bow, +Z up (glTF +Y), waterline at z = 0, hull about 2 units
long. Exported nodes:
  body          one mesh, material "paint" (vertex colours)
  windows       material "glow" (the game swaps in its lamp material)
  lantern       pivot at the bow lamp's hang point; children lantern_frame (paint), lantern_glass (glow)
  line_tip      empty: where the fishing line leaves the derrick
  smoke         empty: top of the chimney
  pennant       empty: masthead, where the milestone pennant flies

Run:  blender -b -P trawler.py -- out.glb [--preview look.png]
(or plain python with the `bpy` wheel from PyPI: python trawler.py -- out.glb)
"""

import math
import random
import sys

import bpy  # first: with the PyPI bpy wheel, bmesh and mathutils exist only after bpy loads

import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = ARGS[0] if ARGS else "trawler.glb"
PREVIEW = ARGS[ARGS.index("--preview") + 1] if "--preview" in ARGS else None

rng = random.Random(1907)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---------------------------------------------------------------------------------------------
# Palette (sRGB), picked from the concept painting
# ---------------------------------------------------------------------------------------------
def hx(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))


P = {
    "slate": hx("3f5266"),
    "slate_lo": hx("2c3a4a"),
    "slate_wx": hx("5b6f80"),
    "moss": hx("6f8f2c"),
    "moss_dk": hx("43591f"),
    "ochre": hx("c08a3e"),
    "ochre_lt": hx("d9a656"),
    "deck": hx("7d5b3b"),
    "deck_lt": hx("94704a"),
    "bulwark": hx("8f6438"),
    "green": hx("4f7d5d"),
    "green_dk": hx("3c6149"),
    "verdigris": hx("4f9783"),
    "verdigris_lt": hx("63ad93"),
    "copper": hx("a4643a"),
    "chimney": hx("a63b27"),
    "chimney_dk": hx("8e2f1f"),
    "iron": hx("3a3330"),
    "soot": hx("161210"),
    "brass": hx("c99b42"),
    "timber": hx("7a5233"),
    "timber_dk": hx("5a3b24"),
    "rope": hx("c9a56b"),
    "tyre": hx("2e2f33"),
    "net": hx("5a6b4a"),
    "float": hx("e08a2c"),
    "pot": hx("8a5a2e"),
    "pot_dk": hx("6e4524"),
    "bucket": hx("9c8b74"),
    "frame": hx("6b4527"),
}
LAMP = (1.0, 0.7, 0.3)


def jitter(c, amt):
    k = 1 + (rng.random() * 2 - 1) * amt
    return tuple(min(1.0, max(0.0, v * k)) for v in c)


def mixc(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------------------------------------
# Parts: each is its own object with per-face colours; groups join at the end
# ---------------------------------------------------------------------------------------------
GROUPS = {"body": [], "windows": [], "lantern_frame": [], "lantern_glass": []}


def finish(bm, color, group="body", bevel=0.0, tone=0.06, name="part"):
    """bm -> object. color is an RGB tuple or fn(face) -> RGB. bevel chamfers sharp edges once."""
    if bevel > 0:
        edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > 0.6]
        if edges:
            bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect="EDGES", profile=0.5)
    bm.normal_update()
    colors = []
    for f in bm.faces:
        c = color(f) if callable(color) else color
        colors.append(jitter(c, tone) if tone else c)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    attr = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly, c in zip(me.polygons, colors):
        poly.use_smooth = False
        for li in poly.loop_indices:
            attr.data[li].color_srgb = (*c, 1.0)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    GROUPS[group].append(ob)
    return ob


def xf(bm, m):
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)


def euler(rot):
    return Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X")


def box(center, size, color, rot=(0, 0, 0), bevel=0.0, group="body", tone=0.06):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    xf(bm, Matrix.Diagonal((*size, 1)))
    xf(bm, euler(rot))
    xf(bm, Matrix.Translation(center))
    return finish(bm, color, group, bevel, tone)


def cyl(p0, p1, r0, r1, sides, color, group="body", bevel=0.0, caps=True, tone=0.05):
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=sides, radius1=r0, radius2=r1, depth=d.length)
    xf(bm, Matrix.Translation((0, 0, d.length / 2)))
    xf(bm, rot)
    xf(bm, Matrix.Translation(p0))
    return finish(bm, color, group, bevel, tone)


def sphere(center, r, color, subdiv=1, group="body", scale=(1, 1, 1), tone=0.05):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
    xf(bm, Matrix.Diagonal((*scale, 1)))
    xf(bm, Matrix.Translation(center))
    return finish(bm, color, group, 0, tone)


def torus(center, R, r, segs, sides, color, axis="Y", rot_extra=None, arc=1.0, tone=0.05):
    """Ring around `axis` (Y: stands upright facing sideways, Z: lies flat). arc < 1 leaves it open."""
    bm = bmesh.new()
    closed = arc >= 1
    rings = []
    for i in range(segs if closed else segs + 1):
        a = 2 * math.pi * arc * i / segs
        ring = []
        for j in range(sides):
            b = 2 * math.pi * j / sides
            rr = R + r * math.cos(b)
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), r * math.sin(b))))
        rings.append(ring)
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % len(rings)]
        for j in range(sides):
            bm.faces.new((r0[j], r1[j], r1[(j + 1) % sides], r0[(j + 1) % sides]))
    if not closed:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    if axis == "Y":
        xf(bm, Matrix.Rotation(math.pi / 2, 4, "X"))
    if rot_extra is not None:
        xf(bm, rot_extra)
    xf(bm, Matrix.Translation(center))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return finish(bm, color, "body", 0, tone)


def tube(points, r, sides, color, group="body", tone=0.06, square=False):
    """Sweep a small polygon along a polyline (ropes, chains, stays, wales)."""
    pts = [Vector(p) for p in points]
    bm = bmesh.new()
    rings = []
    n = None
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if n is None:
            n = t.cross(Vector((0, 0, 1))) if abs(t.z) < 0.9 else t.cross(Vector((1, 0, 0)))
        n = (n - t * n.dot(t)).normalized()
        b = t.cross(n)
        ring = []
        for j in range(sides):
            a = 2 * math.pi * j / sides + (math.pi / 4 if square else 0)
            ring.append(bm.verts.new(p + (n * math.cos(a) + b * math.sin(a)) * r))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(sides):
            bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][(j + 1) % sides], rings[i][(j + 1) % sides]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return finish(bm, color, group, 0, tone)


def empty(name, loc):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_size = 0.05
    ob.location = loc
    scene.collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------------------------
# Hull: lofted rings; each band between two section points is one strake (plank)
# ---------------------------------------------------------------------------------------------
STERN, BOW, BEAM = -0.94, 1.06, 0.45


def half_beam(x):
    if x < -0.52:
        u = (x + 0.52) / 0.44
        return max(0.02, BEAM * math.sqrt(max(0.0, 1 - u * u)) ** 0.9)
    if x > 0.32:
        u = (x - 0.32) / (BOW - 0.32)
        return max(0.012, BEAM * max(0.0, 1 - u * u) ** 0.55)
    return BEAM


def rail_z(x):
    return 0.28 + 0.25 * smoothstep(0.2, BOW, x) ** 1.4 + 0.045 * smoothstep(-0.5, STERN, x)


def keel_z(x):
    k = -0.13
    if x > 0.42:
        k += 0.52 * ((x - 0.42) / (BOW - 0.42)) ** 2.1
    if x < -0.5:
        k += 0.17 * ((-0.5 - x) / (-0.5 - STERN)) ** 1.5
    return k


def deck_z(x):
    return 0.195 + 0.13 * smoothstep(0.3, 1.0, x) + 0.02 * smoothstep(-0.55, STERN, x)


S = [0.0, 0.11, 0.23, 0.36, 0.49, 0.61, 0.73, 0.85, 1.0]  # section points, keel -> rail
XS = [STERN, -0.93, -0.91, -0.88, -0.83, -0.76, -0.66, -0.52, -0.3, -0.05, 0.2, 0.4, 0.56, 0.7, 0.8, 0.88, 0.95, 1.0, 1.035, BOW]


def section_point(x, s, side):
    w, k, r = half_beam(x), keel_z(x), rail_z(x)
    a = s * math.pi / 2
    y = w * math.sin(a) ** 0.55 * (1 + 0.07 * s**3)
    z = k + (r - k) * (1 - math.cos(a)) ** 0.8
    return Vector((x, side * y, z))


def inner_w(x):
    """Half-width the deck and inner bulwark may use at x without poking through the hull."""
    dz = deck_z(x)
    w = half_beam(x) * 0.86
    for i in range(1, 101):
        q = section_point(x, i / 100, 1)
        if q.z >= dz:
            return max(0.004, min(w, abs(q.y) - 0.012))
    return w


def build_hull():
    bm = bmesh.new()
    T = bm.faces.layers.int.new("tag")
    rings = []
    for x in XS:
        pts = [section_point(x, s, -1) for s in reversed(S)] + [section_point(x, s, 1) for s in S[1:]]
        rings.append([bm.verts.new(p) for p in pts])
    nseg = len(S) - 1
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(len(r0) - 1):
            f = bm.faces.new((r0[j], r0[j + 1], r1[j + 1], r1[j]))
            f[T] = 100 + (nseg - 1 - j if j < nseg else j - nseg)
    # transom: close the stern ring with strips that pair port and starboard at each height
    r0 = rings[0]
    for k in range(nseg):
        a, b, c2, d = r0[nseg - k], r0[nseg - k - 1], r0[nseg + k + 1], r0[nseg + k]
        f = bm.faces.new((a, b, c2) if k == 0 else (a, b, c2, d))
        f[T] = 99
    bm.faces.ensure_lookup_table()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    plank_tone = {k: 1 + (rng.random() * 2 - 1) * 0.07 for k in range(nseg)}

    def color(f):
        k = f[T] - 100 if f[T] else -1
        ctr = f.calc_center_median()
        base = mixc(P["slate_lo"], P["slate"], smoothstep(-0.08, 0.22, ctr.z))
        base = tuple(v * plank_tone.get(k, 1.0) for v in base)
        if k >= nseg - 2:
            base = mixc(base, P["slate_wx"], 0.2 + 0.25 * (k - nseg + 2))
        if ctr.z < 0.0:
            return mixc(P["moss_dk"], P["moss"], smoothstep(-0.1, 0.0, ctr.z))
        if ctr.z < 0.06:  # the waterline strake: moss creeping up in patches
            return mixc(base, P["moss"], 0.25 + 0.6 * rng.random() * (0.5 + 0.5 * math.sin(ctr.x * 17)))
        return base

    return finish(bm, color, tone=0.04, name="hull")


def build_deck_and_bulwark():
    # deck: strips running fore-aft between the inner bulwarks
    bm = bmesh.new()
    lanes = 7
    xs = XS[1:-2]
    grid = []
    for x in xs:
        w = inner_w(x)
        grid.append([bm.verts.new((x, -w + 2 * w * i / lanes, deck_z(x))) for i in range(lanes + 1)])
    T = bm.faces.layers.int.new("tag")
    for i in range(len(grid) - 1):
        for j in range(lanes):
            f = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
            f[T] = 100 + j
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    tones = [1 + (rng.random() * 2 - 1) * 0.08 for _ in range(lanes)]

    def dcol(f):
        j = max(0, f[T] - 100)
        if f.normal.z < 0:
            f.normal_flip()
        return tuple(v * tones[j] for v in (P["deck"] if j % 2 else P["deck_lt"]))

    finish(bm, dcol, tone=0.05, name="deck")

    # bulwark: outer lip (hull rail up to the cap), cap, inner wall down to the deck
    bm = bmesh.new()
    T = bm.faces.layers.int.new("tag")
    for side in (-1, 1):
        rows = []
        for x in XS[:-1]:
            o = section_point(x, 1.0, side)
            w, r = half_beam(x), rail_z(x)
            rows.append(
                [
                    bm.verts.new(o),
                    bm.verts.new((x, side * abs(o.y) * 1.035, r + 0.045)),
                    bm.verts.new((x, side * min(w * 0.86, abs(o.y) * 0.97), r + 0.045)),
                    bm.verts.new((x, side * inner_w(x), deck_z(x))),
                ]
            )
        for i in range(len(rows) - 1):
            a, b = rows[i], rows[i + 1]
            for k in range(3):
                f = bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
                if k < 2:
                    f[T] = 1
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # recalc can point the open strips the wrong way: face them away from the hull's centre line
    for f in bm.faces:
        ctr = f.calc_center_median()
        if f[T] == 1:
            want = Vector((0, 1 if ctr.y > 0 else -1, 1)).normalized()
        else:
            want = Vector((0, -1 if ctr.y > 0 else 1, 0))
        if f.normal.dot(want) < 0:
            f.normal_flip()

    def bcol(f):
        if f[T] == 1:
            return mixc(P["ochre"], P["ochre_lt"], rng.random() * 0.5)
        return P["bulwark"]

    finish(bm, bcol, tone=0.05, name="bulwark")


def build_wales():
    # a chunky rubbing strake below the rail, and the stem post
    for side in (-1, 1):
        pts = [section_point(x, 0.8, side) + Vector((0, side * 0.012, 0)) for x in (-0.86, -0.7, -0.45, -0.1, 0.25, 0.5, 0.7, 0.84, 0.94)]
        tube(pts, 0.016, 4, P["timber"], square=True, tone=0.08)
    stem = [section_point(x, 0.0, 1) for x in (0.62, 0.8, 0.92, 1.0, BOW)]
    stem.append(Vector((BOW + 0.012, 0, rail_z(BOW) + 0.05)))
    tube(stem, 0.022, 4, P["ochre"], square=True)


# ---------------------------------------------------------------------------------------------
# Superstructure
# ---------------------------------------------------------------------------------------------
CAB_X0, CAB_X1, CAB_Z0, CAB_Z1 = 0.2, 0.76, 0.16, 0.6
CAB_HW0, CAB_HW1 = 0.27, 0.21


def build_cabins():
    # engine house: aft and lower, with a door and a porthole
    eh0, eh1 = -0.02, 0.22
    box(((eh0 + eh1) / 2, 0, 0.34), (eh1 - eh0, 0.42, 0.34), P["green_dk"], bevel=0.012)
    box((eh0 - 0.004, 0.08, 0.31), (0.012, 0.12, 0.22), P["green"], tone=0.1)
    box((eh0 - 0.01, 0.08, 0.42), (0.008, 0.14, 0.025), P["copper"])
    box(((eh0 + eh1) / 2, 0, 0.525), (eh1 - eh0 + 0.05, 0.48, 0.04), P["verdigris"], rot=(0, 0.06, 0), bevel=0.01)
    for side in (-1, 1):
        torus((0.1, side * 0.214, 0.36), 0.048, 0.012, 10, 4, P["copper"], axis="Y")
        cyl((0.1, side * 0.206, 0.36), (0.1, side * 0.213, 0.36), 0.038, 0.038, 10, LAMP, group="windows", tone=0)

    # main cabin: a tapered planked box
    bm = bmesh.new()
    x0, x1, z0, z1, hw0, hw1 = CAB_X0, CAB_X1, CAB_Z0, CAB_Z1, CAB_HW0, CAB_HW1
    v = [
        bm.verts.new(p)
        for p in (
            (x0, -hw0, z0), (x1, -hw1, z0 + 0.1), (x1, hw1, z0 + 0.1), (x0, hw0, z0),
            (x0, -hw0, z1), (x1, -hw1, z1), (x1, hw1, z1), (x0, hw0, z1),
        )
    ]
    for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
        bm.faces.new([v[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    def ccol(f):
        n, c = f.normal, f.calc_center_median()
        if abs(n.z) > 0.7:
            return P["green_dk"]
        return mixc(P["green"], P["green_dk"], 0.25 * smoothstep(0.42, 0.2, c.z))

    finish(bm, ccol, bevel=0.014, tone=0.03, name="cabin")

    # vertical planks: thin battens on the long walls read as boards at play size
    for side in (-1, 1):
        for i in range(1, 9):
            x = x0 + (x1 - x0) * i / 9
            hw = hw0 + (hw1 - hw0) * (x - x0) / (x1 - x0)
            zb = z0 + 0.1 * (x - x0) / (x1 - x0)
            if 0.31 < x < 0.69:  # leave the window band clear above the sill
                box((x, side * (hw + 0.004), (zb + 0.39) / 2), (0.012, 0.008, 0.39 - zb), P["green_dk"], tone=0.06)
            else:
                box((x, side * (hw + 0.004), (zb + z1) / 2), (0.012, 0.008, z1 - zb), P["green_dk"], tone=0.06)
        box((0.47, side * 0.247, 0.385), (0.57, 0.03, 0.028), P["timber"], rot=(0, 0, side * 0.105), bevel=0.006)
        for x, hw in ((x0, hw0), (x1, hw1)):
            box((x, side * hw, (z0 + z1) / 2 + 0.04), (0.036, 0.036, z1 - z0), P["timber_dk"])

    # barrel roof: verdigris copper with seams, an overhang and a visible underside
    bm = bmesh.new()
    rx0, rx1, ry, segs = 0.15, 0.81, 0.31, 8
    rows, under = [], []
    for x, hw in ((rx0, ry), (rx1, ry * 0.82)):
        rows.append([bm.verts.new((x, -math.cos(math.pi * i / segs) * hw, z1 + 0.02 + math.sin(math.pi * i / segs) * 0.12)) for i in range(segs + 1)])
        under.append([bm.verts.new((x, -hw, z1 - 0.005)), bm.verts.new((x, hw, z1 - 0.005))])
    T = bm.faces.layers.int.new("tag")

    def put(f, v):
        f[T] = 100 + v

    for i in range(segs):
        put(bm.faces.new((rows[0][i], rows[1][i], rows[1][i + 1], rows[0][i + 1])), i)
    for k in range(2):
        cap = [under[k][0]] + rows[k] + [under[k][1]]
        put(bm.faces.new(cap), -2)
    put(bm.faces.new((under[0][0], under[0][1], under[1][1], under[1][0])), -3)
    for s_i, idx in ((0, 0), (1, segs)):
        put(bm.faces.new((under[0][s_i], rows[0][idx], rows[1][idx], under[1][s_i])), -2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    def rcol(f):
        i = f[T] - 100 if f[T] else 0
        if i == -3:
            return P["timber_dk"]
        if i == -2:
            return P["copper"]
        return mixc(P["verdigris"], P["verdigris_lt"], 0.45 if i % 2 else 0.0)

    finish(bm, rcol, bevel=0.008, tone=0.05, name="roof")
    for i in range(1, segs):
        a = math.pi * i / segs
        y, z = -math.cos(a) * ry, z1 + 0.024 + math.sin(a) * 0.12
        box(((rx0 + rx1) / 2, y * 0.93, z), (rx1 - rx0, 0.012, 0.012), P["copper"], rot=(a - math.pi / 2, 0, 0), tone=0.08)
    # dormer vent near the front of the roof
    box((0.66, 0, z1 + 0.15), (0.12, 0.13, 0.08), P["green_dk"], bevel=0.01)
    box((0.66, 0, z1 + 0.2), (0.15, 0.16, 0.026), P["verdigris"], bevel=0.006)
    box((0.723, 0, z1 + 0.15), (0.006, 0.07, 0.045), LAMP, group="windows", tone=0)

    # windows: three a side with frames and mullions, two at the front
    for side in (-1, 1):
        for x in (0.36, 0.5, 0.64):
            hw = hw0 + (hw1 - hw0) * (x - x0) / (x1 - x0)
            y = side * (hw + 0.004)
            box((x, y, 0.475), (0.1, 0.006, 0.14), LAMP, rot=(0, 0, side * 0.105), group="windows", tone=0)
            box((x, y + side * 0.006, 0.475), (0.112, 0.008, 0.016), P["frame"], rot=(0, 0, side * 0.105))
            box((x, y + side * 0.006, 0.475), (0.014, 0.008, 0.15), P["frame"], rot=(0, 0, side * 0.105))
            box((x, y + side * 0.005, 0.555), (0.122, 0.014, 0.022), P["frame"], rot=(0, 0, side * 0.105))
    for y in (-0.085, 0.085):
        box((x1 + 0.004, y, 0.49), (0.006, 0.11, 0.12), LAMP, group="windows", tone=0)
        box((x1 + 0.01, y, 0.49), (0.008, 0.016, 0.13), P["frame"])
    box((x1 + 0.01, 0, 0.555), (0.012, 0.3, 0.02), P["frame"])


def build_chimney():
    cx, z0, z1, r = 0.17, 0.44, 0.88, 0.075
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=10, radius1=r, radius2=r * 0.95, depth=z1 - z0)
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) > 0.1], cuts=7)
    xf(bm, Matrix.Translation((cx, 0, (z0 + z1) / 2)))

    def rc(f):
        c = f.calc_center_median()
        if abs(f.normal.z) > 0.8:
            return P["iron"]
        return mixc(P["chimney"], P["chimney_dk"], 0.35 * (int((c.z - z0) / 0.055) % 2))

    finish(bm, rc, tone=0.04, name="chimney")
    for z, rr in ((z0 + 0.12, r + 0.01), (z1 - 0.04, r + 0.014)):
        cyl((cx, 0, z - 0.018), (cx, 0, z + 0.018), rr, rr, 10, P["iron"])
    cyl((cx, 0, z1 - 0.01), (cx, 0, z1 + 0.035), r + 0.006, r + 0.026, 10, P["iron"])
    cyl((cx, 0, z1 + 0.03), (cx, 0, z1 + 0.036), r + 0.014, r + 0.014, 10, P["soot"])
    # copper mushroom vents with brass knobs
    for x, y, z, h in ((0.03, 0.13, 0.54, 0.16), (0.3, -0.18, 0.64, 0.12)):
        cyl((x, y, z - 0.02), (x, y, z + h), 0.022, 0.022, 7, P["copper"])
        sphere((x, y, z + h + 0.02), 0.04, P["copper"], subdiv=1, scale=(1, 1, 0.7))
        sphere((x, y, z + h + 0.058), 0.016, P["brass"], subdiv=1)
    empty("smoke", (cx, 0, z1 + 0.05))


def build_mast():
    mx = -0.12
    z0, z1 = deck_z(mx), 1.34
    cyl((mx, 0, z0), (mx, 0, z1), 0.034, 0.022, 7, P["timber"], tone=0.07)
    for z in (z0 + 0.02, 0.78, 1.0):
        cyl((mx, 0, z - 0.015), (mx, 0, z + 0.015), 0.04, 0.04, 7, P["brass"])
    cyl((mx, 0, z1), (mx, 0, z1 + 0.02), 0.03, 0.03, 7, P["brass"])
    sphere((mx, 0, z1 + 0.045), 0.032, P["brass"], subdiv=1)
    # fore-aft yard with blocks (as painted), plus a short crosstree for the 3D view
    yz = 1.12
    cyl((mx - 0.15, 0, yz), (mx + 0.15, 0, yz), 0.017, 0.017, 6, P["timber"])
    box((mx, 0, yz), (0.05, 0.05, 0.05), P["brass"])
    for dx in (-0.15, 0.15):
        sphere((mx + dx, 0, yz), 0.022, P["brass"], subdiv=0)
    cyl((mx, -0.13, 1.0), (mx, 0.13, 1.0), 0.012, 0.012, 5, P["timber_dk"])
    tube([(mx - 0.15, 0, yz - 0.02), (-0.33, 0.0, deck_z(-0.33) + 0.02)], 0.006, 4, P["iron"])
    tube([(mx + 0.15, 0, yz - 0.02), (0.02, 0.0, 0.56)], 0.006, 4, P["iron"])
    for side in (-1, 1):
        tube([(mx, side * 0.13, 1.0), (mx, side * half_beam(mx) * 0.97, rail_z(mx) + 0.03)], 0.005, 4, P["iron"])
    empty("pennant", (mx, 0, z1 + 0.08))


def build_derrick():
    px, bx, top = -0.42, -0.78, 0.74
    z0 = deck_z(px)
    box((px, 0, (z0 + top) / 2), (0.06, 0.06, top - z0), P["timber"], bevel=0.008, tone=0.08)
    box(((px + bx) / 2 - 0.02, 0, top + 0.03), (abs(px - bx) + 0.08, 0.05, 0.05), P["timber"], bevel=0.008, tone=0.08)
    a, b = Vector((px, 0, z0 + 0.25)), Vector((px - 0.24, 0, top + 0.005))
    d = b - a
    box((a + b) / 2, (d.length, 0.04, 0.035), P["timber"], rot=(0, -math.atan2(d.z, d.x), 0), tone=0.08)
    for z in (top - 0.05, z0 + 0.08):
        box((px, 0, z), (0.07, 0.07, 0.018), P["iron"])
    for dz in (0.0, -0.08):
        cyl((bx, -0.03, top - 0.01 + dz), (bx, 0.03, top - 0.01 + dz), 0.03, 0.03, 8, P["copper"])
    box((bx, 0, top - 0.05), (0.02, 0.07, 0.1), P["iron"])
    tube([(-0.2, 0, 0.3), (px + 0.03, 0, top + 0.02), (bx + 0.02, 0, top + 0.02)], 0.008, 4, P["rope"])
    ny = top - 0.27
    tube([(bx, 0, top - 0.09), (bx, 0, ny + 0.1)], 0.006, 4, P["iron"])
    sphere((bx, 0, ny), 0.085, P["net"], subdiv=1, scale=(1, 1, 1.25), tone=0.1)
    for i in range(5):
        a = i * 1.3
        sphere((bx + math.cos(a) * 0.045, math.sin(a) * 0.045, ny - 0.03 + 0.03 * (i % 2)), 0.035, P["float"], subdiv=0)
    empty("line_tip", (bx, 0, top - 0.04))


def build_gear():
    # winch: drum wound with green net, a copper gear wheel, iron frame and crank
    wx = -0.2
    wz = deck_z(wx)
    for side in (-1, 1):
        box((wx, side * 0.1, wz + 0.07), (0.1, 0.02, 0.14), P["iron"], bevel=0.006)
    cyl((wx, -0.09, wz + 0.11), (wx, 0.09, wz + 0.11), 0.065, 0.065, 10, P["net"], tone=0.1)
    torus((wx, 0.118, wz + 0.11), 0.085, 0.014, 12, 4, P["copper"], axis="Y")
    cyl((wx, 0.1, wz + 0.11), (wx, 0.135, wz + 0.11), 0.03, 0.03, 8, P["brass"])
    for i in range(3):
        a = i * math.pi / 3
        box((wx, 0.118, wz + 0.11), (0.16, 0.01, 0.012), P["copper"], rot=(0, -a, 0))
    box((wx, -0.13, wz + 0.11), (0.012, 0.03, 0.07), P["iron"])
    cyl((0.0, -0.25, deck_z(0.0)), (0.0, -0.25, deck_z(0.0) + 0.07), 0.035, 0.042, 8, P["bucket"])

    def pot(x, y, z, yaw):
        bm = bmesh.new()
        segs, w, d, h = 6, 0.15, 0.1, 0.055
        rows = []
        for xx in (-w / 2, w / 2):
            row = [bm.verts.new((xx, -d / 2, 0))]
            row += [bm.verts.new((xx, -math.cos(math.pi * i / segs) * d / 2, h + math.sin(math.pi * i / segs) * h)) for i in range(segs + 1)]
            row.append(bm.verts.new((xx, d / 2, 0)))
            rows.append(row)
        for i in range(len(rows[0]) - 1):
            bm.faces.new((rows[0][i], rows[1][i], rows[1][i + 1], rows[0][i + 1]))
        bm.faces.new(list(reversed(rows[0])))
        bm.faces.new(rows[1])
        bm.faces.new((rows[0][0], rows[0][-1], rows[1][-1], rows[1][0]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        xf(bm, Matrix.Rotation(yaw, 4, "Z"))
        xf(bm, Matrix.Translation((x, y, z)))
        finish(bm, lambda f: mixc(P["pot"], P["pot_dk"], rng.random() * 0.6), tone=0.08, name="pot")
        for xx in (-0.05, 0.0, 0.05):
            c = Matrix.Rotation(yaw, 4, "Z") @ Vector((xx, 0, 0))
            torus(
                (x + c.x, y + c.y, z + 0.055), 0.052, 0.006, 6, 3, P["timber_dk"], axis="X" if False else "Y",
                rot_extra=Matrix.Rotation(math.pi / 2, 4, "Z") @ Matrix.Rotation(yaw, 4, "Z"), arc=0.5,
            )

    dz = deck_z(-0.62)
    pot(-0.63, -0.16, dz, 0.15)
    pot(-0.61, 0.14, dz, -0.1)
    pot(-0.62, -0.01, dz + 0.11, 0.05)

    # bollards with coiled rope
    for x, y in ((-0.86, -0.12), (-0.86, 0.12), (-0.34, -0.3), (0.86, 0.0)):
        z = deck_z(x)
        cyl((x, y, z), (x, y, z + 0.1), 0.028, 0.028, 7, P["timber_dk"])
        cyl((x, y, z + 0.1), (x, y, z + 0.115), 0.034, 0.034, 7, P["iron"])
        torus((x, y, z + 0.03), 0.036, 0.012, 9, 4, P["rope"], axis="Z")
        torus((x, y, z + 0.054), 0.034, 0.012, 9, 4, P["rope"], axis="Z")
    for i, dz2 in enumerate((0.0, 0.022, 0.044)):
        torus((-0.76, 0.2, deck_z(-0.76) + 0.012 + dz2), 0.07 - 0.01 * i, 0.012, 10, 4, P["rope"], axis="Z")

    for side in (-1, 1):
        # tyre fenders on short ropes
        for x in (0.05, 0.36):
            p = section_point(x, 0.6, side)
            torus((x, p.y + side * 0.03, p.z), 0.058, 0.024, 12, 6, P["tyre"], axis="Y", tone=0.04)
            tube([(x, side * half_beam(x), rail_z(x) + 0.025), (x, p.y + side * 0.03, p.z + 0.06)], 0.008, 4, P["rope"])
        # rope coils hung over the side
        for x in (-0.25, 0.62):
            top = section_point(x, 1.0, side) + Vector((0, side * 0.02, 0.025))
            loop = [top + Vector((0.035 * math.cos(math.pi * i / 8), side * 0.008, -0.06 - 0.08 * math.sin(math.pi * i / 8))) for i in range(9)]
            tube([top + Vector((-0.035, 0, 0))] + loop + [top + Vector((0.035, 0, 0))], 0.011, 4, P["rope"], tone=0.08)
        # rope garland along the bow
        pts = []
        for i in range(9):
            t = i / 8
            x = 0.5 + 0.44 * t
            pts.append(section_point(x, 0.93, side) + Vector((0, side * 0.026, -0.09 * math.sin(math.pi * t))))
        tube(pts, 0.014, 4, P["rope"], tone=0.06)


def build_lantern():
    px = 0.9
    z0 = deck_z(px)
    tube([(px, 0, z0), (px, 0, 0.72), (px + 0.03, 0, 0.8), (px + 0.09, 0, 0.82), (px + 0.12, 0, 0.79)], 0.016, 6, P["copper"], tone=0.05)
    cyl((px, 0, z0), (px, 0, z0 + 0.04), 0.03, 0.03, 7, P["brass"])
    hang = Vector((px + 0.12, 0, 0.785))
    # lantern parts are built around the origin and parented to the pivot later
    cyl((0, 0, -0.02), (0, 0, 0.0), 0.012, 0.012, 6, P["brass"], group="lantern_frame")
    cyl((0, 0, -0.045), (0, 0, -0.02), 0.044, 0.016, 6, P["brass"], group="lantern_frame")
    cyl((0, 0, -0.125), (0, 0, -0.108), 0.038, 0.038, 6, P["brass"], group="lantern_frame")
    cyl((0, 0, -0.108), (0, 0, -0.045), 0.03, 0.03, 6, LAMP, group="lantern_glass", tone=0)
    for i in range(4):
        a = i * math.pi / 2 + math.pi / 4
        box((math.cos(a) * 0.032, math.sin(a) * 0.032, -0.077), (0.008, 0.008, 0.066), P["brass"], group="lantern_frame")
    return empty("lantern", hang)


# ---------------------------------------------------------------------------------------------
# Build, paint, bake AO, join and export
# ---------------------------------------------------------------------------------------------
build_hull()
build_deck_and_bulwark()
build_wales()
build_cabins()
build_chimney()
build_mast()
build_derrick()
build_gear()
pivot = build_lantern()


def join(obs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    return ob


def material(name, emissive=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Metallic"].default_value = 0.0
    if emissive:
        bsdf.inputs["Base Color"].default_value = (1.0, 0.62, 0.22, 1)
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.62, 0.22, 1)
        bsdf.inputs["Emission Strength"].default_value = 1.0
    else:
        attr = nt.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    return m


PAINT, GLOW = material("paint"), material("glow", emissive=True)
body = join(GROUPS["body"], "body")
windows = join(GROUPS["windows"], "windows")
lframe = join(GROUPS["lantern_frame"], "lantern_frame")
lglass = join(GROUPS["lantern_glass"], "lantern_glass")
for ob, m in ((body, PAINT), (windows, GLOW), (lframe, PAINT), (lglass, GLOW)):
    ob.data.materials.clear()
    ob.data.materials.append(m)
for ob in (lframe, lglass):
    ob.parent = pivot  # built around the origin: no parent inverse, so they sit at the hang point

for ob in (body, lframe, windows, lglass):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(ob.data)
    bm.free()


def paint_light(ob):
    """Painted value shaping: tops a touch lighter, undersides cooler and darker."""
    col = ob.data.color_attributes["Col"]
    for poly in ob.data.polygons:
        n = poly.normal
        k = 1.0 + 0.1 * max(0.0, n.z) - 0.2 * max(0.0, -n.z)
        for li in poly.loop_indices:
            c = col.data[li].color
            col.data[li].color = (c[0] * k, c[1] * k, c[2] * (k + 0.04 * max(0.0, -n.z)), 1.0)


def bake_ao(ob, strength, samples=64):
    """Cycles ambient occlusion baked per face corner, multiplied into Col with a cool tint."""
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.render.bake.target = "VERTEX_COLORS"
    scene.world = scene.world or bpy.data.worlds.new("world")
    me = ob.data
    ao = me.color_attributes.new("AO", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = ao
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
    col = me.color_attributes["Col"]
    for i, d in enumerate(ao.data):
        a = d.color[0]
        k = (1 - strength) + strength * a
        c = col.data[i].color
        col.data[i].color = (c[0] * k, c[1] * k, c[2] * (k * 0.92 + 0.08), 1.0)
    me.color_attributes.remove(me.color_attributes["AO"])
    me.color_attributes.active_color = me.color_attributes["Col"]
    me.color_attributes.render_color_index = me.color_attributes.active_color_index


for ob in (body, lframe):
    paint_light(ob)
bake_ao(body, strength=0.55)


def flatten_colours(ob, levels=48):
    """One colour per face, snapped to a coarse ramp: flat faces share vertices and the GLB
    compresses far better, and the shader draws flat facets from derivatives (no normals shipped)."""
    me = ob.data
    col = me.color_attributes["Col"]
    q = lambda v: round(max(0.0, min(1.0, v)) * levels) / levels
    for poly in me.polygons:
        idx = list(poly.loop_indices)
        avg = [sum(col.data[i].color[c] for i in idx) / len(idx) for c in range(3)]
        out = (q(avg[0]), q(avg[1]), q(avg[2]), 1.0)
        for i in idx:
            col.data[i].color = out


for ob in (body, windows, lframe, lglass):
    flatten_colours(ob)

tris = sum(len(p.vertices) - 2 for o in (body, windows, lframe, lglass) for p in o.data.polygons)
print(f"TRAWLER_TRIS {tris}")

bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    use_selection=False,
    export_apply=True,
    export_yup=True,
    export_materials="EXPORT",
    export_vertex_color="ACTIVE",
    export_normals=False,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
    export_draco_mesh_compression_enable=False,
)
print("RAW_GLB", OUT)

if PREVIEW:
    # Look-dev renders only (not part of the asset): the painting's side view and a 3/4 view.
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    w = scene.world
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.62, 0.7, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.2
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 2.5
    sun.rotation_euler = (0.8, 0.1, -0.6)
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    for tag, loc, look in (("side", (0.05, -6.5, 0.5), (0.05, 0, 0.5)), ("three4", (-3.4, -3.1, 2.3), (0.05, 0, 0.35)), ("bow", (3.2, 2.6, 1.4), (0.1, 0, 0.4)), ("stern", (-2.4, -1.2, 0.9), (-0.8, 0, 0.2))):
        cam.location = loc
        cam.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = 50
        scene.render.filepath = PREVIEW.replace(".png", f"-{tag}.png")
        bpy.ops.render.render(write_still=True)
