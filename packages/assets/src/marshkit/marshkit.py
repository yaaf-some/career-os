"""Bell Marsh cliff kit (concept board C): moss drapes, an overhanging ledge and three column crags.

Low poly, vertex colour only. The game instances them on the western cliffs.
Blender axes: +Z up, -Y toward the viewer (glTF +Z after export). Game units.

drape_*  origin at the top centre; hangs 1 down, 1 wide. Colours are the paint.
ledge    origin where it meets the wall; 2 wide, juts 1 out, about 0.8 deep.
         Colours are data for the cliff shader: red = baked occlusion, green = moss cover.
crag_*   origin at the middle of its foot; 2 wide, 1 tall, columns leaning on the cliff behind.
         Same colour data as the ledge.
"""

import math
import random
import sys

import bpy

DARK = (0.032, 0.058, 0.010)
MID = (0.140, 0.215, 0.024)
LIGHT = (0.360, 0.440, 0.055)


def lerp(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def emit(name, tris):
    """tris: [((x, y, z), (r, g, b)) * 3]. Unshared corners keep the facets flat."""
    verts, faces, cols = [], [], []
    for tri in tris:
        n = len(verts)
        verts += [p for p, _ in tri]
        cols += [c for _, c in tri]
        faces.append((n, n + 1, n + 2))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    attr = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    for i, c in enumerate(cols):
        attr.data[i].color = (*c, 1.0)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)


def strand(rng, tris, x, width, length, y, sway, tone):
    """A narrow hank that bows out from the rock and curls to a point."""
    stops = (0.0, 0.25, 0.5, 0.76)
    bow = rng.uniform(0.03, 0.11)
    rows = []
    for i, t in enumerate(stops):
        w = width * (1.0 - 0.65 * t * t) * rng.uniform(0.85, 1.15)
        cx = x + sway * t * t + (rng.uniform(-0.022, 0.022) if i else 0.0)
        yy = y - bow * (4.0 * t * (1.0 - t)) - 0.05 * t
        z = -length * t
        rows.append(((cx - w / 2, yy, z), (cx + w / 2, yy - 0.012, z)))
    ramp = [DARK, lerp(DARK, MID, 0.8), MID, lerp(MID, LIGHT, tone)]
    ramp = [lerp(DARK, c, 0.55 + 0.45 * tone) for c in ramp]
    for i in range(len(stops) - 1):
        (a, b), (c, d) = rows[i], rows[i + 1]
        tris.append([(a, ramp[i]), (c, ramp[i + 1]), (d, ramp[i + 1])])
        tris.append([(a, ramp[i]), (d, ramp[i + 1]), (b, ramp[i])])
    a, b = rows[-1]
    tip = (x + sway + rng.uniform(-0.02, 0.02), y - 0.05, -length)
    tris.append([(a, ramp[-1]), (tip, lerp(MID, LIGHT, tone)), (b, ramp[-1])])


def drape(name, seed, count, sway):
    rng = random.Random(seed)
    tris = []
    # three layers, dark and short against the rock, bright and ragged in front
    for layer, (depth, tone, share) in enumerate(((0.03, 0.15, 0.7), (-0.04, 0.55, 1.0), (-0.11, 1.0, 0.8))):
        n = count - layer * 2
        for i in range(n):
            x = -0.47 + 0.94 * (i + rng.uniform(0.0, 1.0)) / n
            reach = 1.0 - abs(x) * 0.9
            length = min(1.0, max(0.18, reach * share * rng.uniform(0.5, 1.15)))
            strand(rng, tris, x, rng.uniform(0.065, 0.115), length, depth + rng.uniform(-0.02, 0.02),
                   sway * rng.uniform(-0.3, 1.0), tone * rng.uniform(0.75, 1.0))
    # a lumpy cushion on the lip the hanks grow from
    edge = [-0.5, -0.33, -0.15, 0.03, 0.2, 0.36, 0.5]
    for i in range(len(edge) - 1):
        a = (edge[i], -0.06, rng.uniform(0.0, 0.07))
        b = (edge[i + 1], -0.06, rng.uniform(0.0, 0.07))
        c = ((edge[i] + edge[i + 1]) / 2, -0.13, -rng.uniform(0.08, 0.22))
        tris.append([(a, MID), (c, DARK), (b, MID)])
        tris.append([(a, MID), (b, MID), ((c[0], 0.05, 0.04), LIGHT)])
    emit(name, tris)


def ledge():
    rng = random.Random(5)
    # (x, how far it juts) along the front; the wall side is at y = 0.25, buried in the cliff
    front = [(-1.0, 0.25), (-0.68, 0.74), (-0.2, 1.0), (0.3, 0.86), (0.74, 0.96), (1.0, 0.3)]
    top = [(x, -d, rng.uniform(-0.04, 0.16)) for x, d in front]
    lip = [(x * 0.98, -d * 0.95, rng.uniform(-0.3, -0.18)) for x, d in front]
    root = [(x * 0.7, -d * 0.2, rng.uniform(-1.05, -0.5)) for x, d in front]
    back_top = [(x, 0.25, rng.uniform(0.12, 0.45)) for x, _ in front]
    back_root = [(x * 0.7, 0.25, -1.0) for x, _ in front]
    tris = []

    def quad(a, b, c, d, ca, cb, cc, cd):
        tris.append([(a, ca), (b, cb), (c, cc)])
        tris.append([(a, ca), (c, cc), (d, cd)])

    for i in range(len(front) - 1):
        turf = (1.0, rng.uniform(0.55, 1.0), 0.0)
        bare = (0.9, 0.1, 0.0)
        brow = (rng.uniform(0.7, 0.95), rng.uniform(0.0, 0.45), 0.0)
        under = (rng.uniform(0.42, 0.72), 0.0, 0.0)
        foot = (0.45, 0.0, 0.0)
        j = i + 1
        quad(back_top[i], top[i], top[j], back_top[j], bare, turf, turf, bare)
        quad(top[i], lip[i], lip[j], top[j], turf, brow, brow, turf)
        quad(lip[i], root[i], root[j], lip[j], under, foot, foot, under)
        quad(root[i], back_root[i], back_root[j], root[j], under, under, under, under)
    for i in (0, len(front) - 1):
        side = (0.6, 0.0, 0.0)
        ring = [back_top[i], top[i], lip[i], root[i], back_root[i]]
        for k in range(1, len(ring) - 1):
            tri = [(ring[0], side), (ring[k], side), (ring[k + 1], side)]
            tris.append(tri if i else tri[::-1])
    emit("ledge", tris)


def column(rng, tris, x, y, radius, height, sides, lean, slant):
    """The sea rocks' basalt column (landscape.studio.mjs): uneven sides, a slanted broken top."""
    turn = rng.uniform(0.0, 1.2)
    corners = [
        (turn + math.tau * (i + rng.uniform(-0.2, 0.2)) / sides, radius * rng.uniform(0.8, 1.18))
        for i in range(sides)
    ]
    # the break falls toward the bay (-Y), a little to either side
    fall = (rng.uniform(-0.7, 0.7), -1.0)
    norm = math.hypot(*fall)
    fx, fy = fall[0] / norm, fall[1] / norm
    tilt = math.tan(math.radians(slant))
    # the module is stretched 3 to 5 times taller than wide in the game, so widths stay generous here
    squash = 0.3

    def ring(level, scale, broken):
        out = []
        for a, r in corners:
            dx, dy = math.cos(a) * r * scale, math.sin(a) * r * scale
            z = level
            if broken:
                z -= (dx * fx + dy * fy) * tilt * squash
            out.append((x + dx + lean * level, y + dy, z))
        return out

    joint = height * rng.uniform(0.45, 0.75)
    rings = [
        ring(-0.12, 1.1, False),
        ring(joint, 0.98, False),
        ring(joint + 0.012, rng.uniform(0.86, 0.94), False),
        ring(height, 0.86, True),
    ]
    tone = rng.uniform(0.62, 1.0)
    light = (0.42, 0.78, 0.6, 1.0)
    for i in range(sides):
        j = (i + 1) % sides
        face = tone * rng.uniform(0.78, 1.12)
        for row in range(len(rings) - 1):
            lo, hi = rings[row], rings[row + 1]
            ca = (min(1.0, face * light[row]), 0.0, 0.0)
            cb = (min(1.0, face * light[row + 1]), 0.0, 0.0)
            tris.append([(lo[i], ca), (lo[j], ca), (hi[j], cb)])
            tris.append([(lo[i], ca), (hi[j], cb), (hi[i], cb)])
    top = rings[-1]
    centre = tuple(sum(v[k] for v in top) / sides for k in range(3))
    turf = rng.uniform(0.15, 0.9)
    for i in range(sides):
        j = (i + 1) % sides
        cap = (min(1.0, tone * 1.1), turf, 0.0)
        tris.append([(centre, cap), (top[i], cap), (top[j], cap)])


def crag(name, seed):
    """Tall columns at the back, stepping down to stubs at the front."""
    rng = random.Random(seed)
    tris = []
    rows = (
        # depth (+Y is into the cliff), count, lowest and highest top, radius
        (0.3, 5, 0.7, 1.0, 0.25),
        (0.0, 4, 0.42, 0.72, 0.23),
        (-0.3, 4, 0.1, 0.34, 0.2),
    )
    for depth, count, low, high, radius in rows:
        for i in range(count):
            x = -0.95 + 1.9 * (i + rng.uniform(0.25, 0.75)) / count
            column(
                rng, tris, x, depth + rng.uniform(-0.08, 0.08), radius * rng.uniform(0.8, 1.2),
                rng.uniform(low, high), rng.choice((5, 5, 6, 7)), rng.uniform(-0.07, 0.07),
                rng.uniform(24.0, 36.0),
            )
    emit(name, tris)


def main():
    out = sys.argv[sys.argv.index("--") + 1]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    drape("drape_a", 11, 11, 0.07)
    drape("drape_b", 23, 9, -0.11)
    ledge()
    crag("crag_a", 41)
    crag("crag_b", 57)
    crag("crag_c", 73)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_yup=True,
        export_materials="NONE",
        export_normals=False,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=True,
        export_cameras=False,
        export_lights=False,
    )


main()
