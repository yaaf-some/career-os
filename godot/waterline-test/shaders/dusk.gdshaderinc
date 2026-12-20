// Dusk palette shared by the sky and the water's reflection (Bay at Dusk, art guide B).
// wl_sun_dir points toward the sun and is set by world.gd from the Sun light.

global uniform vec3 wl_sun_dir;

vec3 wl_lin(vec3 srgb) {
	return pow(srgb, vec3(2.2));
}

vec3 dusk_sky(vec3 d) {
	vec3 zenith = wl_lin(vec3(0.14, 0.15, 0.32));
	vec3 high = wl_lin(vec3(0.36, 0.27, 0.50));
	vec3 mid = wl_lin(vec3(0.80, 0.45, 0.58));
	vec3 horizon = wl_lin(vec3(1.00, 0.62, 0.47));
	vec3 sun_col = wl_lin(vec3(1.00, 0.76, 0.52));
	float h = clamp(d.y, -0.3, 1.0);
	vec3 c = mix(horizon, mid, smoothstep(0.0, 0.10, h));
	c = mix(c, high, smoothstep(0.08, 0.34, h));
	c = mix(c, zenith, smoothstep(0.30, 0.85, h));
	float sd = max(dot(d, wl_sun_dir), 0.0);
	float low = 1.0 - smoothstep(0.0, 0.5, h) * 0.6;
	c += sun_col * (pow(sd, 6.0) * 0.45 + pow(sd, 48.0) * 0.9) * low;
	c = mix(c, horizon * 0.55, 1.0 - smoothstep(-0.2, 0.0, h));
	return c;
}
