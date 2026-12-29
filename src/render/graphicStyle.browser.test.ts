// @module-tag design-lighting

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createHeightProfile } from '../city/profile.js';
import type { TerrainTile } from '../city/terrain.js';
import { createCityTerrain } from './cityTerrain.js';
import { disposeObject3DResources } from './dispose.js';
import { createGraphicStyle, defaultGraphicPreset } from './graphicStyle.js';
import { createPostProcessing, northernDuskPostProcessingPreset } from './postProcessing.js';

const size = 256;

function withGraphicScene(test: (fixture: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  style: ReturnType<typeof createGraphicStyle>;
  camera: THREE.PerspectiveCamera;
  draw: () => (world: THREE.Vector3) => Uint8ClampedArray;
}) => void, builder = false) {
  const renderer = new THREE.WebGLRenderer();
  const style = createGraphicStyle();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 80);
  const copy = document.createElement('canvas');
  copy.width = copy.height = size;
  const ctx = copy.getContext('2d', { willReadFrequently: true })!;
  try {
    renderer.setSize(size, size, false);
    style.configureRenderer(renderer);
    style.setupScene(scene, 5, builder);
    test({ renderer, scene, style, camera, draw: () => {
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, 0, 0);
      const { data } = ctx.getImageData(0, 0, size, size);
      return (world) => {
        const { x, y } = world.clone().project(camera);
        const i = 4 * (Math.floor((1 - y) * size / 2) * size + Math.floor((x + 1) * size / 2));
        return data.slice(i, i + 3);
      };
    } });
  } finally {
    style.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

function contrast(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  return Math.max(...a.map((channel, i) => Math.abs(channel - b[i]!)));
}

describe('Northern Dusk shader', () => {
  it('applies half sepia to inactive grass and contour spill in Builder only', () => {
    const corners = { northwest: 0, northeast: 0, southeast: 0, southwest: 0 };
    const terrain: readonly TerrainTile[] = [
      { x: 0, z: 0, corners, paint: 'dirt' },
      { x: 1, z: 1, corners, paint: 'dirt' },
      { x: 0, z: 1, corners },
    ];
    const city = { blocks: [], cellSize: 1, terrain };
    const profile = createHeightProfile(city);
    const points = [
      new THREE.Vector3(0, 0, 0),          // Painted dirt
      new THREE.Vector3(0.55, 0, 0.45),    // Dirt contour spilling into an inactive cell
      new THREE.Vector3(1, 0, 0),          // Inactive grass in a contoured cell
      new THREE.Vector3(1.7, -0.004, 0),   // Inactive grass on background meadow
      new THREE.Vector3(0, 0, 1),          // Recorded grass
    ];
    const pixels = (builder: boolean) => {
      let samples: Uint8ClampedArray[] = [];
      withGraphicScene(({ renderer, scene, style, camera, draw }) => {
        camera.position.set(0.6, 3.8, 0.4);
        camera.up.set(0, 0, -1);
        camera.lookAt(0.6, 0, 0.4);
        renderer.shadowMap.enabled = false;
        const mesh = createCityTerrain(city, profile, style.groundMaterial, style.pavementMaterial, builder);
        scene.add(mesh);
        samples = points.map(draw());
        disposeObject3DResources([mesh], new Set([style.groundMaterial, style.pavementMaterial]));
      }, builder);
      return samples;
    };
    const [paint, spill, grass, meadow, recorded] = pixels(false);
    const [builderPaint, builderSpill, builderGrass, builderMeadow, builderRecorded] = pixels(true);
    const halfSepia = ([r, g, b]: Uint8ClampedArray) => new Uint8ClampedArray([
      (r! + Math.min(255, r! * 0.393 + g! * 0.769 + b! * 0.189)) / 2,
      (g! + Math.min(255, r! * 0.349 + g! * 0.686 + b! * 0.168)) / 2,
      (b! + Math.min(255, r! * 0.272 + g! * 0.534 + b! * 0.131)) / 2,
    ]);
    expect(contrast(paint!, spill!)).toBeLessThan(3);
    expect(contrast(paint!, builderPaint!)).toBeLessThan(3);
    expect(contrast(recorded!, builderRecorded!)).toBeLessThan(3);
    expect(contrast(halfSepia(spill!), builderSpill!)).toBeLessThan(3);
    expect(contrast(halfSepia(grass!), builderGrass!)).toBeLessThan(3);
    expect(contrast(halfSepia(meadow!), builderMeadow!)).toBeLessThan(3);
    expect(contrast(builderGrass!, builderRecorded!)).toBeGreaterThan(10);
  });

  it('distinguishes raised turf and opposing banks while preserving the level meadow tone', () => {
    withGraphicScene(({ renderer, scene, style, camera, draw }) => {
      camera.position.set(0, 3, 3);
      camera.lookAt(0, 0, 0);
      renderer.shadowMap.enabled = false;
      const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      const source = new THREE.MeshLambertMaterial({ color: style.groundMaterial.color });
      const mesh = new THREE.Mesh(geometry, source);
      style.style(mesh, 'ground');
      const standardGround = mesh.material;
      scene.add(mesh);

      const sample = (height: number, tilt: number) => {
        mesh.position.y = height;
        const normals = geometry.getAttribute('normal');
        for (let i = 0; i < normals.count; i++) {
          normals.setXYZ(i, 0.8 * tilt, Math.sqrt(1 - tilt * tilt), 0.6 * tilt);
        }
        normals.needsUpdate = true;
        mesh.material = standardGround;
        const ordinary = draw()(mesh.position);
        mesh.material = style.groundMaterial;
        const turf = draw()(mesh.position);
        return { ordinary, turf };
      };

      try {
        const level = sample(0, 0);
        expect(contrast(level.turf, level.ordinary)).toBeLessThan(2);
        const high = sample(0.8, 0);
        const sunward = sample(0, 0.12);
        const leeward = sample(0, -0.12);
        expect(high.turf[1]! - high.ordinary[1]!).toBeGreaterThan(7);
        expect(sunward.turf[1]! - sunward.ordinary[1]!).toBeGreaterThan(5);
        expect(leeward.ordinary[1]! - leeward.turf[1]!).toBeGreaterThan(5);
        expect(leeward.turf[2]! / leeward.turf[1]!).toBeGreaterThan(leeward.ordinary[2]! / leeward.ordinary[1]!);
      } finally {
        geometry.dispose();
        source.dispose();
      }
    });
  });

  it('reserves HDR scene radiance for tagged lights and the sun disc', () => {
    withGraphicScene(({ renderer, scene, style, camera, draw }) => {
      style.setPreset({ ...defaultGraphicPreset, horizonRidgeStrength: 0 });
      const sun = scene.getObjectByName('graphic-sun') as THREE.DirectionalLight;
      // Turn the bench so the painted disc, which follows the scene's sun azimuth, sits beside the fixtures.
      const up = new THREE.Vector3(0, 1, 0);
      const turn = Math.atan2(sun.position.x, sun.position.z) - Math.atan2(-0.2, -1);
      const turned = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyAxisAngle(up, turn);
      camera.position.copy(turned(0, 1, 4));
      camera.lookAt(0, 1, 0);
      sun.position.copy(turned(0, 1, 100));
      sun.intensity = 2.4;
      renderer.shadowMap.enabled = false;

      const geometry = new THREE.PlaneGeometry(0.35, 0.35);
      const fixtures = [
        { color: '#fff3de', role: 'structure', glow: false },
        { color: '#eddfce', role: 'ground', glow: false },
        { color: '#ffcb80', role: 'structure', glow: true },
        { color: '#c61423', role: 'hero', glow: true },
      ] as const;
      const sources = fixtures.map(({ color, role, glow }, index) => {
        const source = new THREE.MeshStandardMaterial({ color });
        if (glow) source.userData.celSurface = 'glow';
        const mesh = new THREE.Mesh(geometry, source);
        mesh.position.copy(turned(-1.05 + index * 0.7, 1, 0));
        mesh.rotation.y = turn;
        style.style(mesh, role);
        scene.add(mesh);
        return { source, mesh };
      });
      const sunCenter = camera.position.clone().add(turned(-0.2, 0.1058, -1));
      const positions = [...sources.map(({ mesh }) => mesh.position), sunCenter];
      const post = createPostProcessing(renderer, { identifyRenderer: () => 'ANGLE (Apple, Apple M2, Metal)' });
      try {
        const directBefore = positions.map(draw());
        const luminances: number[] = [];
        scene.onAfterRender = () => {
          const target = renderer.getRenderTarget();
          if (!target) return;
          const pixel = new Uint16Array(4);
          for (const point of positions) {
            const { x, y } = point.clone().project(camera);
            renderer.readRenderTargetPixels(target,
              Math.floor((x + 1) * size / 2), Math.floor((y + 1) * size / 2), 1, 1, pixel);
            const [r, g, b] = Array.from(pixel, THREE.DataUtils.fromHalfFloat);
            luminances.push(0.2126 * r! + 0.7152 * g! + 0.0722 * b!);
          }
        };
        post.render(scene, camera, { start: 5, end: 8, strength: 0, horizonColor: defaultGraphicPreset.skyHorizon });
        expect(luminances).toHaveLength(positions.length);
        const threshold = northernDuskPostProcessingPreset.bloomThreshold;
        for (const diffuse of luminances.slice(0, 2)) {
          expect(diffuse).toBeGreaterThan(0.5);
          expect(diffuse).toBeLessThan(threshold);
        }
        for (const light of luminances.slice(2)) expect(light).toBeGreaterThan(threshold + 0.2);
        expect(luminances[2]).toBeGreaterThan(luminances[3]!);
        expect(positions.map(draw())).toEqual(directBefore);
      } finally {
        post.dispose();
        geometry.dispose();
        for (const { source } of sources) source.dispose();
      }
    });
  });

  it('joins the meadow fog at the world horizon without erasing the ridge above it', () => {
    withGraphicScene(({ camera, style, draw }) => {
      camera.position.y = 1.5;
      // Project directions rather than locking samples to a screenshot row. With this eye
      // height the meadow at slope -0.025 is beyond fog.far but inside the camera far clip.
      const along = (slope: number) => camera.position.clone().add(new THREE.Vector3(0, slope, -1));
      const preset = { ...defaultGraphicPreset, skyHorizon: '#f4cba3' };
      for (const pitch of [-0.16, 0.08]) {
        camera.lookAt(along(pitch));
        style.setPreset(preset);
        const layered = draw();
        style.setPreset({ ...preset, horizonRidgeStrength: 0 });
        const clear = draw();
        const meadow = layered(along(-0.025));
        for (const slope of [-0.008, 0.004]) {
          expect(contrast(layered(along(slope)), meadow)).toBeLessThan(8);
        }
        expect(contrast(layered(along(0.055)), clear(along(0.055)))).toBeGreaterThan(20);
        expect(contrast(layered(along(0.16)), clear(along(0.16)))).toBeLessThan(3);
      }
    });
  });

  it('keeps the meadow behind flush asphalt at low driving angles', () => {
    withGraphicScene(({ camera, scene, draw }) => {
      const ground = scene.getObjectByName('graphic-ground')!;
      const geometry = new THREE.PlaneGeometry(0.7, 1).rotateX(-Math.PI / 2);
      const asphalt = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#28303c' }));
      asphalt.position.set(-3, 0, -1);
      scene.add(asphalt);
      try {
        camera.fov = 49;
        camera.updateProjectionMatrix();
        for (const offset of [-0.16, -0.08, 0, 0.08, 0.16]) {
          camera.position.set(-3.073 + offset, 0.58, -3.18);
          camera.lookAt(-3.073 - offset / 2, 0.327, -1.92);
          ground.visible = false;
          const unobstructed = draw();
          ground.visible = true;
          const withMeadow = draw();
          for (const x of [-3.2, -3, -2.8]) {
            for (const z of [-1.3, -1, -0.7]) {
              const sample = new THREE.Vector3(x, 0, z);
              expect(withMeadow(sample), `camera offset ${offset}, road point ${x}, ${z}`).toEqual(unobstructed(sample));
            }
          }
        }
      } finally {
        geometry.dispose();
        asphalt.material.dispose();
      }
    });
  });

});
