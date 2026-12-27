import * as THREE from 'three';
import type { GraphicStyle } from './graphicStyle.js';
import { TERRAIN_COLORS } from './terrainMaterials.js';

/** Flat cards lit by the shared renderer, each half in sun and half in the wall's shadow. */
export const LIGHT_CALIBRATION_CARDS = [
  { id: 'white', name: 'White card', color: 0xffffff },
  { id: 'ceramic-white', name: 'Ceramic White', color: 0xeff2f1 },
  { id: 'ivory', name: 'Architectural ivory', color: 0xe9e5db },
  { id: 'pavement', name: 'Pavement', color: TERRAIN_COLORS.pavement },
  { id: 'asphalt', name: 'Asphalt', color: TERRAIN_COLORS.asphalt },
  { id: 'grass', name: 'Grass', color: TERRAIN_COLORS.grass },
  { id: 'light-jade', name: 'Light Jade', color: 0x00d69b },
] as const;

export type LightCalibrationCardId = typeof LIGHT_CALIBRATION_CARDS[number]['id'];

/**
 * The Northern Dusk light target, stated as relationships a frame must hold.
 * Hue is in degrees, saturation and value are HSV fractions of the displayed sRGB pixel.
 */
export const LIGHT_TARGETS = {
  /** White stays close to white in the sun, and what tint it takes is rose, not orange. The hue band wraps through 0°. */
  whiteInSun: { hue: [335, 10], maxSaturation: 0.12, minValue: 0.88 },
  /** The sky fills shadows with blue-violet, and they stay light enough to read. */
  whiteInShadow: { hue: [225, 275], minSaturation: 0.1, valueOfSunlit: [0.5, 0.8] },
  /** Sun and shadow sit in clearly different hue families. */
  minSunShadowBlueShift: 0.05,
  /** Pink between the horizon and a blue-violet zenith. */
  skyMid: { hue: [300, 360] },
  skyZenith: { hue: [215, 270] },
  /** Saturated palette colours keep their hue under the sun. */
  lightJadeInSun: { hue: [150, 172] },
} as const;

export interface LightCalibration {
  root: THREE.Group;
  /** World points to sample for each card. */
  samples: Record<LightCalibrationCardId, { sun: THREE.Vector3; shadow: THREE.Vector3 }>;
  /** Sky directions clear of the sun disc and clouds. */
  sky: { mid: THREE.Vector3; zenith: THREE.Vector3 };
  center: THREE.Vector3;
  radius: number;
  frame(camera: THREE.PerspectiveCamera): void;
  frameSky(camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

const CARD = 1;
const GAP = 0.12;
const WALL_HEIGHT = 0.3;
// About 53° round from the sun, which stands where the shadow-casting light comes from.
const SKY_AZIMUTH = Math.atan2(0.8, -0.6) + 0.927;

function skyDirection(elevation: number): THREE.Vector3 {
  const flat = Math.sqrt(1 - elevation * elevation);
  return new THREE.Vector3(Math.sin(SKY_AZIMUTH) * flat, elevation, -Math.cos(SKY_AZIMUTH) * flat);
}

/** Builds the cards and the wall that shades the far half of each one. */
export function createLightCalibration(style: GraphicStyle): LightCalibration {
  const root = new THREE.Group();
  root.name = 'light-calibration';
  const cardGeometry = new THREE.PlaneGeometry(CARD, CARD).rotateX(-Math.PI / 2);
  const span = LIGHT_CALIBRATION_CARDS.length * (CARD + GAP) - GAP;
  // The sun arrives from +x and +z, so the wall sits on the +z edge and reaches past both ends.
  const wallGeometry = new THREE.BoxGeometry(span + 4, WALL_HEIGHT, 0.1);
  const sources: THREE.Material[] = [];
  const samples = {} as LightCalibration['samples'];

  LIGHT_CALIBRATION_CARDS.forEach((card, index) => {
    const source = new THREE.MeshLambertMaterial({ color: card.color });
    sources.push(source);
    const mesh = new THREE.Mesh(cardGeometry, source);
    mesh.name = `light-card-${card.id}`;
    // The camera looks along +z, so +x is on its left: lay the cards out to read left to right.
    const x = span / 2 - CARD / 2 - index * (CARD + GAP);
    mesh.position.set(x, 0.01, 0);
    root.add(mesh);
    samples[card.id] = {
      sun: new THREE.Vector3(x, 0.01, -0.3),
      shadow: new THREE.Vector3(x, 0.01, 0.3),
    };
  });
  style.style(root, 'ground');

  const wallSource = new THREE.MeshLambertMaterial({ color: 0xe9e5db });
  sources.push(wallSource);
  const wall = new THREE.Mesh(wallGeometry, wallSource);
  wall.name = 'light-calibration-wall';
  wall.position.set(0, WALL_HEIGHT / 2, CARD / 2 + 0.05);
  style.style(wall, 'structure');
  root.add(wall);

  const center = new THREE.Vector3();
  return {
    root,
    samples,
    sky: { mid: skyDirection(0.2), zenith: skyDirection(0.75) },
    center,
    radius: span * 0.6,
    frame(camera) {
      // Fit the row across the view at any aspect, low enough to keep the horizon in frame.
      const halfWidth = span / 2 + 0.5;
      const distance = halfWidth / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
      camera.position.set(0, 0.7 + 0.36 * distance, -0.93 * distance);
      camera.lookAt(0, 0.7, 0);
    },
    frameSky(camera) {
      camera.position.set(0, 1, 0);
      camera.lookAt(skyDirection(0.5).add(camera.position));
    },
    dispose() {
      cardGeometry.dispose();
      wallGeometry.dispose();
      for (const source of sources) source.dispose();
    },
  };
}

export interface LightReading {
  id: string;
  label: string;
  target: string;
  measured: string;
  pass: boolean;
  /** The displayed colour the reading was taken from, where it has one. */
  swatch?: string;
}

interface Pixel { hue: number; saturation: number; value: number; blue: number; css: string }

function toPixel([r, g, b]: Uint8Array): Pixel {
  const max = Math.max(r!, g!, b!), min = Math.min(r!, g!, b!), d = max - min;
  let hue = 0;
  if (d) {
    hue = max === r ? ((g! - b!) / d) % 6 : max === g ? (b! - r!) / d + 2 : (r! - g!) / d + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return {
    hue,
    saturation: max ? d / max : 0,
    value: max / 255,
    blue: b! / Math.max(1, r! + g! + b!),
    css: `rgb(${r} ${g} ${b})`,
  };
}

/** A band whose low end is above its high end wraps through 0°. */
const within = (value: number, [low, high]: readonly [number, number]) =>
  low <= high ? value >= low && value <= high : value >= low || value <= high;

/**
 * Renders the sky and then the cards with the given renderer, and checks the frame against
 * LIGHT_TARGETS. The cards are the last frame drawn, so they stay on a visible canvas.
 */
export function readLightCalibration(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  calibration: LightCalibration,
): LightReading[] {
  const gl = renderer.getContext();
  const sample = (world: THREE.Vector3): Pixel => {
    const { x, y } = world.clone().project(camera);
    const pixel = new Uint8Array(4);
    gl.readPixels(
      Math.floor((x + 1) / 2 * gl.drawingBufferWidth), Math.floor((y + 1) / 2 * gl.drawingBufferHeight),
      1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel,
    );
    return toPixel(pixel);
  };
  const draw = () => {
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
  };

  calibration.frameSky(camera);
  draw();
  const skyAt = (direction: THREE.Vector3) => sample(direction.clone().multiplyScalar(40).add(camera.position));
  const skyMid = skyAt(calibration.sky.mid);
  const skyZenith = skyAt(calibration.sky.zenith);

  calibration.frame(camera);
  draw();
  const cards = LIGHT_CALIBRATION_CARDS.map(({ id }) => ({
    sun: sample(calibration.samples[id].sun),
    shadow: sample(calibration.samples[id].shadow),
  }));
  const white = cards[0]!;
  const jade = sample(calibration.samples['light-jade'].sun);
  const ordered = cards.filter(({ sun, shadow }) => shadow.value < sun.value && shadow.blue > sun.blue).length;
  const relative = white.shadow.value / white.sun.value;
  const blueShift = white.shadow.blue - white.sun.blue;
  const t = LIGHT_TARGETS;
  const degrees = (value: number) => `${Math.round(value)}°`;
  const range = ([low, high]: readonly [number, number]) => `${low}–${high}°`;

  return [
    { id: 'white-sun-hue', label: 'White in sun, hue', target: range(t.whiteInSun.hue),
      measured: degrees(white.sun.hue), pass: within(white.sun.hue, t.whiteInSun.hue), swatch: white.sun.css },
    { id: 'white-sun-saturation', label: 'White in sun, saturation', target: `at most ${t.whiteInSun.maxSaturation}`,
      measured: white.sun.saturation.toFixed(2), pass: white.sun.saturation <= t.whiteInSun.maxSaturation, swatch: white.sun.css },
    { id: 'white-sun-value', label: 'White in sun, brightness', target: `at least ${t.whiteInSun.minValue}`,
      measured: white.sun.value.toFixed(2), pass: white.sun.value >= t.whiteInSun.minValue, swatch: white.sun.css },
    { id: 'white-shadow-hue', label: 'White in shadow, hue', target: range(t.whiteInShadow.hue),
      measured: degrees(white.shadow.hue), pass: within(white.shadow.hue, t.whiteInShadow.hue), swatch: white.shadow.css },
    { id: 'white-shadow-saturation', label: 'White in shadow, saturation', target: `at least ${t.whiteInShadow.minSaturation}`,
      measured: white.shadow.saturation.toFixed(2), pass: white.shadow.saturation >= t.whiteInShadow.minSaturation, swatch: white.shadow.css },
    { id: 'white-shadow-value', label: 'White in shadow, brightness against sunlit',
      target: `${t.whiteInShadow.valueOfSunlit[0]}–${t.whiteInShadow.valueOfSunlit[1]}`,
      measured: relative.toFixed(2), pass: within(relative, t.whiteInShadow.valueOfSunlit), swatch: white.shadow.css },
    { id: 'blue-shift', label: 'Blue share gained from sun to shadow', target: `at least ${t.minSunShadowBlueShift}`,
      measured: blueShift.toFixed(3), pass: blueShift >= t.minSunShadowBlueShift },
    { id: 'every-card', label: 'Cards whose shadow is darker and bluer', target: `all ${cards.length}`,
      measured: `${ordered} of ${cards.length}`, pass: ordered === cards.length },
    { id: 'light-jade-hue', label: 'Light Jade in sun, hue', target: range(t.lightJadeInSun.hue),
      measured: degrees(jade.hue), pass: within(jade.hue, t.lightJadeInSun.hue), swatch: jade.css },
    { id: 'sky-mid-hue', label: 'Mid sky, hue', target: range(t.skyMid.hue),
      measured: degrees(skyMid.hue), pass: within(skyMid.hue, t.skyMid.hue), swatch: skyMid.css },
    { id: 'sky-zenith-hue', label: 'Zenith, hue', target: range(t.skyZenith.hue),
      measured: degrees(skyZenith.hue), pass: within(skyZenith.hue, t.skyZenith.hue), swatch: skyZenith.css },
  ];
}
