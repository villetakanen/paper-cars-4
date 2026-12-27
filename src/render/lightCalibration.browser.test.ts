// @module-tag design-lighting

import * as THREE from 'three';
import { expect, it } from 'vitest';
import { createGraphicStyle } from './graphicStyle.js';
import { createLightCalibration, readLightCalibration } from './lightCalibration.js';

const size = 512;

it('lights the calibration cards to the Northern Dusk target', () => {
  const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
  const style = createGraphicStyle();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 80);
  const calibration = createLightCalibration(style);
  try {
    renderer.setSize(size, size, false);
    style.configureRenderer(renderer);
    style.setViewportSize(size, size);
    style.setupScene(scene, calibration.radius);
    style.syncSceneBounds(scene, calibration.center, calibration.radius);
    scene.add(calibration.root);

    const missed = readLightCalibration(renderer, scene, camera, calibration).filter(({ pass }) => !pass);
    expect(missed.map(({ label, target, measured }) => `${label}: ${measured}, target ${target}`)).toEqual([]);
  } finally {
    calibration.dispose();
    style.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
});
