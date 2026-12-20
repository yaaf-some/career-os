extends Node3D
## The steam trawler: sails a slow loop in front of Bellwatch, rides the swell, trails a
## foam wake and puffs smoke from its banded chimney.
##
## Model: res://assets/models/trawler.glb is used when it exists (bow toward -Z, the
## waterline at y = 0, metres). Until the Mac's model lands there, a clearly labelled
## procedural stand-in is built from the approved concept: broad red hull with a high
## bow, cream wheelhouse with a green roof and amber windows, small steam chimney,
## winch and boom with the net and orange floats at the stern.

const GLB_PATH := "res://assets/models/trawler.glb"
const WAKE_POINTS := 90
const WAKE_SPACING := 0.35

@export var speed := 1.7
@export var weathered: ShaderMaterial
@export var glow: ShaderMaterial
@export var wake_material: ShaderMaterial
@export var puff_texture: Texture2D

var path := Curve3D.new()
var progress := 0.0
var using_stand_in := true

var _pivot: Node3D
var _heave := 0.0
var _pitch := 0.0
var _roll := 0.0
var _yaw := 0.0
var _wake_mesh := ArrayMesh.new()
var _wake_pts: Array[Vector3] = []
var _wake_dirs: Array[Vector3] = []
var _spray: CPUParticles3D


func _ready() -> void:
	_build_path()
	_pivot = Node3D.new()
	_pivot.name = "Pivot"
	add_child(_pivot)
	if ResourceLoader.exists(GLB_PATH):
		var scene := load(GLB_PATH) as PackedScene
		if scene:
			_pivot.add_child(scene.instantiate())
			using_stand_in = false
	if using_stand_in:
		_build_stand_in()
	_add_lights_and_smoke()
	var wake := MeshInstance3D.new()
	wake.name = "Wake"
	wake.mesh = _wake_mesh
	wake.top_level = true
	wake.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	wake.material_override = wake_material
	add_child(wake)
	wake.global_transform = Transform3D.IDENTITY
	# Start where the opening frame looks past the hull to Bellwatch's lamps.
	progress = 0.0
	_place(0.0, true)


func _build_path() -> void:
	# A slow loop in front of Bellwatch (which stands around z = -30).
	var pts := [
		Vector3(-3, 0, 14), Vector3(-6, 0, 2), Vector3(-4, 0, -9), Vector3(4, 0, -14),
		Vector3(14, 0, -11), Vector3(18, 0, -1), Vector3(13, 0, 9), Vector3(4, 0, 16),
	]
	var n := pts.size()
	for i in n + 1:
		var p: Vector3 = pts[i % n]
		var prev: Vector3 = pts[(i - 1 + n) % n]
		var nxt: Vector3 = pts[(i + 1) % n]
		var tan := (nxt - prev) * 0.25
		path.add_point(p, -tan, tan)
	path.bake_interval = 0.25


func _process(delta: float) -> void:
	progress = fmod(progress + speed * delta, path.get_baked_length())
	_place(delta, false)
	_update_wake()


func _place(delta: float, snap: bool) -> void:
	var t := WorldClock.now
	var p := path.sample_baked(progress, true)
	var ahead := path.sample_baked(fmod(progress + 2.0, path.get_baked_length()), true)
	var fwd := (ahead - p)
	fwd.y = 0.0
	fwd = fwd.normalized()
	var yaw := atan2(-fwd.x, -fwd.z)
	var turn := wrapf(yaw - _yaw, -PI, PI)
	var right := Vector3(fwd.z, 0, -fwd.x) * -1.0
	var h_c := Waves.height(p.x, p.z, t)
	var h_b := Waves.height(p.x + fwd.x * 3.6, p.z + fwd.z * 3.6, t)
	var h_s := Waves.height(p.x - fwd.x * 3.6, p.z - fwd.z * 3.6, t)
	var h_r := Waves.height(p.x + right.x * 1.5, p.z + right.z * 1.5, t)
	var h_l := Waves.height(p.x - right.x * 1.5, p.z - right.z * 1.5, t)
	var heave := (h_c * 2.0 + h_b + h_s + h_r + h_l) / 6.0
	var pitch := atan2(h_b - h_s, 7.2)
	var roll := atan2(h_l - h_r, 3.0)
	if delta > 0.0:
		roll += clampf(turn / delta, -0.4, 0.4) * 0.18  # lean out of the turn
	var k := 1.0 if snap else 1.0 - exp(-delta * 3.0)
	_heave = lerpf(_heave, heave, k)
	_pitch = lerpf(_pitch, pitch, k)
	_roll = lerpf(_roll, roll, k)
	_yaw = yaw
	# Engine thrum: a faint fast shiver on top of the swell.
	var thrum := sin(t * 23.0) * 0.006
	global_transform = Transform3D(Basis(Vector3.UP, yaw), Vector3(p.x, 0.0, p.z))
	_pivot.transform = Transform3D(Basis.from_euler(Vector3(_pitch, 0.0, _roll)), Vector3(0, _heave - 0.06 + thrum, 0))
	if _spray:
		_spray.emitting = speed > 0.3


func _update_wake() -> void:
	var stern := global_transform * Vector3(0, 0, 4.3)
	var dir := -global_transform.basis.z
	if _wake_pts.is_empty() or _wake_pts[0].distance_to(stern) > WAKE_SPACING:
		_wake_pts.push_front(stern)
		_wake_dirs.push_front(dir)
		if _wake_pts.size() > WAKE_POINTS:
			_wake_pts.pop_back()
			_wake_dirs.pop_back()
	else:
		_wake_pts[0] = stern
		_wake_dirs[0] = dir
	var n := _wake_pts.size()
	if n < 2:
		return
	var v := PackedVector3Array()
	var uv := PackedVector2Array()
	var nm := PackedVector3Array()
	var idx := PackedInt32Array()
	for i in n:
		var age := float(i) / float(WAKE_POINTS - 1)
		var d: Vector3 = _wake_dirs[i]
		var side := Vector3(-d.z, 0, d.x)
		var w := 0.9 + age * 7.5
		var c: Vector3 = _wake_pts[i]
		v.append(c - side * w)
		v.append(c + side * w)
		uv.append(Vector2(age, -1.0))
		uv.append(Vector2(age, 1.0))
		nm.append(Vector3.UP)
		nm.append(Vector3.UP)
		if i < n - 1:
			var b := i * 2
			idx.append_array([b, b + 2, b + 1, b + 1, b + 2, b + 3])
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = v
	arr[Mesh.ARRAY_NORMAL] = nm
	arr[Mesh.ARRAY_TEX_UV] = uv
	arr[Mesh.ARRAY_INDEX] = idx
	_wake_mesh.clear_surfaces()
	_wake_mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)


# --- Stand-in model -------------------------------------------------------------------

const L := 9.0
const BEAM := 1.62
const RED := Color(0.52, 0.11, 0.08, MeshKit.PAINT)
const ANTIFOUL := Color(0.20, 0.07, 0.06, MeshKit.PAINT)
const CREAM := Color(0.86, 0.80, 0.66, MeshKit.PAINT)
const RAIL := Color(0.22, 0.15, 0.10, MeshKit.WOOD)
const DECK := Color(0.40, 0.31, 0.22, MeshKit.WOOD)
const CABIN := Color(0.84, 0.79, 0.67, MeshKit.PAINT)
const ROOF := Color(0.27, 0.50, 0.44, MeshKit.PAINT)
const IRON := Color(0.13, 0.12, 0.12, MeshKit.PAINT)
const ROPE := Color(0.55, 0.46, 0.32, MeshKit.WOOD)
const NET := Color(0.47, 0.50, 0.33, MeshKit.WOOD)
const FLOAT := Color(0.95, 0.47, 0.12, MeshKit.SMOOTH)
const RUBBER := Color(0.07, 0.07, 0.08, MeshKit.SMOOTH)
const AMBER := Color(1.0, 0.60, 0.26)


func _s_of(z: float) -> float:
	return clampf((L * 0.5 - z) / L, 0.0, 1.0)


func _half_beam(s: float) -> float:
	var b := BEAM * (0.84 + 0.16 * sin(s * PI * 0.9))
	if s > 0.6:
		b *= sqrt(maxf(0.0, 1.0 - pow((s - 0.6) / 0.4, 2.0)))
	return maxf(b, 0.03)


func _sheer(s: float) -> float:
	return 1.02 + 0.85 * pow(smoothstep(0.45, 1.0, s), 1.6) + 0.12 * pow(1.0 - s, 3.0)


func _keel(s: float) -> float:
	return 0.92 - 0.75 * smoothstep(0.78, 1.0, s)


func _deck(s: float) -> float:
	return _sheer(s) - 0.5


func _width_at(y: float, s: float) -> float:
	var b := _half_beam(s)
	var kd := _keel(s)
	if y < 0.15:
		var t := clampf((y + kd) / (0.15 + kd), 0.0, 1.0)
		return maxf(0.05, b * pow(sin(t * PI * 0.5), 0.7))
	return b * (1.0 + 0.05 * clampf((y - 0.15) / maxf(_sheer(s) - 0.15, 0.01), 0.0, 1.0))


func _band(y: float, sh: float) -> Color:
	if y < -0.03:
		return ANTIFOUL
	if y < 0.10:
		return CREAM
	if y > sh - 0.13:
		return RAIL
	if y > sh - 0.24:
		return CREAM
	return RED


func _build_stand_in() -> void:
	var kit := MeshKit.new()
	var lit := MeshKit.new()
	var stations := 22
	var zs: Array[float] = []
	for i in stations + 1:
		zs.append(L * 0.5 - L * float(i) / stations)
	# Hull sides: each station's profile at fixed fractions of its own height range.
	var fracs := [0.0, 0.12, 0.3, 0.52, 0.72, 0.84, 0.88, 0.93, 1.0]
	var prof := []
	for z in zs:
		var s := _s_of(z)
		var kd := _keel(s)
		var sh := _sheer(s)
		var ring := []
		for f in fracs:
			var y: float
			if f <= 0.72:
				y = lerpf(-kd, 0.15, f / 0.72)
			else:
				y = lerpf(0.15, sh, (f - 0.72) / 0.28)
			ring.append(Vector3(_width_at(y, s), y, z))
		prof.append(ring)
	for i in stations:
		var a: Array = prof[i]
		var b: Array = prof[i + 1]
		var sh := _sheer(_s_of((zs[i] + zs[i + 1]) * 0.5))
		for k in fracs.size() - 1:
			var a0: Vector3 = a[k]
			var a1: Vector3 = a[k + 1]
			var b0: Vector3 = b[k]
			var b1: Vector3 = b[k + 1]
			var col := _band((a0.y + a1.y) * 0.5, sh)
			kit.quad(a0, b0, b1, a1, col)
			var m := Vector3(-1, 1, 1)
			kit.quad(b0 * m, a0 * m, a1 * m, b1 * m, col)
	# Transom.
	var t_ring: Array = prof[0]
	for k in fracs.size() - 1:
		var p0: Vector3 = t_ring[k]
		var p1: Vector3 = t_ring[k + 1]
		kit.quad(Vector3(-p0.x, p0.y, p0.z), p0, p1, Vector3(-p1.x, p1.y, p1.z), _band((p0.y + p1.y) * 0.5, _sheer(0.0)).darkened(0.1))
	# Deck, inner bulwarks and the rail cap.
	for i in stations:
		var z0: float = zs[i]
		var z1: float = zs[i + 1]
		var s0 := _s_of(z0)
		var s1 := _s_of(z1)
		var d0 := _deck(s0)
		var d1 := _deck(s1)
		var w0 := _width_at(d0, s0) - 0.1
		var w1 := _width_at(d1, s1) - 0.1
		var h0 := _sheer(s0)
		var h1 := _sheer(s1)
		var o0 := _width_at(h0, s0)
		var o1 := _width_at(h1, s1)
		kit.quad(Vector3(-w0, d0, z0), Vector3(w0, d0, z0), Vector3(w1, d1, z1), Vector3(-w1, d1, z1), DECK)
		# Inner bulwark faces look inboard.
		kit.quad(Vector3(w1, d1, z1), Vector3(w0, d0, z0), Vector3(w0, h0, z0), Vector3(w1, h1, z1), RED.darkened(0.25))
		kit.quad(Vector3(-w0, d0, z0), Vector3(-w1, d1, z1), Vector3(-w1, h1, z1), Vector3(-w0, h0, z0), RED.darkened(0.25))
		kit.quad(Vector3(w0, h0, z0), Vector3(o0, h0, z0), Vector3(o1, h1, z1), Vector3(w1, h1, z1), RAIL)
		kit.quad(Vector3(-o0, h0, z0), Vector3(-w0, h0, z0), Vector3(-w1, h1, z1), Vector3(-o1, h1, z1), RAIL)
	var d_mid := _deck(0.5)

	# Wheelhouse: cream walls, a rounded green roof, amber windows.
	var cz := 0.35
	var cw := 2.2
	var cl := 2.1
	var c_base := _deck(_s_of(cz)) - 0.02
	var c_top := 2.25
	kit.box(Transform3D(Basis(), Vector3(0, (c_base + c_top) * 0.5, cz)), Vector3(cw, c_top - c_base, cl), CABIN, true)
	var arc := 6
	for i in arc:
		var a0 := PI * float(i) / arc
		var a1 := PI * float(i + 1) / arc
		var rw := cw * 0.5 + 0.14
		var x0 := cos(a0) * rw
		var x1 := cos(a1) * rw
		var y0 := c_top + sin(a0) * 0.32
		var y1 := c_top + sin(a1) * 0.32
		var zf := cz - cl * 0.5 - 0.18
		var zb := cz + cl * 0.5 + 0.12
		kit.quad(Vector3(x1, y1, zb), Vector3(x0, y0, zb), Vector3(x0, y0, zf), Vector3(x1, y1, zf), ROOF)
		kit.tri(Vector3(0, c_top, zf), Vector3(x1, y1, zf), Vector3(x0, y0, zf), ROOF.darkened(0.2))
		kit.tri(Vector3(0, c_top, zb), Vector3(x0, y0, zb), Vector3(x1, y1, zb), ROOF.darkened(0.2))
	# Windows: three across the front, two down each side, a lit door aft.
	var wy0 := 1.45
	var wy1 := 1.95
	var zf2 := cz - cl * 0.5 - 0.012
	for i in 3:
		var x := -0.62 + i * 0.62
		_window(lit, Vector3(x + 0.24, wy0, zf2), Vector3(x - 0.24, wy0, zf2), Vector3(x - 0.24, wy1, zf2), Vector3(x + 0.24, wy1, zf2), randf())
	for side in [-1.0, 1.0]:
		var xs: float = side * (cw * 0.5 + 0.012)
		for i in 2:
			var z := cz - 0.45 + i * 0.85
			if side > 0.0:
				_window(lit, Vector3(xs, wy0, z + 0.3), Vector3(xs, wy0, z - 0.3), Vector3(xs, wy1, z - 0.3), Vector3(xs, wy1, z + 0.3), randf())
			else:
				_window(lit, Vector3(xs, wy0, z - 0.3), Vector3(xs, wy0, z + 0.3), Vector3(xs, wy1, z + 0.3), Vector3(xs, wy1, z - 0.3), randf())
	var zb2 := cz + cl * 0.5 + 0.012
	_window(lit, Vector3(-0.3, c_base + 0.1, zb2), Vector3(0.3, c_base + 0.1, zb2), Vector3(0.3, 1.95, zb2), Vector3(-0.3, 1.95, zb2), 0.3)

	# The approved small steam chimney: red, a white band, a black cap.
	var fz := 2.05
	var fb := _deck(_s_of(fz))
	kit.box(Transform3D(Basis(), Vector3(0, fb + 0.2, fz)), Vector3(0.9, 0.4, 0.9), IRON)
	kit.cylinder(Transform3D(Basis(), Vector3(0, fb + 0.4, fz)), 0.32, 0.3, 1.45, RED, 10, false)
	kit.cylinder(Transform3D(Basis(), Vector3(0, fb + 1.85, fz)), 0.305, 0.3, 0.28, CREAM, 10, false)
	kit.cylinder(Transform3D(Basis(), Vector3(0, fb + 2.13, fz)), 0.3, 0.31, 0.32, IRON, 10, true)

	# Stern gear: winch drum, boom, net bundle with orange floats.
	var wz := 3.15
	var wd := _deck(_s_of(wz))
	var drum := Transform3D(Basis(Vector3.BACK, PI * 0.5), Vector3(0.6, wd + 0.5, wz))
	kit.cylinder(drum, 0.38, 0.38, 1.2, IRON, 10)
	kit.cylinder(drum.translated_local(Vector3(0, 0.1, 0)), 0.42, 0.42, 1.0, ROPE, 10, false)
	kit.box(Transform3D(Basis(), Vector3(0, wd + 0.25, wz)), Vector3(1.7, 0.5, 0.5), IRON)
	var post0 := Vector3(-0.95, wd, 3.5)
	var post1 := Vector3(-0.95, 3.35, 3.5)
	var tip := Vector3(-1.95, 3.7, 4.55)
	kit.strut(post0, post1, 0.11, RED.darkened(0.2), 8)
	kit.strut(post1 + Vector3(0, -0.3, 0), tip, 0.07, RED.darkened(0.2), 6)
	kit.strut(tip, Vector3(-1.85, 1.85, 4.5), 0.02, ROPE, 4)
	kit.strut(post1, Vector3(0.6, wd + 0.9, wz), 0.02, ROPE, 4)
	var net_c := Vector3(-1.82, 1.25, 4.45)
	kit.lathe(Transform3D(Basis().scaled(Vector3(1.0, 1.0, 0.8)), net_c), PackedVector2Array([
		Vector2(0.02, -0.75), Vector2(0.32, -0.55), Vector2(0.5, -0.1), Vector2(0.42, 0.35), Vector2(0.18, 0.62), Vector2(0.02, 0.7)]), NET, 9)
	for i in 7:
		var a := TAU * i / 7.0 + 0.4
		var y := -0.45 + 0.17 * (i % 3)
		kit.ball(net_c + Vector3(cos(a) * 0.48, y, sin(a) * 0.4), 0.12, FLOAT, 6)
	# Crates and a coil of rope on the work deck.
	kit.box(Transform3D(Basis(Vector3.UP, 0.2), Vector3(0.9, wd + 0.25, 2.75)), Vector3(0.55, 0.5, 0.55), DECK.lightened(0.15))
	kit.box(Transform3D(Basis(Vector3.UP, -0.1), Vector3(0.95, wd + 0.7, 2.78)), Vector3(0.45, 0.4, 0.45), DECK.lightened(0.05))
	kit.cylinder(Transform3D(Basis(), Vector3(-0.7, wd, 2.7)), 0.35, 0.3, 0.18, ROPE, 9)

	# Lamp post on the wheelhouse roof with its arm and lantern.
	var lp := Vector3(0.65, c_top + 0.25, cz + 0.75)
	kit.strut(lp, lp + Vector3(0, 1.75, 0), 0.05, IRON, 6)
	kit.strut(lp + Vector3(0, 1.65, 0), lp + Vector3(0.65, 1.65, -0.1), 0.03, IRON, 4)
	var lantern := lp + Vector3(0.65, 1.42, -0.1)
	kit.box(Transform3D(Basis(), lantern + Vector3(0, 0.17, 0)), Vector3(0.22, 0.05, 0.22), IRON)
	_lantern(lit, lantern, 0.08, 0.13)

	# Rails at the bow and stern, tyre fenders along the sides.
	for side in [-1.0, 1.0]:
		var prev_top := Vector3.INF
		for i in 9:
			var s := 0.6 + 0.045 * i
			var z := L * 0.5 - s * L
			var h := _sheer(s)
			var x: float = side * (_width_at(h, s) - 0.05)
			var base := Vector3(x, h, z)
			var top := base + Vector3(0, 0.5, 0)
			kit.strut(base, top, 0.025, CREAM, 4)
			if prev_top != Vector3.INF:
				kit.strut(prev_top, top, 0.03, CREAM, 4)
			prev_top = top
		for i in 3:
			var s := 0.25 + i * 0.15
			var z := L * 0.5 - s * L
			var x: float = side * (_width_at(0.55, s) + 0.1)
			kit.cylinder(Transform3D(Basis(Vector3.BACK, PI * 0.5), Vector3(x + 0.12, 0.55, z)), 0.22, 0.22, 0.24, RUBBER, 8)
		var sx: float = side * (_width_at(_sheer(0.05), 0.05) - 0.05)
		kit.strut(Vector3(sx, _sheer(0.05) + 0.45, 4.2), Vector3(sx, _sheer(0.05) + 0.45, 2.9), 0.03, CREAM, 4)

	var mesh := ArrayMesh.new()
	kit.commit(mesh, weathered)
	lit.commit(mesh, glow)
	var mi := MeshInstance3D.new()
	mi.name = "StandInHull"
	mi.mesh = mesh
	_pivot.add_child(mi)
	set_meta("stand_in", "procedural trawler: replace with assets/models/trawler.glb")
	_lamp_at = lantern
	_cabin_light_at = Vector3(0, 1.7, cz)
	_funnel_top = Vector3(0, fb + 2.5, fz)


var _lamp_at := Vector3(0.65, 4.1, 1.0)
var _cabin_light_at := Vector3(0, 1.7, 0.35)
var _funnel_top := Vector3(0, 3.3, 2.05)


func _window(kit: MeshKit, a: Vector3, b: Vector3, c: Vector3, d: Vector3, phase: float) -> void:
	kit.tri(a, b, c, AMBER, Vector2(phase, 0), Vector2(phase, 0), Vector2(phase, 1))
	kit.tri(a, c, d, AMBER, Vector2(phase, 0), Vector2(phase, 1), Vector2(phase, 1))


func _lantern(kit: MeshKit, c: Vector3, r: float, h: float) -> void:
	kit.cylinder(Transform3D(Basis(), c - Vector3(0, h, 0)), r, r, h * 2.0, Color(1.0, 0.72, 0.38), 6)


func _add_lights_and_smoke() -> void:
	var lamp := OmniLight3D.new()
	lamp.name = "MastLamp"
	lamp.light_color = Color(1.0, 0.68, 0.36)
	lamp.light_energy = 1.6
	lamp.omni_range = 9.0
	lamp.omni_attenuation = 1.4
	lamp.position = _lamp_at
	_pivot.add_child(lamp)
	var cabin := OmniLight3D.new()
	cabin.name = "CabinGlow"
	cabin.light_color = Color(1.0, 0.6, 0.3)
	cabin.light_energy = 0.9
	cabin.omni_range = 4.5
	cabin.position = _cabin_light_at + Vector3(0, 0, -1.6)
	_pivot.add_child(cabin)

	var smoke := CPUParticles3D.new()
	smoke.name = "ChimneySmoke"
	smoke.position = _funnel_top
	smoke.amount = 48
	smoke.lifetime = 5.5
	smoke.local_coords = false
	smoke.preprocess = 4.0
	smoke.direction = Vector3(0, 1, 0)
	smoke.spread = 12.0
	smoke.initial_velocity_min = 0.7
	smoke.initial_velocity_max = 1.1
	smoke.gravity = Vector3(-0.18, 0.22, 0.12)
	smoke.damping_min = 0.15
	smoke.damping_max = 0.3
	smoke.angle_min = -180.0
	smoke.angle_max = 180.0
	smoke.angular_velocity_min = -12.0
	smoke.angular_velocity_max = 12.0
	smoke.scale_amount_min = 0.5
	smoke.scale_amount_max = 0.75
	var curve := Curve.new()
	curve.max_value = 3.0
	curve.add_point(Vector2(0, 0.35))
	curve.add_point(Vector2(0.4, 1.4))
	curve.add_point(Vector2(1, 2.8))
	smoke.scale_amount_curve = curve
	var ramp := Gradient.new()
	ramp.set_color(0, Color(0.30, 0.27, 0.30, 0.78))
	ramp.set_color(1, Color(0.62, 0.52, 0.58, 0.0))
	ramp.add_point(0.35, Color(0.48, 0.42, 0.47, 0.5))
	smoke.color_ramp = ramp
	smoke.mesh = _puff_quad(1.1)
	_pivot.add_child(smoke)

	_spray = CPUParticles3D.new()
	_spray.name = "BowSpray"
	_spray.position = Vector3(0, 0.25, -4.1)
	_spray.amount = 36
	_spray.lifetime = 0.9
	_spray.local_coords = false
	_spray.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
	_spray.emission_box_extents = Vector3(0.6, 0.05, 0.3)
	_spray.direction = Vector3(0, 0.8, -0.4)
	_spray.spread = 35.0
	_spray.initial_velocity_min = 0.8
	_spray.initial_velocity_max = 1.6
	_spray.gravity = Vector3(0, -6.0, 0)
	_spray.scale_amount_min = 0.15
	_spray.scale_amount_max = 0.3
	var sramp := Gradient.new()
	sramp.set_color(0, Color(0.9, 0.9, 0.92, 0.7))
	sramp.set_color(1, Color(0.9, 0.9, 0.92, 0.0))
	_spray.color_ramp = sramp
	_spray.mesh = _puff_quad(0.5)
	_pivot.add_child(_spray)


func _puff_quad(size: float) -> QuadMesh:
	var q := QuadMesh.new()
	q.size = Vector2(size, size)
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.vertex_color_use_as_albedo = true
	m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	m.albedo_texture = puff_texture
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	q.material = m
	return q
