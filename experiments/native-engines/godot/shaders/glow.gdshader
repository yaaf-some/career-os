shader_type spatial;
// Lit windows and lamp glass. Vertex colour is the light's colour; UV.x picks a random
// phase so each window breathes a little out of step with its neighbours.

render_mode unshaded;

global uniform float wl_time;

uniform float energy = 3.2;

void fragment() {
	float phase = UV.x * 37.0;
	float flicker = 0.9 + 0.06 * sin(wl_time * 2.3 + phase) + 0.04 * sin(wl_time * 7.1 + phase * 1.7);
	// A soft interior falloff: brighter low in the pane, like a lamp on a table.
	float inner = mix(1.15, 0.75, UV.y);
	ALBEDO = COLOR.rgb * energy * flicker * inner;
}
