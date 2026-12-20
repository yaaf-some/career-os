"""WaterLine working trawler: low-poly GLB built in Blender, from the approved aft painting + proportion study.
High bow, rounded green wheelhouse, low working stern, small steam chimney, mast, derrick, winch, crates.
Run: blender -b -P trawler.py -- out.glb      Axes: +X = bow, +Z = up, hull length ~7 m, keel at z=0 origin ~ waterline at z=0.55
"""
import bpy, bmesh, math, sys
from mathutils import Vector

out = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "trawler.glb"
bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name, rgb, rough=0.8, metal=0.0, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = 3.0
    return m

M = {
    "hull": mat("hull", (0.045, 0.05, 0.055)),
    "gunwale": mat("gunwale", (0.62, 0.42, 0.12), 0.7),
    "deck": mat("deck", (0.24, 0.15, 0.09)),
    "cabin": mat("cabin", (0.20, 0.38, 0.30), 0.6),
    "roof": mat("roof", (0.27, 0.50, 0.40), 0.45, 0.2),
    "chimney": mat("chimney", (0.45, 0.14, 0.09)),
    "brass": mat("brass", (0.80, 0.55, 0.20), 0.35, 0.8),
    "timber": mat("timber", (0.34, 0.22, 0.12)),
    "rope": mat("rope", (0.72, 0.62, 0.38)),
    "glow": mat("glow", (1.0, 0.7, 0.3), 0.4, 0, (1.0, 0.62, 0.2)),
    "tyre": mat("tyre", (0.03, 0.03, 0.03)),
    "iron": mat("iron", (0.1, 0.1, 0.11), 0.6, 0.6),
}
objs = []

def keep(o, mname, smooth=True):
    o.data.materials.append(M[mname])
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
    objs.append(o)
    return o

# ---- hull: lofted stations (x, half-width, keel z, chine z, rail z) ----
L = 7.0
stations = [  # x from stern(-3.5) to bow(+3.5)
    (-3.5, 1.05, 0.55, 0.9, 1.35),
    (-2.4, 1.30, 0.30, 0.75, 1.30),
    (-1.0, 1.45, 0.20, 0.70, 1.28),
    (0.6, 1.40, 0.20, 0.72, 1.40),
    (2.0, 1.05, 0.35, 0.95, 1.75),
    (3.0, 0.55, 0.70, 1.30, 2.15),
    (3.55, 0.06, 1.10, 1.70, 2.45),
]
bm = bmesh.new()
rings = []
for (x, w, k, c, r) in stations:
    ring = [bm.verts.new(v) for v in [(x, 0, k), (x, w * 0.75, k + 0.08), (x, w, c), (x, w, r), (x, -w, r), (x, -w, c), (x, -w * 0.75, k + 0.08)]]
    rings.append(ring)
n = len(rings[0])
for i in range(len(rings) - 1):
    for j in range(n):
        a, b = rings[i][j], rings[i][(j + 1) % n]
        c, d = rings[i + 1][(j + 1) % n], rings[i + 1][j]
        if j == 3:  # rail-to-rail gap on deck level handled by deck plane below
            continue
        try:
            bm.faces.new((a, b, c, d))
        except ValueError:
            pass
# stern transom
try:
    bm.faces.new([rings[0][j] for j in (0, 1, 2, 3, 4, 5, 6)][::-1])
except ValueError:
    pass
bm.normal_update()
hull_mesh = bpy.data.meshes.new("hull")
bm.to_mesh(hull_mesh)
bm.free()
hull = bpy.data.objects.new("hull", hull_mesh)
bpy.context.collection.objects.link(hull)
keep(hull, "hull")
sol = hull.modifiers.new("solid", "SOLIDIFY")
sol.thickness = 0.06
sol.offset = 1

# deck: stepped from low aft working deck to higher foredeck
def box(name, loc, size, mname, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    bpy.ops.object.transform_apply(scale=True)
    return keep(o, mname, False)

def cyl(name, loc, r, h, mname, rot=(0, 0, 0), verts=16):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    return keep(o, mname)

box("deck_aft", (-1.4, 0, 1.22), (3.4, 2.5, 0.1), "deck")
box("deck_fore", (1.6, 0, 1.45), (2.4, 1.9, 0.1), "deck")
# gunwale rails (ochre band along each side)
for s in (1, -1):
    box("gunwale_%d" % s, (-0.9, s * 1.42, 1.38), (4.4, 0.1, 0.12), "gunwale")
    box("gunwale_f%d" % s, (2.3, s * 0.88, 1.62), (2.2, 0.09, 0.12), "gunwale", (0, 0, s * -0.28))
box("transom_rail", (-3.45, 0, 1.38), (0.1, 2.0, 0.12), "gunwale")

# ---- wheelhouse (rounded, green, glowing windows) ----
cab = box("cabin", (0.55, 0, 2.15), (1.9, 1.6, 1.4), "cabin")
bev = cab.modifiers.new("bevel", "BEVEL")
bev.width = 0.18
bev.segments = 3
roof = box("roof", (0.55, 0, 2.95), (2.2, 1.9, 0.14), "roof")
rb = roof.modifiers.new("bevel", "BEVEL")
rb.width = 0.06
rb.segments = 2
for s in (1, -1):
    box("win_side_%d" % s, (0.5, s * 0.81, 2.3), (0.9, 0.04, 0.5), "glow")
box("win_front", (1.52, 0, 2.3), (0.04, 1.0, 0.5), "glow")
cyl("porthole", (-0.42, 0, 2.2), 0.2, 0.05, "glow", (0, math.radians(90), 0))

# ---- chimney with brass rim ----
cyl("chimney", (-0.35, 0, 3.55), 0.22, 1.1, "chimney")
cyl("chimney_rim", (-0.35, 0, 4.12), 0.27, 0.1, "brass")
cyl("vent_a", (0.1, 0.6, 3.1), 0.09, 0.4, "brass")
cyl("vent_b", (0.1, -0.6, 3.1), 0.09, 0.4, "brass")

# ---- mast + stay ----
cyl("mast", (1.55, 0, 3.15), 0.07, 3.4, "timber", verts=8)
box("crosstree", (1.55, 0, 4.2), (0.1, 0.9, 0.07), "timber")
cyl("lamp_mast", (1.55, 0, 4.9), 0.09, 0.16, "glow", verts=10)

# ---- derrick boom (aft working crane, as in the painting) ----
cyl("derrick_post", (-2.0, 0.9, 2.35), 0.09, 2.2, "timber", verts=8)
bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.055, depth=2.7, location=(-1.2, 0.9, 3.0), rotation=(0, math.radians(58), 0))
boom = bpy.context.active_object
boom.name = "boom"
keep(boom, "timber")
cyl("sheave", (-2.0, 0.9, 3.4), 0.16, 0.08, "brass", (math.radians(90), 0, 0))

# ---- winch drum, crates, rope coil, tyre fenders ----
cyl("winch", (-0.9, -0.35, 1.5), 0.32, 0.7, "iron", (math.radians(90), 0, 0))
cyl("winch_rope", (-0.9, -0.35, 1.5), 0.30, 0.5, "rope", (math.radians(90), 0, 0))
for i, (cx, cy_) in enumerate([(-2.2, -0.7), (-2.2, 0.1), (-1.6, -0.9)]):
    box("crate_%d" % i, (cx, cy_, 1.45), (0.55, 0.55, 0.4), "timber")
for i, x in enumerate((-1.6, -0.2, 1.0)):
    for s in (1, -1):
        bpy.ops.mesh.primitive_torus_add(location=(x, s * 1.47, 1.0), rotation=(math.radians(90), 0, 0), major_radius=0.17, minor_radius=0.06)
        keep(bpy.context.active_object, "tyre")
bpy.ops.mesh.primitive_torus_add(location=(2.2, 0, 1.55), major_radius=0.3, minor_radius=0.05)
keep(bpy.context.active_object, "rope")
bpy.ops.mesh.primitive_torus_add(location=(2.2, 0, 1.62), major_radius=0.24, minor_radius=0.05)
keep(bpy.context.active_object, "rope")

# ---- export ----
bpy.ops.object.select_all(action="DESELECT")
for o in objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = objs[0]
for o in objs:
    if o.modifiers:
        for m in list(o.modifiers):
            bpy.context.view_layer.objects.active = o
            try:
                bpy.ops.object.modifier_apply(modifier=m.name)
            except RuntimeError:
                pass
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=False, export_apply=True, export_yup=True, export_materials="EXPORT", export_cameras=False, export_lights=False)
print("EXPORTED", out)
