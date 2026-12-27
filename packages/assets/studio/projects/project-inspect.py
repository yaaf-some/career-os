"""Trusted Blender Projects snapshot gate. Run only after project-lock.mjs verify.

Load only locked .blend files; never run code from a project. Use the pinned
Blender with factory startup/offline/disable-autoexec and private user dirs.
Not containment for hostile Blender input or concurrent same-user mutation.
"""
import bpy
import hashlib
import json
from pathlib import Path
import sys

if not __debug__:
    raise RuntimeError("project validation requires Python assertions")

mode, root_arg, expected_sha, asset_id, *rest = sys.argv[sys.argv.index("--") + 1 :]
root = Path(root_arg).resolve()
lock_bytes = (root / "project.lock.json").read_bytes()
assert hashlib.sha256(lock_bytes).hexdigest() == expected_sha
lock = json.loads(lock_bytes)
assert bpy.app.version_string == lock["blender"]["version"]
assert bpy.app.build_hash.decode() == lock["blender"]["build"]
files = {entry["file"]: entry for entry in lock["files"]}
libraries = {entry["id"]: entry for entry in lock["libraries"]}
scenes = {entry["id"]: entry for entry in lock["scenes"]}


def pinned(path):
    """Recheck exact bytes immediately before opening a known file."""
    p = root / path
    assert p.is_file() and not p.is_symlink()
    assert p.resolve().is_relative_to(root)
    assert p.stat().st_size == files[path]["bytes"]
    with p.open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == files[path]["sha256"]
    return p


def open_file(path):
    bpy.ops.wm.open_mainfile(filepath=str(pinned(path)))


def check_images():
    for image in bpy.data.images:
        if image.source in {"GENERATED", "VIEWER"}:
            continue
        if image.packed_file or image.packed_files:
            continue
        # This pilot requires packed source textures; explicitly reviewed
        # separate map dependencies can be added in a future schema version.
        raise RuntimeError(f"unpacked external image: {image.name}")


def project_context():
    project = bpy.data.project
    assert project and Path(project.root_path).resolve() == root
    assert project.ocio_config == "PATH" and project.ocio_config_path == "{project_root}/color/config.ocio"
    assert len(project.asset_libraries) == 1
    lib = project.asset_libraries[0]
    assert lib.path == "{project_root}/assets" and lib.import_method == "LINK"


def check_semantics(role, collections):
    """Manifest anchor positions are in asset-local exported Y-up coordinates."""
    semantics = json.loads(pinned(lock["semantics"]).read_text())
    assert semantics["schema"] == 1 and set(semantics["libraries"]) == set(libraries)
    data = semantics["libraries"][role]
    objects = {obj.name: obj for collection in collections for obj in collection.all_objects}
    checked = 0
    for name, expected in data["anchors"].items():
        obj = objects[name]
        assert obj.type == "EMPTY"
        assert (obj.parent.name if obj.parent else None) == expected["parent"]
        x, y, z = obj.matrix_world.translation
        found = (x, z, -y)
        assert len(expected["world"]) == 3
        assert all(abs(a - b) <= 1e-6 for a, b in zip(found, expected["world"])), f"anchor changed: {name}"
        checked += 1
    for piece in data["pieces"]:
        assert any(o.get("piece") == piece for o in objects.values())
    for clip in data["clips"]:
        assert clip["duration"] > 0 and clip["sourceFps"] > 0
        for track in clip["tracks"]:
            obj = objects[track["node"]]
            action = obj.animation_data.action
            assert action and action.name == track["action"]
            frames = list(action.frame_range)
            assert frames == track["frames"]
            assert abs((frames[1] - frames[0]) / clip["sourceFps"] - clip["duration"]) < 1e-6
    return {"anchors": checked, "pieces": len(data["pieces"]), "clips": [c["name"] for c in data["clips"]]}


def check_scene():
    definition = scenes[asset_id]
    expected = {}
    for link in definition["links"]:
        library = libraries[link["library"]]
        expected[library["file"]] = link["collection"]
        pinned(library["file"])
    for path in files:
        if path.startswith("color/") or path == ".blender_project/project.toml":
            pinned(path)
    open_file(definition["file"])
    project_context()
    found = {}
    for library in bpy.data.libraries:
        target = Path(bpy.path.abspath(library.filepath)).resolve()
        assert library.filepath.startswith("//") and target.is_relative_to(root)
        rel = str(target.relative_to(root))
        assert rel in expected and target.is_file()
        found[rel] = library
    assert set(found) == set(expected)
    semantic_receipts = {}
    for path, collection in expected.items():
        matches = [c for c in bpy.data.collections if c.name == collection and c.library == found[path]]
        assert len(matches) == 1
        assert sum(o.instance_collection == matches[0] for o in bpy.context.scene.objects if o.type == "EMPTY") == 1
        role = next(k for k, lib in libraries.items() if lib["file"] == path)
        semantic_receipts[role] = check_semantics(role, matches)
    check_images()
    scene = bpy.context.scene
    assert scene.unit_settings.scale_length == 1
    assert Path(scene.render.frame_path(frame=1)).resolve().is_relative_to(root / "renders")
    mesh_instances = sum(1 for inst in bpy.context.evaluated_depsgraph_get().object_instances if inst.object.type == "MESH")
    assert mesh_instances > 0
    print("PROJECT_RECEIPT", json.dumps({"scene": asset_id, "libraries": sorted(found), "meshInstances": mesh_instances, "lock": expected_sha, "semantics": semantic_receipts}, sort_keys=True))


def wharf_export():
    # Root selection is fixed trusted code, not a project-provided executable.
    assert asset_id == "wharf" and len(rest) == 1
    out = Path(rest[0]).resolve()
    assert out.suffix == ".glb" and not out.is_relative_to(root) and not out.exists() and out.parent.is_dir()
    library = libraries[asset_id]
    open_file(library["file"])
    project_context()
    assert not bpy.data.libraries, "owned wharf library must not acquire unknown linked files"
    check_images()
    semantic_receipt = check_semantics(asset_id, [bpy.data.collections[c] for c in library["collections"]])
    scene = bpy.context.scene
    assert scene.unit_settings.scale_length == 1
    roots = {"dock_shell", "dock_station_desk", "dock_station_haul", "dock_station_board", "dock_coat"}
    roots |= {f"dock_slip_{i}" for i in range(1, 6)}
    roots |= {f"dock_stack_{i}" for i in range(1, 5)}
    bpy.ops.object.select_all(action="DESELECT")
    for name in roots:
        obj = scene.objects[name]
        assert obj.parent is None
        obj.select_set(True)
        for child in obj.children_recursive:
            child.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(out), export_format="GLB", use_selection=True,
        export_yup=True, export_apply=True, export_extras=True,
        export_image_format="JPEG", export_meshopt_compression_enable=False, export_animations=False,
    )
    print("PROJECT_RECEIPT", json.dumps({"role": asset_id, "roots": sorted(roots), "bytes": out.stat().st_size, "sha256": hashlib.sha256(out.read_bytes()).hexdigest(), "semantics": semantic_receipt}, sort_keys=True))


if mode == "inspect" and not rest:
    check_scene()
elif mode == "wharf-donor":
    wharf_export()
else:
    raise RuntimeError("unsupported project operation")
