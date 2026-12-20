use bevy::{
    asset::io::embedded::EmbeddedAssetRegistry,
    camera::{Exposure, RenderTarget},
    post_process::{bloom::Bloom, effect_stack::Vignette},
    core_pipeline::tonemapping::Tonemapping, input::mouse::AccumulatedMouseMotion,
    prelude::*, reflect::TypePath, render::render_resource::{AsBindGroup, TextureFormat}, shader::ShaderRef,
};

#[unsafe(no_mangle)]
pub extern "C" fn main_rs() {
    run();
}

pub fn run() {
    let mut app = App::new();
    app.add_plugins(DefaultPlugins.set(WindowPlugin {
        primary_window: Some(Window {
            title: "Bellwatch at dusk".into(),
            resolution: (393, 852).into(),
            ..default()
        }),
        ..default()
    }));
    // Direct launches from the external target directory have no adjacent assets/.
    let assets = app.world().resource::<EmbeddedAssetRegistry>();
    assets.insert_asset("assets/water.wgsl".into(), "water.wgsl".as_ref(),
        include_bytes!("../assets/water.wgsl"));
    assets.insert_asset("assets/trawler.glb".into(), "trawler.glb".as_ref(),
        include_bytes!("../assets/trawler.glb"));
    app.add_plugins(MaterialPlugin::<Dusk>::default())
        .insert_resource(ClearColor(Color::linear_rgb(0.30, 0.16, 0.30)))
        .insert_resource(GlobalAmbientLight {
            color: Color::srgb(0.75, 0.75, 1.0),
            brightness: 420.0,
            ..default()
        })
        .add_systems(Startup, (setup, shoreline))
        .add_systems(Update, (look, sail, frame_stats, auto_shot))
        .run();
}

/// With BELLWATCH_SHOT=/path/prefix, saves a PNG at 6 s and 12 s and exits at 13 s.
fn auto_shot(
    mut commands: Commands, time: Res<Time>, mut done: Local<u8>, mut exit: MessageWriter<AppExit>,
    mut target: Single<&mut RenderTarget, With<Camera3d>>, window: Single<&Window>,
    mut images: ResMut<Assets<Image>>, mut capture: Local<Option<Handle<Image>>>,
) {
    use bevy::render::view::screenshot::{save_to_disk, Screenshot};
    let Ok(prefix) = std::env::var("BELLWATCH_SHOT") else { return };
    let t = time.elapsed_secs();
    // Warm the sRGB output pipeline before capturing, independent of the Metal drawable.
    let image = capture.get_or_insert_with(|| images.add(Image::new_target_texture(
        window.physical_width(), window.physical_height(), TextureFormat::Rgba8UnormSrgb, None,
    )));
    let until_shot = 6.0 * (*done as f32 + 1.0) - t;
    if *done < 2 && until_shot < 0.5 {
        if !matches!(**target, RenderTarget::Image(_)) {
            **target = RenderTarget::Image(image.clone().into());
        }
    } else if matches!(**target, RenderTarget::Image(_)) {
        **target = RenderTarget::default();
    }
    if *done < 2 && until_shot <= 0.0 {
        *done += 1;
        commands
            .spawn(Screenshot::image(image.clone()))
            .observe(save_to_disk(format!("{prefix}-{}.png", *done)));
    }
    if t > 13.0 {
        exit.write(AppExit::Success);
    }
}

#[derive(Asset, TypePath, AsBindGroup, Debug, Clone)]
struct Dusk {
    #[uniform(0)]
    // Time, surface (sea 0, sky 1, falls 2, halos 3), boat x and z.
    scene: Vec4,
    #[uniform(1)]
    heading: Vec2,
}

impl Material for Dusk {
    fn alpha_mode(&self) -> AlphaMode {
        if self.scene.y >= 2. { AlphaMode::Premultiplied } else { AlphaMode::Opaque }
    }
    fn vertex_shader() -> ShaderRef { "embedded://water.wgsl".into() }
    fn fragment_shader() -> ShaderRef { Self::vertex_shader() }
    fn enable_prepass() -> bool { false }
    fn enable_shadows() -> bool { false }
}

#[derive(Component)]
struct Boat;
#[derive(Component)]
struct Puff(f32);

fn setup(
    mut commands: Commands, server: Res<AssetServer>, mut meshes: ResMut<Assets<Mesh>>,
    mut dusk: ResMut<Assets<Dusk>>, mut materials: ResMut<Assets<StandardMaterial>>,
) {
    commands.spawn((
        Camera3d::default(), bevy::camera::Hdr, Msaa::Off, Tonemapping::AcesFitted,
        Exposure { ev100: 8.5 },
        Bloom { intensity: 0.115, max_mip_dimension: 512, ..Bloom::OLD_SCHOOL },
        Vignette { intensity: 0.23, radius: 0.74, smoothness: 1.6, edge_compensation: 1., ..default() },
        Projection::Perspective(PerspectiveProjection {
            fov: 56_f32.to_radians(), ..default()
        }),
        DistanceFog {
            color: Color::srgb(0.41, 0.43, 0.62),
            directional_light_color: Color::linear_rgba(1., 0.72, 0.54, 0.014),
            directional_light_exponent: 62.,
            falloff: FogFalloff::Atmospheric {
                extinction: Vec3::new(0.018, 0.016, 0.014),
                inscattering: Vec3::new(0.014, 0.016, 0.019),
            },
        },
        Transform::from_xyz(0., 2., 16.),
    ));
    commands.spawn((
        DirectionalLight {
            illuminance: 6500.,
            color: Color::srgb(1., 0.63, 0.38),
            ..default()
        },
        Transform::from_xyz(0.052, 0.081, -1.).looking_at(Vec3::ZERO, Vec3::Y),
    ));

    let mut sky = Sphere::new(230.).mesh().uv(32, 16);
    sky.invert_winding().unwrap();
    let sea = Plane3d::default().mesh().size(180., 180.).subdivisions(180).build();
    for (mesh, flag) in [(sky, 1.), (sea, 0.)] {
        commands.spawn((
            Mesh3d(meshes.add(mesh)),
            MeshMaterial3d(dusk.add(Dusk {
                scene: Vec4::new(0., flag, 0., 0.), heading: Vec2::X,
            })),
        ));
    }
    commands.spawn((
        Boat, WorldAssetRoot(server.load(GltfAssetLabel::Scene(0).from_asset("embedded://trawler.glb"))),
        Transform::default(),
    ));
    let puff = meshes.add(Sphere::new(1.).mesh().ico(1).unwrap());
    for i in 0..10 {
        commands.spawn((
            Puff(i as f32 * 0.4), Mesh3d(puff.clone()),
            MeshMaterial3d(materials.add(StandardMaterial {
                base_color: Color::srgba(0.43, 0.42, 0.49, 0.5),
                alpha_mode: AlphaMode::Blend, unlit: true, ..default()
            })),
        ));
    }
}

// Bake static strips into world space so each effect needs just one draw.
fn strips(rects: impl IntoIterator<Item = (Vec3, f32, f32)>) -> Mesh {
    rects.into_iter().map(|(center, w, h)| {
        Mesh::from(Rectangle::new(w, h)).translated_by(center)
    }).reduce(|mut mesh, next| {
        mesh.merge(&next).unwrap();
        mesh
    }).unwrap()
}

fn shoreline(
    mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>,
    mut mats: ResMut<Assets<StandardMaterial>>, mut dusk: ResMut<Assets<Dusk>>,
) {
    let cube = meshes.add(Cuboid::default());
    let glow = meshes.add(Sphere::new(0.15).mesh().uv(10, 6));
    let wood = mats.add(Color::srgb(0.28, 0.15, 0.11));
    let iron = mats.add(Color::srgb(0.085, 0.075, 0.11));
    let roof = mats.add(Color::srgb(0.53, 0.12, 0.06));
    let brass = mats.add(Color::srgb(0.92, 0.52, 0.16));
    let basalt = mats.add(Color::srgb(0.13, 0.12, 0.20));
    let pine = mats.add(Color::srgb(0.065, 0.16, 0.16));
    let fir = meshes.add(Cone::new(0.25, 1.).mesh().resolution(6));
    let windows = mats.add(StandardMaterial {
        emissive: LinearRgba::rgb(4.2, 1.55, 0.29), ..default()
    });
    let mut trees = Vec::new();
    let mut falls = Vec::new();
    let light = mats.add(StandardMaterial {
        emissive: LinearRgba::rgb(16., 5.8, 0.95), ..default()
    });
    let mut block = |mat: &Handle<StandardMaterial>, x, y, z, w, h, d, tilt| {
        commands.spawn((
            Mesh3d(cube.clone()), MeshMaterial3d(mat.clone()),
            Transform::from_xyz(x, y, z).with_scale(Vec3::new(w, h, d))
                .with_rotation(Quat::from_rotation_z(tilt)),
        ));
    };

    // A paler, more distant ridge steps down toward the sun.
    for side in [-1., 1.] {
        for i in 0..12 {
            let k = i as f32;
            let h = 3. + k * 1.95 + 1.7 * (k * 2.3 + side).sin();
            block(&basalt, 4. + side * (6. + k * 3.), h * 0.5 - 1., -87., 5., h, 7., side * 0.19);
        }
        for i in 0..18 {
            let k = i as f32;
            let h = 9. + k * 1.3 + 3. * (k * 2.7).sin();
            let x = 2. + side * (11. + 2.6 * k);
            let z = -61. + k * 2.1;
            block(&basalt, x, h * 0.5 - 1., z, 5., h, 9., -side * 0.12);
            block(&basalt, x, 0., z + 5., 6., h * 0.32, 5., 0.22);
            for j in 0..5 {
                let dx = j as f32 - 2.;
                let size = 1.3 + 0.85 * (1. + (k * 4.7 + dx * 1.7 + side).sin());
                trees.push((Vec3::new(x + dx + side * h * 0.06, h - 1.3 - side * dx * 0.12, z), size));
            }
            // Step the inner cascades into the gap between tower and frame edge.
            if i == 0 {
                let lip = x - side * 3.;
                block(&basalt, lip, 3.45, z, 3.8, 8.9, 8.8, -side * 0.06);
                falls.push((Vec3::new(lip, 3.92, z + 4.52), 1.14, 7.84));
                falls.push((Vec3::new(lip + side * 0.87, 3.88, z + 4.52), 0.31, 7.76));
            } else if i == 3 || i == 7 {
                for (dx, width) in [(-0.72, 0.19), (0., 1.08), (0.82, 0.32)] {
                    let top = h - 1.14 - side * dx * 0.12;
                    falls.push((Vec3::new(x + side * h * 0.06 + dx, top * 0.5, z + 4.58), width, top));
                }
            }
        }
    }
    // The lamp line recedes from the tower to the far shore.
    block(&basalt, 7., 0., -48., 17., 4., 14., 0.08);
    block(&basalt, 15., 0., -53., 12., 8., 12., 0.17);
    for (x, z) in [(2., -45.), (5.6, -47.), (9.3, -44.), (12.8, -45.), (16., -43.)] {
        let y = 2. + (x - 7.) * 0.08;
        block(&wood, x, y + 0.92, z, 2.85, 2.3, 2.6, 0.);
        for s in [-1., 1.] {
            block(&roof, x + s * 0.82, y + 2.36, z, 2.07, 0.24, 3.2, -s * 0.58);
            block(&windows, x + s * 0.68, y + 1.22, z + 1.32, 0.44, 0.68, 0.08, 0.);
        }
        block(&iron, x + 0.86, y + 2.67, z, 0.4, 1.52, 0.46, 0.);
        trees.push((Vec3::new(x - 1.7, y - 0.2, z - 1.), 3.8 + x.sin()));
    }
    let pier = |k: f32| (-4.6 + k * 0.15, -15. - k * 0.42);
    for i in 0..64 {
        let (x, z) = pier(i as f32);
        block(&wood, x, 1., z, 2.6, 0.18, 0.40, 0.);
        if i % 5 == 0 {
            for dx in [-1., 1.] {
                block(&iron, x + dx, 0.34, z, 0.24, 2., 0.24, 0.);
            }
        }
    }
    let (x, z) = pier(0.);
    for dx in [-1.1, 1.1] {
        for dz in [-1.1, 1.1] {
            block(&wood, x + dx, 3., z + dz, 0.24, 8., 0.24, 0.);
        }
        block(&roof, x + dx * 0.76, 7.5, z, 2.22, 0.26, 3.5, -dx * 0.58);
        block(&wood, x, 2.6, z + dx, 0.15, 3.6, 0.16, dx * 0.62);
    }
    for y in [1., 4.3, 6.9] {
        block(&wood, x, y, z, 3.1, 0.24, 3.1, 0.);
    }
    block(&iron, x, 6.55, z, 0.18, 0.8, 0.18, 0.);
    let lamps = [5., 14., 23., 32., 41., 50.].map(|k| {
        let (x, z) = pier(k);
        Vec3::new(x + 1.14, 3., z)
    });
    for p in lamps {
        block(&iron, p.x, 1.95, p.z, 0.09, 1.9, 0.09, 0.);
        block(&roof, p.x, 3.17, p.z, 0.42, 0.08, 0.42, 0.);
    }
    for (base, size) in trees {
        commands.spawn((Mesh3d(fir.clone()), MeshMaterial3d(pine.clone()),
            Transform::from_translation(base + Vec3::Y * size * 0.5).with_scale(Vec3::splat(size))));
    }
    let halos = strips(lamps.map(|p| (p + Vec3::Z * 0.18, 2.4, 2.4)));
    for (mesh, flag) in [(strips(falls), 2.), (halos, 3.)] {
        commands.spawn((Mesh3d(meshes.add(mesh)), MeshMaterial3d(dusk.add(Dusk {
            scene: Vec4::new(0., flag, 0., 0.), heading: Vec2::ZERO,
        }))));
    }
    for (r, h, y) in [(0.45, 0.94, 5.88), (0.66, 0.18, 5.36), (0.13, 0.3, 5.13)] {
        commands.spawn((
            Mesh3d(meshes.add(Cylinder::new(r, h))), MeshMaterial3d(brass.clone()),
            Transform::from_xyz(x, y, z),
        ));
    }
    for p in lamps {
        commands.spawn((
            Mesh3d(glow.clone()), MeshMaterial3d(light.clone()),
            PointLight { intensity: 17000., range: 5., color: Color::srgb(1., 0.48, 0.14), ..default() },
            Transform::from_translation(p),
        ));
    }
}

fn look(
    time: Res<Time>, buttons: Res<ButtonInput<MouseButton>>, motion: Res<AccumulatedMouseMotion>,
    touches: Res<Touches>, mut offset: Local<Vec2>, mut camera: Single<&mut Transform, With<Camera3d>>,
) {
    let t = time.elapsed_secs();
    let dt = time.delta_secs();
    if let Some(touch) = touches.iter().next() {
        *offset -= touch.delta() * 0.0025;
    } else if buttons.pressed(MouseButton::Left) {
        *offset -= motion.delta * 0.0025;
    } else {
        *offset *= (-2.3 * dt).exp();
    }
    *offset = offset.clamp(Vec2::new(-0.65, -0.32), Vec2::new(0.65, 0.36));
    let orbit = Quat::from_rotation_y(0.044 * (t * 0.16).sin());
    camera.translation = orbit * Vec3::new(0., 2.25 + 0.09 * (t * 0.7).sin(), 16.);
    camera.rotation = orbit * Quat::from_euler(EulerRot::YXZ, offset.x,
        offset.y + 0.012 + 0.0025 * (0.81 * t).sin(), 0.004 * (0.61 * t).sin());
}

fn course(t: f32) -> Transform {
    let (s, c) = (0.116 * t).sin_cos();
    Transform::from_xyz(0.45 + 2.45 * s, -0.57 + 0.05 * (2. * t).sin(), 5. * c - 6.)
        .with_rotation(Quat::from_rotation_y((5. * s).atan2(2.45 * c)))
        .with_scale(Vec3::splat(0.73))
}

fn sail(
    time: Res<Time>, mut boat: Single<&mut Transform, With<Boat>>,
    mut puffs: Query<(&Puff, &mut Transform, &MeshMaterial3d<StandardMaterial>), Without<Boat>>,
    mut materials: ResMut<Assets<StandardMaterial>>, mut dusk: ResMut<Assets<Dusk>>,
) {
    let t = time.elapsed_secs();
    **boat = course(t);
    for (_, mat) in dusk.iter_mut() {
        if mat.scene.y < 3. { mat.scene.x = t; }
        if mat.scene.y == 0. {
            mat.scene = Vec4::new(t, 0., boat.translation.x, boat.translation.z);
            mat.heading = (boat.rotation * Vec3::X).xz();
        }
    }
    for (puff, mut transform, material) in &mut puffs {
        let age = (t + puff.0) % 4.;
        let stack = course(t - age).transform_point(Vec3::new(-0.35, 4.12, 0.));
        transform.translation = stack + Vec3::new(-0.42, 0.86, 0.11) * age;
        transform.scale = Vec3::splat(0.13 + age * 0.14);
        if let Some(mut mat) = materials.get_mut(&material.0) {
            mat.base_color.set_alpha(0.62 * (1. - age / 4.));
        }
    }
}

fn frame_stats(time: Res<Time<Real>>, mut frames: Local<Vec<f32>>, mut seconds: Local<f32>) {
    let dt = time.delta_secs();
    if dt == 0. { return; }
    frames.push(dt * 1000.);
    *seconds += dt;
    if *seconds >= 2. {
        frames.sort_unstable_by(f32::total_cmp);
        let n = frames.len();
        let percentile = |p: usize| frames[(n * p).div_ceil(100) - 1];
        info!("Bellwatch {:.1} FPS | p50 {:.2} ms | p95 {:.2} ms",
            n as f32 / *seconds, percentile(50), percentile(95));
        frames.clear();
        *seconds = 0.;
    }
}
