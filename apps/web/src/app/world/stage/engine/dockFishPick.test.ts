import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Raycaster,
  Vector2,
} from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { pickDockFish } from './dockFishPick';

describe('actual receiving-table mesh raycast', () => {
  it('selects visible B not nearest slot and stops at opaque foreground', () => {
    const camera = new PerspectiveCamera(60, 1, 0.1, 20);
    camera.position.set(0, 0, 4);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const group = new Group();
    const geometry = new BoxGeometry(0.8, 0.8, 0.4);
    const mat = new MeshBasicMaterial();
    const a = new Mesh(geometry, mat);
    a.name = 'dock_fish_1';
    a.position.x = -0.85;
    const b = new Mesh(geometry, mat);
    b.name = 'dock_fish_2';
    const wall = new Mesh(geometry, mat);
    wall.name = 'dock_station_haul';
    wall.position.z = 0.8;
    group.add(a, b, wall);
    group.updateMatrixWorld(true);
    const ray = new Raycaster();
    const ndc = new Vector2(0, 0);
    expect(pickDockFish(ray, ndc, camera, [a, b, wall])).toBeNull();
    wall.visible = false;
    expect(pickDockFish(ray, ndc, camera, [a, b, wall])).toBe(1);
    b.visible = false;
    expect(pickDockFish(ray, ndc, camera, [a, b, wall])).toBeNull();
    group.visible = false;
    b.visible = true;
    expect(pickDockFish(ray, ndc, camera, [a, b, wall])).toBeNull();
    geometry.dispose();
    mat.dispose();
  });
});
