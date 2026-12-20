extends Camera3D
## Follows the trawler from behind and beside, looking past the hull toward Bellwatch.
## One finger (or mouse drag) orbits, two fingers pinch (or the wheel) zoom. Portrait
## phones keep the width so the bay stays wide; landscape screens keep the height.

@export var target_path: NodePath
@export var focus := Vector3(4.0, 5.0, -33.0)  # Bellwatch's bell tower
@export var yaw_offset := 0.42
@export var pitch := 0.15
@export var dist := 13.0

var _target: Node3D
var _harbour := false  # fixed wide view from the bay mouth, toward the sunset
var _touches := {}
var _pinch := 0.0
var _idle := 0.0


func _ready() -> void:
	_target = get_node_or_null(target_path) as Node3D
	_harbour = OS.get_cmdline_user_args().has("--view=harbour")
	_frame(1.0)


func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventScreenTouch:
		if e.pressed:
			_touches[e.index] = e.position
		else:
			_touches.erase(e.index)
		_pinch = 0.0
	elif e is InputEventScreenDrag:
		_touches[e.index] = e.position
		_idle = 0.0
		if _touches.size() == 1:
			yaw_offset -= e.relative.x * 0.006
			pitch = clampf(pitch + e.relative.y * 0.004, 0.02, 0.95)
		elif _touches.size() >= 2:
			var k := _touches.keys()
			var d: float = (_touches[k[0]] as Vector2).distance_to(_touches[k[1]])
			if _pinch > 0.0 and d > 1.0:
				dist = clampf(dist * _pinch / d, 6.0, 70.0)
			_pinch = d
	elif e is InputEventMouseButton and e.pressed:
		if e.button_index == MOUSE_BUTTON_WHEEL_UP:
			dist = clampf(dist * 0.9, 6.0, 70.0)
		elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			dist = clampf(dist * 1.1, 6.0, 70.0)


func _process(delta: float) -> void:
	_idle += delta
	_frame(1.0 - exp(-delta * 4.0))


func _frame(k: float) -> void:
	var size := get_viewport().get_visible_rect().size
	if size.y > size.x:
		keep_aspect = KEEP_WIDTH
		fov = 66.0
	else:
		keep_aspect = KEEP_HEIGHT
		fov = 48.0
	if _harbour:
		var eye := Vector3(-6.0, 5.5, 30.0)
		var at := eye + WorldClock.sun_dir * Vector3(1.0, 0.0, 1.0) * 60.0 + Vector3(0.0, 4.5, 0.0)
		global_transform = Transform3D(Basis(), eye).looking_at(at, Vector3.UP)
		return
	var boat := _target.global_position if _target else Vector3.ZERO
	var away := boat - focus
	away.y = 0.0
	away = away.normalized() if away.length() > 0.01 else Vector3.BACK
	var dir := away.rotated(Vector3.UP, yaw_offset)
	var horiz := dist * cos(pitch)
	var want := boat + dir * horiz + Vector3(0.0, 1.4 + dist * sin(pitch), 0.0)
	want.y = maxf(want.y, Waves.height(want.x, want.z, WorldClock.now) + 0.9)
	var look := boat.lerp(focus, 0.22) + Vector3(0.0, 2.2, 0.0)
	var xf := Transform3D(Basis(), want).looking_at(look, Vector3.UP)
	global_transform = global_transform.interpolate_with(xf, k) if k < 1.0 else xf
