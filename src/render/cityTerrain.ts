import * as THREE from 'three';
import { gridCoordKey, isDrivableBlock, type CityDefinition } from '../city/index.js';
import type { HeightProfile } from '../city/profile.js';

export function createCityTerrain(
  city: CityDefinition,
  profile: HeightProfile,
  groundMaterial?: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'city-terrain';
  const turf: number[] = [];
  const soil: number[] = [];
  const rock: number[] = [];
  const masonry: number[] = [];
  const roads = new Set(city.blocks.filter(isDrivableBlock).map(gridCoordKey));
  const base = -0.003 * city.cellSize;

  for (const { x, z } of profile.terrainCells) {
    for (const triangle of profile.terrainTriangles(x, z)) {
      for (const vertex of triangle) turf.push(vertex.x, vertex.y + base, vertex.z);
    }
  }

  for (const { x1, z1, x2, z2, a1, a2, b1, b2, cellX, cellZ } of profile.cliffs) {
    const east = x1 === x2;
    const roadside = roads.has(gridCoordKey({ x: cellX, z: cellZ })) ||
      roads.has(gridCoordKey({ x: cellX + Number(east), z: cellZ + Number(!east) }));

    function appendFace(
      px: number, pz: number, qx: number, qz: number,
      pa: number, pb: number, qa: number, qb: number,
    ): void {
      const lowP = Math.min(pa, pb) + base;
      const lowQ = Math.min(qa, qb) + base;
      const highP = Math.max(pa, pb) + base;
      const highQ = Math.max(qa, qb) + base;
      const joinP = THREE.MathUtils.lerp(lowP, highP, 0.72);
      const joinQ = THREE.MathUtils.lerp(lowQ, highQ, 0.8);
      function strip(positions: number[], pLow: number, qLow: number, pHigh: number, qHigh: number): void {
        if (pLow < pHigh) positions.push(px, pHigh, pz, px, pLow, pz, qx, qHigh, qz);
        if (qLow < qHigh) positions.push(qx, qHigh, qz, px, pLow, pz, qx, qLow, qz);
      }
      if (roadside) strip(masonry, lowP, lowQ, highP, highQ);
      else {
        strip(rock, lowP, lowQ, joinP, joinQ);
        strip(soil, joinP, joinQ, highP, highQ);
      }
    }

    // An edge with changing high sides tapers to zero at the intersection.
    if ((a1 - b1) * (a2 - b2) < 0) {
      const t = (a1 - b1) / (a1 - b1 - a2 + b2);
      const mx = THREE.MathUtils.lerp(x1, x2, t);
      const mz = THREE.MathUtils.lerp(z1, z2, t);
      const my = THREE.MathUtils.lerp(a1, a2, t);
      appendFace(x1, z1, mx, mz, a1, b1, my, my);
      appendFace(mx, mz, x2, z2, my, my, a2, b2);
    } else {
      appendFace(x1, z1, x2, z2, a1, b1, a2, b2);
    }
  }

  function addMesh(name: string, positions: number[], material: THREE.Material): void {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    group.add(mesh);
  }

  if (turf.length) {
    addMesh('terrain-grass-facets', turf, groundMaterial ?? new THREE.MeshLambertMaterial({ color: 0x4b7454 }));
  }
  if (rock.length) addMesh('terrain-cliff-rock', rock, cliffMaterial(0x827667));
  if (soil.length) addMesh('terrain-cliff-soil', soil, cliffMaterial(0x8e6748));
  if (masonry.length) addMesh('terrain-retaining-walls', masonry, cliffMaterial(0x9b8e79));
  return group;
}

function cliffMaterial(color: number): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.12,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
}
