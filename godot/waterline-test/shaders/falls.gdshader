shader_type spatial;
// A waterfall sheet on the cliff: streaks scroll downward and thin out at the edges.
// UV.x across the fall, UV.y from the lip (0) to the pool (1).

render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;

global uniform float wl_time;

uniform sampler2D foam_noise : hint_default_white, repeat_enable, filter_linear_mipmap;
uniform vec4 tint : source_color = vec4(0.86, 0.80, 0.90, 1.0);

void fragment() {
	vec2 uv = vec2(UV.x * 1.6, UV.y * 0.55 - wl_time * 0.35);
	float s = texture(foam_noise, vec2(uv.x * 2.5, uv.y * 0.25)).r;
	float s2 = texture(foam_noise, vec2(uv.x * 6.0 + 0.3, uv.y * 0.6 - wl_time * 0.2)).r;
	float edge = smoothstep(0.0, 0.25, UV.x) * (1.0 - smoothstep(0.75, 1.0, UV.x));
	float streak = smoothstep(0.35, 0.75, s * 0.7 + s2 * 0.5);
	float spray = smoothstep(0.75, 1.0, UV.y);
	ALBEDO = tint.rgb * (0.75 + streak * 0.5);
	ALPHA = clamp((0.25 + streak * 0.65) * edge + spray * 0.35 * edge, 0.0, 0.9) * smoothstep(0.0, 0.04, UV.y);
}
