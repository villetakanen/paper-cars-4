import * as THREE from 'three';
import { buildCleanCreaseEdgesGeometry, NOOP_RAYCAST, shouldEnableWebGlAntialias } from './autumnScenery.js';

export type GraphicRole = 'hero' | 'structure' | 'prop' | 'ground';

export interface GraphicPreset {
  heroWidth: number;
  structureWidth: number;
  propWidth: number;
  creaseOpacity: number;
  shadowTint: string;
  lowBand: number;
  highBand: number;
  sunElevation: number;
  skyHorizon: string;
  skyZenith: string;
  shadowBias: number;
  shadowNormalBias: number;
  toneMapping: 'neutral' | 'none';
}

export const defaultGraphicPreset: GraphicPreset = Object.freeze({
  heroWidth: 2.4,
  structureWidth: 1.7,
  propWidth: 1.4,
  creaseOpacity: 0.8,
  shadowTint: '#7b86a8',
  lowBand: 0.26,
  highBand: 0.57,
  sunElevation: 38,
  skyHorizon: '#f5e1c4',
  skyZenith: '#9dc7e4',
  shadowBias: -0.001,
  shadowNormalBias: 0.002,
  toneMapping: 'none',
});

const INK = 0x1e2230;
const WELD_PRECISION = 10000;

type SourceMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshBasicMaterial;
type HullRole = Exclude<GraphicRole, 'ground'>;
type CelSurface = 'inked' | 'ground' | 'single-wound-ground';

/** Road Block GLBs export the outward triangle first, then its coplanar reverse.
 * Restore one winding only for a fully paired, single-material surface. Leave
 * partial pairs and deliberate back-face UVs alone. */
function buildSingleWoundGround(source: THREE.BufferGeometry): THREE.BufferGeometry | undefined {
  const index = source.getIndex();
  const position = source.getAttribute('position');
  if (!index || !index.count || index.count % 6 || !position || source.groups.length ||
      source.drawRange.start !== 0 || source.drawRange.count < index.count ||
      source.hasAttribute('color') || Object.keys(source.morphAttributes).length) return;

  const uv = source.getAttribute('uv');
  const vertexKeys = Array.from({ length: position.count }, (_, i) =>
    `${position.getX(i)},${position.getY(i)},${position.getZ(i)}/${uv?.getX(i)},${uv?.getY(i)}`);
  const cycleKey = (a: string, b: string, c: string) =>
    a < b && a < c ? `${a}:${b}:${c}` : b < c ? `${b}:${c}:${a}` : `${c}:${a}:${b}`;
  const firstFaces = new Set<string>();
  const pairedFaces = new Set<string>();
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const ka = vertexKeys[a]!, kb = vertexKeys[b]!, kc = vertexKeys[c]!;
    if (ka === kb || kb === kc || ka === kc) return;
    const forward = cycleKey(ka, kb, kc);
    const reverse = cycleKey(kc, kb, ka);
    if (firstFaces.has(forward) || pairedFaces.has(forward)) return;
    if (firstFaces.has(reverse)) {
      pairedFaces.add(forward);
    } else {
      firstFaces.add(forward);
      kept.push(a, b, c);
    }
  }
  if (pairedFaces.size !== firstFaces.size) return;
  return source.clone().setIndex(kept);
}

/** Retain the host's UV/hard-normal splits. Only the separate ink hull uses this bake. */
function buildOutlineHull(source: THREE.BufferGeometry): THREE.BufferGeometry | undefined {
  const position = source.getAttribute('position');
  if (!position || position.count < 3) return;

  const ids = new Map<string, number>();
  const points: THREE.Vector3[] = [];
  const sums: THREE.Vector3[] = [];
  const canonical = Array.from({ length: position.count }, (_, i) => {
    const point = new THREE.Vector3().fromBufferAttribute(position, i);
    const key = `${Math.round(point.x * WELD_PRECISION)},${Math.round(point.y * WELD_PRECISION)},${Math.round(point.z * WELD_PRECISION)}`;
    const known = ids.get(key);
    if (known !== undefined) return known;
    const id = points.length;
    ids.set(key, id);
    points.push(point);
    sums.push(new THREE.Vector3());
    return id;
  });

  const index = source.getIndex();
  const end = Math.min(index?.count ?? position.count, source.drawRange.start + source.drawRange.count);
  const triangles = new Set<string>();
  const edges = new Map<string, { count: number; winding: number }>();
  const hullIndex: number[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  for (let i = source.drawRange.start; i + 2 < end; i += 3) {
    const a = canonical[index ? index.getX(i) : i]!;
    const b = canonical[index ? index.getX(i + 1) : i + 1]!;
    const c = canonical[index ? index.getX(i + 2) : i + 2]!;
    if (a === b || b === c || a === c) continue;
    const lo = Math.min(a, b, c);
    const hi = Math.max(a, b, c);
    const key = `${lo}:${a + b + c - lo - hi}:${hi}`;
    if (triangles.has(key)) continue; // Some Kenney exports duplicate faces in reverse.
    ab.subVectors(points[b]!, points[a]!);
    ac.subVectors(points[c]!, points[a]!);
    const areaNormal = ab.cross(ac);
    if (areaNormal.lengthSq() < 1e-20) continue;
    triangles.add(key);
    hullIndex.push(a, b, c);
    for (const id of [a, b, c]) sums[id]!.add(areaNormal);
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const edge = u < v ? `${u}:${v}` : `${v}:${u}`;
      const usage = edges.get(edge) ?? { count: 0, winding: 0 };
      usage.count++;
      usage.winding += u < v ? 1 : -1;
      edges.set(edge, usage);
    }
  }
  // An inverted back face can cover the front of a card or open shell. The
  // welded crease/boundary pass still gives those meshes ink without a hull.
  if (!hullIndex.length || [...edges.values()].some(e => e.count !== 2 || e.winding !== 0)) return;
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(p => p.toArray()), 3));
  hull.setAttribute('aOutlineNormal', new THREE.Float32BufferAttribute(sums.flatMap(n => n.normalize().toArray()), 3));
  hull.setIndex(hullIndex);
  return hull;
}

function buildCreases(source: THREE.BufferGeometry, ground: boolean): THREE.BufferGeometry {
  const lines = buildCleanCreaseEdgesGeometry(source, 32, 0.035, ground);
  const positions = lines.getAttribute('position');
  if (!ground || !positions?.count) return lines;

  // The shared extractor already removes vertical foundation stitches. A road
  // or sidewalk can also end in a horizontal crease at the tile boundary;
  // that edge is not a curb when another tile continues the surface.
  source.computeBoundingBox();
  const { min, max } = source.boundingBox!;
  const onPlane = (a: number, b: number, edge: number) =>
    Math.abs(a - edge) < 1 / WELD_PRECISION && Math.abs(b - edge) < 1 / WELD_PRECISION;
  const kept: number[] = [];
  for (let i = 0; i < positions.count; i += 2) {
    const ax = positions.getX(i), bx = positions.getX(i + 1);
    const az = positions.getZ(i), bz = positions.getZ(i + 1);
    if (onPlane(ax, bx, min.x) || onPlane(ax, bx, max.x) ||
        onPlane(az, bz, min.z) || onPlane(az, bz, max.z)) continue;
    kept.push(ax, positions.getY(i), az, bx, positions.getY(i + 1), bz);
  }
  lines.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  return lines;
}

/** Shared by the development specimens only; host meshes and scene lifetimes stay with the caller. */
export function createGraphicStyle() {
  let preset = { ...defaultGraphicPreset };
  const owned = new Set<THREE.BufferGeometry | THREE.Material>();
  const materialCaches: Record<CelSurface, WeakMap<SourceMaterial, THREE.MeshLambertMaterial>> = {
    inked: new WeakMap(), ground: new WeakMap(), 'single-wound-ground': new WeakMap(),
  };
  const singleWoundGround = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry | null>();
  const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry | null>();
  const creaseCaches = [new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>(),
    new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()] as const;
  const styled = new WeakSet<THREE.Mesh>();
  const rigs = new Map<THREE.Scene, { sun: THREE.DirectionalLight; radius: number }>();
  const shadowResolution = shouldEnableWebGlAntialias() ? 2048 : 1024;
  const viewport = { value: new THREE.Vector2(1, 1) };
  const widths = {
    hero: { value: preset.heroWidth },
    structure: { value: preset.structureWidth },
    prop: { value: preset.propWidth },
  };
  const horizon = { value: new THREE.Color(preset.skyHorizon) };
  const zenith = { value: new THREE.Color(preset.skyZenith) };
  const bands = { value: new THREE.Vector2(preset.lowBand, preset.highBand) };
  const shade = { value: new THREE.Color(preset.shadowTint) };

  function own<T extends THREE.BufferGeometry | THREE.Material>(resource: T): T {
    owned.add(resource);
    // The page can also release these through its aggregate scene disposal.
    const released = () => {
      owned.delete(resource);
      resource.removeEventListener('dispose', released);
    };
    resource.addEventListener('dispose', released);
    return resource;
  }

  const creaseInk = own(new THREE.LineBasicMaterial({
    color: INK, transparent: true, opacity: preset.creaseOpacity, depthWrite: false, toneMapped: false,
  }));
  const hullInks = new Map<HullRole, THREE.ShaderMaterial>();
  function hullInk(role: HullRole) {
    const cached = hullInks.get(role);
    if (cached) return cached;
    const material = own(new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
      fog: true,
      toneMapped: false,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uInk: { value: new THREE.Color(INK) },
        uOutlineWidthPx: widths[role],
        uViewportSize: viewport,
      },
      vertexShader: /* glsl */`
        attribute vec3 aOutlineNormal;
        uniform float uOutlineWidthPx;
        uniform vec2 uViewportSize;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vec4 clip = projectionMatrix * mvPosition;
          vec4 push = projectionMatrix * vec4(normalMatrix * aOutlineNormal, 0.0);
          // Differentiate the perspective divide, then normalize in pixel space.
          vec2 dir = (push.xy * clip.w - clip.xy * push.w) * uViewportSize;
          dir /= max(length(dir), 1e-6);
          float distanceScale = mix(1.0, 0.45, smoothstep(7.0, 24.0, clip.w));
          clip.xy += dir * (2.0 * uOutlineWidthPx * distanceScale / uViewportSize) * max(clip.w, 0.0);
          gl_Position = clip;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uInk;
        uniform float uOutlineWidthPx;
        #include <fog_pars_fragment>
        void main() {
          if (uOutlineWidthPx <= 0.0) discard;
          gl_FragColor = vec4(uInk, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    }));
    hullInks.set(role, material);
    return material;
  }

  function celMaterial(source: SourceMaterial, surface: CelSurface) {
    const cache = materialCaches[surface];
    const cached = cache.get(source);
    if (cached) return cached;
    const material = own(new THREE.MeshLambertMaterial({
      name: source.name,
      color: source.color,
      map: source.map,
      alphaMap: source.alphaMap,
      alphaTest: source.alphaTest,
      alphaToCoverage: source.alphaToCoverage,
      vertexColors: source.vertexColors,
      flatShading: 'flatShading' in source && source.flatShading,
      opacity: source.opacity,
      transparent: source.transparent,
      // Let the shadow pass use the back faces of the restored shell, not the
      // coincident reverse triangles that used to shadow the asphalt itself.
      side: source.side,
      shadowSide: surface === 'single-wound-ground' ? THREE.BackSide : source.shadowSide,
      depthWrite: source.depthWrite,
      // Biasing the fill away from crease ink is useful on other models, but
      // on coplanar tiles it lets sidewalls bleed through the shared top edge.
      polygonOffset: source.polygonOffset || surface === 'inked',
      polygonOffsetFactor: source.polygonOffset ? source.polygonOffsetFactor : 1,
      polygonOffsetUnits: source.polygonOffset ? source.polygonOffsetUnits : 1,
    }));
    material.onBeforeCompile = shader => {
      const shadowAnchor = '#include <shadowmap_pars_fragment>';
      // Distributed Three.js strips GLSL comments; use the chunk includes instead.
      const lightingBlock = /#include <lights_lambert_fragment>[\s\S]*?(?=\s*#include <envmap_fragment>)/;
      if (!shader.fragmentShader.includes(shadowAnchor)) {
        throw new Error(`Look-Dev cel shader: missing Lambert anchor ${shadowAnchor}`);
      }
      if (!lightingBlock.test(shader.fragmentShader)) {
        throw new Error('Look-Dev cel shader: missing Lambert lighting block (<lights_lambert_fragment> through <envmap_fragment>)');
      }
      shader.uniforms.uCelBands = bands;
      shader.uniforms.uShadowTint = shade;
      // Lambert still handles albedo/alpha maps, normals, light uniforms, shadows,
      // fog and output conversion. Replace only the lighting calculation.
      shader.fragmentShader = shader.fragmentShader.replace(shadowAnchor, /* glsl */`
        #include <shadowmap_pars_fragment>
        #include <shadowmask_pars_fragment>
        uniform vec2 uCelBands;
        uniform vec3 uShadowTint;
      `).replace(lightingBlock, /* glsl */`
        float incidence = 1.0;
        vec3 sunColor = vec3(1.0);
        #if NUM_DIR_LIGHTS > 0
          incidence = max(dot(normal, directionalLights[0].direction), 0.0);
          sunColor = directionalLights[0].color;
        #endif
        // Derivatives of the lighting term (not the binary shadow lookup) keep
        // normal-band transitions AA without widening cast-shadow edges.
        float aa = clamp(0.65 * fwidth(incidence), 0.003, 0.045);
        float key = incidence * getShadowMask();
        float mid = smoothstep(uCelBands.x - aa, uCelBands.x + aa, key);
        float lit = smoothstep(uCelBands.y - aa, uCelBands.y + aa, key);
        vec3 fill = vec3(1.0);
        #if NUM_HEMI_LIGHTS > 0
          fill = getHemisphereLightIrradiance(hemisphereLights[0], normal);
        #endif
        vec3 cool = uShadowTint * (0.65 + 0.75 * fill);
        vec3 lightBand = mix(cool, mix(cool, sunColor, 0.60), mid);
        lightBand = mix(lightBand, sunColor, lit);
        vec3 outgoingLight = diffuseColor.rgb * lightBand;
      `);
    };
    material.customProgramCacheKey = () => 'lookdev-graphic-cel-r187';
    cache.set(source, material);
    return material;
  }

  const skyGeometry = own(new THREE.PlaneGeometry(2, 2));
  const skyMaterial = own(new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { uHorizon: horizon, uZenith: zenith },
    vertexShader: /* glsl */`
      varying vec3 vRay;
      void main() {
        gl_Position = vec4(position.xy, 1.0, 1.0);
        vec4 ray = inverse(projectionMatrix) * gl_Position;
        vec3 viewRay = projectionMatrix[3][3] == 1.0 ? vec3(0.0, 0.0, -1.0) : ray.xyz;
        vRay = transpose(mat3(viewMatrix)) * viewRay;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vRay;
      uniform vec3 uHorizon;
      uniform vec3 uZenith;
      void main() {
        float elevation = normalize(vRay).y;
        gl_FragColor = vec4(mix(uHorizon, uZenith, smoothstep(0.0, 0.65, elevation)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
  const groundGeometry = own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const groundSource = new THREE.MeshLambertMaterial({ color: 0xbdc49b });
  const groundMaterial = celMaterial(groundSource, 'ground');
  groundSource.dispose();

  function syncSun(sun: THREE.DirectionalLight, radius: number) {
    const elevation = THREE.MathUtils.degToRad(preset.sunElevation);
    const distance = radius * 2.8;
    const horizontal = distance * Math.cos(elevation);
    sun.position.set(horizontal * 0.8, distance * Math.sin(elevation), horizontal * 0.6);
    sun.shadow.bias = preset.shadowBias;
    sun.shadow.normalBias = preset.shadowNormalBias;
    sun.shadow.needsUpdate = true;
  }

  return {
    configureRenderer(renderer: THREE.WebGLRenderer): void {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = preset.toneMapping === 'neutral' ? THREE.NeutralToneMapping : THREE.NoToneMapping;
      renderer.toneMappingExposure = 1;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.BasicShadowMap;
    },

    setPreset(next: GraphicPreset): void {
      preset = { ...next };
      widths.hero.value = preset.heroWidth;
      widths.structure.value = preset.structureWidth;
      widths.prop.value = preset.propWidth;
      creaseInk.opacity = preset.creaseOpacity;
      bands.value.set(preset.lowBand, preset.highBand);
      shade.value.set(preset.shadowTint);
      horizon.value.set(preset.skyHorizon);
      zenith.value.set(preset.skyZenith);
      for (const [scene, { sun, radius }] of rigs) {
        scene.fog?.color.copy(horizon.value);
        syncSun(sun, radius);
      }
    },

    setViewportSize(width: number, height: number): void {
      viewport.value.set(Math.max(1, width), Math.max(1, height));
    },

    style(root: THREE.Object3D, role: GraphicRole): void {
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh) || styled.has(object)) return;
        const source = Array.isArray(object.material) ? object.material : [object.material];
        if (!source.length || !source.every((mat): mat is SourceMaterial =>
          mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshLambertMaterial ||
          mat instanceof THREE.MeshBasicMaterial)) return;
        styled.add(object);
        const print = source.every(mat => mat.polygonOffset && mat.polygonOffsetFactor < 0);
        let surface: CelSurface = role === 'ground' ? 'ground' : 'inked';
        if (role === 'ground' && !print && !Array.isArray(object.material) &&
            !source[0]!.transparent && !source[0]!.alphaTest && source[0]!.side === THREE.DoubleSide &&
            source[0]!.shadowSide === null && !source[0]!.alphaMap && (source[0]!.map?.channel ?? 0) === 0) {
          const original = object.geometry;
          if (!singleWoundGround.has(original)) {
            const geometry = buildSingleWoundGround(original);
            singleWoundGround.set(original, geometry ? own(geometry) : null);
          }
          const geometry = singleWoundGround.get(original);
          if (geometry) {
            object.geometry = geometry;
            surface = 'single-wound-ground';
          }
        }
        const materials = source.map(material => celMaterial(material, surface));
        object.material = Array.isArray(object.material) ? materials : materials[0]!;
        object.receiveShadow = true;
        object.castShadow = !print;
        if (print) return; // Coplanar decals (e.g. paper tape) are not separate geometry in ink/shadow.

        if (role !== 'ground' && source.every(mat => !mat.transparent && !mat.alphaTest)) {
          if (!hullCache.has(object.geometry)) {
            const geometry = buildOutlineHull(object.geometry);
            hullCache.set(object.geometry, geometry ? own(geometry) : null);
          }
          const geometry = hullCache.get(object.geometry);
          if (geometry) {
            const hull = new THREE.Mesh(geometry, hullInk(role));
            hull.name = 'graphic-hull';
            hull.raycast = NOOP_RAYCAST;
            hull.renderOrder = 1;
            styled.add(hull);
            object.add(hull);
          }
        }

        const cache = creaseCaches[role === 'ground' ? 1 : 0];
        let geometry = cache.get(object.geometry);
        if (!geometry) {
          geometry = own(buildCreases(object.geometry, role === 'ground'));
          cache.set(object.geometry, geometry);
        }
        if (geometry.getAttribute('position')?.count) {
          const lines = new THREE.LineSegments(geometry, creaseInk);
          lines.name = 'graphic-creases';
          lines.raycast = NOOP_RAYCAST;
          lines.renderOrder = 2;
          object.add(lines);
        }
      });
    },

    setupScene(scene: THREE.Scene, radius: number): void {
      if (rigs.has(scene)) return;
      scene.fog = new THREE.Fog(horizon.value, Math.max(6, radius * 1.5), Math.max(38, radius * 5));
      const sky = new THREE.Mesh(skyGeometry, skyMaterial);
      sky.name = 'graphic-sky';
      sky.frustumCulled = false;
      sky.renderOrder = -100;
      sky.raycast = NOOP_RAYCAST;
      const ground = new THREE.Mesh(groundGeometry, groundMaterial);
      ground.name = 'graphic-ground';
      ground.position.y = -0.004;
      ground.scale.setScalar(Math.max(400, radius * 14));
      ground.receiveShadow = true;
      ground.raycast = NOOP_RAYCAST;
      styled.add(sky).add(ground);
      const fill = new THREE.HemisphereLight(0xdceeff, 0xd9c4a3, 0.9);
      const sun = new THREE.DirectionalLight(0xfff4de, 1.1);
      sun.name = 'graphic-sun';
      sun.castShadow = true;
      sun.shadow.mapSize.setScalar(shadowResolution);
      const camera = sun.shadow.camera;
      const extent = radius * 1.16;
      camera.left = camera.bottom = -extent;
      camera.right = camera.top = extent;
      camera.near = radius * 1.4;
      camera.far = radius * 4.2;
      camera.updateProjectionMatrix();
      syncSun(sun, radius);
      scene.add(sky, ground, fill, sun, sun.target);
      rigs.set(scene, { sun, radius });
    },

    dispose(): void {
      for (const resource of owned) resource.dispose();
      for (const { sun } of rigs.values()) sun.shadow.dispose();
      rigs.clear();
      hullInks.clear();
    },
  };
}
