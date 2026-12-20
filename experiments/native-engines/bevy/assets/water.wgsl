// Prefix of Bevy 0.20's View. All meshes have identity world transforms.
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
    @location(1) uv: vec2f,
}

@vertex
fn vertex(@location(0) position: vec3f, @location(2) uv: vec2f) -> Surface {
    var p = position;
    if scene.y < 0.5 {
        let t = scene.x;
        p.y += 0.065 * sin(dot(p.xz, vec2f(0.65, 1.24)) + t * 1.5)
             + 0.046 * sin(dot(p.xz, vec2f(-1.4, 0.86)) - t * 1.1)
             + 0.022 * sin(p.z * 2.2 + t * 2.4);
    }
    return Surface(view.clip_from_world * vec4f(p, 1.), p, uv);
}

fn hash(p: vec2f) -> f32 {
    var q = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn noise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2f(1., 0.)), u.x),
               mix(hash(i + vec2f(0., 1.)), hash(i + 1.), u.x), u.y);
}

@fragment
fn fragment(in: Surface) -> @location(0) vec4f {
    let ray = normalize(in.world - view.eye);
    let sun = normalize(vec3f(0.052, 0.081, -1.));
    let gold = vec3f(1., 0.41, 0.095);
    let t = scene.x;
    let d = distance(ray, sun);
    let mist = vec3f(0.14, 0.155, 0.34) + gold * (0.17 * exp(-25. * d * d));
    if scene.y > 2.5 {
        // Zero alpha with premultiplied blending adds only radiance.
        let v = in.uv - 0.5;
        let r2 = dot(v, v);
        return vec4f(gold * (0.38 * exp(-28. * r2) + 1.2 * exp(-155. * r2)), 0.);
    }
    if scene.y > 1.5 {
        let x = in.world.x;
        let y = in.world.y;
        let flow = noise(vec2f(x * 6., y * 0.54 + t * 2.8));
        let streak = sin(18. * x + 2. * flow + 0.4 * sin(y + t * 4.));
        let edge = min(in.uv.x, 1. - in.uv.x);
        let spray = 1. - smoothstep(0., 2.4, y);
        let a = smoothstep(0., 0.19, edge) * (0.56 + 0.28 * flow + 0.12 * streak);
        let ice = vec3f(0.42, 0.68, 0.81) * (0.63 + 0.46 * flow + 0.25 * streak + spray);
        return vec4f(mix(ice, mist, 0.54) * a, a);
    }
    // Static screen grain on the two broad gradients, without another pass.
    let grain = hash(floor(in.clip.xy)) - 0.5;
    if scene.y > 0.5 {
        let h = ray.y;
        let rim = mix(mist, vec3f(0.95, 0.34, 0.16), smoothstep(-0.024, 0.073, h));
        let rose = mix(rim, vec3f(0.33, 0.105, 0.23), smoothstep(0.06, 0.27, h));
        var sky = mix(rose, vec3f(0.042, 0.046, 0.17), smoothstep(0.17, 0.53, h));
        let q = vec2f(ray.x * 5. + t * 0.014, h * 26. + 0.7 * ray.x);
        let cloud = 0.64 * noise(q) + 0.25 * noise(q * 2.35) + 0.11 * noise(q * 5.1);
        let veil = smoothstep(0.08, 0.21, h) * smoothstep(0.36, 0.68, cloud);
        let lining = gold * (0.34 * (1. - smoothstep(0.43, 0.64, cloud)) * exp(-3. * d));
        sky = mix(sky, sky * vec3f(0.48, 0.58, 0.77) + lining + vec3f(0.031, 0.029, 0.067), veil);
        let glow = 0.86 * exp(-11. * d) + 5.5 * (1. - smoothstep(0.037, 0.039, d));
        return vec4f(sky + gold * glow + grain * 0.006, 1.);
    }

    let p = in.world.xz;
    let ripple = sin(8. * p.y + 1.9 * t + sin(3. * p.x - t))
               + sin(dot(p, vec2f(3.1, 16.)) - 2.4 * t);
    let alignment = abs(ray.x - sun.x + 0.028 * ripple);
    let band = 1. - smoothstep(0., 0.094, alignment);
    let glitter = band * (0.11 + 2.5 * smoothstep(1., 1.85, ripple));
    let chop = noise(p * vec2f(1.6, 4.) + vec2f(t * 0.27, -t * 0.6));
    let teal = vec3f(0.008, 0.077, 0.087) * (0.69 + 0.62 * chop + 0.16 * ripple + in.world.y * 3.);
    let haze = 1. - exp(-0.015 * distance(view.eye, in.world));
    var color = mix(teal, mist, haze) + gold * glitter * (1. + ray.y);
    // Intersect the reflected direction with the lamp line and pick the closest post.
    if p.y > -16. && p.x < 3. {
        let slope = ray.x / max(0.1, -ray.z) + ripple * 0.009;
        let k = clamp(round((-2.71 - view.eye.x - (view.eye.z + 17.1) * slope)
                            / max(0.1, 1.35 + 3.78 * slope)), 0., 5.);
        let depth = view.eye.z + 17.1 + k * 3.78;
        let dx = abs(view.eye.x + slope * depth + 2.71 - k * 1.35);
        let dy = abs(ray.y * depth + view.eye.y + 3. + 2. * (chop - 0.5));
        color += gold * (1. - smoothstep(0., 0.77, dx)) * (1. - smoothstep(0., 4., dy))
                 * (0.06 + 1.8 * smoothstep(0.54, 0.84, chop));
    }

    let delta = p - scene.zw;
    let aft = -dot(delta, heading);
    let side = abs(dot(delta, vec2f(-heading.y, heading.x)));
    let trail = smoothstep(-2.6, -0.4, aft) * (1. - smoothstep(2., 10., aft));
    let edge = side - (1.08 + 0.25 * aft + ripple * 0.08 + 0.36 * (chop - 0.5));
    let crest = 1. - smoothstep(0.035, 0.29, abs(edge));
    let echo = 1. - smoothstep(0., 0.19, abs(edge + 0.49));
    let churn = smoothstep(1.3, 2.6, aft) * (1. - smoothstep(0., 1.6, side))
                * smoothstep(0.31, 0.76, chop + 0.13 * sin(aft * 6. - t * 4.));
    let wake = trail * ((crest + 0.54 * echo) * (0.36 + 0.8 * chop) + churn);
    let froth = smoothstep(0.088, 0.125, in.world.y + 0.021 * ripple)
                * smoothstep(0.49, 0.78, chop) * (1. - haze);
    let foam = min(0.94, wake + 0.42 * froth);
    return vec4f(mix(color, vec3f(0.55, 0.83, 0.81), foam) + grain * 0.003, 1.);
}
