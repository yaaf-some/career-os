shader_type spatial;
// The bay: Gerstner swell (waves.gdshaderinc), cool violet reflections of the dusk sky,
// sun and lamp glints from real lights, green tidal shallows under Bellwatch's stilts,
// and soft crest foam. Lamp and sun highlights come from the scene's lights, so the
// warm paths on the water move with the swell instead of being painted on.

render_mode specular_schlick_ggx, cull_back;

#include "res://shaders/waves.gdshaderinc"
#include "res://shaders/dusk.gdshaderinc"

uniform sampler2D ripple_normal : hint_normal, repeat_enable, filter_linear_mipmap;
uniform sampler2D foam_noise : hint_default_white, repeat_enable, filter_linear_mipmap;
uniform vec4 deep_color : source_color = vec4(0.035, 0.07, 0.13, 1.0);
uniform vec4 shallow_color : source_color = vec4(0.07, 0.30, 0.27, 1.0);
uniform vec4 rock_color : source_color = vec4(0.05, 0.19, 0.16, 1.0);
// xy: centre of a tidal shelf, z: radius, w: strength
uniform vec4 shelf_a = vec4(-3.0, -29.0, 17.0, 1.0);
uniform vec4 shelf_b = vec4(30.0, -46.0, 14.0, 0.8);
uniform float cliff_radius = 92.0;
uniform float ripple_strength = 0.22;

varying vec3 world_pos;
varying float crest;

void vertex() {
	vec3 wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	vec3 tangent = vec3(1.0, 0.0, 0.0);
	vec3 binormal = vec3(0.0, 0.0, 1.0);
	// Calm the swell inside the sheltered tidal shelf under the stilts.
	float shelter = 1.0 - 0.45 * (1.0 - smoothstep(0.0, shelf_a.z, length(wp.xz - shelf_a.xy)));
	vec3 disp = wl_gerstner(wp.xz, wl_time, tangent, binormal) * shelter;
	VERTEX += disp;
	crest = disp.y;
	world_pos = wp + disp;
	vec3 n = normalize(cross(binormal, tangent));
	NORMAL = (MODELVIEW_MATRIX * vec4(n, 0.0)).xyz;
}

float shelf(vec4 s, vec2 p) {
	return (1.0 - smoothstep(s.z * 0.45, s.z, length(p - s.xy))) * s.w;
}

void fragment() {
	vec2 p = world_pos.xz;
	vec2 uv1 = p * 0.045 + vec2(wl_time * 0.011, wl_time * 0.007);
	vec2 uv2 = p * 0.11 + vec2(-wl_time * 0.017, wl_time * 0.013);
	vec3 r1 = texture(ripple_normal, uv1).xyz * 2.0 - 1.0;
	vec3 r2 = texture(ripple_normal, uv2).xyz * 2.0 - 1.0;
	vec2 ripple = (r1.xy + r2.xy * 0.7) * ripple_strength;

	vec3 n_world = normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz);
	n_world = normalize(n_world + vec3(ripple.x, 0.0, ripple.y));
	NORMAL = normalize((VIEW_MATRIX * vec4(n_world, 0.0)).xyz);

	vec3 view_dir = normalize(world_pos - CAMERA_POSITION_WORLD);
	float cos_v = clamp(dot(-view_dir, n_world), 0.0, 1.0);
	float fresnel = 0.02 + 0.98 * pow(1.0 - cos_v, 5.0);

	// Shallows: tidal shelves under Bellwatch and Millhaven, and the cliff foot.
	float sh = max(shelf(shelf_a, p), shelf(shelf_b, p));
	float cliff_foot = smoothstep(cliff_radius - 14.0, cliff_radius - 2.0, length(p));
	sh = max(sh, cliff_foot * 0.7);
	float rocks = texture(foam_noise, p * 0.06).r;
	vec3 body = mix(deep_color.rgb, shallow_color.rgb, sh);
	body = mix(body, rock_color.rgb, sh * smoothstep(0.55, 0.72, rocks) * 0.8);

	vec3 refl_dir = reflect(view_dir, n_world);
	refl_dir.y = abs(refl_dir.y);
	vec3 sky = dusk_sky(refl_dir);

	// Crest foam, broken up by noise; faint, a calm evening.
	float f_n = texture(foam_noise, p * 0.21 + vec2(wl_time * 0.02, 0.0)).r;
	float foam = smoothstep(0.30, 0.46, crest + f_n * 0.12) * smoothstep(0.55, 0.8, f_n) * 0.6;

	// Light that scatters through thin crests toward the sun.
	float toward_sun = pow(max(dot(view_dir, wl_sun_dir * vec3(1.0, 0.0, 1.0)), 0.0), 3.0);
	vec3 scatter = wl_lin(vec3(0.20, 0.55, 0.48)) * smoothstep(0.0, 0.35, crest) * toward_sun * 0.35;

	ALBEDO = mix(body * (1.0 - fresnel), vec3(0.85, 0.86, 0.90), foam * 0.8);
	ROUGHNESS = mix(0.09, 0.7, foam);
	METALLIC = 0.0;
	SPECULAR = 0.6;
	EMISSION = sky * fresnel * (1.0 - foam) + scatter + body * 0.06;
}
