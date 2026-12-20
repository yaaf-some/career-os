shader_type spatial;
// The trawler's wake: a ribbon laid along the hull's recent path (trawler.gd). UV.x is
// age from the stern (0) to the tail (1), UV.y runs -1..1 across. Churned water at the
// stern spreads into two foam arms that break up and fade with age.

render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;

#include "res://shaders/waves.gdshaderinc"

uniform sampler2D foam_noise : hint_default_white, repeat_enable, filter_linear_mipmap;
uniform float strength = 1.0;

varying vec3 wpos;

void vertex() {
	vec3 wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	vec3 t = vec3(1.0, 0.0, 0.0);
	vec3 b = vec3(0.0, 0.0, 1.0);
	vec3 d = wl_gerstner(wp.xz, wl_time, t, b);
	wp.y = d.y + 0.035;
	VERTEX = (inverse(MODEL_MATRIX) * vec4(wp, 1.0)).xyz;
	wpos = wp;
}

void fragment() {
	float age = UV.x;
	float across = abs(UV.y);
	float n = texture(foam_noise, wpos.xz * 0.45 + vec2(0.0, wl_time * 0.05)).r;
	float n2 = texture(foam_noise, wpos.xz * 1.3 - vec2(wl_time * 0.03, 0.0)).r;
	float arms = smoothstep(0.55, 0.95, across) * (1.0 - smoothstep(0.96, 1.0, across));
	float churn = (1.0 - smoothstep(0.0, 0.25, age)) * (1.0 - across * 0.6);
	float body = max(arms * 0.9, churn);
	float breakup = smoothstep(0.30 + age * 0.45, 0.62 + age * 0.3, n * 0.65 + n2 * 0.45);
	float a = body * breakup * (1.0 - smoothstep(0.35, 1.0, age)) * strength;
	// Faint green-white of aerated water under the foam.
	ALBEDO = mix(vec3(0.30, 0.48, 0.46), vec3(0.88, 0.86, 0.86), breakup) * 0.9;
	ALPHA = clamp(a, 0.0, 0.85);
}
