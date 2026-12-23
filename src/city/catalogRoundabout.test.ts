import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { getPiecePlacementTransform } from '../stage/pieceRendering.js';
import { BLOCK_ROTATIONS, ROAD_BLOCK_CATALOG, type BlockRotation } from './catalog.js';
import { getPlacedRoadSurface, groundContainsPoint, rotateLocalPointXZ } from './footprints.js';
import { placeBlockAt, validateRoadNetworkConnectivity, type PlacedRoadBlock } from './grid.js';

const roundabout = ROAD_BLOCK_CATALOG['pavement-road-roundabout-assembled-grid'];
const threeExitRoundabout = ROAD_BLOCK_CATALOG['pavement-road-roundabout-assembled-grid-three'];
const approach = ROAD_BLOCK_CATALOG['empty-road-end'];
const tolerance = 1e-6;

async function load(url: string) {
  const specifier = 'node:fs/promises';
  const { readFile } = await import(/* @vite-ignore */ specifier) as {
    readFile(path: URL): Promise<Uint8Array>;
  };
  const bytes = await readFile(new URL(`../../public${url}`, import.meta.url));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
  // Decode real geometry and glTF materials in Node; only substitute the image decode.
  const loader = new GLTFLoader().register(() => ({
    name: 'test-image-decode', loadTexture: async () => new THREE.Texture(),
  }));
  const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '');
  expect(scene.children).toHaveLength(1);
  return { scene, json };
}

function place(scene: THREE.Object3D, block: PlacedRoadBlock) {
  const result = scene.clone();
  const { position, yawRadians, scale } = getPiecePlacementTransform(block.pieceId, block, block.rotation);
  result.position.set(position.x, position.y, position.z);
  result.rotation.y = yawRadians;
  result.scale.setScalar(scale);
  result.updateMatrixWorld(true);
  return result;
}

// Read horizontal asphalt triangles from the loaded asset, not the catalog data.
function asphalt(scene: THREE.Object3D): THREE.Vector3[][] {
  const result: THREE.Vector3[][] = [];
  scene.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const { index, attributes: { position } } = mesh.geometry as THREE.BufferGeometry;
    if (!position) throw new Error('Expected mesh positions');
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const p = [i, i + 1, i + 2].map((j) => new THREE.Vector3()
        .fromBufferAttribute(position, index?.getX(j) ?? j).applyMatrix4(mesh.matrixWorld));
      if (p.every(({ y }) => Math.abs(y - 0.2) < tolerance) &&
          new THREE.Triangle(p[0], p[1], p[2]).getNormal(new THREE.Vector3()).y > 0.99) result.push(p);
    }
  });
  return result;
}

function seam(triangles: THREE.Vector3[][], axis: 'x' | 'z', plane: number): number[] {
  const along = axis === 'x' ? 'z' : 'x';
  const intervals = triangles.flatMap((tri) => {
    const edges = tri.filter((p) => Math.abs(p[axis] - plane) < tolerance).map((p) => p[along]);
    return edges.length === 2 ? [[Math.min(...edges), Math.max(...edges)]] : [];
  }).sort((a, b) => a[0]! - b[0]!);
  expect(intervals.length).toBeGreaterThan(0);
  let end = intervals[0]![0]!;
  for (const [low, high] of intervals) {
    expect(low!).toBeLessThanOrEqual(end + tolerance); // The entire seam is paved, not only its endpoints.
    end = Math.max(end, high!);
  }
  return [intervals[0]![0]!, end];
}

describe('grid-fit Kenney assembled roundabout', { tags: ['geometry'] }, () => {
  let models: Awaited<ReturnType<typeof load>>[];
  let roadEnd: THREE.Object3D;

  beforeAll(async () => {
    const [four, three, end] = await Promise.all([
      load(roundabout.modelUrl), load(threeExitRoundabout.modelUrl), load(approach.modelUrl),
    ]);
    models = [four, three];
    roadEnd = end.scene;
  });

  it.each([roundabout, threeExitRoundabout])('keeps the upstream PBR inputs and footprint for $label', async (piece) => {
    const model = models[piece === roundabout ? 0 : 1]!;
    const source = await load(roundabout.modelUrl.replace('-grid.glb', '.glb'));
    for (const key of ['images', 'materials', 'samplers', 'textures']) {
      expect(model.json[key]).toEqual(source.json[key]);
    }
    const mesh = model.scene.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    expect(mesh.material.map?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(mesh.geometry.hasAttribute('uv')).toBe(true);
    const bounds = new THREE.Box3().setFromObject(model.scene, true);
    for (const axis of ['x', 'z'] as const) {
      expect(bounds.min[axis]).toBe(-0.75);
      expect(bounds.max[axis]).toBe(0.75);
    }
    expect(bounds.min.y).toBe(0);
    expect(bounds.max.y).toBeCloseTo(0.21, 6);

    const surface = piece.roadSurface!.polygons;
    const rendered = asphalt(model.scene);
    const triangleKey = (points: readonly (readonly number[])[]) => points
      .map((point) => point.map(Math.fround).join(',')).sort().join(';');
    expect(rendered.map((tri) => triangleKey(tri.map(({ x, z }) => [x, z]))).sort())
      .toEqual(surface.map(triangleKey).sort());
    expect(groundContainsPoint(surface, { x: 0, z: 0 })).toBe(false); // The central island is not asphalt.

    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    for (let ix = -15; ix < 15; ix++) {
      for (let iz = -15; iz < 15; iz++) {
        const x = (ix + 0.5) / 20;
        const z = (iz + 0.5) / 20;
        ray.ray.origin.set(x, 1, z);
        expect(ray.intersectObject(model.scene).length > 0)
          .toBe(groundContainsPoint(piece.footprint!, { x, z }));
      }
    }
  });

  it('lets the shared ground style remove the exact back-face pairs without z-fighting', () => {
    const clone = models[0]!.scene.clone();
    const mesh = clone.children[0] as THREE.Mesh<THREE.BufferGeometry>;
    const count = mesh.geometry.index!.count;
    const style = createGraphicStyle();
    try {
      style.style(clone, 'ground');
      expect(mesh.geometry.index?.count).toBe(count / 2);
    } finally {
      style.dispose();
    }
  });

  it.each([roundabout, threeExitRoundabout].flatMap(piece => BLOCK_ROTATIONS.map(rotation => ({ piece, rotation }))))(
    'places $piece.label at $rotation° with exact mesh joins', ({ piece, rotation }) => {
    const anchor = { x: 4, z: -6 };
    const placed = { ...anchor, rotation, pieceId: piece.id };
    const north = rotateLocalPointXZ({ x: 0, z: -1 }, rotation);
    const neighbors = ([
      { dx: 0, dz: -1, rotation: 270 }, { dx: 1, dz: 0, rotation: 0 },
      { dx: 0, dz: 1, rotation: 90 }, { dx: -1, dz: 0, rotation: 180 },
    ] as const satisfies readonly { dx: number; dz: number; rotation: BlockRotation }[])
      .filter(({ dx, dz }) => piece === roundabout || dx !== north.x || dz !== north.z);
    const approaches = neighbors.map(({ dx, dz, rotation: endRotation }) => ({
      x: anchor.x + dx, z: anchor.z + dz, rotation: endRotation, pieceId: approach.id,
    }));
    const layout = placeBlockAt(approaches, piece.id, anchor, rotation, null);
    expect(layout).toEqual([...approaches, placed]);
    expect(validateRoadNetworkConnectivity(layout!)).toEqual({
      valid: true, drivableCellCount: approaches.length + 1, componentCount: 1, disconnectedOpenings: [],
    });
    expect(getPlacedRoadSurface(placed)?.y).toBe(0.2);
    const fitted = asphalt(place(models[piece === roundabout ? 0 : 1]!.scene, placed));
    approaches.forEach((end, i) => {
      const { dx, dz } = neighbors[i]!;
      const axis = dx === 0 ? 'z' : 'x';
      const along = axis === 'x' ? anchor.z : anchor.x;
      const plane = anchor[axis] + (dx || dz) / 2;
      const expected = [along - 0.25, along + 0.25];
      const approachTop = asphalt(place(roadEnd, end));
      for (const top of [fitted, approachTop]) {
        const [low, high] = seam(top, axis, plane);
        expect(low).toBeCloseTo(expected[0]!, 6);
        expect(high).toBeCloseTo(expected[1]!, 6);
      }
      // Neither rendered asphalt crosses the common seam into the other piece.
      const sign = dx || dz;
      expect(Math.max(...fitted.flat().map((p) => (p[axis] - plane) * sign))).toBeLessThan(tolerance);
      expect(Math.min(...approachTop.flat().map((p) => (p[axis] - plane) * sign))).toBeGreaterThan(-tolerance);
    });
    if (piece === threeExitRoundabout) {
      const { x, z } = rotateLocalPointXZ({ x: 0, z: -0.375 }, rotation);
      expect(groundContainsPoint(getPlacedRoadSurface(placed)!.polygons, { x: x + anchor.x, z: z + anchor.z })).toBe(true);
      expect(groundContainsPoint(getPlacedRoadSurface(placed)!.polygons,
        { x: anchor.x + north.x / 2, z: anchor.z + north.z / 2 })).toBe(false);
    }
  });
});
