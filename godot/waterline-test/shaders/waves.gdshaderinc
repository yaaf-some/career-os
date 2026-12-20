// Shared Gerstner swell for the ocean, wake and foam. Keep the table in step with
// scripts/waves.gd, which samples the same waves on the CPU for the boat's buoyancy.
// wl_time is a global shader uniform (project.godot [shader_globals]) set by world.gd.

global uniform float wl_time;

const float WL_G = 9.8;
// xy: direction, z: steepness, w: wavelength (m)
const vec4 WL_W[4] = {
	vec4(0.96, 0.28, 0.10, 18.0),
	vec4(0.51, 0.86, 0.085, 11.0),
	vec4(-0.37, 0.93, 0.075, 6.5),
	vec4(0.82, -0.57, 0.06, 3.7)
};

vec3 wl_gerstner(vec2 p, float t, inout vec3 tangent, inout vec3 binormal) {
	vec3 disp = vec3(0.0);
	for (int i = 0; i < 4; i++) {
		vec4 w = WL_W[i];
		vec2 d = normalize(w.xy);
		float k = 6.2831853 / w.w;
		float c = sqrt(WL_G / k);
		float f = k * (dot(d, p) - c * t);
		float a = w.z / k;
		float cf = cos(f);
		float sf = sin(f);
		disp += vec3(d.x * a * cf, a * sf, d.y * a * cf);
		tangent += vec3(-d.x * d.x * w.z * sf, d.x * w.z * cf, -d.x * d.y * w.z * sf);
		binormal += vec3(-d.x * d.y * w.z * sf, d.y * w.z * cf, -d.y * d.y * w.z * sf);
	}
	return disp;
}

// Height only, ignoring the small horizontal shift: cheap enough for fragment shaders.
float wl_height(vec2 p, float t) {
	float h = 0.0;
	for (int i = 0; i < 4; i++) {
		vec4 w = WL_W[i];
		vec2 d = normalize(w.xy);
		float k = 6.2831853 / w.w;
		float c = sqrt(WL_G / k);
		h += (w.z / k) * sin(k * (dot(d, p) - c * t));
	}
	return h;
}
