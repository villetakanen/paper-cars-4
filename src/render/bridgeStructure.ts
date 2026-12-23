import * as THREE from 'three';
import { createBridgeSpans, isBridgePrism, type BridgeBox, type BridgePrism } from '../city/bridge.js';
import { getRoadBlockPiece, type GroundPoint } from '../city/catalog.js';
import { isLargeBend } from '../city/elevation.js';
import type { CityDefinition } from '../city/index.js';
import type { HeightProfile } from '../city/profile.js';
import type { GraphicStyle } from './graphicStyle.js';

/** The road model provides the painted top. These parts supply its underside and protection. */
export function createBridgeStructure(
  city: Pick<CityDefinition, 'blocks' | 'cellSize'>,
  profile: HeightProfile,
  style: GraphicStyle,
): THREE.Group {
  const structure = new THREE.Group();
  structure.name = 'bridge-structure';
  const spans = createBridgeSpans(city.blocks, city.cellSize, profile);
  if (!spans.length) return structure;

  const stone = new THREE.MeshStandardMaterial({ color: 0xc3bdb3, roughness: 0.9 });
  const girder = new THREE.MeshStandardMaterial({ color: 0x384756, roughness: 0.88 });
  const railPaint = new THREE.MeshStandardMaterial({ color: 0x567c78, roughness: 0.85 });
  const reflector = new THREE.MeshStandardMaterial({ color: 0xca623d, roughness: 0.88 });
  const materials = [stone, girder, railPaint, reflector];

  function box(
    parent: THREE.Group, name: string, bounds: BridgeBox, material: THREE.MeshStandardMaterial, openTop = false,
  ): void {
    const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
    const geometry = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ);
    // Material slot 2 is the upward face of a BoxGeometry.
    if (openTop) {
      const index = geometry.getIndex()!;
      const faces = geometry.groups.filter(({ materialIndex }) => materialIndex !== 2);
      geometry.setIndex(faces.flatMap(({ start, count }) =>
        Array.from({ length: count }, (_, i) => index.getX(start + i))));
      geometry.clearGroups();
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    // The thin planes and contrasting trim define the profiles at driving distance.
    mesh.userData.noHull = mesh.userData.noCreases = true;
    parent.add(mesh);
  }

  function surface(parent: THREE.Group, name: string, positions: number[], material: THREE.MeshStandardMaterial) {
    if (!positions.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.userData.noHull = mesh.userData.noCreases = true;
    parent.add(mesh);
  }

  function appendFace(
    out: number[], points: readonly GroundPoint[], height: BridgePrism['base'], divisions: number, top = false,
  ) {
    const [x0, z0] = points[0]!;
    const signedArea = points.reduce((area, [x, z], i) => {
      const [ex, ez] = points[(i + 1) % points.length]!;
      return area + (x - x0) * (ez - z0) - (z - z0) * (ex - x0);
    }, 0);
    const polygon = (signedArea < 0) !== top ? [...points].reverse() : points;
    const [ax, az] = polygon[0]!;
    for (let i = 1; i < polygon.length - 1; i += 1) {
      const [bx, bz] = polygon[i]!;
      const [cx, cz] = polygon[i + 1]!;
      const vertex = (u: number, v: number) => {
        const x = ax + ((bx - ax) * u + (cx - ax) * v) / divisions;
        const z = az + ((bz - az) * u + (cz - az) * v) / divisions;
        out.push(x, height(x, z), z);
      };
      for (let v = 0; v < divisions; v += 1) {
        for (let u = 0; u < divisions - v; u += 1) {
          vertex(u, v);
          vertex(u + 1, v);
          vertex(u, v + 1);
          if (u + v + 1 === divisions) continue;
          vertex(u + 1, v);
          vertex(u + 1, v + 1);
          vertex(u, v + 1);
        }
      }
    }
  }

  function appendSide(out: number[], [sx, sz]: GroundPoint, [ex, ez]: GroundPoint,
    base: BridgePrism['base'], low: number, high: number, divisions: number) {
    let x = sx, z = sz, a = base(x, z);
    for (let i = 1; i <= divisions; i += 1) {
      const nx = sx + (ex - sx) * i / divisions, nz = sz + (ez - sz) * i / divisions;
      const b = base(nx, nz);
      out.push(x, a + low, z, x, a + high, z, nx, b + high, nz,
        x, a + low, z, nx, b + high, nz, nx, b + low, nz);
      x = nx;
      z = nz;
      a = b;
    }
  }

  for (const { block, slab, shapedDeck, guardrails, pillars } of spans) {
    const group = new THREE.Group();
    group.name = 'bridge-span';
    group.userData.block = block;
    structure.add(group);
    const divisions = block.slope && isLargeBend(getRoadBlockPiece(block.pieceId)) ? 16 : 1;
    if (shapedDeck) {
      const soffit: number[] = [];
      const fascia: number[] = [];
      const { faces, edges } = shapedDeck;
      const { base, depth } = faces[0]!;
      for (const face of faces) appendFace(soffit, face.footprint, face.base, divisions);
      for (const [a, b] of edges) {
        appendSide(soffit, a, b, base, 0, 0.025, divisions);
        appendSide(fascia, a, b, base, 0.025, depth, divisions);
      }
      surface(group, 'bridge-soffit', soffit, girder);
      surface(group, 'bridge-fascia', fascia, stone);
    } else {
      box(group, 'bridge-soffit', { ...slab, maxY: slab.minY + 0.025 }, girder, true);
      box(group, 'bridge-fascia', { ...slab, minY: slab.minY + 0.025 }, stone, true);
    }
    for (const pillar of pillars) {
      const footingTop = Math.min(pillar.maxY, pillar.minY + 0.054);
      const capBottom = Math.max(footingTop, pillar.maxY - 0.034);
      const support = new THREE.Group();
      support.name = 'bridge-support';
      group.add(support);
      box(support, 'bridge-footing', { ...pillar, maxY: footingTop }, girder);
      if (capBottom > footingTop) {
        const recess = 0.006 * city.cellSize;
        box(support, 'bridge-pier', {
          minX: pillar.minX + recess, maxX: pillar.maxX - recess,
          minZ: pillar.minZ + recess, maxZ: pillar.maxZ - recess,
          minY: footingTop, maxY: capBottom,
        }, stone);
      }
      if (capBottom < pillar.maxY) box(support, 'bridge-bearing', { ...pillar, minY: capBottom }, girder);
    }

    const slabAlongX = slab.maxX - slab.minX > slab.maxZ - slab.minZ;
    for (const rail of guardrails) {
      const barrier = new THREE.Group();
      barrier.name = 'bridge-guardrail';
      group.add(barrier);
      if (isBridgePrism(rail)) {
        const { base, depth, footprint } = rail;
        const bands = [
          ['bridge-curb', 0, 0.035, stone],
          ['bridge-rail', 0.035, depth - 0.018, railPaint],
          ['bridge-rail-cap', depth - 0.018, depth, girder],
        ] as const;
        for (const [name, low, high, material] of bands) {
          const positions: number[] = [];
          for (const [i, point] of footprint.entries()) {
            appendSide(positions, point, footprint[(i + 1) % footprint.length]!, base, low, high, divisions);
          }
          if (high === depth) appendFace(positions, footprint, (x, z) => base(x, z) + depth, divisions, true);
          surface(barrier, name, positions, material);
        }
        continue;
      }
      // End rails meet the side rails between their inside faces.
      const width = rail.maxX - rail.minX;
      const depth = rail.maxZ - rail.minZ;
      const alongX = width > depth;
      const trim = alongX === slabAlongX ? 0 : Math.min(width, depth);
      const edge = alongX
        ? { ...rail, minX: rail.minX + trim, maxX: rail.maxX - trim }
        : { ...rail, minZ: rail.minZ + trim, maxZ: rail.maxZ - trim };
      box(barrier, 'bridge-curb', { ...edge, maxY: edge.minY + 0.035 }, stone);
      box(barrier, 'bridge-rail', { ...edge, minY: edge.minY + 0.035, maxY: edge.maxY - 0.018 }, railPaint);
      const low = alongX ? edge.minX : edge.minZ;
      const high = alongX ? edge.maxX : edge.maxZ;
      const inset = (high - low) * 0.14;
      const cap = (from: number, to: number, material: THREE.MeshStandardMaterial) => {
        const bounds = alongX ? { ...edge, minX: from, maxX: to } : { ...edge, minZ: from, maxZ: to };
        box(barrier, 'bridge-rail-cap', { ...bounds, minY: edge.maxY - 0.018 }, material);
      };
      cap(low, low + inset, reflector);
      cap(low + inset, high - inset, girder);
      cap(high - inset, high, reflector);
    }
  }

  style.style(structure, 'structure');
  for (const material of materials) material.dispose();
  return structure;
}
