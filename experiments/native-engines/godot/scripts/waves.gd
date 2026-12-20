class_name Waves
extends RefCounted
## CPU copy of the Gerstner swell in shaders/waves.gdshaderinc, so floating things sit
## exactly on the water the GPU draws. Keep the two tables identical.

const G := 9.8
# x, z: direction; s: steepness; l: wavelength (m)
const W := [
	[0.96, 0.28, 0.10, 18.0],
	[0.51, 0.86, 0.085, 11.0],
	[-0.37, 0.93, 0.075, 6.5],
	[0.82, -0.57, 0.06, 3.7],
]


static func displace(p: Vector2, t: float) -> Vector3:
	var out := Vector3.ZERO
	for w in W:
		var d := Vector2(w[0], w[1]).normalized()
		var k: float = TAU / w[3]
		var c := sqrt(G / k)
		var f := k * (d.dot(p) - c * t)
		var a: float = w[2] / k
		out += Vector3(d.x * a * cos(f), a * sin(f), d.y * a * cos(f))
	return out


## Water height at world (x, z): inverts the horizontal shift with two fixed-point steps.
static func height(x: float, z: float, t: float) -> float:
	var target := Vector2(x, z)
	var p := target
	for i in 2:
		var d := displace(p, t)
		p = target - Vector2(d.x, d.z)
	return displace(p, t).y
