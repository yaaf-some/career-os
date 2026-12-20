extends Node3D
## Bellwatch: a compact village standing entirely on pilings over tidal water, with the
## bell gallery raised above connected bridges and a low lit berth (art guide, C + A).
## Front of the village faces +Z, toward the bay.
##
## Model: res://assets/models/bellwatch.glb is used when it exists (front toward +Z,
## water at y = 0, metres). Until then a labelled procedural stand-in is built. Lamps and
## pile foam are added either way, from the marker lists below.

const GLB_PATH := "res://assets/models/bellwatch.glb"

@export var weathered: ShaderMaterial
@export var glow: ShaderMaterial
@export var foam_material: ShaderMaterial
@export var halo_texture: Texture2D
@export var puff_texture: Texture2D

const TIMBER := Color(0.36, 0.27, 0.20, MeshKit.WOOD)
const TIMBER_DARK := Color(0.20, 0.15, 0.11, MeshKit.WOOD)
const PILE := Color(0.24, 0.20, 0.16, MeshKit.WOOD)
const TOWER := Color(0.42, 0.21, 0.13, MeshKit.WOOD)
const WALL_GREY := Color(0.44, 0.39, 0.34, MeshKit.WOOD)
const WALL_OCHRE := Color(0.52, 0.24, 0.15, MeshKit.PAINT)
const WALL_BLUE := Color(0.27, 0.33, 0.38, MeshKit.PAINT)
const ROOF_COPPER := Color(0.29, 0.47, 0.41, MeshKit.PAINT)
const ROOF_SLATE := Color(0.20, 0.20, 0.25, MeshKit.PAINT)
const TRIM := Color(0.80, 0.74, 0.62, MeshKit.PAINT)
const BRONZE := Color(0.50, 0.40, 0.20, MeshKit.SMOOTH)
const IRON := Color(0.12, 0.11, 0.11, MeshKit.PAINT)
const ROPE := Color(0.55, 0.46, 0.32, MeshKit.WOOD)
const FLOAT := Color(0.95, 0.47, 0.12, MeshKit.SMOOTH)
const NET := Color(0.45, 0.48, 0.33, MeshKit.WOOD)
const AMBER := Color(1.0, 0.60, 0.26)
const LAMP := Color(1.0, 0.72, 0.40)

var using_stand_in := true
var lamp_points: Array[Vector3] = []
var chimney_points: Array[Vector3] = []
var pile_points: Array[Vector3] = []
var bell_lantern := Vector3(10.0, 16.4, -3.5)

var _kit := MeshKit.new()
var _lit := MeshKit.new()


func _ready() -> void:
	_plan_markers()
	if ResourceLoader.exists(GLB_PATH):
		var scene := load(GLB_PATH) as PackedScene
		if scene:
			add_child(scene.instantiate())
			using_stand_in = false
	if using_stand_in:
		_build_stand_in()
	_add_lamps()
	_add_pile_foam()
	_add_chimney_smoke()


func _plan_markers() -> void:
	lamp_points = [
		Vector3(-6.7, 1.35, 2.85), Vector3(4.7, 1.35, 2.85), Vector3(-1.0, 0.55, 5.4),
		Vector3(6.3, 1.45, -1.6), Vector3(12.4, 1.6, -0.9), Vector3(-8.3, 1.45, -1.2),
	]
	chimney_points = [Vector3(-5.6, 5.0, -0.6), Vector3(-10.0, 5.1, -4.0)]


# --- Stand-in -------------------------------------------------------------------------

func _platform(x0: float, x1: float, z0: float, z1: float, top: float, step := 2.2) -> void:
	_kit.box(Transform3D(Basis(), Vector3((x0 + x1) * 0.5, top - 0.11, (z0 + z1) * 0.5)), Vector3(x1 - x0, 0.22, z1 - z0), TIMBER)
	# Edge beams, a touch darker, so the deck reads as built from timbers.
	_kit.box(Transform3D(Basis(), Vector3((x0 + x1) * 0.5, top - 0.3, z1 - 0.1)), Vector3(x1 - x0, 0.2, 0.2), TIMBER_DARK)
	_kit.box(Transform3D(Basis(), Vector3((x0 + x1) * 0.5, top - 0.3, z0 + 0.1)), Vector3(x1 - x0, 0.2, 0.2), TIMBER_DARK)
	var nx := maxi(2, int(round((x1 - x0) / step)) + 1)
	var nz := maxi(2, int(round((z1 - z0) / step)) + 1)
	var rng := RandomNumberGenerator.new()
	rng.seed = int(x0 * 97.0 + z0 * 13.0)
	var prev_row: Array[Vector3] = []
	for i in nx:
		var row: Array[Vector3] = []
		for j in nz:
			var x := lerpf(x0 + 0.25, x1 - 0.25, float(i) / (nx - 1))
			var z := lerpf(z0 + 0.25, z1 - 0.25, float(j) / (nz - 1))
			var lean := Vector3(rng.randf_range(-0.12, 0.12), 0, rng.randf_range(-0.12, 0.12))
			var foot := Vector3(x, -2.6, z) + lean
			var head := Vector3(x, top - 0.2, z)
			_kit.strut(foot, head, rng.randf_range(0.15, 0.2), PILE, 7)
			pile_points.append(Vector3(x + lean.x * 0.55, 0.0, z + lean.z * 0.55))
			row.append(head)
			# Cross-bracing under the deck along the front and back rows.
			if (j == 0 or j == nz - 1) and not prev_row.is_empty():
				var a := prev_row[j]
				_kit.strut(a + Vector3(0, -0.15, 0), Vector3(x, 0.15, z), 0.06, TIMBER_DARK, 4)
				_kit.strut(Vector3(a.x, 0.15, a.z), head + Vector3(0, -0.15, 0), 0.06, TIMBER_DARK, 4)
		prev_row = row


func _rail(a: Vector3, b: Vector3, posts: int, h := 0.95) -> void:
	for i in posts + 1:
		var p := a.lerp(b, float(i) / posts)
		_kit.strut(p, p + Vector3(0, h, 0), 0.04, TIMBER_DARK, 4)
	_kit.strut(a + Vector3(0, h, 0), b + Vector3(0, h, 0), 0.035, TIMBER_DARK, 4)
	_kit.strut(a + Vector3(0, h * 0.5, 0), b + Vector3(0, h * 0.5, 0), 0.015, ROPE, 3)


func _bridge(a: Vector3, b: Vector3, width: float) -> void:
	var dir := (b - a)
	var flat := Vector3(dir.x, 0, dir.z).normalized()
	var side := Vector3(-flat.z, 0, flat.x) * width * 0.5
	var steps := int(dir.length() / 0.6)
	for i in steps:
		var p := a.lerp(b, (float(i) + 0.5) / steps)
		var basis := Basis.looking_at(flat, Vector3.UP)
		_kit.box(Transform3D(basis, p + Vector3(0, -0.06, 0)), Vector3(width, 0.1, 0.52), TIMBER)
	_kit.strut(a - side + Vector3(0, -0.2, 0), b - side + Vector3(0, -0.2, 0), 0.08, TIMBER_DARK, 4)
	_kit.strut(a + side + Vector3(0, -0.2, 0), b + side + Vector3(0, -0.2, 0), 0.08, TIMBER_DARK, 4)
	_rail(a - side, b - side, maxi(2, steps / 3), 0.9)
	_rail(a + side, b + side, maxi(2, steps / 3), 0.9)
	var mid := a.lerp(b, 0.5)
	_kit.strut(mid - side + Vector3(0, -2.6, 0), mid - side, 0.14, PILE, 6)
	_kit.strut(mid + side + Vector3(0, -2.6, 0), mid + side, 0.14, PILE, 6)
	pile_points.append(Vector3(mid.x, 0, mid.z) - side)
	pile_points.append(Vector3(mid.x, 0, mid.z) + side)


func _cottage(c: Vector3, w: float, d: float, h: float, wall: Color, roof: Color, rot := 0.0, lit_windows := 2) -> void:
	var b := Basis(Vector3.UP, rot)
	var xf := Transform3D(b, c)
	_kit.box(xf.translated_local(Vector3(0, h * 0.5, 0)), Vector3(w, h, d), wall, true)
	# Corner boards and a base sill in pale trim.
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			_kit.box(xf.translated_local(Vector3(sx * (w * 0.5), h * 0.5, sz * (d * 0.5))), Vector3(0.12, h, 0.12), TRIM.darkened(0.2))
	_kit.gable_roof(xf.translated_local(Vector3(0, h, 0)), w, d, d * 0.42, 0.32, roof)
	# Door on the front (+Z) face.
	var door := xf * Vector3(-w * 0.28, 0.0, d * 0.5 + 0.02)
	_kit.box(Transform3D(b, door + b * Vector3(0, 0.95, 0)), Vector3(0.75, 1.9, 0.06), TIMBER_DARK)
	# Lit windows with pale frames.
	var count := lit_windows
	for i in count:
		var wx := lerpf(-w * 0.05, w * 0.32, float(i) / maxf(count - 1, 1)) if count > 1 else w * 0.18
		var wc := Vector3(wx, h * 0.55, d * 0.5 + 0.025)
		_kit.box(Transform3D(b, xf * (wc + Vector3(0, 0, -0.01))), Vector3(0.78, 0.92, 0.05), TRIM)
		var a := xf * (wc + Vector3(-0.3, -0.37, 0.02))
		var bb := xf * (wc + Vector3(0.3, -0.37, 0.02))
		var cc := xf * (wc + Vector3(0.3, 0.37, 0.02))
		var dd := xf * (wc + Vector3(-0.3, 0.37, 0.02))
		_window(a, bb, cc, dd, randf())
		# Mullions over the glass.
		_kit.box(Transform3D(b, xf * (wc + Vector3(0, 0, 0.035))), Vector3(0.05, 0.74, 0.02), TIMBER_DARK)
		_kit.box(Transform3D(b, xf * (wc + Vector3(0, 0.05, 0.035))), Vector3(0.6, 0.05, 0.02), TIMBER_DARK)
	# A side window on the +X wall.
	var sc := Vector3(w * 0.5 + 0.025, h * 0.55, 0.0)
	_window(xf * (sc + Vector3(0, -0.35, 0.28)), xf * (sc + Vector3(0, -0.35, -0.28)), xf * (sc + Vector3(0, 0.35, -0.28)), xf * (sc + Vector3(0, 0.35, 0.28)), randf())


func _window(a: Vector3, b: Vector3, c: Vector3, d: Vector3, phase: float) -> void:
	_lit.tri(a, b, c, AMBER, Vector2(phase, 0), Vector2(phase, 0), Vector2(phase, 1))
	_lit.tri(a, c, d, AMBER, Vector2(phase, 0), Vector2(phase, 1), Vector2(phase, 1))


func _bell_tower(c: Vector3) -> void:
	var foot := 1.6
	var top := 1.0
	var gal := c.y + 9.6
	var legs: Array[Vector3] = []
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			var f := c + Vector3(sx * foot, 0, sz * foot)
			var t := Vector3(c.x + sx * top, gal, c.z + sz * top)
			_kit.strut(f, t, 0.16, TOWER, 6)
			legs.append(f)
	# X bracing on each face at three levels.
	var levels := [0.0, 0.34, 0.67, 1.0]
	var faces := [[0, 1], [1, 3], [3, 2], [2, 0]]
	for fc in faces:
		var la: Vector3 = legs[fc[0]]
		var lb: Vector3 = legs[fc[1]]
		var ta := Vector3(c.x + (la.x - c.x) * top / foot, gal, c.z + (la.z - c.z) * top / foot)
		var tb := Vector3(c.x + (lb.x - c.x) * top / foot, gal, c.z + (lb.z - c.z) * top / foot)
		for k in 3:
			var a0 := la.lerp(ta, levels[k])
			var a1 := la.lerp(ta, levels[k + 1])
			var b0 := lb.lerp(tb, levels[k])
			var b1 := lb.lerp(tb, levels[k + 1])
			_kit.strut(a0, b1, 0.07, TOWER.darkened(0.15), 4)
			_kit.strut(b0, a1, 0.07, TOWER.darkened(0.15), 4)
			_kit.strut(a1, b1, 0.08, TOWER.darkened(0.1), 4)
	# Gallery deck and railing.
	_kit.box(Transform3D(Basis(), Vector3(c.x, gal + 0.1, c.z)), Vector3(3.2, 0.2, 3.2), TIMBER)
	for sx in [-1.0, 1.0]:
		_rail(Vector3(c.x + sx * 1.55, gal + 0.2, c.z - 1.55), Vector3(c.x + sx * 1.55, gal + 0.2, c.z + 1.55), 3, 0.8)
		_rail(Vector3(c.x - 1.55, gal + 0.2, c.z + sx * 1.55), Vector3(c.x + 1.55, gal + 0.2, c.z + sx * 1.55), 3, 0.8)
	# Belfry posts, beam, the bell and its clapper.
	var roof_y := gal + 3.4
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			_kit.strut(Vector3(c.x + sx * 1.15, gal + 0.2, c.z + sz * 1.15), Vector3(c.x + sx * 1.15, roof_y, c.z + sz * 1.15), 0.11, TOWER, 6)
	_kit.strut(Vector3(c.x - 1.2, roof_y - 0.35, c.z), Vector3(c.x + 1.2, roof_y - 0.35, c.z), 0.1, TIMBER_DARK, 6)
	var bell := PackedVector2Array([
		Vector2(0.92, 0.0), Vector2(0.86, 0.12), Vector2(0.7, 0.32), Vector2(0.6, 0.7),
		Vector2(0.56, 1.05), Vector2(0.42, 1.28), Vector2(0.16, 1.36), Vector2(0.0, 1.37)])
	_kit.lathe(Transform3D(Basis(), Vector3(c.x, roof_y - 1.95, c.z)), bell, BRONZE, 14)
	_kit.ball(Vector3(c.x, roof_y - 2.0, c.z), 0.14, IRON, 6)
	# Copper pyramid roof with a small lantern room on top.
	var r := 1.9
	var apex := Vector3(c.x, roof_y + 1.7, c.z)
	var corners := [Vector3(-r, 0, r), Vector3(r, 0, r), Vector3(r, 0, -r), Vector3(-r, 0, -r)]
	for i in 4:
		var p0: Vector3 = Vector3(c.x, roof_y, c.z) + corners[i]
		var p1: Vector3 = Vector3(c.x, roof_y, c.z) + corners[(i + 1) % 4]
		_kit.tri(p0, p1, apex, ROOF_COPPER)
		_kit.tri(p1 + Vector3(0, -0.08, 0), p0 + Vector3(0, -0.08, 0), apex + Vector3(0, -0.08, 0), ROOF_COPPER.darkened(0.4))
	var lr := Vector3(c.x, roof_y + 1.15, c.z)
	_kit.box(Transform3D(Basis(), lr), Vector3(0.95, 0.12, 0.95), TIMBER_DARK)
	_lit.cylinder(Transform3D(Basis(), lr + Vector3(0, 0.06, 0)), 0.36, 0.36, 0.8, LAMP, 8, false)
	for i in 4:
		var a := TAU * i / 4.0 + PI * 0.25
		var p := lr + Vector3(cos(a) * 0.42, 0.06, sin(a) * 0.42)
		_kit.strut(p, p + Vector3(0, 0.8, 0), 0.04, IRON, 4)
	_kit.cylinder(Transform3D(Basis(), lr + Vector3(0, 0.86, 0)), 0.55, 0.0, 0.55, ROOF_COPPER, 8, true)
	bell_lantern = lr + Vector3(0, 0.45, 0)
	# A ladder up the tower's front face.
	var l0 := c + Vector3(-0.3, 0, foot)
	var l1 := Vector3(c.x - 0.3, gal, c.z + top)
	_kit.strut(l0 + Vector3(-0.25, 0, 0), l1 + Vector3(-0.25, 0, 0), 0.035, TIMBER_DARK, 4)
	_kit.strut(l0 + Vector3(0.25, 0, 0), l1 + Vector3(0.25, 0, 0), 0.035, TIMBER_DARK, 4)
	for k in 18:
		var p := l0.lerp(l1, (k + 0.5) / 18.0)
		_kit.strut(p + Vector3(-0.25, 0, 0), p + Vector3(0.25, 0, 0), 0.025, TIMBER_DARK, 3)


func _props() -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = 7
	# Barrels and crates by the berth stairs.
	for p in [Vector3(2.6, 1.35, 2.2), Vector3(3.2, 1.35, 1.7), Vector3(-7.3, 1.35, 0.6)]:
		_kit.cylinder(Transform3D(Basis(), p), 0.36, 0.34, 0.9, Color(0.34, 0.22, 0.14, MeshKit.WOOD), 9)
		_kit.cylinder(Transform3D(Basis(), p + Vector3(0, 0.2, 0)), 0.37, 0.37, 0.06, IRON, 9, false)
		_kit.cylinder(Transform3D(Basis(), p + Vector3(0, 0.68, 0)), 0.36, 0.36, 0.06, IRON, 9, false)
	for p in [Vector3(3.8, 1.35, 2.3), Vector3(-2.1, 1.35, 2.4), Vector3(-2.0, 1.95, 2.35)]:
		_kit.box(Transform3D(Basis(Vector3.UP, rng.randf_range(-0.4, 0.4)), p + Vector3(0, 0.3, 0)), Vector3(0.62, 0.6, 0.62), Color(0.45, 0.34, 0.22, MeshKit.WOOD))
	# Nets drying over the front rail, with floats.
	var nc := Vector3(0.6, 1.95, 3.0)
	_kit.box(Transform3D(Basis(Vector3.RIGHT, 0.12), nc), Vector3(2.4, 1.1, 0.12), NET)
	for i in 6:
		_kit.ball(nc + Vector3(-1.0 + i * 0.4, -0.5 + (i % 2) * 0.12, 0.12), 0.11, FLOAT, 6)
	# A dinghy tied at the berth.
	var dh := Transform3D(Basis(Vector3.UP, 0.25), Vector3(2.8, 0.05, 6.4))
	_kit.box(dh.translated_local(Vector3(0, 0.15, 0)), Vector3(1.2, 0.35, 2.8), Color(0.30, 0.42, 0.46, MeshKit.PAINT))
	_kit.box(dh.translated_local(Vector3(0, 0.34, 0)), Vector3(1.0, 0.04, 2.6), TIMBER)
	_kit.strut(dh * Vector3(0, 0.35, -1.4), Vector3(1.0, 0.75, 5.6), 0.015, ROPE, 3)
	# Mooring posts.
	for p in [Vector3(-3.2, 0.55, 5.7), Vector3(1.2, 0.55, 5.7)]:
		_kit.cylinder(Transform3D(Basis(), p + Vector3(0, -0.2, 0)), 0.16, 0.14, 0.9, PILE, 7)


func _build_stand_in() -> void:
	# Main deck, the low berth in front, the bell platform and the west house.
	_platform(-7.0, 5.0, -3.0, 3.0, 1.35)
	_platform(-3.6, 1.6, 3.2, 5.8, 0.55, 1.7)
	_platform(7.2, 12.8, -6.2, -0.8, 1.6, 1.9)
	_platform(-13.0, -8.0, -6.5, -1.5, 1.45, 1.8)
	# Steps from the berth up to the deck.
	for k in 5:
		var y := 0.55 + (k + 1) * 0.16
		_kit.box(Transform3D(Basis(), Vector3(-1.9, y - 0.05, 3.15 - k * 0.32)), Vector3(1.2, 0.1, 0.34), TIMBER)
	_bridge(Vector3(5.0, 1.35, -1.6), Vector3(7.2, 1.6, -2.6), 1.4)
	_bridge(Vector3(-7.0, 1.35, -1.4), Vector3(-8.0, 1.45, -2.4), 1.3)
	# Railings around the main deck's open edges.
	_rail(Vector3(-7.0, 1.35, 3.0), Vector3(-2.6, 1.35, 3.0), 6)
	_rail(Vector3(-1.2, 1.35, 3.0), Vector3(5.0, 1.35, 3.0), 8)
	_rail(Vector3(5.0, 1.35, 3.0), Vector3(5.0, 1.35, -0.9), 4)
	# Houses: weathered grey with copper roof, ochre with slate, blue-grey on the west.
	_cottage(Vector3(-4.6, 1.35, -0.4), 3.6, 3.4, 2.5, WALL_GREY, ROOF_COPPER, 0.0, 2)
	_cottage(Vector3(0.9, 1.35, -0.9), 3.0, 2.9, 3.1, WALL_OCHRE, ROOF_SLATE, 0.0, 2)
	_cottage(Vector3(-10.5, 1.45, -4.0), 3.4, 3.0, 2.6, WALL_BLUE, ROOF_COPPER, 0.15, 1)
	# Chimneys.
	_kit.box(Transform3D(Basis(), Vector3(-5.6, 4.55, -0.6)), Vector3(0.45, 1.1, 0.45), Color(0.33, 0.26, 0.23, MeshKit.PAINT))
	_kit.box(Transform3D(Basis(), Vector3(-10.0, 4.6, -4.0)), Vector3(0.42, 1.0, 0.42), Color(0.33, 0.26, 0.23, MeshKit.PAINT))
	_bell_tower(Vector3(10.0, 1.6, -3.5))
	_props()
	# Lamp posts (their lights are added in _add_lamps).
	for p in lamp_points:
		_kit.strut(p, p + Vector3(0, 2.3, 0), 0.06, IRON, 6)
		_kit.strut(p + Vector3(0, 2.2, 0), p + Vector3(0.45, 2.2, 0), 0.03, IRON, 4)
		_kit.box(Transform3D(Basis(), p + Vector3(0.45, 2.15, 0)), Vector3(0.2, 0.05, 0.2), IRON)
		_lit.cylinder(Transform3D(Basis(), p + Vector3(0.45, 1.85, 0)), 0.08, 0.08, 0.28, LAMP, 6)
	var mesh := ArrayMesh.new()
	_kit.commit(mesh, weathered)
	_lit.commit(mesh, glow)
	var mi := MeshInstance3D.new()
	mi.name = "StandInVillage"
	mi.mesh = mesh
	add_child(mi)
	set_meta("stand_in", "procedural Bellwatch: replace with assets/models/bellwatch.glb")


func _add_lamps() -> void:
	for p in lamp_points:
		var l := OmniLight3D.new()
		l.light_color = Color(1.0, 0.64, 0.33)
		l.light_energy = 1.5
		l.omni_range = 7.5
		l.omni_attenuation = 1.3
		l.position = p + Vector3(0.45, 1.95, 0)
		add_child(l)
		_halo(l.position, 1.1)
	var beacon := OmniLight3D.new()
	beacon.name = "BellLantern"
	beacon.light_color = Color(1.0, 0.70, 0.38)
	beacon.light_energy = 2.2
	beacon.omni_range = 22.0
	beacon.omni_attenuation = 1.1
	beacon.position = bell_lantern
	add_child(beacon)
	_halo(bell_lantern, 3.2)
	# Warm spill from the windows onto the deck and the water below.
	for p in [Vector3(-4.6, 2.6, 1.8), Vector3(0.9, 2.8, 1.2)]:
		var w := OmniLight3D.new()
		w.light_color = Color(1.0, 0.58, 0.28)
		w.light_energy = 0.9
		w.omni_range = 5.0
		w.position = p
		add_child(w)


func _halo(at: Vector3, size: float) -> void:
	var q := QuadMesh.new()
	q.size = Vector2(size, size)
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	m.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	m.albedo_texture = halo_texture
	m.albedo_color = Color(1.0, 0.62, 0.30, 0.55)
	m.no_depth_test = false
	q.material = m
	var mi := MeshInstance3D.new()
	mi.mesh = q
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.position = at
	add_child(mi)


func _add_pile_foam() -> void:
	var plane := PlaneMesh.new()
	plane.size = Vector2(1.5, 1.5)
	plane.material = foam_material
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.mesh = plane
	mm.instance_count = pile_points.size()
	var rng := RandomNumberGenerator.new()
	rng.seed = 3
	for i in pile_points.size():
		var s := rng.randf_range(0.9, 1.3)
		mm.set_instance_transform(i, Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, 1, s)), pile_points[i]))
	var mmi := MultiMeshInstance3D.new()
	mmi.name = "PileFoam"
	mmi.multimesh = mm
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mmi)


func _add_chimney_smoke() -> void:
	for p in chimney_points:
		var smoke := CPUParticles3D.new()
		smoke.position = p + Vector3(0, 0.15, 0)
		smoke.amount = 18
		smoke.lifetime = 7.0
		smoke.preprocess = 6.0
		smoke.direction = Vector3(0, 1, 0)
		smoke.spread = 8.0
		smoke.initial_velocity_min = 0.25
		smoke.initial_velocity_max = 0.4
		smoke.gravity = Vector3(-0.12, 0.05, 0.04)
		smoke.scale_amount_min = 0.5
		smoke.scale_amount_max = 0.7
		var curve := Curve.new()
		curve.max_value = 3.0
		curve.add_point(Vector2(0, 0.4))
		curve.add_point(Vector2(1, 2.6))
		smoke.scale_amount_curve = curve
		var ramp := Gradient.new()
		ramp.set_color(0, Color(0.45, 0.40, 0.45, 0.45))
		ramp.set_color(1, Color(0.65, 0.55, 0.62, 0.0))
		smoke.color_ramp = ramp
		var q := QuadMesh.new()
		q.size = Vector2(1.2, 1.2)
		var m := StandardMaterial3D.new()
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		m.vertex_color_use_as_albedo = true
		m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
		m.albedo_texture = puff_texture
		q.material = m
		smoke.mesh = q
		add_child(smoke)
