import * as THREE from 'three';
import { expect, it } from 'vitest';
import { defaultGraphicPreset } from './graphicStyle.js';
import {
  createPostProcessing, northernDuskPostProcessingPreset as dusk,
  type PostProcessingAtmosphere, type PostProcessingPreset,
} from './postProcessing.js';

const atmosphere: PostProcessingAtmosphere = { start: 8, end: 22, strength: 0.75, horizonColor: 0xd7bfc4 };
const bloomOnly = { ...dusk, fadeStrength: 0 };

type RGB = [number, number, number];

function saturation(rgb: RGB) {
  const max = Math.max(...rgb);
  return max === 0 ? 0 : (max - Math.min(...rgb)) / max;
}

function withRenderer(test: (
  renderer: THREE.WebGLRenderer,
  pixel: (x: number, y: number) => number,
  rgb: (x: number, y: number) => RGB,
) => void) {
  const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
  const gl = renderer.getContext();
  renderer.setSize(128, 80, false);
  try {
    const rgb = (x: number, y: number): RGB => {
      const bytes = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      return [bytes[0]!, bytes[1]!, bytes[2]!];
    };
    test(renderer, (x, y) => rgb(x, y)[0], rgb);
    expect(gl.getError()).toBe(gl.NO_ERROR);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

function createFixture() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  const camera = new THREE.OrthographicCamera(0, 128, 80, 0, 1, 30);
  const geometries: THREE.PlaneGeometry[] = [];
  const materials: THREE.MeshBasicMaterial[] = [];
  return { scene, camera, square(x: number, y: number, depth: number, radiance: number | THREE.Color, width = 10) {
    const color = typeof radiance === 'number' ? new THREE.Color(radiance, radiance, radiance) : radiance;
    const geometry = new THREE.PlaneGeometry(width, 10);
    geometries.push(geometry);
    const material = new THREE.MeshBasicMaterial({ color });
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, -depth);
    scene.add(mesh);
  }, dispose() {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  } };
}

function hardwarePost(renderer: THREE.WebGLRenderer) {
  return createPostProcessing(renderer, { identifyRenderer: () => 'ANGLE (Apple, Apple M2, Metal)' });
}

it('uses threshold, strength and radius to tune the halo without blooming pale surfaces', () => {
  withRenderer((renderer, pixel) => {
    const fixture = createFixture();
    const post = hardwarePost(renderer);
    try {
      expect(post.enabled).toBe(true);
      fixture.square(24, 40, 5, 0.85);
      fixture.square(64, 40, 5, 1.5);
      fixture.square(104, 40, 5, 3);
      const draw = (tuning: Partial<PostProcessingPreset> = {}) =>
        post.render(fixture.scene, fixture.camera, atmosphere, { ...bloomOnly, ...tuning });

      draw();
      expect(pixel(24, 40)).toBeGreaterThan(220);
      expect(pixel(30, 40)).toBe(0);
      expect(pixel(70, 40)).toBeGreaterThan(15);
      const brightHalo = pixel(110, 40);
      expect(brightHalo).toBeGreaterThan(pixel(70, 40));

      draw({ bloomThreshold: 2 });
      expect(pixel(70, 40)).toBe(0);
      expect(pixel(110, 40)).toBe(brightHalo);

      draw({ bloomStrength: 0.7 });
      expect(pixel(110, 40)).toBeGreaterThan(brightHalo + 10);

      draw({ bloomRadius: 18 });
      const wideHalo = pixel(115, 40);
      expect(wideHalo).toBeGreaterThan(10);
      draw({ bloomRadius: 4 });
      expect(pixel(115, 40)).toBeLessThan(wideHalo - 10);
    } finally {
      post.dispose();
      fixture.dispose();
    }
  });
});

it('reduces distant contrast and saturation while preserving silhouette and ink edges', () => {
  withRenderer((renderer, _, rgb) => {
    const fixture = createFixture();
    const post = hardwarePost(renderer);
    try {
      expect(post.enabled).toBe(true);
      const paint = new THREE.Color(0xe83e28);
      const ink = new THREE.Color(0x161b2c);
      for (const [x, depth] of [[24, 5], [64, 13], [104, 20]] as const) {
        fixture.square(x, 40, depth, paint);
        fixture.square(x, 40, depth - 0.01, ink, 2);
      }
      const draw = (tuning: Partial<PostProcessingPreset> = {}) =>
        post.render(fixture.scene, fixture.camera, atmosphere, { ...dusk, bloomStrength: 0, ...tuning });
      const edgeProfile = (x: number) =>
        Array.from({ length: 14 }, (_, offset) => rgb(x - 7 + offset, 40));

      draw({ fadeStrength: 0 });
      const nearby = edgeProfile(24);
      const clearPaint = rgb(100, 40);
      const clearInk = rgb(104, 40);

      draw();
      expect(edgeProfile(24)).toEqual(nearby);
      const farPaint = rgb(100, 40);
      const farInk = rgb(104, 40);
      const middlePaint = rgb(60, 40);
      const middleInk = rgb(64, 40);
      const contrast = (fill: RGB, line: RGB) => fill[0] - line[0];
      expect(saturation(farPaint)).toBeLessThan(saturation(middlePaint));
      expect(saturation(middlePaint)).toBeLessThan(saturation(clearPaint));
      expect(contrast(farPaint, farInk)).toBeLessThan(contrast(middlePaint, middleInk));
      expect(contrast(middlePaint, middleInk)).toBeLessThan(contrast(clearPaint, clearInk));
      expect(contrast(farPaint, farInk)).toBeGreaterThan(10);
      farInk.forEach((value, channel) => expect(value).toBeGreaterThan(clearInk[channel]! + 20));
      expect(farInk[0]).toBeGreaterThan(farInk[1]);

      // At both depths the colour changes in one pixel at the outline and on each side of the ink.
      for (const [x, fill, line] of [[64, middlePaint, middleInk], [104, farPaint, farInk]] as const) {
        const clear = rgb(x - 6, 40);
        expect(clear).toEqual([0, 0, 0]);
        expect(edgeProfile(x)).toEqual([
          clear, clear, fill, fill, fill, fill, line, line, fill, fill, fill, fill, clear, clear,
        ]);
      }

      draw({ fadeStrength: 0.5 });
      expect(contrast(rgb(100, 40), rgb(104, 40))).toBeGreaterThan(contrast(farPaint, farInk));
      expect(contrast(rgb(100, 40), rgb(104, 40))).toBeLessThan(contrast(clearPaint, clearInk));

      draw({ fadeStart: 2.7 });
      expect(rgb(100, 40)).toEqual(clearPaint);
      expect(rgb(104, 40)).toEqual(clearInk);
    } finally {
      post.dispose();
      fixture.dispose();
    }
  });
});

it('tints middle distance lavender and far distance rose grey against the default warm sky', () => {
  withRenderer((renderer, _, rgb) => {
    const fixture = createFixture();
    const post = hardwarePost(renderer);
    try {
      expect(post.enabled).toBe(true);
      const horizonColor = defaultGraphicPreset.skyHorizon;
      fixture.scene.background = new THREE.Color(horizonColor);
      const neutral = new THREE.Color(0x808080);
      for (const [x, depth] of [[24, 5], [64, 15], [104, 23]] as const) {
        fixture.square(x, 40, depth, neutral);
      }

      renderer.render(fixture.scene, fixture.camera);
      const near = rgb(24, 40);
      const sky = rgb(10, 40);
      expect(sky[0]).toBeGreaterThan(sky[1]);
      expect(sky[1]).toBeGreaterThan(sky[2]);

      for (const strength of [0.35, 0.78]) {
        post.render(fixture.scene, fixture.camera, { ...atmosphere, horizonColor, strength }, {
          ...dusk, bloomStrength: 0,
        });
        expect(rgb(24, 40)).toEqual(near);
        expect(rgb(10, 40)).toEqual(sky);
        const [middleRed, middleGreen, middleBlue] = rgb(64, 40);
        expect(middleBlue).toBeGreaterThan(middleRed);
        expect(middleRed).toBeGreaterThan(middleGreen);
        const [farRed, farGreen, farBlue] = rgb(104, 40);
        expect(farRed).toBeGreaterThan(farBlue);
        expect(farBlue).toBeGreaterThan(farGreen);
        expect(farRed - farBlue).toBeLessThan(sky[0] - sky[2]);
      }
    } finally {
      post.dispose();
      fixture.dispose();
    }
  });
});

it.each(['side-by-side', 'stacked'] as const)('isolates %s panes and restores canvas state across resize', layout => {
  withRenderer((renderer, pixel, rgb) => {
    const fixture = createFixture();
    const distant = createFixture();
    const post = hardwarePost(renderer);
    try {
      expect(post.enabled).toBe(true);
      fixture.square(125, 3, 5, 3);
      const paint = new THREE.Color(0x2884e5);
      fixture.square(64, 40, 5, paint);
      distant.square(64, 40, 5, paint);
      distant.camera.position.z = 15;
      renderer.setPixelRatio(1.5);
      renderer.autoClear = false;
      renderer.autoClearColor = false;
      renderer.autoClearDepth = false;
      for (const [width, height] of [[128, 80], [172, 112]] as const) {
        renderer.setSize(width, height, false);
        const panes = layout === 'side-by-side'
          ? [[0, 0, width / 2, height], [width / 2, 0, width / 2, height]]
          : [[0, height / 2, width, height / 2], [0, 0, width, height / 2]];
        const [lit, dark] = panes.map(([x, y, w, h]) => new THREE.Vector4(x, y, w, h)) as
          [THREE.Vector4, THREE.Vector4];

        // Seed the canvas so an incomplete or misplaced draw leaves a visible red edge.
        renderer.setScissorTest(false);
        renderer.setClearColor(0xff0000);
        renderer.clear();
        for (const [pane, { scene, camera }] of [[lit, fixture], [dark, distant]] as const) {
          renderer.setViewport(pane);
          renderer.setScissor(pane);
          renderer.setScissorTest(true);
          post.render(scene, camera, atmosphere);
          expect(renderer.getRenderTarget()).toBeNull();
          expect(renderer.getViewport(new THREE.Vector4())).toEqual(pane);
          expect(renderer.getScissor(new THREE.Vector4())).toEqual(pane);
          expect(renderer.getScissorTest()).toBe(true);
          expect(renderer.autoClear).toBe(false);
          expect(renderer.autoClearColor).toBe(false);
          expect(renderer.autoClearDepth).toBe(false);
        }

        const device = (css: number) => Math.round(css * renderer.getPixelRatio());
        const litX = device(lit.x + lit.z) - 1;
        const litY = device(lit.y);
        expect(pixel(litX, litY)).toBe(255);
        expect(pixel(litX - 10, litY + 10)).toBeGreaterThan(5);
        expect(pixel(device(dark.x), device(dark.y))).toBe(0);
        expect(pixel(device(dark.x + dark.z) - 1, device(dark.y + dark.w) - 1)).toBe(0);
        expect(layout === 'side-by-side' ? pixel(litX + 1, litY) : pixel(litX, litY - 1)).toBe(0);
        const center = (pane: THREE.Vector4) => rgb(device(pane.x + pane.z / 2), device(pane.y + pane.w / 2));
        expect(center(lit)[0]).toBeLessThan(45);
        expect(center(dark)[0]).toBeGreaterThan(center(lit)[0] + 30);
      }
    } finally {
      post.dispose();
      fixture.dispose();
      distant.dispose();
    }
  });
});

it.each([null, 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)'])(
  'draws a single ordinary scene pass for renderer identity %s', identifyRenderer => {
    withRenderer((renderer, _, rgb) => {
      const fixture = createFixture();
      const post = createPostProcessing(renderer, { identifyRenderer: () => identifyRenderer });
      try {
        expect(post.enabled).toBe(false);
        fixture.square(64, 40, 20, new THREE.Color(0xe83e28));
        fixture.square(84, 40, 20, 3);
        renderer.render(fixture.scene, fixture.camera);
        const sampledPixels = () => [rgb(64, 40), rgb(84, 40), rgb(90, 40)];
        const direct = sampledPixels();
        expect(direct).toEqual([[232, 62, 40], [255, 255, 255], [0, 0, 0]]);

        let draws = 0;
        fixture.scene.onBeforeRender = () => {
          expect(renderer.getRenderTarget()).toBeNull();
          draws++;
        };
        post.render(fixture.scene, fixture.camera, atmosphere);
        expect(draws).toBe(1);
        expect(sampledPixels()).toEqual(direct);
      } finally {
        post.dispose();
        fixture.dispose();
      }
    });
  });
