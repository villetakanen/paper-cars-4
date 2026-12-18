import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGraphicStyle, defaultGraphicPreset } from './graphicStyle.js';

const size = 256;

function withGraphicScene(test: (fixture: {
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
    test({ scene, style, camera, draw: () => {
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
