import * as THREE from 'three';
import { getCarRig } from './carRig.js';
import type { RaceCar } from './race.js';
import type { HeightOffset, SampleGround } from './surfaces.js';

const MAX_PUFFS = 72;
const MAX_SKIDS = 720;
const SKID_LIFETIME = 5;
const PUFF_LOBES = [
  { x: 0, y: 0, z: 0, size: 1 },
  { x: -0.65, y: -0.20, z: 0.35, size: 0.68 },
  { x: 0.56, y: 0.18, z: -0.33, size: 0.70 },
];
const PUFF_PALETTE = {
  road: new THREE.Color(0xf8f5fb),
  pavement: new THREE.Color(0xf8f5fb),
  grass: new THREE.Color(0xb7af83),
  dirt: new THREE.Color(0xbf9375),
  sand: new THREE.Color(0xdac29b),
};

interface Point {
  x: number;
  y: number;
  z: number;
}

interface Puff {
  origin: Point;
  age: number;
  lifetime: number;
  size: number;
  angle: number;
  color: THREE.Color;
  velocityX: number;
  velocityZ: number;
}

interface Skid {
  from: Point;
  to: Point;
  age: number;
}

/** Batched world-space effects, advanced once before either pane is drawn. */
export function createTyreEffects(
  scene: THREE.Scene, models: readonly THREE.Group[], sampleGround: SampleGround,
  offset: HeightOffset = () => 0,
) {
  const gradient = new THREE.DataTexture(new Uint8Array([145, 202, 255]), 3, 1, THREE.RedFormat);
  gradient.needsUpdate = true;

  const puffGeometry = new THREE.SphereGeometry(1, 12, 8);
  const puffOpacity = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS * PUFF_LOBES.length), 1);
  puffOpacity.setUsage(THREE.DynamicDrawUsage);
  puffGeometry.setAttribute('puffOpacity', puffOpacity);
  const puffMaterial = new THREE.MeshToonMaterial({ gradientMap: gradient, transparent: true, depthWrite: false });
  // Use each pane's view depth so a puff near one camera can still appear in the other pane.
  puffMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float puffOpacity;
varying float vPuffOpacity;
${shader.vertexShader}`
      .replace('#include <project_vertex>', `
        float depth = -(modelViewMatrix * instanceMatrix[3]).z;
        float proximityFade = smoothstep(0.32, 0.72, depth);
        transformed *= mix(0.42, 1.0, proximityFade);
        vPuffOpacity = puffOpacity * proximityFade;
        #include <project_vertex>
      `);
    shader.fragmentShader = `varying float vPuffOpacity;
${shader.fragmentShader}`
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        diffuseColor.a *= vPuffOpacity;
        totalEmissiveRadiance += diffuseColor.rgb * 0.18;
      `);
  };
  const puffClouds = new THREE.InstancedMesh(puffGeometry, puffMaterial, puffOpacity.count);
  puffClouds.name = 'tyre-puff-clouds';
  puffClouds.setColorAt(0, new THREE.Color(0xffffff));
  puffClouds.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  const skidStrips = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x292731, polygonOffset: true, polygonOffsetFactor: -1 }),
    MAX_SKIDS,
  );
  skidStrips.name = 'tyre-skid-strips';

  for (const mesh of [puffClouds, skidStrips]) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
  }

  let puffs: Puff[] = [];
  let skids: Skid[] = [];
  let puffIndex = 0;
  const emitters = models.map((model) => (getCarRig(model)?.wheels ?? [])
    .filter((wheel) => !wheel.steering)
    .map(({ spin }) => ({ offset: spin.position.clone(), previousSkid: undefined as Point | undefined, untilPuff: 0 })));
  const transform = new THREE.Object3D();

  function step(
    previous: readonly (RaceCar | undefined)[],
    cars: readonly (RaceCar | undefined)[],
    elapsed: number,
    simulatedElapsed: number,
  ) {
    if (elapsed <= 0) return;
    puffs = puffs.filter((puff) => (puff.age += elapsed) < puff.lifetime);
    skids = skids.filter((skid) => (skid.age += elapsed) < SKID_LIFETIME);
    for (const [player, tyres] of emitters.entries()) {
      const car = cars[player]!;
      const last = previous[player]!;
      for (const tyre of tyres) {
        if (!car.grounded || !last.grounded) {
          tyre.previousSkid = undefined;
          tyre.untilPuff = 0;
        } else {
          tyre.untilPuff = Math.max(0, tyre.untilPuff - elapsed);
        }
      }
      if (!car.grounded || simulatedElapsed <= 0 || car === last) continue;
      const sin = Math.sin(car.heading);
      const cos = Math.cos(car.heading);
      const headingDelta = last.grounded ? car.heading - last.heading : 0;
      const yawRate = Math.atan2(Math.sin(headingDelta), Math.cos(headingDelta)) / simulatedElapsed;
      const sideSpeed = car.velocityX * cos + car.velocityZ * sin;
      for (const tyre of tyres) {
        const { x, z } = tyre.offset;
        const slip = Math.abs(sideSpeed - yawRate * z);
        const worldX = car.x + x * cos - z * sin;
        const worldZ = car.z + x * sin + z * cos;
        const { surface, y } = sampleGround(worldX, worldZ, car.y);
        const loose = surface === 'grass' || surface === 'sand' || surface === 'dirt';
        const point = { x: worldX, y: y + 0.002, z: worldZ };
        const sliding = Math.hypot(car.velocityX, car.velocityZ) > 0.38 &&
          slip > (loose ? 0.13 : 0.21);
        if (!sliding) {
          tyre.previousSkid = undefined;
          tyre.untilPuff = 0;
          continue;
        }
        if (!loose) {
          const from = tyre.previousSkid;
          // Each endpoint must be reachable when sampled from the other end's deck.
          const sameDeck = from && Math.abs(
            (from.y - offset(from.x, from.z, point.y)) - (point.y - offset(point.x, point.z, from.y)),
          ) <= 1e-8;
          if (!sameDeck) {
            tyre.previousSkid = point;
          } else if (Math.hypot(point.x - from.x, point.z - from.z) >= 0.013) {
            if (skids.length === MAX_SKIDS) skids.shift();
            skids.push({ from, to: point, age: 0 });
            tyre.previousSkid = point;
          }
        } else {
          tyre.previousSkid = undefined;
        }
        if (tyre.untilPuff > 0) continue;
        const strength = Math.min(1, slip / 0.8);
        tyre.untilPuff = THREE.MathUtils.lerp(0.115, 0.058, strength);
        const angle = puffIndex++ * 2.39996323;
        if (puffs.length === MAX_PUFFS) puffs.shift();
        puffs.push({
          origin: point,
          age: 0,
          lifetime: loose ? 0.34 : 0.28,
          size: THREE.MathUtils.lerp(0.021, loose ? 0.043 : 0.036, strength),
          angle,
          color: PUFF_PALETTE[surface === 'rock' ? 'pavement' : surface],
          velocityX: car.velocityX * 0.13 + Math.cos(angle) * 0.06,
          velocityZ: car.velocityZ * 0.13 + Math.sin(angle) * 0.06,
        });
      }
    }

    let index = 0;
    for (const { age, lifetime, size, angle, origin, color, velocityX, velocityZ } of puffs) {
      const t = age / lifetime;
      const remaining = 1 - THREE.MathUtils.smoothstep(t, 0.22, 1);
      const radius = size * (0.54 + 0.84 * Math.sqrt(t)) * remaining;
      for (const lobe of PUFF_LOBES) {
        const x = lobe.x * Math.cos(angle) - lobe.z * Math.sin(angle);
        const z = lobe.x * Math.sin(angle) + lobe.z * Math.cos(angle);
        transform.position.set(origin.x + velocityX * age + radius * x,
          origin.y + radius * (0.8 + lobe.y) + age * 0.09,
          origin.z + velocityZ * age + radius * z);
        transform.rotation.set(0, angle, 0);
        transform.scale.set(1, 0.84, 1).multiplyScalar(radius * lobe.size);
        transform.updateMatrix();
        puffClouds.setMatrixAt(index, transform.matrix);
        puffClouds.setColorAt(index, color);
        puffOpacity.setX(index++, 0.82 * remaining);
      }
    }
    puffClouds.count = index;
    puffClouds.instanceMatrix.needsUpdate = index > 0;
    puffOpacity.needsUpdate = index > 0;
    if (puffClouds.instanceColor) puffClouds.instanceColor.needsUpdate = index > 0;

    index = 0;
    for (const { from, to, age } of skids) {
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const width = 0.022 * (1 - THREE.MathUtils.smoothstep(age, SKID_LIFETIME - 0.75, SKID_LIFETIME));
      const x = (from.x + to.x) / 2;
      const z = (from.z + to.z) / 2;
      const y = (from.y + to.y) / 2;
      transform.position.set(x, y, z);
      const run = Math.hypot(dx, dz);
      const rise = to.y - from.y;
      const acrossX = dz / run * 0.011;
      const acrossZ = -dx / run * 0.011;
      const crossRise = offset(x + acrossX, z + acrossZ, y) - offset(x - acrossX, z - acrossZ, y);
      transform.rotation.set(-Math.atan2(rise, run), Math.atan2(dx, dz), Math.atan2(crossRise, 0.022), 'YXZ');
      transform.scale.set(width, 1, Math.hypot(run, rise) + 0.004);
      transform.updateMatrix();
      skidStrips.setMatrixAt(index++, transform.matrix);
    }
    skidStrips.count = index;
    skidStrips.instanceMatrix.needsUpdate = index > 0;
  }

  function reset() {
    puffClouds.count = skidStrips.count = puffIndex = 0;
    puffs = [];
    skids = [];
    for (const tyres of emitters) for (const tyre of tyres) {
      tyre.previousSkid = undefined;
      tyre.untilPuff = 0;
    }
  }

  return { step, reset, dispose() {
    puffClouds.dispose();
    skidStrips.dispose();
  } };
}
