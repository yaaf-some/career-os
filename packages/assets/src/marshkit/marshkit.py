"""Bell Marsh cliff kit (concept board C): two hanging moss drapes and one overhanging rock ledge.

Low poly, vertex colour only. The game instances them on the western cliffs.
Blender axes: +Z up, -Y toward the viewer (glTF +Z after export). Game units.

drape_*  origin at the top centre; hangs 1 down, 1 wide. Colours are the paint.
ledge    origin where it meets the wall; 2 wide, juts 1 out, about 0.8 deep.
         Colours are data for the cliff shader: red = baked occlusion, green = moss cover.
"""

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


def strand(rng, tris, x, width, length, y, sway):
    """A ragged ribbon that narrows to a point, with a kink at each of its joints."""
    rows = []
    for i, t in enumerate((0.0, 0.34, 0.66)):
        w = width * (1.0 - 0.5 * t) * rng.uniform(0.8, 1.2)
        cx = x + sway * t + (rng.uniform(-0.03, 0.03) if i else 0.0)
        z = -length * t
        yy = y - 0.05 * t + rng.uniform(-0.025, 0.025)
        rows.append(((cx - w / 2, yy, z + rng.uniform(-0.03, 0.03)), (cx + w / 2, yy, z)))
    shade = [DARK, lerp(DARK, MID, rng.uniform(0.7, 1.0)), lerp(MID, LIGHT, rng.uniform(0.2, 0.9))]
    for i in range(2):
        (a, b), (c, d) = rows[i], rows[i + 1]
        tris.append([(a, shade[i]), (c, shade[i + 1]), (d, shade[i + 1])])
        tris.append([(a, shade[i]), (d, shade[i + 1]), (b, shade[i])])
    a, b = rows[2]
    tip = (x + sway + rng.uniform(-0.03, 0.03), y - 0.06, -length)
    tris.append([(a, shade[2]), (tip, LIGHT), (b, shade[2])])


def drape(name, seed, count, sway):
    rng = random.Random(seed)
    tris = []
    for i in range(count):
        x = -0.46 + 0.92 * (i + rng.uniform(0.1, 0.9)) / count
        # longest near the middle, so the curtain's hem is a ragged V and never a straight edge
        reach = 1.0 - abs(x) * 0.8
        length = max(0.22, reach * rng.uniform(0.45, 1.05))
        strand(rng, tris, x, rng.uniform(0.055, 0.12), min(1.0, length), rng.uniform(-0.05, 0.03), sway * rng.random())
    # the mat on the lip the strands grow from
    edge = [-0.5, -0.26, -0.02, 0.23, 0.5]
    for i in range(len(edge) - 1):
        a = (edge[i], -0.04, rng.uniform(0.0, 0.06))
        b = (edge[i + 1], -0.04, rng.uniform(0.0, 0.06))
        c = ((edge[i] + edge[i + 1]) / 2, -0.08, -rng.uniform(0.1, 0.2))
        tris.append([(a, MID), (c, DARK), (b, MID)])
        tris.append([(a, MID), (b, MID), ((c[0], 0.06, 0.03), LIGHT)])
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


def main():
    out = sys.argv[sys.argv.index("--") + 1]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    drape("drape_a", 11, 12, 0.05)
    drape("drape_b", 23, 9, -0.09)
    ledge()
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
