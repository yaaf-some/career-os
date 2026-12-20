extends Node3D
## The basalt rim that encloses the bay: faceted columns broken into ledges, moss on the
## shelves, wet dark rock at the foot, pines on the crowns, two waterfalls with mist,
## and Millhaven's lit working shore far across the water. Open to the south (+Z).

@export var weathered: ShaderMaterial
@export var glow: ShaderMaterial
@export var falls_material: ShaderMaterial
@export var foam_material: ShaderMaterial
@export var puff_texture: Texture2D
@export var radius := 92.0
@export var gap_degrees := 70.0

const BASALT := Color(0.11, 0.10, 0.14, MeshKit.SMOOTH)
const BASALT_LIT := Color(0.22, 0.17, 0.21, MeshKit.SMOOTH)
const MOSS := Color(0.13, 0.19, 0.10, MeshKit.WOOD)
const PINE := Color(0.07, 0.13, 0.10, MeshKit.WOOD)
const SHED_RED := Color(0.45, 0.17, 0.12, MeshKit.PAINT)
const SHED_ROOF := Color(0.26, 0.24, 0.27, MeshKit.PAINT)
const TIMBER := Color(0.30, 0.23, 0.17, MeshKit.WOOD)

var _noise := FastNoiseLite.new()
var _falls_angles := [-0.32, 0.55]


func _ready() -> void:
	_noise.seed = 11
	_noise.frequency = 0.035
	_noise.fractal_octaves = 3
	var kit := MeshKit.new()
	var lit := MeshKit.new()
	_build_wall(kit)
	_build_pines(kit)
	_build_millhaven(kit, lit)
	var mesh := ArrayMesh.new()
	kit.commit(mesh, weathered)
	lit.commit(mesh, glow)
	var mi := MeshInstance3D.new()
	mi.name = "Rim"
	mi.mesh = mesh
	add_child(mi)
	_build_falls()


func _top(a: float) -> float:
	# Crown height: tall behind Bellwatch, stepping down toward the southern headlands.
	var n := _noise.get_noise_1d(a * 40.0)
	var toward_gap := absf(wrapf(a - PI * 0.5, -PI, PI)) / PI  # 0 at south, 1 at north
	var h := 22.0 + 24.0 * smoothstep(0.15, 0.6, toward_gap) + n * 9.0
	# A saddle in the rim where the low sun sets, as in the Bay at Dusk plate.
	var sun := WorldClock.sun_dir
	var d := absf(wrapf(a - atan2(sun.z, sun.x), -PI, PI))
	return lerpf(h, 5.0 + n * 2.0, smoothstep(0.30, 0.10, d))


func _ridge(a: float) -> float:
	# Far hills: low, and open where the sun sets so the saddle shows sky.
	var sun := WorldClock.sun_dir
	var d := absf(wrapf(a - atan2(sun.z, sun.x), -PI, PI))
	var h := 26.0 + _noise.get_noise_1d(a * 25.0 + 40.0) * 12.0
	return lerpf(h, -1.0, smoothstep(0.40, 0.15, d))


func _radius_at(a: float, y: float, top: float) -> float:
	# Columns: quantise the angle into facets; ledges: step the face back with height.
	var col := _noise.get_noise_2d(a * 260.0, 3.0) * 1.6
	var ledge := floorf(y / maxf(top, 1.0) * 4.0)
	var overhang := sin(clampf(y / top, 0.0, 1.0) * PI) * 2.5 * (0.5 + 0.5 * _noise.get_noise_1d(a * 90.0 + 5.0))
	return radius + col - ledge * 1.4 - overhang + _noise.get_noise_2d(a * 30.0, y * 0.1) * 3.0


func _build_wall(kit: MeshKit) -> void:
	var half_gap := deg_to_rad(gap_degrees * 0.5)
	var a0 := PI * 0.5 + half_gap
	var a1 := PI * 0.5 + TAU - half_gap
	var cols := 150
	var rows := 9
	var grid := []
	for i in cols + 1:
		var a := lerpf(a0, a1, float(i) / cols)
		# Faceting: hold the angle for pairs of samples so faces read as columns.
		var top := _top(a)
		var ring := []
		for j in rows + 1:
			var y := lerpf(-4.0, top, float(j) / rows)
			var r := _radius_at(a, y, top)
			if j == rows:
				r += 3.0  # crown rolls back
			ring.append(Vector3(cos(a) * r, y, sin(a) * r))
		grid.append(ring)
	for i in cols:
		var ra: Array = grid[i]
		var rb: Array = grid[i + 1]
		for j in rows:
			var p00: Vector3 = ra[j]
			var p01: Vector3 = ra[j + 1]
			var p10: Vector3 = rb[j]
			var p11: Vector3 = rb[j + 1]
			var n := (p10 - p00).cross(p01 - p00).normalized()
			var col := BASALT.lerp(BASALT_LIT, clampf(_noise.get_noise_2d(i * 3.0, j * 5.0) * 0.5 + 0.5, 0.0, 1.0))
			if absf(n.y) > 0.35 or j == rows - 1:
				col = MOSS.lerp(BASALT, clampf(0.4 - n.y, 0.0, 0.7))
			# The wall faces inward, toward the bay.
			kit.quad(p00, p10, p11, p01, col)
		# Crown cap back toward the land.
		var c0: Vector3 = ra[rows]
		var c1: Vector3 = rb[rows]
		var back0 := c0 * 1.25 + Vector3(0, -2, 0)
		var back1 := c1 * 1.25 + Vector3(0, -2, 0)
		kit.quad(c0, c1, back1, back0, MOSS.darkened(0.2))
	# A distant ridge behind the rim to cut the sky line.
	for i in 60:
		var aa := lerpf(a0 - 0.2, a1 + 0.2, float(i) / 60)
		var ab := lerpf(a0 - 0.2, a1 + 0.2, float(i + 1) / 60)
		var rr := radius * 1.75
		var ha := _ridge(aa)
		var hb := _ridge(ab)
		var col := Color(0.16, 0.13, 0.21, MeshKit.SMOOTH)
		kit.quad(Vector3(cos(aa) * rr, -2, sin(aa) * rr), Vector3(cos(ab) * rr, -2, sin(ab) * rr), Vector3(cos(ab) * rr, hb, sin(ab) * rr), Vector3(cos(aa) * rr, ha, sin(aa) * rr), col)


func _build_pines(kit: MeshKit) -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = 21
	var half_gap := deg_to_rad(gap_degrees * 0.5)
	for i in 170:
		var a := rng.randf_range(PI * 0.5 + half_gap, PI * 0.5 + TAU - half_gap)
		var top := _top(a)
		var r := _radius_at(a, top, top) + 3.0 + rng.randf_range(0.0, 5.0)
		var base := Vector3(cos(a) * r, top - 1.4, sin(a) * r)
		var h := rng.randf_range(4.0, 8.5)
		var w := h * rng.randf_range(0.22, 0.3)
		kit.cylinder(Transform3D(Basis(), base), w, 0.0, h * 0.65, PINE, 5, false)
		kit.cylinder(Transform3D(Basis(), base + Vector3(0, h * 0.35, 0)), w * 0.75, 0.0, h * 0.65, PINE.lightened(0.04), 5, false)


func _build_millhaven(kit: MeshKit, lit: MeshKit) -> void:
	# Far across the bay to the east: a long working shore of red sheds on piles.
	var base := Vector3(38.0, 0.0, -50.0)
	var rot := Basis(Vector3.UP, -0.55)
	var xf := Transform3D(rot, base)
	kit.box(xf.translated_local(Vector3(0, 1.0, 0)), Vector3(26.0, 0.3, 5.0), TIMBER)
	for i in 12:
		var x := -12.5 + i * 2.3
		kit.strut(xf * Vector3(x, -2.0, 2.3), xf * Vector3(x, 1.0, 2.3), 0.16, TIMBER.darkened(0.2), 5)
	var sheds := [[-9.0, 5.0, 4.0, 3.6], [-2.5, 6.0, 4.5, 4.4], [4.5, 5.0, 4.0, 3.4], [10.0, 4.0, 3.5, 3.0]]
	for s in sheds:
		var c := Vector3(s[0], 1.15, -0.5)
		var w: float = s[1]
		var d: float = s[2]
		var h: float = s[3]
		kit.box(xf.translated_local(c + Vector3(0, h * 0.5, 0)), Vector3(w, h, d), SHED_RED, true)
		kit.gable_roof(xf.translated_local(c + Vector3(0, h, 0)), w, d, d * 0.35, 0.3, SHED_ROOF)
		for k in 2:
			var wc := c + Vector3(-w * 0.25 + k * w * 0.5, h * 0.5, d * 0.5 + 0.03)
			var a := xf * (wc + Vector3(-0.4, -0.4, 0))
			var b := xf * (wc + Vector3(0.4, -0.4, 0))
			var cc := xf * (wc + Vector3(0.4, 0.4, 0))
			var dd := xf * (wc + Vector3(-0.4, 0.4, 0))
			lit.tri(a, b, cc, Color(1.0, 0.6, 0.26), Vector2(randf(), 0), Vector2(0, 0), Vector2(0, 1))
			lit.tri(a, cc, dd, Color(1.0, 0.6, 0.26), Vector2(randf(), 0), Vector2(0, 1), Vector2(0, 1))
	# The water wheel at the end of the shore and a crane.
	var wheel := xf * Vector3(14.5, 2.2, 1.0)
	var wb := Basis(Vector3.UP, -0.55) * Basis(Vector3.BACK, -PI * 0.5)
	for k in 8:
		var a := TAU * k / 8.0
		var spoke := Basis(Vector3.UP, -0.55) * Vector3(0, sin(a) * 2.6, cos(a) * 2.6)
		kit.strut(wheel, wheel + spoke, 0.08, TIMBER, 4)
	kit.cylinder(Transform3D(wb, wheel + Basis(Vector3.UP, -0.55) * Vector3(-0.3, 0, 0)), 2.7, 2.7, 0.6, TIMBER.darkened(0.1), 12, false)
	kit.strut(xf * Vector3(-14.0, 1.0, 1.5), xf * Vector3(-14.0, 7.5, 1.5), 0.14, TIMBER, 5)
	kit.strut(xf * Vector3(-14.0, 7.3, 1.5), xf * Vector3(-11.0, 8.2, 3.5), 0.1, TIMBER, 5)
	for p in [Vector3(-12.0, 1.15, 2.2), Vector3(-1.0, 1.15, 2.2), Vector3(8.0, 1.15, 2.2)]:
		var lp: Vector3 = xf * (p as Vector3)
		var l := OmniLight3D.new()
		l.light_color = Color(1.0, 0.62, 0.3)
		l.light_energy = 1.6
		l.omni_range = 10.0
		l.position = lp + Vector3(0, 2.4, 0)
		add_child(l)
		kit.strut(lp, lp + Vector3(0, 2.5, 0), 0.06, Color(0.1, 0.1, 0.1, 0.5), 4)
		lit.cylinder(Transform3D(Basis(), lp + Vector3(0, 2.3, 0)), 0.12, 0.12, 0.3, Color(1.0, 0.72, 0.4), 6)


func _build_falls() -> void:
	for a in _falls_angles:
		var top := _top(a) - 1.0
		var r := _radius_at(a, top, top + 1.0) - 0.6
		var center := Vector3(cos(a) * r, 0, sin(a) * r)
		var inward := -center.normalized()
		var side := Vector3(-inward.z, 0, inward.x)
		var w := 3.2
		var st := SurfaceTool.new()
		st.begin(Mesh.PRIMITIVE_TRIANGLES)
		var rows := 8
		for j in rows:
			var y0 := lerpf(top, -0.2, float(j) / rows)
			var y1 := lerpf(top, -0.2, float(j + 1) / rows)
			# Curve outward from the lip, then drop.
			var o0 := inward * (1.6 * sin(float(j) / rows * PI * 0.5) + 0.3)
			var o1 := inward * (1.6 * sin(float(j + 1) / rows * PI * 0.5) + 0.3)
			var v := [
				[center + o0 - side * w * 0.5 + Vector3(0, y0, 0), Vector2(0, float(j) / rows)],
				[center + o0 + side * w * 0.5 + Vector3(0, y0, 0), Vector2(1, float(j) / rows)],
				[center + o1 + side * w * 0.6 + Vector3(0, y1, 0), Vector2(1, float(j + 1) / rows)],
				[center + o1 - side * w * 0.6 + Vector3(0, y1, 0), Vector2(0, float(j + 1) / rows)],
			]
			for k in [0, 1, 2, 0, 2, 3]:
				st.set_uv(v[k][1])
				st.set_normal(inward)
				st.add_vertex(v[k][0])
		var mi := MeshInstance3D.new()
		mi.mesh = st.commit()
		mi.material_override = falls_material
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(mi)
		# Mist at the foot.
		var mist := CPUParticles3D.new()
		mist.position = center + inward * 2.6 + Vector3(0, 0.6, 0)
		mist.amount = 16
		mist.lifetime = 6.0
		mist.preprocess = 6.0
		mist.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
		mist.emission_box_extents = Vector3(2.5, 0.3, 2.5)
		mist.direction = Vector3(0, 1, 0)
		mist.initial_velocity_min = 0.3
		mist.initial_velocity_max = 0.8
		mist.gravity = Vector3(0, 0.1, 0)
		mist.scale_amount_min = 4.0
		mist.scale_amount_max = 6.0
		var ramp := Gradient.new()
		ramp.offsets = PackedFloat32Array([0.0, 0.3, 1.0])
		ramp.colors = PackedColorArray([Color(0.85, 0.75, 0.85, 0.0), Color(0.85, 0.75, 0.85, 0.28), Color(0.85, 0.75, 0.85, 0.0)])
		mist.color_ramp = ramp
		var q := QuadMesh.new()
		q.size = Vector2(1.6, 1.6)
		var m := StandardMaterial3D.new()
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		m.vertex_color_use_as_albedo = true
		m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
		m.albedo_texture = puff_texture
		q.material = m
		mist.mesh = q
		add_child(mist)
