import * as THREE from 'three';
import { createGraphicStyle } from '../../../src/render/graphicStyle.js';
import { createLightCalibration, readLightCalibration } from '../../../src/render/lightCalibration.js';

/** Renders the calibration cards with the game's renderer and reports each reading against its target. */
export class LightTargetElement extends HTMLElement {
  #dispose?: () => void;

  connectedCallback(): void {
    const viewport = this.querySelector<HTMLElement>('[data-viewport]')!;
    const status = this.querySelector<HTMLElement>('[role="status"]')!;
    const rows = this.querySelector<HTMLElement>('[data-readings]')!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      this.dataset.state = 'unavailable';
      status.textContent = 'WebGL is unavailable, so the cards cannot be measured here.';
      return;
    }
    const style = createGraphicStyle();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 80);
    const calibration = createLightCalibration(style);
    style.configureRenderer(renderer);
    style.setupScene(scene, calibration.radius);
    style.syncSceneBounds(scene, calibration.center, calibration.radius);
    scene.add(calibration.root);
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.setAttribute('aria-label', 'Calibration cards under the game’s Northern Dusk light');
    viewport.append(renderer.domElement);

    const measure = () => {
      const width = Math.max(1, viewport.clientWidth), height = Math.max(1, viewport.clientHeight);
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      renderer.setSize(width, height, false);
      style.setViewportSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      const readings = readLightCalibration(renderer, scene, camera, calibration);
      rows.replaceChildren(...readings.map((reading) => {
        const row = document.createElement('tr');
        row.dataset.reading = reading.id;
        row.dataset.pass = String(reading.pass);
        const label = document.createElement('th');
        label.scope = 'row';
        if (reading.swatch) {
          const swatch = document.createElement('span');
          swatch.className = 'light-target__swatch';
          swatch.style.backgroundColor = reading.swatch;
          label.append(swatch);
        }
        label.append(reading.label);
        const cells = [reading.target, reading.measured, reading.pass ? 'Met' : 'Missed'].map((text) => {
          const cell = document.createElement('td');
          cell.textContent = text;
          return cell;
        });
        row.append(label, ...cells);
        return row;
      }));
      const met = readings.filter(({ pass }) => pass).length;
      this.dataset.state = met === readings.length ? 'met' : 'missed';
      status.textContent = met === readings.length
        ? `Light target met · ${met} of ${readings.length} readings`
        : `Light target missed · ${met} of ${readings.length} readings`;
    };

    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    this.#dispose = () => {
      observer.disconnect();
      calibration.dispose();
      style.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }

  disconnectedCallback(): void {
    this.#dispose?.();
    this.#dispose = undefined;
  }
}
