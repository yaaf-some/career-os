"""Unwraps any model for the shared wear texture and exports a game-ready GLB.

    blender -b --factory-startup -P uv_wear.py -- --in MODEL.(glb|obj|stl) --out OUT.glb
        [--fit LENGTH] [--angle 66] [--preview DIR] [--replace-uvs]

The unwrap is Smart UV Project. The wear texture tiles, so the islands are not packed into one
square. Each island is instead turned so that V points up, scaled to one texel density, and placed
by its position, which keeps rain streaks vertical and the pattern at the same size everywhere.
The densities match the object-space projection in the game's stylizedMaterial.ts, so a shader can
sample `wear.png` at `uv()` unchanged.

--fit rescales the model so its longest horizontal side is LENGTH game units (a trawler is 2.0).
--preview renders clay, the UV wear and the game's current projection to DIR.
The wear texture is not embedded: every model shares apps/web/public/textures/wear.png.
"""

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
WEAR = os.path.normpath(os.path.join(HERE, "../../../apps/web/public/textures/wear.png"))
# (u, v) repeats per game unit, from stylizedMaterial.ts.
SIDE_DENSITY = (0.56, 0.24)
TOP_DENSITY = (0.36, 0.36)


def parse_args():
    p = argparse.ArgumentParser(prog="uv_wear.py")
    p.add_argument("--in", dest="source", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--fit", type=float)
    p.add_argument("--angle", type=float, default=66.0)
    p.add_argument("--preview")
    p.add_argument("--replace-uvs", action="store_true")
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    return p.parse_args(argv)


def glb_has_normals(path):
    with open(path, "rb") as f:
        head = f.read(20)
        doc = json.loads(f.read(int.from_bytes(head[12:16], "little")))
    return any("NORMAL" in p["attributes"] for m in doc.get("meshes", []) for p in m["primitives"])


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path)
    else:
        sys.exit(f"uv_wear.py: unsupported input {path}")
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        sys.exit(f"uv_wear.py: no mesh in {path}")
    return meshes


def world_corners(meshes):
    return [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]


def fit(meshes, length):
    pts = world_corners(meshes)
    size = max(max(p[i] for p in pts) - min(p[i] for p in pts) for i in (0, 1))
    k = length / size
    for o in bpy.context.scene.objects:
        if o.parent is None:
            o.location *= k
            o.scale *= k
    # Bake the scale into unparented, unshared meshes so object coordinates are in game units.
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        if o.parent is None and o.data.users == 1 and not o.children:
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
    if bpy.context.selected_objects:
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.context.view_layer.update()


def islands(bm, uv):
    """Faces grouped by shared UV edges."""
    seen, out = set(), []
    for face in bm.faces:
        if face in seen:
            continue
        seen.add(face)
        stack, island = [face], []
        while stack:
            f = stack.pop()
            island.append(f)
            for loop in f.loops:
                other = loop.link_loop_radial_next
                if other == loop or other.face in seen:
                    continue
                a, b = loop[uv].uv, loop.link_loop_next[uv].uv
                oa, ob = other[uv].uv, other.link_loop_next[uv].uv
                if other.vert != loop.vert:
                    oa, ob = ob, oa
                if (a - oa).length < 1e-5 and (b - ob).length < 1e-5:
                    seen.add(other.face)
                    stack.append(other.face)
        out.append(island)
    return out


def place_island(faces, uv, matrix):
    """Turns, scales and moves one island. Returns (3D area, UV area before) per face."""
    normal_matrix = matrix.to_3x3().inverted_safe().transposed()
    areas, normal, centre, total = [], Vector(), Vector(), 0.0
    for f in faces:
        pts = [matrix @ l.vert.co for l in f.loops]
        uvs = [l[uv].uv.copy() for l in f.loops]
        a3 = a2 = 0.0
        for i in range(1, len(pts) - 1):
            a3 += (pts[i] - pts[0]).cross(pts[i + 1] - pts[0]).length / 2
            a2 += abs((uvs[i] - uvs[0]).cross(uvs[i + 1] - uvs[0])) / 2
        areas.append((a3, a2))
        normal += (normal_matrix @ f.normal).normalized() * a3
        centre += sum(pts, Vector()) / len(pts) * a3
        total += a3
    area_uv = sum(a for _, a in areas)
    if total <= 0 or area_uv <= 0:
        return areas
    normal.normalize()
    centre /= total
    top = abs(normal.z) > 0.55
    up = Vector((0, 1, 0)) if top else Vector((0, 0, 1))

    # The UV direction in which the model's "up" grows, area weighted over the island.
    grad = Vector((0.0, 0.0))
    for f, (a3, _) in zip(faces, areas):
        loops = f.loops
        p0, t0 = matrix @ loops[0].vert.co, loops[0][uv].uv
        e1, e2 = loops[1][uv].uv - t0, loops[2][uv].uv - t0
        det = e1.cross(e2)
        if abs(det) < 1e-12:
            continue
        h1 = (matrix @ loops[1].vert.co - p0).dot(up)
        h2 = (matrix @ loops[2].vert.co - p0).dot(up)
        grad += Vector(((h1 * e2.y - h2 * e1.y) / det, (e1.x * h2 - e2.x * h1) / det)) * a3
    turn = math.pi / 2 - math.atan2(grad.y, grad.x) if grad.length > 0 else 0.0
    cos, sin = math.cos(turn), math.sin(turn)

    scale = math.sqrt(total / area_uv)
    mid = sum((l[uv].uv for f in faces for l in f.loops), Vector((0.0, 0.0)))
    mid /= sum(len(f.loops) for f in faces)
    du, dv = TOP_DENSITY if top else SIDE_DENSITY
    if top:
        anchor = (centre.x, centre.y)
    else:
        right = up.cross(normal).normalized()
        anchor = (centre.dot(right), centre.z)
    for f in faces:
        for l in f.loops:
            d = (l[uv].uv - mid) * scale
            l[uv].uv = (
                (d.x * cos - d.y * sin + anchor[0]) * du,
                (d.x * sin + d.y * cos + anchor[1]) * dv,
            )
    return areas


def unwrap(obj, angle):
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bm.to_mesh(mesh)
    bm.free()
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    mesh.uv_layers.new(name="UVMap")

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=0.002)
    bpy.ops.object.mode_set(mode="OBJECT")

    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv = bm.loops.layers.uv.active
    groups = islands(bm, uv)
    stretch = []
    for group in groups:
        areas = place_island(group, uv, obj.matrix_world)
        total3 = sum(a for a, _ in areas)
        total2 = sum(a for _, a in areas)
        if total3 > 0 and total2 > 0:
            # 1.0 = this face has the island's texel density.
            stretch += [(math.sqrt((a2 / total2) / (a3 / total3)), a3) for a3, a2 in areas if a3 > 1e-9]
    bm.to_mesh(mesh)
    bm.free()
    return len(groups), stretch


def percentile(weighted, q):
    ordered = sorted(weighted)
    target, run = q * sum(w for _, w in ordered), 0.0
    for value, weight in ordered:
        run += weight
        if run >= target:
            return value
    return ordered[-1][0] if ordered else 1.0


def export(out, normals):
    with tempfile.TemporaryDirectory() as tmp:
        raw = os.path.join(tmp, "raw.glb")
        bpy.ops.export_scene.gltf(
            filepath=raw,
            export_format="GLB",
            export_apply=True,
            export_yup=True,
            export_extras=True,
            export_vertex_color="ACTIVE",
            export_all_vertex_colors=False,
            export_normals=normals,
            export_image_format="NONE",
            export_cameras=False,
            export_lights=False,
        )
        node = shutil.which("node")
        if not node:
            sys.exit("uv_wear.py: node is needed for the optimize step")
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        script = os.path.join(HERE, "../scripts/optimize-uv.mjs")
        subprocess.run([node, script, raw, os.path.abspath(out)], check=True)


def main():
    args = parse_args()
    meshes = load(os.path.abspath(args.source))
    if not args.replace_uvs and any(o.data.uv_layers for o in meshes):
        sys.exit("uv_wear.py: the model already has UVs (an atlas may use them); pass --replace-uvs")
    # A flat-shaded GLB ships without normals and the game rebuilds them. Keep it that way.
    normals = not (args.source.lower().endswith(".glb") and not glb_has_normals(args.source))
    if args.fit:
        fit(meshes, args.fit)
    total_islands, stretch, tris = 0, [], 0
    done = set()
    for obj in meshes:
        if obj.data in done:
            continue
        done.add(obj.data)
        count, s = unwrap(obj, args.angle)
        total_islands += count
        stretch += s
        tris += sum(len(p.vertices) - 2 for p in obj.data.polygons)
    export(args.out, normals)
    print(
        f"UV_WEAR triangles={tris} islands={total_islands} "
        f"stretch_p5={percentile(stretch, 0.05):.2f} stretch_p95={percentile(stretch, 0.95):.2f} "
        f"bytes={os.path.getsize(args.out)}"
    )
    if args.preview:
        sys.path.insert(0, HERE)
        import uv_wear_preview

        uv_wear_preview.render(meshes, WEAR, os.path.abspath(args.preview))


if __name__ == "__main__":
    main()
