shader_type spatial;
// Worn timber, paint and rope. Vertex colour carries the base colour; alpha picks the
// surface: 1 = bare wood (grain), 0.5 = painted (chips, rust streaks), 0 = smooth.
// Everything darkens, gloss rises and green weed grows where the swell wets it.

render_mode specular_schlick_ggx;

#include "res://shaders/waves.gdshaderinc"

uniform sampler2D grain : hint_default_white, repeat_enable, filter_linear_mipmap;
uniform float waterline_offset = 0.0;
uniform float weed = 1.0;

varying vec3 wpos;
varying vec3 wnrm;

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wnrm = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

float tri(vec3 p, vec3 w, vec2 s) {
	return texture(grain, p.zy * s).r * w.x + texture(grain, p.xz * vec2(s.x)).r * w.y
		+ texture(grain, p.xy * s).r * w.z;
}

void fragment() {
	vec3 w = abs(wnrm);
	w /= (w.x + w.y + w.z);
	float kind = COLOR.a;
	float fine = tri(wpos, w, vec2(0.9, 0.12));
	float blot = tri(wpos * 0.23 + 3.1, w, vec2(1.0, 1.0));
	float streak = tri(wpos + 7.7, w, vec2(2.4, 0.05));

	vec3 col = COLOR.rgb;
	float wood = smoothstep(0.75, 1.0, kind);
	float paint = smoothstep(0.25, 0.5, kind) * (1.0 - wood);
	col *= mix(1.0, 0.62 + 0.75 * fine, wood);
	// Chipped paint shows grey-brown wood; rust bleeds down from fittings.
	float chip = smoothstep(0.70, 0.76, blot * 0.6 + fine * 0.5) * paint;
	col = mix(col, vec3(0.20, 0.16, 0.13), chip);
	float rust = smoothstep(0.62, 0.8, streak) * paint;
	col = mix(col, vec3(0.30, 0.12, 0.05), rust * 0.6);
	col *= mix(0.78, 1.06, blot);

	float water = wl_height(wpos.xz, wl_time) + waterline_offset;
	float wet = 1.0 - smoothstep(water + 0.05, water + 0.55 + blot * 0.6, wpos.y);
	float slime = (1.0 - smoothstep(water - 0.05, water + 0.30 + fine * 0.25, wpos.y)) * weed;
	col = mix(col, vec3(0.06, 0.11, 0.05), slime * 0.75);
	col *= mix(1.0, 0.5, wet);

	ALBEDO = col;
	ROUGHNESS = mix(mix(0.88, 0.62, paint) - fine * 0.1, 0.16, wet);
	SPECULAR = 0.45;
}
