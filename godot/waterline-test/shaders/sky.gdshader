shader_type sky;
// Coral dusk with streaked clouds lit from below by a low sun. No TIME: a static sky
// lets Godot bake the radiance once instead of every frame.

#include "res://shaders/dusk.gdshaderinc"

uniform sampler2D cloud_noise : repeat_enable, filter_linear_mipmap;
uniform float sun_disc_size = 0.034;
uniform float sun_energy = 7.0;

void sky() {
	vec3 d = EYEDIR;
	vec3 c = dusk_sky(d);
	float sd = dot(d, wl_sun_dir);

	if (d.y > 0.0) {
		vec2 uv = d.xz / (d.y + 0.10);
		vec2 cuv = vec2(uv.x * 0.055, uv.y * 0.16);
		float n = texture(cloud_noise, cuv).r * 0.65 + texture(cloud_noise, cuv * 2.7 + 0.31).r * 0.35;
		float band = smoothstep(0.02, 0.10, d.y) * (1.0 - smoothstep(0.30, 0.65, d.y));
		float cover = smoothstep(0.50, 0.78, n) * band;
		float toward = pow(max(sd, 0.0), 3.0);
		vec3 lit = wl_lin(vec3(1.0, 0.63, 0.52)) * (0.9 + toward * 1.6);
		vec3 shade = wl_lin(vec3(0.42, 0.31, 0.50));
		float rim = smoothstep(0.60, 0.70, n) - smoothstep(0.72, 0.86, n);
		vec3 cloud = mix(lit, shade, smoothstep(0.62, 0.9, n) * 0.85);
		cloud += wl_lin(vec3(1.0, 0.78, 0.55)) * rim * toward * 1.4;
		c = mix(c, cloud, cover * 0.85);
	}

	if (!AT_CUBEMAP_PASS) {
		float disc = smoothstep(cos(sun_disc_size), cos(sun_disc_size * 0.92), sd);
		// Haze dims the lower edge of the disc where it nears the cliffs.
		disc *= smoothstep(-0.01, 0.03, d.y);
		c = mix(c, wl_lin(vec3(1.0, 0.80, 0.58)) * sun_energy, disc);
	}
	COLOR = c;
}
