import bpy, math, sys
from mathutils import Vector
src, out = sys.argv[sys.argv.index("--") + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
sc.render.engine = "BLENDER_EEVEE"
sc.render.resolution_x, sc.render.resolution_y = 900, 506
sc.render.filepath = out
w = bpy.data.worlds.new("w"); w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.22, 0.32, 0.36, 1)
sc.world = w
bpy.ops.object.light_add(type="SUN", location=(4, -6, 8)); l = bpy.context.active_object; l.rotation_euler = (math.radians(50), 0, math.radians(30)); l.data.energy = 4
bpy.ops.object.camera_add(location=(-7.5, -7.5, 4.2)); c = bpy.context.active_object
c.rotation_euler = (Vector((0, 0, 1.8)) - c.location).to_track_quat("-Z", "Y").to_euler()
sc.camera = c
bpy.ops.render.render(write_still=True)
