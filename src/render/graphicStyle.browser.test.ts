import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGraphicStyle, defaultGraphicPreset } from './graphicStyle.js';
import { createPostProcessing, northernDuskPostProcessingPreset } from './postProcessing.js';

const size = 256;

function withGraphicScene(test: (fixture: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  style: ReturnType<typeof createGraphicStyle>;
  camera: THREE.PerspectiveCamera;
  draw: () => (world: THREE.Vector3) => Uint8ClampedArray;
}) => void) {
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
    style.setupScene(scene, 5);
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
      camera.position.set(0, 1, 4);
      camera.lookAt(0, 1, 0);
      style.setPreset({ ...defaultGraphicPreset, horizonRidgeStrength: 0 });
      const sun = scene.getObjectByName('graphic-sun') as THREE.DirectionalLight;
      sun.position.set(0, 1, 100);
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
        mesh.position.set(-1.05 + index * 0.7, 1, 0);
        style.style(mesh, role);
        scene.add(mesh);
        return { source, mesh };
      });
      const sunCenter = camera.position.clone().add(new THREE.Vector3(-0.2, 0.1058, -1));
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

  it('adds rim light at grazing angles without lifting face-on paint or dark rubber', () => {
    withGraphicScene(({ scene, camera, style, draw }) => {
      camera.position.set(0, 1, 4);
      camera.lookAt(0, 1, 0);
      const swatches = [
        { x: -0.75, facing: 0.1, color: '#b04e41' },
        { x: 0, facing: 1, color: '#b04e41' },
        { x: 0.75, facing: 0.1, color: '#161820' },
      ].map(({ x, facing, color }) => {
        // Controlled normals isolate the lighting term from outline geometry and silhouette AA.
        const geometry = new THREE.PlaneGeometry(0.6, 0.6);
        const normal = geometry.getAttribute('normal');
        for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, Math.sqrt(1 - facing ** 2), facing);
        const source = new THREE.MeshStandardMaterial({ color });
        const mesh = new THREE.Mesh(geometry, source);
        mesh.position.set(x, 1, 0);
        style.style(mesh, 'hero');
        scene.add(mesh);
        return { mesh, source };
      });
      try {
        const preset = { ...defaultGraphicPreset, specStrength: 0 };
        style.setPreset({ ...preset, rimStrength: 0 });
        const off = draw();
        style.setPreset(preset);
        const on = draw();
        const changes = swatches.map(({ mesh }) => contrast(on(mesh.position), off(mesh.position)));
        expect(changes[0]).toBeGreaterThan(15);
        expect(changes[1]).toBeLessThan(3);
        expect(changes[2]).toBeLessThan(3);
      } finally {
        for (const { mesh, source } of swatches) {
          mesh.geometry.dispose();
          source.dispose();
        }
      }
    });
  });
});
