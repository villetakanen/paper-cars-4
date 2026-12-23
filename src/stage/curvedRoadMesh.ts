import * as THREE from 'three';
import { getRoadBlockPiece, type GroundPoint } from '../city/catalog.js';
import { HEIGHT_STEP, largeBendFraction, largeBendOrigin, largeBendRise } from '../city/elevation.js';
import type { PlacedRoadBlock } from '../city/grid.js';

const originalGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const cachedGrades = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();

function subdivide(source: THREE.BufferGeometry, divisions: number): THREE.BufferGeometry {
  const target = new THREE.BufferGeometry();
  const position = source.getAttribute('position');
  const index = source.getIndex();
  const attributes = Object.entries(source.attributes).map(([name, attribute]) => ({
    name, attribute, values: [] as number[],
  }));
  const groups = source.groups.length ? source.groups : [{ start: 0, count: index?.count ?? position.count, materialIndex: 0 }];
  const triangles: number[] = [];
  let vertex = 0;
  for (const { start, count, materialIndex } of groups) {
    const first = triangles.length;
    for (let i = start; i + 2 < start + count; i += 3) {
      const a = index?.getX(i) ?? i;
      const b = index?.getX(i + 1) ?? i + 1;
      const c = index?.getX(i + 2) ?? i + 2;
      for (let row = 0; row <= divisions; row += 1) {
        const width = divisions - row;
        const v = row / divisions;
        for (let col = 0; col <= width; col += 1) {
          const u = col / divisions;
          for (const { attribute, values } of attributes) {
            for (let channel = 0; channel < attribute.itemSize; channel += 1) {
              values.push((1 - u - v) * attribute.getComponent(a, channel)
                + u * attribute.getComponent(b, channel) + v * attribute.getComponent(c, channel));
            }
          }
          if (col < width) triangles.push(vertex, vertex + 1, vertex + width + 1);
          if (col + 1 < width) triangles.push(vertex + 1, vertex + width + 2, vertex + width + 1);
          vertex += 1;
        }
      }
    }
    if (triangles.length > first) target.addGroup(first, triangles.length - first, materialIndex);
  }
  target.setIndex(triangles);
  for (const { name, attribute, values } of attributes) {
    target.setAttribute(name, new THREE.Float32BufferAttribute(values, attribute.itemSize));
  }
  return target;
}

function deform(
  geometry: THREE.BufferGeometry, relative: THREE.Matrix4, modelOffset: GroundPoint, origin: GroundPoint, rise: number,
): void {
  const inverse = relative.clone().invert();
  const toBendNormal = new THREE.Matrix3().getNormalMatrix(relative);
  const fromBendNormal = new THREE.Matrix3().getNormalMatrix(inverse);
  const point = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const centeredGrade = largeBendFraction(origin, ...modelOffset);
  for (let i = 0; i < positions.count; i += 1) {
    point.fromBufferAttribute(positions, i).applyMatrix4(relative);
    const x = point.x + modelOffset[0], z = point.z + modelOffset[1];
    point.y += rise * (largeBendFraction(origin, x, z) - centeredGrade);
    point.applyMatrix4(inverse);
    positions.setXYZ(i, point.x, point.y, point.z);
    if (!normals) continue;
    // Apply the differential of the grade to the original surface normal.
    const u = x - origin[0], v = origin[1] - z;
    const angularSlope = u > 0 && v > 0 ? rise / (Math.PI / 2 * (u * u + v * v)) : 0;
    direction.fromBufferAttribute(normals, i).applyMatrix3(toBendNormal);
    direction.x -= v * angularSlope * direction.y;
    direction.z -= u * angularSlope * direction.y;
    direction.applyMatrix3(fromBendNormal).normalize();
    normals.setXYZ(i, direction.x, direction.y, direction.z);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/**
 * Grade the existing atlas-painted deck. Subdivision keeps the interpolated
 * mesh close to the angular height used by tyres even on long kit triangles.
 */
export function gradeCurvedRoadMesh(object: THREE.Object3D, block: PlacedRoadBlock, cellSize: number): boolean {
  const piece = getRoadBlockPiece(block.pieceId);
  const origin = largeBendOrigin(piece);
  if (!origin) return false;
  const modelOffset = piece?.modelOffsetXZ ?? [0, 0];
  const rise = block.slope ? largeBendRise(block) * HEIGHT_STEP / cellSize : 0;
  function visit(child: THREE.Object3D, relative: THREE.Matrix4): void {
    if (child instanceof THREE.Mesh) {
      const current: THREE.BufferGeometry = child.geometry;
      const source = originalGeometries.get(current) ?? current;
      if (!rise) {
        child.geometry = source;
      } else {
        let grades = cachedGrades.get(source);
        if (!grades) {
          const variants = new Map<string, THREE.BufferGeometry>();
          grades = variants;
          cachedGrades.set(source, variants);
          // Placed pieces and ghosts borrow variants from the same template.
          const release = () => {
            for (const geometry of variants.values()) geometry.dispose();
            variants.clear();
            source.removeEventListener('dispose', release);
            cachedGrades.delete(source);
          };
          source.addEventListener('dispose', release);
        }
        const key = `${block.pieceId}:${rise}:${relative.elements.join(',')}`;
        let geometry = grades.get(key);
        if (!geometry) {
          geometry = subdivide(source, child.userData.roadFixture ? 4 : 16);
          deform(geometry, relative, modelOffset, origin!, rise);
          grades.set(key, geometry);
          originalGeometries.set(geometry, source);
        }
        child.geometry = geometry;
      }
    }
    for (const part of child.children) {
      if (part.matrixAutoUpdate) part.updateMatrix();
      visit(part, new THREE.Matrix4().multiplyMatrices(relative, part.matrix));
    }
  }
  visit(object, new THREE.Matrix4());
  return true;
}
