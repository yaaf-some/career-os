"""Preview renders for uv_wear.py: clay, wear sampled by UV, and the game's current projection.

The wear maths is a cut-down copy of stylizedMaterial.ts (grime, grain, chips, rust). The waterline,
sun tint and rim are left out: they do not depend on UVs, so they are the same either way.
"""

import os

import bpy
from mathutils import Vector


def material(mode, image, color_attr):
    mat = bpy.data.materials.new(f"preview_{mode}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    def node(kind, **props):
        n = nt.nodes.new(kind)
        for key, value in props.items():
            setattr(n, key, value)
        return n

    def math(op, a, b=None, c=None, clamp=False):
        n = node("ShaderNodeMath", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                nt.links.new(v, n.inputs[i])
        return n.outputs[0]

    def mix(a, b, fac):
        n = node("ShaderNodeMix", data_type="RGBA")
        for socket, v in ((n.inputs[0], fac), (n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, (int, float)):
                socket.default_value = v
            elif isinstance(v, tuple):
                socket.default_value = (*v, 1)
            else:
                nt.links.new(v, socket)
        return n.outputs[2]

    def step(lo, hi, x):
        t = math("DIVIDE", math("SUBTRACT", x, lo), hi - lo, clamp=True)
        return math("MULTIPLY", math("MULTIPLY", t, t), math("SUBTRACT", 3.0, math("MULTIPLY", t, 2.0)))

    out = node("ShaderNodeOutputMaterial")
    bsdf = node("ShaderNodeBsdfDiffuse")
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    if color_attr and mode != "clay":
        base = node("ShaderNodeVertexColor", layer_name=color_attr).outputs[0]
    else:
        base = (0.28, 0.24, 0.20)
    if mode == "clay":
        bsdf.inputs[0].default_value = (0.28, 0.24, 0.20, 1)
        return mat

    def sample(vector):
        tex = node("ShaderNodeTexImage", image=image, interpolation="Linear")
        nt.links.new(vector, tex.inputs[0])
        return tex

    def channels(tex):
        sep = node("ShaderNodeSeparateColor")
        nt.links.new(tex.outputs[0], sep.inputs[0])
        return sep.outputs[0], sep.outputs[1], tex.outputs[1]

    if mode == "uv":
        r, g, a = channels(sample(node("ShaderNodeUVMap").outputs[0]))
    else:
        coords = node("ShaderNodeTexCoord")
        pos = node("ShaderNodeSeparateXYZ")
        nrm = node("ShaderNodeSeparateXYZ")
        nt.links.new(coords.outputs["Object"], pos.inputs[0])
        nt.links.new(coords.outputs["Normal"], nrm.inputs[0])
        # Blender Z is the game's Y, Blender Y the game's Z.
        which = step(-0.04, 0.04, math("SUBTRACT", math("ABSOLUTE", nrm.outputs[0]), math("ABSOLUTE", nrm.outputs[1])))
        side = math(
            "ADD",
            math("MULTIPLY", pos.outputs[0], math("SUBTRACT", 1.0, which)),
            math("MULTIPLY", pos.outputs[1], which),
        )

        def vec(x, y):
            n = node("ShaderNodeCombineXYZ")
            nt.links.new(x, n.inputs[0])
            nt.links.new(y, n.inputs[1])
            return n.outputs[0]

        sides = sample(vec(math("MULTIPLY", side, 0.56), math("MULTIPLY", pos.outputs[2], 0.24)))
        tops = sample(vec(math("MULTIPLY", pos.outputs[0], 0.36), math("MULTIPLY", pos.outputs[1], 0.36)))
        top = step(0.35, 0.75, math("ABSOLUTE", nrm.outputs[2]))
        pick = lambda i: math(
            "ADD",
            math("MULTIPLY", channels(sides)[i], math("SUBTRACT", 1.0, top)),
            math("MULTIPLY", channels(tops)[i], top),
        )
        r, g, a = pick(0), pick(1), pick(2)

    lum_node = node("ShaderNodeRGBToBW")
    if isinstance(base, tuple):
        lum_node.inputs[0].default_value = (*base, 1)
    else:
        nt.links.new(base, lum_node.inputs[0])
    lum = lum_node.outputs[0]
    grime = step(0.26, 0.82, a)
    grain = math("SUBTRACT", g, 0.5)
    shade = math("SUBTRACT", math("ADD", 1.0, math("MULTIPLY", grain, 0.58)), math("MULTIPLY", grime, 0.48))

    grey = node("ShaderNodeCombineColor")
    for i, k in enumerate((0.84, 0.89, 0.92)):
        nt.links.new(math("MULTIPLY", math("MULTIPLY", lum, 0.32), math("MULTIPLY", shade, k)), grey.inputs[i])
    tinted = node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY")
    tinted.inputs[0].default_value = 1
    if isinstance(base, tuple):
        tinted.inputs[6].default_value = (*base, 1)
    else:
        nt.links.new(base, tinted.inputs[6])
    scale = node("ShaderNodeCombineColor")
    for i, k in enumerate((0.84, 0.89, 0.92)):
        nt.links.new(math("MULTIPLY", shade, 0.68 * k), scale.inputs[i])
    nt.links.new(scale.outputs[0], tinted.inputs[7])
    added = node("ShaderNodeMix", data_type="RGBA", blend_type="ADD")
    added.inputs[0].default_value = 1
    nt.links.new(tinted.outputs[2], added.inputs[6])
    nt.links.new(grey.outputs[0], added.inputs[7])
    shaded = added.outputs[2]

    edge = math("ADD", a, math("MULTIPLY", grain, 0.3))
    chips = step(0.72, 0.8, edge)
    painted = step(0.1, 0.48, lum)
    rust = math("MULTIPLY", step(0.6, 0.9, r), math("ADD", math("MULTIPLY", grime, 0.45), 0.18))
    exposed = node("ShaderNodeCombineColor")
    for i, k in enumerate((0.28, 0.145, 0.07)):
        nt.links.new(math("MULTIPLY", math("ADD", lum, 0.09), k), exposed.inputs[i])
    shaded = mix(shaded, exposed.outputs[0], math("MAXIMUM", rust, math("MULTIPLY", chips, painted)))
    nt.links.new(shaded, bsdf.inputs[0])
    return mat


def render(meshes, wear_path, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    image = bpy.data.images.load(wear_path)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.render.resolution_x, scene.render.resolution_y = 900, 700
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.55, 0.60, 0.66, 1)
    bg.inputs[1].default_value = 0.8
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = (0.8, 0.2, 0.6)
    scene.collection.objects.link(sun)

    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    centre, size = (lo + hi) / 2, max(hi - lo)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = size * 1.4
    direction = Vector((0.55, -0.75, 0.38)).normalized()
    cam.location = centre + direction * size * 4
    cam.rotation_euler = direction.to_track_quat("Z", "Y").to_euler()
    scene.collection.objects.link(cam)
    scene.camera = cam

    for mode in ("clay", "game", "uv"):
        for o in meshes:
            attr = o.data.color_attributes.active_color
            mat = material(mode, image, attr.name if attr else None)
            if not o.material_slots:
                o.data.materials.append(mat)
            for slot in o.material_slots:
                slot.material = mat
        scene.render.filepath = os.path.join(out_dir, f"{mode}.png")
        bpy.ops.render.render(write_still=True)
