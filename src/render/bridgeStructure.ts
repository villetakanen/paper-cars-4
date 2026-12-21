import * as THREE from 'three';
import { createBridgeSpans, type BridgeBox } from '../city/bridge.js';
import type { CityDefinition } from '../city/index.js';
import type { HeightProfile } from '../city/profile.js';
import type { GraphicStyle } from './graphicStyle.js';

/** The road model provides the painted top. These parts supply its underside and protection. */
export function createBridgeStructure(
  city: Pick<CityDefinition, 'blocks' | 'cellSize'>,
  profile: HeightProfile,
  style: GraphicStyle,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'bridge-structure';
  const spans = createBridgeSpans(city.blocks, city.cellSize, profile);
  if (!spans.length) return group;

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

  for (const { slab, guardrails, pillars } of spans) {
    box(group, 'bridge-soffit', { ...slab, maxY: slab.minY + 0.025 }, girder, true);
    box(group, 'bridge-fascia', { ...slab, minY: slab.minY + 0.025 }, stone, true);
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
      // End rails meet the side rails between their inside faces.
      const width = rail.maxX - rail.minX;
      const depth = rail.maxZ - rail.minZ;
      const alongX = width > depth;
      const trim = alongX === slabAlongX ? 0 : Math.min(width, depth);
      const edge = alongX
        ? { ...rail, minX: rail.minX + trim, maxX: rail.maxX - trim }
        : { ...rail, minZ: rail.minZ + trim, maxZ: rail.maxZ - trim };
      const barrier = new THREE.Group();
      barrier.name = 'bridge-guardrail';
      group.add(barrier);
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

  style.style(group, 'structure');
  for (const material of materials) material.dispose();
  return group;
}
