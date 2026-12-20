"""Headless Blender stage of the WaterLine asset pipeline (packages/assets).

Turns one asset source into a raw, uncompressed GLB master. Everything after this
(quantizing, meshopt compression, texture formats) happens in Node with glTF Transform,
so this file stays small and works on any Blender 4.2 LTS or newer.

    blender -b --factory-startup -P export_gltf.py -- --source SRC --out RAW.glb [--blend OUT.blend]

SRC is either
  - a .blend file (opened as is), or
  - a builder .py script that makes the scene from code (run as if it were passed
    with `blender -b -P SRC -- RAW.glb`; builders may export themselves).

--blend also saves the built scene as a .blend master, which is what goes to R2.
"""

import os
import runpy
import sys

import bpy


def parse_args(argv):
    args = argv[argv.index("--") + 1 :] if "--" in argv else []
    opts = {"source": None, "out": None, "blend": None}
    i = 0
    while i < len(args):
        key = args[i].lstrip("-")
        if key in opts and i + 1 < len(args):
            opts[key] = os.path.abspath(args[i + 1])
            i += 2
        else:
            sys.exit(f"export_gltf.py: unknown argument {args[i]!r}")
    if not opts["source"] or not opts["out"]:
        sys.exit("export_gltf.py: --source and --out are required")
    return opts


def export_scene(out):
    # One setting set for every asset. Compression is left to the Node stage (meshopt,
    # not Draco), so the raw master stays plain and any engine can read it.
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
        export_extras=False,
        export_draco_mesh_compression_enable=False,
    )


def main():
    opts = parse_args(sys.argv)
    src, out = opts["source"], opts["out"]
    os.makedirs(os.path.dirname(out), exist_ok=True)

    if src.endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=src)
        export_scene(out)
    elif src.endswith(".py"):
        saved = sys.argv
        sys.argv = [src, "--", out]
        try:
            runpy.run_path(src, run_name="__main__")
        finally:
            sys.argv = saved
        # A builder that does not export itself still gets the shared export.
        if not os.path.exists(out):
            export_scene(out)
    else:
        sys.exit(f"export_gltf.py: unsupported source {src}")

    if opts["blend"]:
        os.makedirs(os.path.dirname(opts["blend"]), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=opts["blend"], compress=True)
    print("RAW_GLB", out)


main()
