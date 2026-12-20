// Prefix of Bevy 0.20's View. Both meshes have identity world transforms.
struct View {
    clip_from_world: mat4x4f,
    other_matrices: array<mat4x4f, 6>,
    eye: vec3f,
}
@group(0) @binding(0) var<uniform> view: View;
@group(3) @binding(0) var<uniform> scene: vec4f;
@group(3) @binding(1) var<uniform> heading: vec2f;

struct Surface {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
}

@vertex
fn vertex(@location(0) position: vec3f) -> Surface {
    var p = position;
    if scene.y < 0.5 {
        let t = scene.x;
        p.y += 0.065 * sin(dot(p.xz, vec2f(0.65, 1.24)) + t * 1.5)
             + 0.046 * sin(dot(p.xz, vec2f(-1.4, 0.86)) - t * 1.1)
             + 0.022 * sin(p.z * 2.2 + t * 2.4);
    }
    return Surface(view.clip_from_world * vec4f(p, 1.), p);
}

@fragment
fn fragment(in: Surface) -> @location(0) vec4f {
    let ray = normalize(in.world - view.eye);
    let sun = normalize(vec3f(0.052, 0.081, -1.));
    let gold = vec3f(1., 0.41, 0.095);
    let mist = vec3f(0.155, 0.133, 0.34);
    if scene.y > 0.5 {
        let d = distance(ray, sun);
        let rim = mix(mist, vec3f(0.81, 0.27, 0.15), smoothstep(-0.02, 0.068, ray.y));
        let sky = mix(rim, vec3f(0.083, 0.047, 0.22), smoothstep(0.04, 0.43, ray.y));
        let glow = 0.62 * exp(-12. * d) + 4. * (1. - smoothstep(0.038, 0.040, d));
        return vec4f(sky + gold * glow, 1.);
    }

    let p = in.world.xz;
    let t = scene.x;
    let ripple = sin(8. * p.y + 1.9 * t + sin(3. * p.x - t))
               + sin(dot(p, vec2f(3.1, 16.)) - 2.4 * t);
    let alignment = abs(ray.x - sun.x + 0.028 * ripple);
    let band = 1. - smoothstep(0., 0.094, alignment);
    let glitter = band * (0.11 + 2.5 * smoothstep(1., 1.85, ripple));
    let teal = vec3f(0.008, 0.064, 0.081) * (1. + 0.18 * ripple + in.world.y * 3.);
    let haze = 1. - exp(-0.015 * distance(view.eye, in.world));
    var color = mix(teal, mist, haze) + gold * glitter * (1. + ray.y);

    let delta = p - scene.zw;
    let aft = -dot(delta, heading);
    let side = abs(dot(delta, vec2f(-heading.y, heading.x)));
    let trail = smoothstep(-2.6, -0.3, aft) * (1. - smoothstep(1., 9., aft));
    let edge = abs(side - (1.03 + 0.22 * aft + ripple * 0.12));
    let foam = trail * (1. - smoothstep(0.02, 0.47, edge)) * (0.61 + ripple * 0.18);
    return vec4f(mix(color, vec3f(0.59, 0.85, 0.85), foam), 1.);
}
