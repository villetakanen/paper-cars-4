import * as THREE from 'three';
import type { RoadBlockPieceDefinition } from '../city/index.js';

/**
 * Keep the atlas-painted driving faces from the kit. The road shoulders belong
 * to terrain paint, so leave both the old verge and the tile foundation behind.
 */
export function extractRoadSurface(model: THREE.Object3D, piece: RoadBlockPieceDefinition): void {
  // The launch ramp is a self-contained curved surface with integral kerbs.
  if (piece.roadShape === 'jump') return;
  const sourceHeight = piece.id === 'terrain-grass' ? piece.bounds.max[1] : piece.roadSurface?.y;
  if (sourceHeight === undefined) return;
  const underpass = piece.roadShape === 'underpass';
  const [offsetX, offsetZ] = piece.modelOffsetXZ ?? [0, 0];
  // Match the precision of the anchor-relative driving polygons used to clip terrain.
  const toCatalogPrecision = (value: number, offset: number) => Math.round((value + offset) * 1e5) / 1e5 - offset;
  const sourceGeometries = new Set<THREE.BufferGeometry>();
  const point = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const [a, b, c] = point;
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  model.updateMatrixWorld(true);
  model.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh) || mesh.userData.roadFixture) return;
    const source: THREE.BufferGeometry = mesh.geometry;
    sourceGeometries.add(source);
    const target = new THREE.BufferGeometry();
    const localFromWorld = mesh.matrixWorld.clone().invert();
    const pos = source.getAttribute('position');
    const index = source.getIndex();
    const groups = source.groups.length ? source.groups : [{ start: 0, count: index?.count ?? pos.count, materialIndex: 0 }];
    const attributes = Object.entries(source.attributes).map(([name, attribute]) => ({
      name, attribute, values: [] as number[],
    }));
    let count = 0;
    for (const { start, count: size, materialIndex } of groups) {
      const first = count;
      for (let i = start; i + 2 < start + size; i += 3) {
        const indices = point.map((vertex, corner) => {
          const j = index?.getX(i + corner) ?? i + corner;
          vertex.fromBufferAttribute(pos, j).applyMatrix4(mesh.matrixWorld);
          return j;
        });
        const isDeck = point.every(({ y }) => Math.abs(y - sourceHeight) < 0.00002) &&
          ab.subVectors(b, a).cross(ac.subVectors(c, a)).y > 1e-10;
        // The covered piece also carries a roof and columns. Keep those, with
        // their clearances relative to the driving plane, and remove their base.
        const isCover = underpass && point.some(({ y }) => y > sourceHeight + 0.011);
        if (!isDeck && !isCover) continue;
        for (const [corner, j] of indices.entries()) {
          const vertex = point[corner]!;
          vertex.y = isDeck ? 0 : Math.max(0, vertex.y - sourceHeight);
          if (isDeck) {
            vertex.x = toCatalogPrecision(vertex.x, offsetX);
            vertex.z = toCatalogPrecision(vertex.z, offsetZ);
          }
          vertex.applyMatrix4(localFromWorld);
          for (const { name, attribute, values } of attributes) {
            if (name === 'position') values.push(vertex.x, vertex.y, vertex.z);
            else for (let channel = 0; channel < attribute.itemSize; channel += 1) {
              values.push(attribute.getComponent(j, channel));
            }
          }
          count += 1;
        }
      }
      if (count > first) target.addGroup(first, count - first, materialIndex);
    }
    // Keep an empty source node's materials reachable for shared texture disposal.
    for (const { name, attribute, values } of attributes) {
      target.setAttribute(name, new THREE.Float32BufferAttribute(values, attribute.itemSize));
    }
    mesh.geometry = target;
  });
  for (const geometry of sourceGeometries) geometry.dispose();
}
