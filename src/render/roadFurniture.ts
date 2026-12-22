import { curveChevrons, curveLamps } from '../city/cityKitRoads.js';
import * as THREE from 'three';

export const furnitureAssets = {
  lamp: 'assets/kenney/city-kit-roads/light-curved.glb',
  rail: 'assets/kenney/city-kit-roads/road-slant-curve-barrier.glb',
  arc: 'assets/kenney/city-kit-roads/road-curve-barrier.glb',
  end: 'assets/kenney/city-kit-roads/road-straight-barrier-end.glb',
};

// Each Kenney barrier pair has two disconnected strips. Keep the valley side.
export function valleyRail(model: THREE.Object3D, side: 'arc' | 'west' | 'south') {
  const rail = model.clone(true);
  rail.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const geometry: THREE.BufferGeometry = mesh.geometry.clone();
    const pos = geometry.getAttribute('position');
    const indices = geometry.getIndex()!;
    const kept: number[] = [];
    for (let i = 0; i < indices.count; i += 3) {
      const first = indices.getX(i);
      const x = pos.getX(first), z = pos.getZ(first);
      if (side === 'arc' ? Math.hypot(x + 1, z - 1) < 1.5 : side === 'west' ? z > 0 : z < 0) {
        kept.push(first, indices.getX(i + 1), indices.getX(i + 2));
      }
    }
    geometry.setIndex(kept);
    mesh.geometry = geometry;
  });
  return rail;
}

export function passSigns(bench = true) {
  const signs = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x626e80 });
  const ink = new THREE.MeshBasicMaterial({ color: 0x172039 });
  const gold = new THREE.MeshBasicMaterial({ color: 0xffc331 });
  const post = new THREE.BoxGeometry(0.009, 0.13, 0.009);
  const plate = new THREE.BoxGeometry(0.079, 0.079, 0.005);
  const face = new THREE.PlaneGeometry(0.071, 0.071);
  const chevron = new THREE.ShapeGeometry(new THREE.Shape([
    [-20, 35], [0, 35], [24, 0], [0, -35], [-20, -35], [4, 0],
  ].map(([x, y]) => new THREE.Vector2(x! / 1000, y! / 1000))));
  const arrow = new THREE.ShapeGeometry(new THREE.Shape([
    [-14, -25], [-5, -25], [-5, 0], [7, 9], [7, 1], [23, 14], [7, 26], [7, 19], [-14, 5],
  ].map(([x, y]) => new THREE.Vector2(x! / 1000, y! / 1000))));

  function sign(x: number, y: number, z: number, yaw: number, warning = false, left = false) {
    const board = new THREE.Group();
    board.position.set(x, y, z);
    board.rotation.y = yaw;
    const pole = new THREE.Mesh(post, metal);
    pole.position.y = 0.06;
    const panel = new THREE.Mesh(plate, ink);
    panel.position.y = 0.16;
    board.add(pole, panel);
    if (warning) panel.rotation.z = Math.PI / 4;
    // Back-to-back chevrons point into the bend from either approach.
    for (const reverse of warning ? [false] : [false, true]) {
      const field = new THREE.Mesh(face, gold);
      const glyph = new THREE.Mesh(warning ? arrow : chevron, ink);
      const side = reverse ? -1 : 1;
      field.position.set(0, 0.16, side * 0.003);
      glyph.position.set(0, 0.16, side * 0.004);
      if (reverse) field.rotation.y = glyph.rotation.y = Math.PI;
      if (warning) field.rotation.z = Math.PI / 4;
      if (left || reverse) glyph.scale.x = -1;
      board.add(field, glyph);
    }
    signs.add(board);
  }
  for (const { angle, x, z } of curveChevrons) {
    const yaw = -angle - Math.PI / 2;
    if (bench) sign(-1 + 1.95 * Math.sin(angle), 0.52, 1 - 1.95 * Math.cos(angle), yaw);
    else sign(x, 0, z, yaw);
  }
  if (!bench) return signs;
  // Sampled pavement height at the GLB's x = -0.31781 section.
  sign(-3.63562, 0.13962, -0.077, -Math.PI / 2, true);
  sign(0.95, 0.13962, 3.63562, 0, true, true);
  return signs;
}

// Kept on the curve template so fixtures share the road's rotation, lifetime
// and elevation. Placement shows them only on a level cut through a bank.
export function cutFurniture(lamp: THREE.Object3D, arc: THREE.Object3D) {
  const fixtures = new THREE.Group();
  fixtures.name = 'cut-furniture';
  fixtures.visible = false;
  const rail = valleyRail(arc, 'arc');
  arc.traverse(part => { if (part instanceof THREE.Mesh) part.geometry.dispose(); });
  for (const [i, [x, z, yaw]] of curveLamps.entries()) {
    const post = i === 0 ? lamp : lamp.clone(true);
    post.position.set(x, 0, z);
    post.rotation.y = yaw;
    post.scale.setScalar(0.82);
    fixtures.add(post);
  }
  fixtures.add(rail, passSigns(false));
  fixtures.traverse(part => { part.userData.roadFixture = true; });
  return fixtures;
}
