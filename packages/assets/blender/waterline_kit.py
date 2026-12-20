"""Shared Blender helpers for WaterLine's painted landmark models (Bellwatch, Millhaven kit, ...).

The look is set in docs/design/model-style.md. In short:
  - no textures: every face carries its paint in COLOR_0 (sRGB in Blender, linear in glTF),
    and baked ambient occlusion in COLOR_0's alpha; the game adds its world-space brush texture,
  - two materials per model: "paint" (opaque, vertex painted) and "glow" (windows and lamps,
    which the game lights from the harbour state),
  - flat shading, chunky timber, nothing quite plumb: small random lean and sag on posts,
    roofs and planks is what keeps the shapes from reading as CG,
  - moss and tar bands where timber meets the water.

Builders import this file from ../../blender (see packages/assets/src/<id>/<id>.py).
Units are game units (1 unit is about 3.5 m), Y up in the game, which is Blender's Z up.
"""

import math
import random

import bpy  # noqa: I001  (bpy first: the pip build of Blender only provides bmesh after it)
import bmesh
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

# --- Palette (sRGB hex). The game's waterfront constants plus the approved plates. ---------------
PAL = {
    "timber": 0x5E3B2A,  # weathered plank, warm brown
    "timber_dark": 0x3E2A22,
    "timber_grey": 0x6E6458,  # salt-bleached boards
    "trim": 0xB98652,  # lighter edge boards, the painted edge highlight
    "copper": 0x3E7A72,  # verdigris roofs
    "copper_dark": 0x2C5752,
    "copper_light": 0x6FA393,
    "tar": 0x2C2530,
    "rust": 0x9C4529,
    "rust_dark": 0x6E2F20,
    "brass": 0xC08A3A,
    "bell": 0x8F6A2C,
    "stone": 0x56585A,
    "stone_dark": 0x3A3C40,
    "brick": 0x7A3A2A,
    "moss": 0x4F5A22,
    "moss_light": 0x6C7A2C,
    "wet": 0x1B1F22,
    "plaster": 0xB8A889,
    "red_cloth": 0x8E2A22,
    "cream_cloth": 0xC9B48E,
    "rope": 0xA88D5C,
    "iron": 0x2A2B2E,
    "glow": 0xF3A73C,
    "red_wheel": 0x8A2E22,
}

WATER = 0.0  # world water level (y) the models are built around


def rgb(hexv):
    return ((hexv >> 16) & 255) / 255.0, ((hexv >> 8) & 255) / 255.0, (hexv & 255) / 255.0


def jitter(c, amount, rng):
    """Painterly per-face variation: a small value and warmth shift, not noise."""
    r, g, b = c
    v = 1.0 + rng.uniform(-amount, amount)
    warm = rng.uniform(-amount, amount) * 0.35
    return (min(1, max(0, r * v + warm)), min(1, max(0, g * v)), min(1, max(0, b * v - warm)))


class Piece:
    """One model or kit piece: a bmesh per material plus per-face paint."""

    def __init__(self, name, seed=1):
        self.name = name
        self.rng = random.Random(seed)
        self.bm = {"paint": bmesh.new(), "glow": bmesh.new()}
        self.face_paint = {"paint": {}, "glow": {}}
        self.anchors = {}

    # ---- primitives -----------------------------------------------------------------------
    def _add(self, geom_bm, mat, matrix, color, jit):
        """Merge a primitive bmesh into the piece, transformed, with one paint per face."""
        target = self.bm[mat]
        geom_bm.transform(matrix)
        vmap = {}
        for v in geom_bm.verts:
            vmap[v] = target.verts.new(v.co)
        base = rgb(color) if isinstance(color, int) else color
        for f in geom_bm.faces:
            try:
                nf = target.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                continue
            self.face_paint[mat][nf] = jitter(base, jit, self.rng) if jit else base
        geom_bm.free()

    def box(self, color, center, size, rot=(0, 0, 0), mat="paint", jit=0.05, lean=0.0, taper=1.0):
        """Axis box of size (x, y-depth, z-height) at center, rotated by rot (radians, XYZ).
        lean adds a small random tilt (radians) so nothing is perfectly plumb."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        if taper != 1.0:
            for v in bm.verts:
                if v.co.z > 0:
                    v.co.x *= taper
                    v.co.y *= taper
        bm.transform(Matrix.Diagonal((size[0], size[1], size[2], 1)))
        r = Euler(rot)
        if lean:
            r = Euler((r.x + self.rng.uniform(-lean, lean), r.y + self.rng.uniform(-lean, lean), r.z))
        m = Matrix.Translation(Vector(center)) @ r.to_matrix().to_4x4()
        self._add(bm, mat, m, color, jit)

    def cyl(self, color, center, r1, r2, h, seg=8, rot=(0, 0, 0), mat="paint", jit=0.05, cap=True):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=h)
        m = Matrix.Translation(Vector(center)) @ Euler(rot).to_matrix().to_4x4()
        self._add(bm, mat, m, color, jit)

    def ring(self, color, center, radius, tube, seg=16, tseg=4, rot=(0, 0, 0), mat="paint", jit=0.04):
        """Torus built from quads (for wheels, hoops, rope coils)."""
        bm = bmesh.new()
        rings = []
        for i in range(seg):
            a = 2 * math.pi * i / seg
            ring = []
            for j in range(tseg):
                b = 2 * math.pi * j / tseg
                rr = radius + tube * math.cos(b)
                ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), tube * math.sin(b))))
            rings.append(ring)
        for i in range(seg):
            for j in range(tseg):
                a, b = rings[i][j], rings[i][(j + 1) % tseg]
                c, d = rings[(i + 1) % seg][(j + 1) % tseg], rings[(i + 1) % seg][j]
                bm.faces.new((a, b, c, d))
        m = Matrix.Translation(Vector(center)) @ Euler(rot).to_matrix().to_4x4()
        self._add(bm, mat, m, color, jit)

    def prism(self, color, center, w, h, d, rot=(0, 0, 0), mat="paint", jit=0.04):
        """Triangular gable end: base w along x, apex h up, depth d along y."""
        bm = bmesh.new()
        hw, hd = w / 2, d / 2
        v = [bm.verts.new(p) for p in [(-hw, -hd, 0), (hw, -hd, 0), (0, -hd, h), (-hw, hd, 0), (hw, hd, 0), (0, hd, h)]]
        for f in [(0, 1, 2), (3, 5, 4), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)]:
            bm.faces.new([v[i] for i in f])
        m = Matrix.Translation(Vector(center)) @ Euler(rot).to_matrix().to_4x4()
        self._add(bm, mat, m, color, jit)

    def dome(self, color, center, r, h, seg=8, rings=3, mat="paint", jit=0.04):
        """Onion-ish faceted dome (copper caps over lantern rooms and turrets)."""
        bm = bmesh.new()
        prof = []
        for k in range(rings + 1):
            t = k / rings
            # bulge then pinch: a lantern cap, not a hemisphere
            rr = r * (1.0 + 0.18 * math.sin(t * math.pi * 0.9)) * (1 - t) ** 0.85
            prof.append((max(rr, 0.0), h * t))
        verts = []
        for (rr, z) in prof[:-1]:
            verts.append([bm.verts.new((rr * math.cos(2 * math.pi * i / seg), rr * math.sin(2 * math.pi * i / seg), z)) for i in range(seg)])
        top = bm.verts.new((0, 0, h))
        for k in range(len(verts) - 1):
            for i in range(seg):
                bm.faces.new((verts[k][i], verts[k][(i + 1) % seg], verts[k + 1][(i + 1) % seg], verts[k + 1][i]))
        for i in range(seg):
            bm.faces.new((verts[-1][i], verts[-1][(i + 1) % seg], top))
        bm.faces.new(list(reversed(verts[0])))
        self._add(bm, mat, Matrix.Translation(Vector(center)), color, jit)

    def half_disc(self, color, center, r, thick, seg=10, rot=(0, 0, 0), mat="paint", jit=0.04):
        """Upper half of a disc in the x-z plane, thick along y (arched gable ends)."""
        bm = bmesh.new()
        hd = thick / 2
        front, back = [], []
        for i in range(seg + 1):
            a = math.pi * i / seg
            front.append(bm.verts.new((r * math.cos(a), -hd, r * math.sin(a))))
            back.append(bm.verts.new((r * math.cos(a), hd, r * math.sin(a))))
        bm.faces.new(list(reversed(front)))
        bm.faces.new(back)
        for i in range(seg):
            bm.faces.new((front[i], front[i + 1], back[i + 1], back[i]))
        bm.faces.new((back[0], back[-1], front[-1], front[0]))
        m = Matrix.Translation(Vector(center)) @ Euler(rot).to_matrix().to_4x4()
        self._add(bm, mat, m, color, jit)

    def arch_roof(self, color, center, r, depth, seg=7, thick=0.07, overhang=0.12, sag=0.02):
        """Barrel-vault roof along y over a span of 2r in x, springing at center z: one slab per
        facet, each a little out of line, with a lighter rib at both ends."""
        x, y, z = center
        for i in range(seg):
            a0, a1 = math.pi * i / seg, math.pi * (i + 1) / seg
            am = (a0 + a1) / 2
            w = 2 * (r + thick / 2) * math.sin((a1 - a0) / 2) * 1.04
            cx, cz = x + (r + thick / 2) * math.cos(am), z + (r + thick / 2) * math.sin(am)
            self.box(PAL[color], (cx, y, cz), (w, depth + overhang * 2, thick), rot=(self.rng.uniform(-sag, sag), -(am - math.pi / 2), 0), jit=0.08)
            for sy in (-1, 1):
                self.box(PAL["trim"], (cx, y + sy * (depth / 2 + overhang), cz + 0.01), (w, 0.05, 0.07), rot=(0, -(am - math.pi / 2), 0), jit=0.05)

    def anchor(self, name, co):
        self.anchors[name] = Vector(co)

    # ---- composite pieces -----------------------------------------------------------------
    def piling(self, x, y, top, thick=0.11, lean=0.035, foot=-0.5):
        """A timber pile driven into the sea bed: wet and tarred below water, a moss band at the
        tide line, weathered timber above. y is the depth axis (game z)."""
        rng = self.rng
        lx, ly = rng.uniform(-lean, lean), rng.uniform(-lean, lean)

        def seg(z0, z1, color, t):
            zc = (z0 + z1) / 2
            self.box(color, (x + lx * zc, y + ly * zc, zc), (t, t, z1 - z0), rot=(ly, -lx, rng.uniform(0, 0.5)), jit=0.06)

        seg(foot, WATER - 0.04, PAL["wet"], thick * 1.02)
        seg(WATER - 0.04, WATER + 0.16, PAL["moss"], thick * 1.06)
        seg(WATER + 0.16, top, PAL["timber_dark"] if rng.random() < 0.4 else PAL["timber"], thick)

    def deck(self, x0, x1, y0, y1, z, plank=0.16, thick=0.06, color="timber_grey", along="x"):
        """Plank deck from (x0,y0) to (x1,y1) at height z, planks across the walking direction,
        each one a little out of line and a little different in colour."""
        rng = self.rng
        if along == "x":
            n = max(1, int(round((x1 - x0) / plank)))
            w = (x1 - x0) / n
            for i in range(n):
                cx = x0 + w * (i + 0.5)
                self.box(PAL[color], (cx, (y0 + y1) / 2 + rng.uniform(-0.02, 0.02), z + rng.uniform(-0.008, 0.008)),
                         (w * 0.92, (y1 - y0) * rng.uniform(0.97, 1.02), thick), rot=(rng.uniform(-0.02, 0.02), 0, rng.uniform(-0.02, 0.02)), jit=0.09)
        else:
            n = max(1, int(round((y1 - y0) / plank)))
            w = (y1 - y0) / n
            for i in range(n):
                cy = y0 + w * (i + 0.5)
                self.box(PAL[color], ((x0 + x1) / 2 + rng.uniform(-0.02, 0.02), cy, z + rng.uniform(-0.008, 0.008)),
                         ((x1 - x0) * rng.uniform(0.97, 1.02), w * 0.92, thick), rot=(0, rng.uniform(-0.02, 0.02), rng.uniform(-0.02, 0.02)), jit=0.09)
        # stringers under the planks
        for yy in (y0 + 0.06, y1 - 0.06) if along == "x" else ():
            self.box(PAL["timber_dark"], ((x0 + x1) / 2, yy, z - thick), (x1 - x0, 0.07, 0.07), jit=0.03)
        for xx in (x0 + 0.06, x1 - 0.06) if along == "y" else ():
            self.box(PAL["timber_dark"], (xx, (y0 + y1) / 2, z - thick), (0.07, y1 - y0, 0.07), jit=0.03)

    def rail(self, a, b, z, h=0.28, posts=None, color="timber"):
        """Hand rail from a to b (x, y) at deck height z."""
        a, b = Vector((a[0], a[1], 0)), Vector((b[0], b[1], 0))
        d = b - a
        L = d.length
        ang = math.atan2(d.y, d.x)
        n = posts or max(2, int(L / 0.45) + 1)
        for i in range(n):
            p = a + d * (i / (n - 1))
            self.box(PAL[color], (p.x, p.y, z + h / 2), (0.045, 0.045, h), lean=0.04, jit=0.06)
        mid = (a + b) / 2
        self.box(PAL["trim"], (mid.x, mid.y, z + h), (L, 0.05, 0.04), rot=(0, 0, ang), jit=0.05)
        self.box(PAL[color], (mid.x, mid.y, z + h * 0.5), (L, 0.03, 0.03), rot=(0, 0, ang), jit=0.05)

    def lantern(self, co, size=0.09, hang=False):
        x, y, z = co
        self.box(PAL["iron"], (x, y, z + size * 0.75), (size * 0.9, size * 0.9, size * 0.18), jit=0.02)
        self.box(PAL["glow"], (x, y, z), (size * 0.7, size * 0.7, size * 1.05), mat="glow", jit=0)
        self.box(PAL["iron"], (x, y, z - size * 0.6), (size * 0.8, size * 0.8, size * 0.12), jit=0.02)
        if hang:
            self.box(PAL["iron"], (x, y, z + size * 1.4), (0.015, 0.015, size * 1.2), jit=0)

    def lamppost(self, x, y, z, h=0.7):
        self.box(PAL["iron"], (x, y, z + h / 2), (0.04, 0.04, h), lean=0.03)
        self.box(PAL["iron"], (x + 0.08, y, z + h - 0.02), (0.18, 0.03, 0.03))
        self.lantern((x + 0.16, y, z + h - 0.12), 0.085, hang=True)

    def window(self, x, y, z, w, h, facing, frame=PAL["timber_dark"], lit=True):
        """A window on a wall that faces +y (facing=0), +x (pi/2), -y (pi) or -x (-pi/2):
        a dark frame board, the pane proud of it, a light sill."""
        c, s = math.cos(facing), math.sin(facing)
        n = Vector((-s, c, 0))
        self.box(frame, (x + n.x * 0.01, y + n.y * 0.01, z), (w + 0.06, 0.02, h + 0.06), rot=(0, 0, facing), jit=0.03)
        self.box(PAL["glow"] if lit else 0x253A42, (x + n.x * 0.022, y + n.y * 0.022, z), (w, 0.02, h), rot=(0, 0, facing), mat="glow" if lit else "paint", jit=0)
        self.box(PAL["trim"], (x + n.x * 0.03, y + n.y * 0.03, z - h / 2 - 0.04), (w * 1.3, 0.05, 0.035), rot=(0, 0, facing), jit=0.05)

    def bell(self, co, r=0.24, h=0.34):
        """A cast bell, flared lip and crown, hung from co (its top)."""
        x, y, z = co
        prof = [(0.36, 0), (0.42, 0.06), (0.9, 0.12), (1.0, 0.22), (0.92, 0.3), (0.62, 0.55), (0.55, 0.8), (0.4, 0.95), (0.0, 1.0)]
        bm = bmesh.new()
        seg = 10
        rings = []
        for (rr, t) in prof:
            rings.append([bm.verts.new((r * rr * math.cos(2 * math.pi * i / seg), r * rr * math.sin(2 * math.pi * i / seg), z - h + t * h)) for i in range(seg)])
        for k in range(len(rings) - 1):
            for i in range(seg):
                bm.faces.new((rings[k][i], rings[k][(i + 1) % seg], rings[k + 1][(i + 1) % seg], rings[k + 1][i]))
        bm.faces.new(list(reversed(rings[0])))
        self._add(bm, "paint", Matrix.Translation((x, y, 0)), PAL["bell"], 0.04)
        self.box(PAL["iron"], (x, y, z - h * 0.55), (0.04, 0.04, h * 0.9), jit=0)

    def battens(self, P, w, d, h, facing, step=0.28):
        """Vertical board battens on the front and back walls: the plank rhythm of the plates."""
        n = max(2, int(w / step))
        for i in range(1, n):
            bx = -w / 2 + i * w / n
            for sy in (-1, 1):
                self.box(PAL["timber_dark"], P(bx, sy * (d / 2 + 0.008), h / 2), (0.025, 0.016, h * 0.96), rot=(0, 0, facing), jit=0.08)

    def house(self, x, y, z, w, d, h, wall="timber", roof="copper", facing=0.0, floors=1, chimney=True,
              windows=2, overhang=0.12, pitch=0.62, sag=0.025, door=True, gable_windows=True):
        """A gabled timber house. (x, y) is its centre, z its floor, w along its front, d deep,
        h to the eaves. facing turns the whole house about z (0 = front faces +y)."""
        rng = self.rng
        R = Matrix.Rotation(facing, 4, "Z")
        T = Matrix.Translation((x, y, z))

        def P(px, py, pz):
            v = T @ R @ Vector((px, py, pz))
            return (v.x, v.y, v.z)

        lean = rng.uniform(-0.02, 0.02)
        # body: vertical board walls, darker base course
        self.box(PAL[wall], P(0, 0, h / 2), (w, d, h), rot=(0, lean, facing), jit=0.05)
        self.box(PAL["timber_dark"], P(0, 0, 0.05), (w + 0.05, d + 0.05, 0.1), rot=(0, 0, facing), jit=0.04)
        self.battens(P, w, d, h, facing)
        # corner boards (painted edge highlight)
        for sx in (-1, 1):
            for sy in (-1, 1):
                self.box(PAL["trim"], P(sx * w / 2, sy * d / 2, h / 2), (0.05, 0.05, h), rot=(0, 0, facing), jit=0.05)
        # floor band for a second storey
        if floors > 1:
            self.box(PAL["trim"], P(0, d / 2 + 0.01, h * 0.52), (w + 0.04, 0.04, 0.05), rot=(0, 0, facing), jit=0.04)
        # gable: prism + two slightly sagging roof slabs
        rise = w / 2 * pitch
        self.prism(PAL[wall], P(0, 0, h), w, rise, d, rot=(0, 0, facing))
        slope = math.atan2(rise, w / 2)
        half = math.hypot(w / 2 + overhang, rise + overhang * pitch)
        for side in (-1, 1):
            cx = side * (w / 4 - overhang * 0.1)
            cz = h + rise / 2 + 0.05
            tilt = side * slope
            self.box(PAL[roof], P(cx, 0, cz), (half, d + overhang * 2, 0.07), rot=(rng.uniform(-sag, sag), tilt, facing), jit=0.07)
            # lighter barge board along the slope front and back
            for sy in (-1, 1):
                self.box(PAL["trim"], P(cx, sy * (d / 2 + overhang), cz + 0.02), (half, 0.04, 0.06), rot=(0, tilt, facing), jit=0.05)
        self.box(PAL["copper_light"] if roof == "copper" else PAL["trim"], P(0, 0, h + rise + 0.06), (0.08, d + overhang * 2.1, 0.06), rot=(rng.uniform(-sag, sag), 0, facing), jit=0.05)
        # windows on the front, and on the back
        for fl in range(floors):
            zc = h * (fl + 0.55) / floors
            for i in range(windows):
                wx = (i - (windows - 1) / 2) * (w / max(windows, 1)) * 0.95
                if door and fl == 0 and windows % 2 == 1 and i == windows // 2:
                    continue
                if door and fl == 0 and windows == 2:
                    wx *= 1.15
                lit = rng.random() < 0.85
                fx, fy, fz = P(wx, d / 2, zc)
                self.window(fx, fy, fz, 0.16, 0.22 / max(1, floors * 0.8), facing, lit=lit)
                bx, by, bz = P(wx * 0.8, -d / 2, zc)
                self.window(bx, by, bz, 0.15, 0.2 / max(1, floors * 0.8), facing + math.pi, lit=rng.random() < 0.5)
            # one side window per storey
            sx, sy, sz = P(w / 2, 0, zc)
            self.window(sx, sy, sz, 0.14, 0.18 / max(1, floors * 0.8), facing - math.pi / 2, lit=rng.random() < 0.6)
        if gable_windows:
            gx, gy, gz = P(0, d / 2, h + rise * 0.35)
            self.window(gx, gy, gz, 0.11, 0.12, facing, lit=True)
        if door:
            dx, dy, dz = P(0, d / 2 + 0.015, 0.19)
            self.box(PAL["tar"], (dx, dy, dz), (0.17, 0.03, 0.36), rot=(0, 0, facing), jit=0.04)
            lx, ly, lz = P(0.16, d / 2 + 0.06, 0.36)
            self.lantern((lx, ly, lz), 0.06)
        if chimney:
            cx, cy, cz = P(w * 0.22, -d * 0.18, h + rise * 0.7)
            self.box(PAL["brick"], (cx, cy, cz), (0.14, 0.14, rise * 0.9 + 0.2), rot=(0, 0, facing), lean=0.03, jit=0.06)
            self.box(PAL["stone_dark"], (cx, cy, cz + rise * 0.45 + 0.11), (0.18, 0.18, 0.05), rot=(0, 0, facing), jit=0.04)
            return (cx, cy, cz + rise * 0.45 + 0.14)
        return None

    # ---- finish ---------------------------------------------------------------------------
    def build(self, ao_samples=20, ao_dist=0.9, ground=True, collection=None):
        """Make one Blender object with up to two materials ("paint", "glow"), per-corner
        paint in a byte colour attribute and baked AO in its alpha."""
        mats = []
        merged = bmesh.new()
        layer_src = []
        for mi, key in enumerate(("paint", "glow")):
            src = self.bm[key]
            if len(src.faces) == 0:
                continue
            mats.append(key)
            vmap = {}
            for v in src.verts:
                vmap[v] = merged.verts.new(v.co)
            for f in src.faces:
                nf = merged.faces.new([vmap[v] for v in f.verts])
                nf.material_index = len(mats) - 1
                layer_src.append((nf, self.face_paint[key][f], key))
            src.free()
        merged.normal_update()

        # Occluders for AO: the model itself, plus the water plane so undersides darken.
        tree = BVHTree.FromBMesh(merged)
        rng = random.Random(7)
        dirs = []
        for _ in range(ao_samples):
            # cosine-ish hemisphere samples around +z, rotated per corner below
            u, v = rng.random(), rng.random()
            r = math.sqrt(u)
            t = 2 * math.pi * v
            dirs.append(Vector((r * math.cos(t), r * math.sin(t), math.sqrt(max(0.0, 1 - u)))))

        col = merged.loops.layers.color.new("Col")
        for f, paint, key in layer_src:
            n = f.normal
            # orthonormal basis for this face
            up = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((1, 0, 0))
            tx = n.cross(up).normalized()
            ty = n.cross(tx)
            for loop in f.loops:
                if key == "glow":
                    ao = 1.0
                else:
                    p = loop.vert.co * 0.7 + f.calc_center_median() * 0.3 + n * 0.004
                    hit = 0
                    for dvec in dirs:
                        d = tx * dvec.x + ty * dvec.y + n * dvec.z
                        loc, _, _, dist = tree.ray_cast(p, d, ao_dist)
                        if loc is not None:
                            hit += 1 - (dist / ao_dist) ** 2 * 0.6
                        elif ground and d.z < 0 and p.z > WATER:
                            # the water plane counts as a soft occluder
                            t = (p.z - WATER) / -d.z
                            if t < ao_dist:
                                hit += 0.35
                    ao = max(0.0, 1.0 - hit / len(dirs))
                    # deepen what is under eaves and decks, keep a floor
                    ao = 0.25 + 0.75 * ao ** 1.4
                loop[col] = (paint[0], paint[1], paint[2], ao)

        mesh = bpy.data.meshes.new(self.name)
        merged.to_mesh(mesh)
        merged.free()
        # Byte colours are stored in sRGB; the glTF exporter writes linear COLOR_0.
        attr = mesh.color_attributes.get("Col")
        if attr is None or attr.data_type != "BYTE_COLOR" or attr.domain != "CORNER":
            pass
        mesh.color_attributes.active_color_name = "Col"
        mesh.color_attributes.render_color_index = 0
        for p in mesh.polygons:
            p.use_smooth = False
        obj = bpy.data.objects.new(self.name, mesh)
        (collection or bpy.context.scene.collection).objects.link(obj)
        for key in mats:
            obj.data.materials.append(material(key))
        for name, co in self.anchors.items():
            e = bpy.data.objects.new(name, None)
            e.location = co
            e["waterline_anchor"] = 1  # extras keep the empty through prune (optimize.mjs)
            (collection or bpy.context.scene.collection).objects.link(e)
            e.parent = obj
        return obj


_MATS = {}


def material(key):
    """The two shared materials. Their names are the contract with the game; the node setup only
    makes Blender previews look roughly right (vertex colour x AO, windows emissive)."""
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    if key == "glow":
        bsdf.inputs["Base Color"].default_value = (*[c for c in _srgb_to_lin(rgb(PAL["glow"]))], 1)
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.55, 0.18, 1)
        bsdf.inputs["Emission Strength"].default_value = 2.5
    else:
        mul = nt.nodes.new("ShaderNodeMix")
        mul.data_type = "RGBA"
        mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        nt.links.new(attr.outputs["Color"], mul.inputs[6])
        nt.links.new(attr.outputs["Alpha"], mul.inputs[7])
        nt.links.new(mul.outputs[2], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.85
    _MATS[key] = m
    return m


def _srgb_to_lin(c):
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MATS.clear()


def export(out):
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
        export_normals=True,
        export_texcoords=False,
        export_cameras=False,
        export_lights=False,
        export_extras=True,
        export_draco_mesh_compression_enable=False,
    )


def preview_render(path, cam, target, lens=35, size=(900, 640), samples=24):
    """Quick Cycles CPU look at the model for the builder's own checks (not the game look:
    the game adds the brush texture, rim light, fog and water). WL_RENDER=out.png turns it on."""
    scn = bpy.context.scene
    scn.render.engine = "CYCLES"
    scn.cycles.samples = samples
    scn.cycles.device = "CPU"
    scn.render.resolution_x, scn.render.resolution_y = size
    scn.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.32, 0.36, 0.42, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.9
    scn.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.0
    sun.data.color = (1.0, 0.86, 0.7)
    sun.rotation_euler = Euler((math.radians(55), math.radians(-20), math.radians(-35)))
    scn.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, WATER))
    water = bpy.context.active_object
    wm = bpy.data.materials.new("water")
    wm.use_nodes = True
    wb = wm.node_tree.nodes["Principled BSDF"]
    wb.inputs["Base Color"].default_value = (0.02, 0.07, 0.08, 1)
    wb.inputs["Roughness"].default_value = 0.25
    water.data.materials.append(wm)
    cam_obj = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam_obj.data.lens = lens
    cam_obj.location = cam
    d = Vector(target) - Vector(cam)
    cam_obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    scn.collection.objects.link(cam_obj)
    scn.camera = cam_obj
    scn.render.filepath = path
    bpy.ops.render.render(write_still=True)
    # leave nothing behind for the export
    for o in (sun, water, cam_obj):
        bpy.data.objects.remove(o, do_unlink=True)


def stats():
    tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            tris += len(o.data.loop_triangles)
    return tris
