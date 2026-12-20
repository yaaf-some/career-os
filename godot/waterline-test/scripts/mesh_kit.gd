class_name MeshKit
extends RefCounted
## Builds faceted stand-in geometry into one surface: positions, flat normals, vertex
## colours (alpha picks the surface kind in weathered.gdshader) and UVs. Each model is a
## few of these surfaces, so a whole boat or town costs a handful of draw calls.

const WOOD := 1.0
const PAINT := 0.5
const SMOOTH := 0.0

var verts := PackedVector3Array()
var norms := PackedVector3Array()
var cols := PackedColorArray()
var uvs := PackedVector2Array()


func tri(a: Vector3, b: Vector3, c: Vector3, col: Color, ua := Vector2.ZERO, ub := Vector2.ZERO, uc := Vector2.ZERO) -> void:
	var n := (b - a).cross(c - a)
	if n.length_squared() < 1e-12:
		return
	n = n.normalized()
	# Godot's front faces wind clockwise; callers pass counter-clockwise, so swap.
	verts.append_array([a, c, b])
	norms.append_array([n, n, n])
	cols.append_array([col, col, col])
	uvs.append_array([ua, uc, ub])


func quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, col: Color, uv_rect := Rect2(0, 0, 1, 1)) -> void:
	var u0 := uv_rect.position
	var u1 := uv_rect.position + uv_rect.size
	tri(a, b, c, col, Vector2(u0.x, u1.y), Vector2(u1.x, u1.y), Vector2(u1.x, u0.y))
	tri(a, c, d, col, Vector2(u0.x, u1.y), Vector2(u1.x, u0.y), Vector2(u0.x, u0.y))


## Box centred on xf.origin, size along the basis axes.
func box(xf: Transform3D, size: Vector3, col: Color, skip_bottom := false) -> void:
	var h := size * 0.5
	var p := func(x: float, y: float, z: float) -> Vector3: return xf * Vector3(x * h.x, y * h.y, z * h.z)
	var c000: Vector3 = p.call(-1, -1, -1)
	var c100: Vector3 = p.call(1, -1, -1)
	var c010: Vector3 = p.call(-1, 1, -1)
	var c110: Vector3 = p.call(1, 1, -1)
	var c001: Vector3 = p.call(-1, -1, 1)
	var c101: Vector3 = p.call(1, -1, 1)
	var c011: Vector3 = p.call(-1, 1, 1)
	var c111: Vector3 = p.call(1, 1, 1)
	quad(c001, c101, c111, c011, col)  # +z
	quad(c100, c000, c010, c110, col)  # -z
	quad(c101, c100, c110, c111, col)  # +x
	quad(c000, c001, c011, c010, col)  # -x
	quad(c011, c111, c110, c010, col)  # +y
	if not skip_bottom:
		quad(c000, c100, c101, c001, col)  # -y


## Tapered cylinder along the basis Y axis, base at xf.origin.
func cylinder(xf: Transform3D, r0: float, r1: float, h: float, col: Color, seg := 8, caps := true) -> void:
	for i in seg:
		var a0 := TAU * i / seg
		var a1 := TAU * (i + 1) / seg
		var b0 := xf * Vector3(cos(a0) * r0, 0, sin(a0) * r0)
		var b1 := xf * Vector3(cos(a1) * r0, 0, sin(a1) * r0)
		var t0 := xf * Vector3(cos(a0) * r1, h, sin(a0) * r1)
		var t1 := xf * Vector3(cos(a1) * r1, h, sin(a1) * r1)
		quad(b1, b0, t0, t1, col, Rect2(float(i) / seg, 0, 1.0 / seg, 1))
		if caps:
			if r1 > 0.0:
				tri(xf * Vector3(0, h, 0), t1, t0, col)
			tri(xf.origin, b0, b1, col)


## Cylinder between two points.
func strut(a: Vector3, b: Vector3, r: float, col: Color, seg := 6) -> void:
	var dir := b - a
	var len := dir.length()
	if len < 1e-4:
		return
	var y := dir / len
	var x := y.cross(Vector3.FORWARD if absf(y.z) < 0.9 else Vector3.RIGHT).normalized()
	var z := x.cross(y)
	cylinder(Transform3D(Basis(x, y, z), a), r, r, len, col, seg, false)


## Surface of revolution around Y: profile points are (radius, height).
func lathe(xf: Transform3D, profile: PackedVector2Array, col: Color, seg := 12) -> void:
	for i in seg:
		var a0 := TAU * i / seg
		var a1 := TAU * (i + 1) / seg
		for j in profile.size() - 1:
			var p0 := profile[j]
			var p1 := profile[j + 1]
			var v00 := xf * Vector3(cos(a0) * p0.x, p0.y, sin(a0) * p0.x)
			var v10 := xf * Vector3(cos(a1) * p0.x, p0.y, sin(a1) * p0.x)
			var v01 := xf * Vector3(cos(a0) * p1.x, p1.y, sin(a0) * p1.x)
			var v11 := xf * Vector3(cos(a1) * p1.x, p1.y, sin(a1) * p1.x)
			quad(v10, v00, v01, v11, col)


## Low-poly sphere (lat/long), used for floats and the bell's clapper.
func ball(center: Vector3, r: float, col: Color, seg := 6) -> void:
	var prof := PackedVector2Array()
	var rings := maxi(seg / 2, 3)
	for j in rings + 1:
		var a := PI * j / rings - PI * 0.5
		prof.append(Vector2(cos(a) * r, sin(a) * r))
	lathe(Transform3D(Basis(), center), prof, col, seg)


## Gabled roof over a w x d footprint whose eaves sit at xf.origin.y, ridge along X.
func gable_roof(xf: Transform3D, w: float, d: float, rise: float, overhang: float, col: Color, thick := 0.08) -> void:
	var hw := w * 0.5 + overhang
	var hd := d * 0.5 + overhang
	var ridge_l := xf * Vector3(-hw, rise, 0)
	var ridge_r := xf * Vector3(hw, rise, 0)
	var ef_l := xf * Vector3(-hw, -overhang * 0.4, hd)
	var ef_r := xf * Vector3(hw, -overhang * 0.4, hd)
	var eb_l := xf * Vector3(-hw, -overhang * 0.4, -hd)
	var eb_r := xf * Vector3(hw, -overhang * 0.4, -hd)
	quad(ef_l, ef_r, ridge_r, ridge_l, col)
	quad(eb_r, eb_l, ridge_l, ridge_r, col)
	var up := xf.basis * Vector3(0, -thick, 0)
	quad(ef_r + up, ef_l + up, ridge_l + up, ridge_r + up, col.darkened(0.3))
	quad(eb_l + up, eb_r + up, ridge_r + up, ridge_l + up, col.darkened(0.3))
	# Gable ends (walls carry on up to the ridge).
	var wc := col.darkened(0.15)
	var gl0 := xf * Vector3(-w * 0.5, 0, d * 0.5)
	var gl1 := xf * Vector3(-w * 0.5, 0, -d * 0.5)
	var glt := xf * Vector3(-w * 0.5, rise - overhang * 0.2, 0)
	var gr0 := xf * Vector3(w * 0.5, 0, d * 0.5)
	var gr1 := xf * Vector3(w * 0.5, 0, -d * 0.5)
	var grt := xf * Vector3(w * 0.5, rise - overhang * 0.2, 0)
	tri(gl1, gl0, glt, wc)
	tri(gr0, gr1, grt, wc)


func is_empty() -> bool:
	return verts.is_empty()


func commit(mesh: ArrayMesh, material: Material) -> void:
	if verts.is_empty():
		return
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_NORMAL] = norms
	arr[Mesh.ARRAY_COLOR] = cols
	arr[Mesh.ARRAY_TEX_UV] = uvs
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	mesh.surface_set_material(mesh.get_surface_count() - 1, material)
