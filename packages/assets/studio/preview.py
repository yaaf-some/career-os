"""Renders model pieces with plain background Blender, lit roughly like the game by day and at dusk.

Run through preview.mjs (`pnpm assets preview`), which passes a JSON job after `--`:
  { "models": [{"glb": path}, ...], "pieces": [glob, ...] | null, "whole": bool,
    "wear": png | null, "out": png, "size": px }

One row per piece and model, so an old and a new version sit one above the other. Columns are three
angles by day, then the same three at dusk. The sheet is tone mapped like the game (ACES).
"""

import fnmatch
import json
import math
import sys

import bpy
import mathutils
import numpy as np

JOB = json.loads(sys.argv[sys.argv.index("--") + 1])
AZIMUTHS = (-30, 60, 165)
ELEVATION = 16
FOV = math.radians(32)


def lin(hex_colour):
    out = []
    for shift in (16, 8, 0):
        c = ((hex_colour >> shift) & 255) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


# boatScene.ts at dayMix 1 and at the cove-dusk preset (0.34). "from" is the light's position and "key"
# the uSunDir the material tints by, both turned from three.js (Y up) into Blender's Z-up frame. "env" is
# scene.environmentIntensity. Intensities are used as they are: a three.js light of intensity I and a
# Blender sun of strength I light a matte surface the same.
LIGHT = {
    "day": {
        "sun": (0.94, 0.92, 0.88), "power": 1.15, "from": (10, -7, 6), "key": (11, 38, 18),
        "hemi": 0.85, "env": 0.46, "sky": (0.34, 0.42, 0.44),
    },
    "dusk": {
        "sun": (0.80, 0.79, 0.77), "power": 0.74, "from": (-3, -9, 16), "key": (0.4, 36.8, 13.9),
        "hemi": 0.65, "env": 0.27, "sky": (0.40, 0.23, 0.16),
    },
}
# the sky the game bakes into its image-based light (below, horizon, above)
ENV = ((0.08, 0.16, 0.22), (0.56, 0.68, 0.72), (0.32, 0.48, 0.64))
# The game's fog over a model at middle distance: its colour is the horizon times (0.54, 0.62, 0.67).
FOG_AMOUNT = 0.035
FOG_TINT = (0.54, 0.62, 0.67)
FOG = "uFogColor"
# set per light before each render: the material's warm-key, cool-shadow split follows it
KEY_DIRECTION = "uSunDir"


class Nodes:
    """A tiny helper so shader maths reads as one expression per line."""

    def __init__(self, material):
        material.use_nodes = True
        self.tree = material.node_tree
        self.tree.nodes.clear()

    def new(self, kind, **props):
        node = self.tree.nodes.new(kind)
        for key, value in props.items():
            setattr(node, key, value)
        return node

    def feed(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def math(self, op, *values):
        node = self.new("ShaderNodeMath", operation=op)
        for i, value in enumerate(values):
            self.feed(node.inputs[i], value)
        return node.outputs[0]

    def vec(self, op, a, b=None, scale=None):
        node = self.new("ShaderNodeVectorMath", operation=op)
        self.feed(node.inputs[0], a)
        if b is not None:
            self.feed(node.inputs[1], b)
        if scale is not None:
            self.feed(node.inputs["Scale"], scale)
        return node.outputs["Value" if op == "DOT_PRODUCT" else "Vector"]

    def mix(self, a, b, t):
        return self.vec("ADD", a, self.vec("SCALE", self.vec("SUBTRACT", b, a), scale=t))

    def step(self, lo, hi, x):
        node = self.new("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        for i, value in enumerate((x, lo, hi, 0.0, 1.0)):
            self.feed(node.inputs[i], value)
        return node.outputs[0]

    def xyz(self, vector):
        node = self.new("ShaderNodeSeparateXYZ")
        self.feed(node.inputs[0], vector)
        return node.outputs

    def uv(self, image, u, v):
        coords = self.new("ShaderNodeCombineXYZ")
        self.feed(coords.inputs[0], u)
        self.feed(coords.inputs[1], v)
        tex = self.new("ShaderNodeTexImage", image=image)
        self.feed(tex.inputs["Vector"], coords.outputs[0])
        return tex


def worn(n, colour, image):
    """The wear pass of shaders/stylizedMaterial.ts (without rust, chips and marsh moss strands)."""
    coord = n.new("ShaderNodeTexCoord")
    px, py_b, pz_b = n.xyz(coord.outputs["Object"])
    nx, ny_b, nz_b = n.xyz(coord.outputs["Normal"])
    z3 = n.math("MULTIPLY", py_b, -1.0)  # three.js local z
    top = n.step(0.35, 0.75, n.math("ABSOLUTE", nz_b))
    pick = n.step(-0.04, 0.04, n.math("SUBTRACT", n.math("ABSOLUTE", nx), n.math("ABSOLUTE", ny_b)))
    side = n.math("ADD", px, n.math("MULTIPLY", n.math("SUBTRACT", z3, px), pick))
    a = n.uv(image, n.math("MULTIPLY", side, 0.56), n.math("MULTIPLY", pz_b, 0.24))
    b = n.uv(image, n.math("MULTIPLY", px, 0.36), n.math("MULTIPLY", z3, 0.36))
    rgb = n.mix(a.outputs["Color"], b.outputs["Color"], top)
    alpha = n.math("ADD", a.outputs["Alpha"], n.math("MULTIPLY", top, n.math("SUBTRACT", b.outputs["Alpha"], a.outputs["Alpha"])))
    _, green, blue = n.xyz(rgb)
    lum = n.vec("DOT_PRODUCT", colour, (0.299, 0.587, 0.114))
    grime = n.step(0.26, 0.82, alpha)
    grain = n.math("SUBTRACT", green, 0.5)
    grey = n.vec("SCALE", (1.0, 1.0, 1.0), scale=lum)
    shaded = n.vec("MULTIPLY", n.mix(colour, grey, 0.32), (0.84, 0.89, 0.92))
    level = n.math("SUBTRACT", n.math("ADD", 1.0, n.math("MULTIPLY", grain, 0.58)), n.math("MULTIPLY", grime, 0.48))
    shaded = n.vec("SCALE", shaded, scale=level)
    world = n.new("ShaderNodeNewGeometry")
    height = n.math("ADD", n.xyz(world.outputs["Position"])[2],
                    n.math("ADD", n.math("MULTIPLY", n.math("SUBTRACT", blue, 0.5), 0.32), n.math("MULTIPLY", grain, 0.16)))
    wet = n.math("SUBTRACT", 1.0, n.step(0.06, 0.58, height))
    salt = n.math("SUBTRACT", 1.0, n.step(0.02, 0.16, n.math("ABSOLUTE", n.math("SUBTRACT", height, 0.48))))
    moss = n.math("MULTIPLY", n.step(0.36, 0.76, blue), n.math("SUBTRACT", 1.0, n.step(0.26, 0.96, height)))
    moss = n.math("MULTIPLY", moss, n.math("ADD", 0.55, n.math("MULTIPLY", n.math("MAXIMUM", nz_b, 0.0), 0.45)))
    mossy = n.vec("SCALE", (0.09, 0.14, 0.046), scale=n.math("ADD", lum, 0.24))
    shaded = n.mix(shaded, mossy, n.math("MULTIPLY", moss, 0.86))
    shaded = n.vec("SCALE", shaded, scale=n.math("SUBTRACT", 1.0, n.math("MULTIPLY", wet, 0.52)))
    crust = n.vec("SCALE", (0.19, 0.21, 0.18), scale=n.math("MULTIPLY", salt, green))
    return n.vec("ADD", shaded, crust)


def split_tint(n, colour):
    """stylizedMaterial.ts: faces turned to the sun direction go warm, faces turned away go cool and dim."""
    key = n.new("ShaderNodeCombineXYZ", name=KEY_DIRECTION, label=KEY_DIRECTION)
    facing = n.vec("DOT_PRODUCT", n.new("ShaderNodeNewGeometry").outputs["True Normal"], key.outputs[0])
    warm = n.math("MULTIPLY", n.step(-0.15, 0.65, facing), 0.72)
    cool = n.math("MULTIPLY", n.math("SUBTRACT", 1.0, n.step(-0.75, 0.18, facing)), 0.78)
    tint = n.vec("MULTIPLY", n.mix((1.0, 1.0, 1.0), (1.04, 1.0, 0.94), warm), n.mix((1.0, 1.0, 1.0), (0.62, 0.74, 0.88), cool))
    return n.vec("MULTIPLY", colour, tint)


def paint(mesh_object, wear, cache):
    """Swap each imported material for the game's: vertex paint (or atlas) x wear x baked occlusion."""
    mesh = mesh_object.data
    attribute = mesh.color_attributes[0].name if mesh.color_attributes else None
    for index, source in enumerate(mesh.materials):
        image = None
        if source and source.use_nodes:
            image = next((x.image for x in source.node_tree.nodes if x.type == "TEX_IMAGE" and x.image), None)
        glow = bool(source) and (source.name.split(".")[0] == "glow" or source.name.split(".")[0].endswith("_lamp"))
        key = (image.name if image else None, attribute, glow)
        if key not in cache:
            material = bpy.data.materials.new("game")
            n = Nodes(material)
            shader = n.new("ShaderNodeBsdfPrincipled")
            shader.inputs["Roughness"].default_value = 0.85
            shader.inputs["Specular IOR Level"].default_value = 0.2
            colour, ao = (1.0, 1.0, 1.0), 1.0
            if attribute:
                data = n.new("ShaderNodeAttribute", attribute_name=attribute)
                if image:  # atlas models: occlusion rides in the red channel
                    ao = n.xyz(data.outputs["Color"])[0]
                else:  # painted models: colour in rgb, occlusion in alpha
                    colour, ao = data.outputs["Color"], data.outputs["Alpha"]
            if image:
                tex = n.new("ShaderNodeTexImage", image=image)
                colour = tex.outputs["Color"]
            if glow:
                shader.inputs["Base Color"].default_value = (*lin(0xF3A73C), 1)
                shader.inputs["Emission Color"].default_value = (*lin(0xF3A73C), 1)
                shader.inputs["Emission Strength"].default_value = 1.4
            else:
                colour = split_tint(n, colour)
                if wear:
                    colour = worn(n, colour, wear)
                if attribute:
                    crevice = n.vec("MULTIPLY", colour, (0.24, 0.32, 0.4))
                    colour = n.mix(crevice, colour, n.math("MINIMUM", n.math("MAXIMUM", ao, 0.22), 1.0))
                n.feed(shader.inputs["Base Color"], colour)
            out = n.new("ShaderNodeOutputMaterial")
            fog = n.new("ShaderNodeEmission", name=FOG)
            hazed = n.new("ShaderNodeMixShader")
            hazed.inputs["Fac"].default_value = FOG_AMOUNT
            n.feed(hazed.inputs[1], shader.outputs[0])
            n.feed(hazed.inputs[2], fog.outputs[0])
            n.feed(out.inputs["Surface"], hazed.outputs[0])
            cache[key] = material
        mesh.materials[index] = cache[key]


def family(obj):
    return [obj] + [child for c in obj.children for child in family(c)]


def load(spec):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=spec["glb"])
    new = [o for o in bpy.data.objects if o not in before]
    roots = {}
    for o in new:
        if o.parent is None and any(x.type == "MESH" for x in family(o)):
            roots[o.name.split(".")[0]] = [x for x in family(o) if x.type == "MESH"]
    if JOB["whole"]:
        return {"all": [o for o in new if o.type == "MESH"]}
    return roots


def water():
    bpy.ops.mesh.primitive_plane_add(size=400)
    sea = bpy.context.object
    material = bpy.data.materials.new("sea")
    material.use_nodes = True
    shader = material.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (0.02, 0.06, 0.065, 1)
    shader.inputs["Roughness"].default_value = 0.3
    sea.data.materials.append(material)
    sea.visible_diffuse = False  # the game's sky and hemisphere light reach a model from below unblocked
    return sea


def set_light(name, sun, materials):
    light = LIGHT[name]
    sun.data.color = light["sun"]
    sun.data.energy = light["power"]
    sun.rotation_euler = (-mathutils.Vector(light["from"])).to_track_quat("-Z", "Y").to_euler()
    for material in materials:
        fog = material.node_tree.nodes.get(FOG)
        if fog:
            fog.inputs["Color"].default_value = (*[h * t for h, t in zip(light["sky"], FOG_TINT)], 1)
        key = material.node_tree.nodes.get(KEY_DIRECTION)
        if key:
            for socket, value in zip(key.inputs, mathutils.Vector(light["key"]).normalized()):
                socket.default_value = value
    tree = bpy.context.scene.world.node_tree
    tree.nodes.clear()
    n = Nodes.__new__(Nodes)
    n.tree = tree
    z = n.xyz(n.new("ShaderNodeTexCoord").outputs["Generated"])[2]
    below, horizon, above = ENV
    env = n.mix(below, n.mix(horizon, above, n.step(0.0, 0.75, z)), n.step(-0.4, 0.05, z))
    env = n.vec("SCALE", env, scale=light["env"])
    # three.js hemisphere light, as sky radiance
    hemi = n.mix(tuple(lin(0x0A1E26)), tuple(lin(0x88B8C8)), n.step(-0.01, 0.01, z))
    lighting = n.vec("ADD", env, n.vec("SCALE", hemi, scale=light["hemi"] / math.pi))
    seen = n.new("ShaderNodeLightPath").outputs["Is Camera Ray"]
    background = n.new("ShaderNodeBackground")
    n.feed(background.inputs["Color"], n.mix(lighting, light["sky"], seen))
    out = n.new("ShaderNodeOutputWorld")
    n.feed(out.inputs["Surface"], background.outputs[0])


def tonemap(c):
    """renderPipeline.ts: cool the shadows, three.js ACESFilmicToneMapping at exposure 0.94, then sRGB."""
    lum = c @ np.array([0.21, 0.72, 0.07])
    t = np.clip((lum - 0.02) / 0.44, 0, 1)
    shade = 1 - t * t * (3 - 2 * t)
    c = c * (1 - np.array([0.22, 0.09, 0.045]) * shade[..., None])
    inp = np.array([[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]])
    outp = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]])
    v = (c * (0.94 / 0.6)) @ inp.T
    v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081)
    v = np.clip(v @ outp.T, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055)


def main():
    scene = bpy.context.scene
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    wear = None
    if JOB.get("wear"):
        wear = bpy.data.images.load(JOB["wear"])
        wear.colorspace_settings.name = "Non-Color"
        wear.alpha_mode = "CHANNEL_PACKED"
    models = [load(spec) for spec in JOB["models"]]
    names = []
    for model in models:
        for name in model:
            wanted = fnmatch.fnmatch
            if name in names or (JOB["pieces"] and not any(wanted(name, p) for p in JOB["pieces"])):
                continue
            if not JOB["pieces"] and "_lod" in name:
                continue
            names.append(name)
    if not names:
        sys.exit(f"preview: no piece matches; the model has {sorted(set().union(*models))}")
    cache = {}
    for model in models:
        for objects in model.values():
            for o in objects:
                paint(o, wear, cache)
    sea = water()
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    scene.collection.objects.link(sun)
    scene.world = scene.world or bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.angle = FOV
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    size = JOB["size"]
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_depth = "16"
    bpy.context.view_layer.update()

    rows = []
    for name in names:
        corners = [o.matrix_world @ mathutils.Vector(c) for m in models for o in m.get(name, []) for c in o.bound_box]
        lo = mathutils.Vector([min(c[i] for c in corners) for i in range(3)])
        hi = mathutils.Vector([max(c[i] for c in corners) for i in range(3)])
        # a part that sits low (a footing, a ramp, a wheel) would vanish under the sea: drop the water below it
        sea.location.z = 0.0 if hi.z > 0.05 and lo.z > -0.3 else lo.z - 0.02
        lo.z = max(lo.z, sea.location.z)
        centre = (lo + hi) / 2
        distance = (hi - lo).length / 2 / math.sin(FOV / 2) * 1.02
        for model in models:
            for o in bpy.data.objects:
                if o.type == "MESH" and o != sea:
                    o.hide_render = o not in model.get(name, [])
            tiles = []
            for light in ("day", "dusk"):
                set_light(light, sun, cache.values())
                for azimuth in AZIMUTHS:
                    a, e = math.radians(azimuth), math.radians(ELEVATION)
                    back = mathutils.Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
                    camera.location = centre + back * distance
                    camera.rotation_euler = (-back).to_track_quat("-Z", "Y").to_euler()
                    scene.render.filepath = JOB["out"] + ".exr"
                    bpy.ops.render.render(write_still=True)
                    image = bpy.data.images.load(scene.render.filepath)
                    pixels = np.empty(size * size * 4, dtype=np.float32)
                    image.pixels.foreach_get(pixels)
                    bpy.data.images.remove(image)
                    tile = tonemap(pixels.reshape(size, size, 4)[::-1, :, :3])
                    tiles.append(np.pad((tile * 255 + 0.5).astype(np.uint8), ((2, 2), (2, 2 if azimuth != AZIMUTHS[-1] else 10), (0, 0))))
            rows.append(np.concatenate(tiles, axis=1))
    # pieces are set apart by a wider gap than the two versions of one piece
    gap = np.zeros((10, rows[0].shape[1], 3), dtype=np.uint8)
    spaced = []
    for i, row in enumerate(rows):
        spaced.append(row)
        if (i + 1) % len(models) == 0:
            spaced.append(gap)
    sheet = np.concatenate(spaced, axis=0)
    height, width = sheet.shape[:2]
    out = bpy.data.images.new("sheet", width, height, alpha=True)
    rgba = np.ones((height, width, 4), dtype=np.float32)
    rgba[..., :3] = sheet[::-1].astype(np.float32) / 255
    out.pixels.foreach_set(rgba.ravel())
    out.filepath_raw = JOB["out"]
    out.file_format = "PNG"
    out.save()
    print(f"PREVIEW rows: {', '.join(names)}")


main()
