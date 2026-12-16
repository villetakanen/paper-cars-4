import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { BLOCK_ROTATIONS, CURB_SURFACE_Y, DRIVABLE_ROAD_BLOCK_PIECES, ROAD_SURFACE_Y, type PlacedRaceMarker } from '../city/index.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createRaceMarker3D } from './markers3d.js';

// Keep the real road mesh and transforms but omit external image loading in Node.
async function loadRoadGeometry(modelUrl: string): Promise<THREE.Group> {
  const specifier = 'node:fs/promises';
  const { readFile } = await import(/* @vite-ignore */ specifier) as {
    readFile(url: URL): Promise<Uint8Array>;
  };
  const raw = await readFile(new URL(`../../public${modelUrl}`, import.meta.url));
  const jsonLength = new DataView(raw.buffer, raw.byteOffset).getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(raw.subarray(20, 20 + jsonLength)));
  delete doc.images;
  delete doc.textures;
  delete doc.materials;
  for (const mesh of doc.meshes) {
    for (const primitive of mesh.primitives) delete primitive.material;
  }
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const paddedLength = Math.ceil(json.length / 4) * 4;
  const bin = raw.subarray(20 + jsonLength);
  const glb = new ArrayBuffer(20 + paddedLength + bin.length);
  const bytes = new Uint8Array(glb).fill(0x20);
  bytes.set(raw.subarray(0, 20));
  const header = new DataView(glb);
  header.setUint32(8, bytes.length, true);
  header.setUint32(12, paddedLength, true);
  bytes.set(json, 20);
  bytes.set(bin, 20 + paddedLength);
  return (await new GLTFLoader().parseAsync(glb, '')).scene;
}

const coord = { x: 2, z: -3 };
const cases: readonly [PlacedRaceMarker, string, string][] = [
  [{ ...coord, type: 'start-finish' }, 'start-finish-line', 'start-finish-roof-header'],
  [{ ...coord, type: 'route-checkpoint', order: 2 }, 'checkpoint-road-glyph', 'checkpoint-roof-glyph'],
  [{ ...coord, type: 'repair-slot' }, 'pit-road-box', 'pit-roof-box'],
];

function bounds(object: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(true, false);
  return new THREE.Box3().setFromObject(object);
}

function expectPaintOnSurface(mark: THREE.Object3D, road: THREE.Object3D, surface: number) {
  mark.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const sample = new THREE.Vector3();
  mark.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const verts = child.geometry.getAttribute('position');
    for (let i = 0; i < verts.count; i++) {
      sample.fromBufferAttribute(verts, i).applyMatrix4(child.matrixWorld);
      // Probe just above the paint so covered asphalt isn't mistaken for roof.
      ray.set(sample.setY(sample.y + 0.001), down);
      expect(ray.intersectObject(road, true)[0]?.point.y, `${mark.name} over ${road.name} at ${sample.toArray()}`)
        .toBeCloseTo(surface, 3);
    }
  });
}

describe('shared race marker geometry', () => {
  it.each(DRIVABLE_ROAD_BLOCK_PIECES)('keeps paint on the asphalt or cover of $id in every quarter turn', async (piece) => {
    const road = await loadRoadGeometry(piece.modelUrl);
    const covered = piece.id === 'tunnel-open';
    try {
      for (const rotation of BLOCK_ROTATIONS) {
        road.position.set(coord.x, 0, coord.z);
        road.rotation.y = -rotation * Math.PI / 180;
        road.updateMatrixWorld(true);
        for (const [marker, paintName, roofName] of cases) {
          const { object } = createRaceMarker3D(marker, { ...coord, pieceId: piece.id, rotation });
          try {
            expectPaintOnSurface(object.getObjectByName(paintName)!, road, ROAD_SURFACE_Y);
            const coverMark = object.getObjectByName(roofName);
            if (covered) {
              expect(bounds(coverMark!).min.y).toBeGreaterThanOrEqual(piece.bounds.max[1]);
              if (marker.type !== 'start-finish') expectPaintOnSurface(coverMark!, road, piece.bounds.max[1]);
            } else {
              expect(coverMark).toBeUndefined();
              const gantry = object.getObjectByName('start-finish-gantry');
              const prop = object.getObjectByName('pit-service-prop');
              for (const support of gantry?.children.slice(0, 4) ?? (prop ? [prop] : [])) {
                const footprint = bounds(support);
                for (const x of [footprint.min.x, footprint.max.x]) {
                  for (const z of [footprint.min.z, footprint.max.z]) {
                    const ray = new THREE.Raycaster(new THREE.Vector3(x, 1, z), new THREE.Vector3(0, -1, 0));
                    expect(ray.intersectObject(road, true)[0]?.point.y, `${piece.id} support at ${x}, ${z}`)
                      .toBeCloseTo(CURB_SURFACE_Y, 3);
                  }
                }
              }
            }
            const box = bounds(object);
            expect(box.min.x).toBeGreaterThanOrEqual(coord.x - 0.50001);
            expect(box.max.x).toBeLessThanOrEqual(coord.x + 0.50001);
            expect(box.min.z).toBeGreaterThanOrEqual(coord.z - 0.50001);
            expect(box.max.z).toBeLessThanOrEqual(coord.z + 0.50001);
            const solids = object.getObjectByName('start-finish-gantry') ??
              object.getObjectByName('start-finish-roof-header') ?? object.getObjectByName('pit-service-prop');
            if (solids) {
              const center = bounds(solids).getCenter(new THREE.Vector3());
              const pick = new THREE.Raycaster(center.setY(2), new THREE.Vector3(0, -1, 0));
              const hits = pick.intersectObject(object, true);
              expect(hits.length).toBeGreaterThan(0);
              expect(hits.every((hit) => hit.object.parent === solids && hit.object instanceof THREE.Mesh)).toBe(true);
            } else {
              const glyph = coverMark ?? object.getObjectByName(paintName)!;
              const center = bounds(glyph).getCenter(new THREE.Vector3());
              const pick = new THREE.Raycaster(center.setY(2), new THREE.Vector3(0, -1, 0));
              expect(pick.intersectObject(object, true)).toEqual([]);
            }
          } finally {
            disposeObject3DResources([object]);
          }
        }
      }
    } finally {
      disposeObject3DResources([road]);
    }
  });

  it('turns the painted start line and gantry across the road, preserving cell and clearance', () => {
    const [marker] = cases[0]!;
    for (const rotation of [0, 90] as const) {
      const entry = createRaceMarker3D(marker, { ...coord, pieceId: 'pavement-road', rotation }, 1.5);
      expect(entry.worldPosition).toEqual({ x: 3, z: -4.5, y: ROAD_SURFACE_Y });
      const lineSize = bounds(entry.object.getObjectByName('start-finish-line')!).getSize(new THREE.Vector3());
      expect(lineSize.x).toBeCloseTo(rotation === 0 ? 0.455 : 0.112);
      expect(lineSize.z).toBeCloseTo(rotation === 0 ? 0.112 : 0.455);
      const gantry = entry.object.getObjectByName('start-finish-gantry')!;
      expect(gantry.children.filter((child) => child.name === 'header-face')).toHaveLength(2);
      const clearance = rotation === 0 ? 'x' : 'z';
      for (const member of gantry.children.slice(0, 4)) {
        const box = bounds(member);
        const center = entry.worldPosition[clearance];
        expect(box.max[clearance] <= center - 0.25 || box.min[clearance] >= center + 0.25).toBe(true);
      }
      disposeObject3DResources([entry.object]);
    }
  });

  it('keeps each checkpoint tint independent and disposes every attached resource exactly once', () => {
    const entries = cases.map(([marker]) => createRaceMarker3D(marker, { ...coord, pieceId: 'tunnel-open', rotation: 90 }));
    const checkpoint = entries[1]!;
    const otherCheckpoint = createRaceMarker3D({ ...coord, type: 'route-checkpoint', order: 3 }, undefined);
    expect(checkpoint.checkpointAccent).not.toBeNull();
    expect(checkpoint.checkpointAccent).not.toBe(otherCheckpoint.checkpointAccent);
    const resources = new Set<THREE.Material | THREE.BufferGeometry>();
    let accentUsers = 0;
    for (const { object } of [...entries, otherCheckpoint]) {
      object.traverse((child) => {
        if (!(child instanceof THREE.Mesh || child instanceof THREE.LineSegments)) return;
        resources.add(child.geometry);
        for (const material of [child.material].flat()) {
          resources.add(material);
          if (material === checkpoint.checkpointAccent?.material) accentUsers++;
        }
      });
    }
    expect(accentUsers).toBe(2);
    const disposals = [...resources].map((resource) => vi.spyOn(resource, 'dispose'));
    disposeObject3DResources([...entries, otherCheckpoint].map(({ object }) => object));
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
  });
});
