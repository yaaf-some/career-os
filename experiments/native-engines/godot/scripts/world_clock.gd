extends Node
## Autoload "WorldClock": one clock for the swell. The CPU (buoyancy) and every shader
## (global uniform wl_time) read the same value each frame, so the hull never drifts off
## the water it floats on. Also owns the sun direction shared by the sky, the water,
## the Sun light and the saddle in the cliffs.

var now := 0.0
var paused := false
var sun_dir := Vector3(0.24, 0.1, -0.96).normalized()


func _ready() -> void:
	process_priority = -100
	set_sun(sun_dir)


func _process(delta: float) -> void:
	if not paused:
		now += minf(delta, 0.1)
	RenderingServer.global_shader_parameter_set("wl_time", now)


func set_sun(dir_to_sun: Vector3) -> void:
	sun_dir = dir_to_sun.normalized()
	RenderingServer.global_shader_parameter_set("wl_sun_dir", sun_dir)
