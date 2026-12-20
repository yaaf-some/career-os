extends SceneTree
## Writes a Godot build profile (.gdbuild) that unregisters scene classes the WaterLine
## bay never uses, so link-time optimisation can drop their code from the web engine.
## The editor's "Detect from project" is GUI-only; this is the headless equivalent, with a
## deliberately conservative hand-kept list (scene nodes only, nothing core or internal).
## The scene uses Node3D, MeshInstance3D, MultiMeshInstance3D, CPUParticles3D, lights,
## Camera3D, WorldEnvironment, CanvasLayer and Label, so none of those are listed.
## Usage: godot --headless --script <this file> -- <out.gdbuild>

const DISABLE := [
	# 2D scene nodes.
	"Sprite2D", "AnimatedSprite2D", "TileMap", "TileMapLayer", "Line2D", "Polygon2D",
	"Path2D", "PathFollow2D", "PointLight2D", "DirectionalLight2D", "LightOccluder2D",
	"CanvasModulate", "Parallax2D", "ParallaxBackground", "ParallaxLayer", "GPUParticles2D",
	"CPUParticles2D", "MeshInstance2D", "MultiMeshInstance2D", "Skeleton2D", "Bone2D",
	"BackBufferCopy", "RemoteTransform2D", "VisibleOnScreenNotifier2D",
	"VisibleOnScreenEnabler2D", "Marker2D", "Camera2D", "AudioStreamPlayer2D",
	"AudioListener2D",
	# 3D nodes the bay does not use.
	"GPUParticles3D", "GPUParticlesCollisionBox3D", "GPUParticlesCollisionSphere3D",
	"GPUParticlesCollisionSDF3D", "GPUParticlesCollisionHeightField3D",
	"GPUParticlesAttractorBox3D", "GPUParticlesAttractorSphere3D",
	"GPUParticlesAttractorVectorField3D", "Decal", "FogVolume", "VoxelGI", "LightmapGI",
	"LightmapProbe", "Label3D", "Sprite3D", "AnimatedSprite3D", "RemoteTransform3D",
	"Path3D", "PathFollow3D", "OccluderInstance3D", "VisibleOnScreenNotifier3D",
	"VisibleOnScreenEnabler3D", "AudioStreamPlayer3D", "AudioListener3D",
	"BoneAttachment3D", "Marker3D", "ReflectionProbe",
	# GUI controls beyond a Label overlay.
	"GraphEdit", "GraphNode", "GraphFrame", "Tree", "ItemList", "CodeEdit", "SpinBox",
	"ColorPicker", "ColorPickerButton", "TabContainer", "MenuBar", "OptionButton",
	"VideoStreamPlayer", "HSplitContainer", "VSplitContainer", "HFlowContainer",
	"VFlowContainer", "LinkButton", "TextureProgressBar", "NinePatchRect", "ReferenceRect",
	"AspectRatioContainer", "CheckButton", "CheckBox", "TextureButton",
]


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		push_error("usage: -- <out.gdbuild>")
		quit(1)
		return
	var profile := EditorBuildProfile.new()
	var count := 0
	var missing: PackedStringArray = []
	for c in DISABLE:
		if ClassDB.class_exists(c):
			profile.set_disable_class(c, true)
			count += 1
		else:
			missing.append(c)
	var err := profile.save_to_file(args[0])
	print("WL_PROFILE disabled=%d of %d err=%d missing=%s" % [count, DISABLE.size(), err, ",".join(missing)])
	quit(0 if err == OK else 1)
