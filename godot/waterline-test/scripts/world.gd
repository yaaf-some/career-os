extends Node3D
## Points the Sun light along the shared sun direction, so the sky's disc, the glint on
## the water, the shadows and the saddle in the cliffs all agree. A faint cool fill from
## the open sea side stands in for the violet sky bounce on the faces turned from the sun.

@export var sun_path: NodePath
@export var fill_path: NodePath


func _ready() -> void:
	var sun := get_node_or_null(sun_path) as DirectionalLight3D
	if sun:
		# A light shines along its -Z: from the sun toward the bay.
		sun.global_transform = Transform3D(Basis.looking_at(-WorldClock.sun_dir, Vector3.UP), Vector3.ZERO)
	var fill := get_node_or_null(fill_path) as DirectionalLight3D
	if fill:
		# Shines from the open sea (south) toward the cliffs, slightly downward.
		var d := Vector3(-WorldClock.sun_dir.x * 0.6, -0.55, WorldClock.sun_dir.z).normalized()
		fill.global_transform = Transform3D(Basis.looking_at(d, Vector3.UP), Vector3.ZERO)
