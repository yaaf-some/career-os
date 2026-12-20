shader_type spatial;
// Foam where the swell breaks around a pile or a rock: a flat quad that rides the waves.
// UV is -1..1 from the centre; the ring hugs radius ring_inner and frays outward.

render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;

#include "res://shaders/waves.gdshaderinc"

uniform sampler2D foam_noise : hint_default_white, repeat_enable, filter_linear_mipmap;
uniform float ring_inner = 0.35;

varying vec3 wpos;

void vertex() {
	vec3 wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wp.y = wl_height(wp.xz, wl_time) + 0.03;
	VERTEX = (inverse(MODEL_MATRIX) * vec4(wp, 1.0)).xyz;
	wpos = wp;
}

void fragment() {
	vec2 c = UV * 2.0 - 1.0;
	float r = length(c);
	float n = texture(foam_noise, wpos.xz * 0.9 + vec2(wl_time * 0.04, 0.0)).r;
	float ring = smoothstep(ring_inner - 0.08, ring_inner, r) * (1.0 - smoothstep(ring_inner + 0.1, 1.0, r + n * 0.35));
	float pulse = 0.65 + 0.35 * sin(wl_time * 1.7 + wpos.x * 3.0 + wpos.z * 2.0);
	ALBEDO = vec3(0.86, 0.86, 0.88);
	ALPHA = clamp(ring * smoothstep(0.35, 0.7, n) * pulse, 0.0, 0.8);
}
