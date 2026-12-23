import * as THREE from 'three';
import { createTerrainMaterial, TERRAIN_COLORS } from './terrainMaterials.js';
import type { RoadBlockPieceDefinition } from '../city/catalog.js';
import { buildCleanCreaseEdgesGeometry, shouldEnableWebGlAntialias } from './autumnScenery.js';
import { isPostProcessingScenePass } from './postProcessing.js';

/** Subclasses preserve no-op raycasting across THREE.Object3D.prototype.clone(true). */
class NonInteractiveMesh extends THREE.Mesh {
  override raycast(): void {}
}

class GraphicHull extends NonInteractiveMesh {
  override onBeforeRender(renderer: THREE.WebGLRenderer): void {
    // Expanded hull pixels outside the surface need their own depth for the atmospheric pass.
    const material = this.material as THREE.ShaderMaterial;
    material.depthWrite = !material.transparent && isPostProcessingScenePass(renderer);
  }

  override onAfterRender(): void {
    (this.material as THREE.ShaderMaterial).depthWrite = false;
  }
}

class NonInteractiveLineSegments extends THREE.LineSegments {
  override raycast(): void {}
}

export type GraphicRole = 'hero' | 'structure' | 'prop' | 'foliage' | 'ground';
export type GraphicStyle = ReturnType<typeof createGraphicStyle>;

export interface GraphicPreset {
  heroWidth: number;
  structureWidth: number;
  propWidth: number;
  creaseOpacity: number;
  rimStrength: number;
  specStrength: number;
  sunsetBlend: number;
  horizonRidgeStrength: number;
  bloomStrength: number;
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

export const legacyLookDevPreset: GraphicPreset = Object.freeze({
  heroWidth: 2.6,
  structureWidth: 1.6,
  propWidth: 1.1,
  creaseOpacity: 0.58,
  rimStrength: 0.28,
  specStrength: 0.64,
  sunsetBlend: 0.98,
  horizonRidgeStrength: 1,
  bloomStrength: 0.34,
  shadowTint: '#6072a4',
  lowBand: 0.46,
  highBand: 0.61,
  sunElevation: 22,
  skyHorizon: '#ffd29e',
  skyZenith: '#286ec4',
  shadowBias: -0.0029,
  shadowNormalBias: 0.036,
  toneMapping: 'none',
});

export const defaultGraphicPreset: GraphicPreset = Object.freeze({
  ...legacyLookDevPreset,
  shadowTint: '#505a76',
});

const INK = 0x1d233a;
const CREASE_INK = 0x262f4d;
const WELD_PRECISION = 10000;

const hdrLuminance = /* glsl */`
  float linearLuminance(vec3 rgb) {
    return dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  }

  vec3 limitDiffuseLuminance(vec3 rgb) {
    return rgb / max(1.0, linearLuminance(rgb));
  }
`;

type SourceMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshBasicMaterial;
type HullRole = Exclude<GraphicRole, 'ground'>;
type CelSurface = GraphicRole | 'glass' | 'glow' | 'car-glow' | 'single-wound-ground' | 'turf';

// Keep the shadow side of a moving car readable against the road. World-space
// reflections follow the horizon, while the key light follows the scene sun.
const carShading = /* glsl */`
  vec3 shadeCar(vec3 base, vec3 normal, vec3 lightDir, vec3 viewDir, vec3 lightBand, float coverage) {
    vec3 worldNormal = normalize(vCelWorldNormal);
    vec3 ray = normalize(vCelWorldPos - cameraPosition);
    float reflectedY = reflect(ray, worldNormal).y;
    float facing = clamp(-dot(ray, worldNormal), 0.0, 1.0);
    if (uCarFinish.y > 0.5) {
      // Narrow horizon stripe between the dark road and smoked sky.
      vec3 glass = mix(vec3(0.006, 0.011, 0.026), vec3(0.033, 0.081, 0.171),
                       smoothstep(-0.04, 0.01, reflectedY));
      glass = mix(glass, vec3(0.012, 0.029, 0.08), smoothstep(0.16, 0.18, reflectedY));
      return glass + vec3(0.10, 0.15, 0.23) * pow(1.0 - facing, 3.0);
    }

    // Signed incidence keeps the folds along the shaded flank distinct.
    float incidence = dot(normal, lightDir);
    float key = incidence + 0.42 * worldNormal.y;
    float mid = smoothstep(0.08, 0.14, key) * coverage;
    float sun = smoothstep(0.54, 0.59, key) * coverage;
    float upper = max(worldNormal.y, 0.0);
    float sky = smoothstep(0.01, 0.09, reflectedY);
    vec3 bounce = mix(vec3(0.295, 0.36, 0.484), vec3(0.51, 0.605, 0.765), 0.75 * upper + 0.25 * sky);
    vec3 band = mix(bounce, vec3(0.62, 0.648, 0.737), mid);
    band = mix(band, vec3(0.98, 0.89, 0.825), sun);
    float luma = dot(base, vec3(0.30, 0.59, 0.11));
    float dark = 1.0 - smoothstep(0.05, 0.20, luma);
    float direct = smoothstep(0.30, 0.72, incidence) * coverage;
    vec3 diffuse = mix(base * band * (1.0 - 0.24 * dark), base * lightBand, 0.58 * direct * (1.0 - dark));

    vec3 skyBlue = vec3(0.56, 0.737, 1.0);
    float grazing = (1.0 - smoothstep(0.06, 0.32, facing)) * (uRimStrength / ${defaultGraphicPreset.rimStrength});
    if (uCarFinish.x < 0.5) {
      // Keep rubber matte and leave the deepest grille and wheel recesses dark.
      float sheen = 0.006 + 0.021 * upper + 0.011 * sky + 0.013 * grazing;
      return diffuse + skyBlue * sheen * smoothstep(0.004, 0.018, luma);
    }

    float horizon = sky - smoothstep(0.11, 0.14, reflectedY);
    float enamel = 0.033 + 0.035 * sky + 0.15 * grazing + 0.045 * horizon;
    float shoulder = smoothstep(0.26, 0.33, upper) * (1.0 - smoothstep(0.75, 0.85, upper));
    float glint = smoothstep(0.96, 0.975, dot(normal, normalize(lightDir + viewDir)));
    return diffuse + skyBlue * enamel * (1.0 - 0.8 * direct)
      + vec3(0.13, 0.11, 0.08) * shoulder * mid
      + vec3(0.11, 0.095, 0.075) * glint * sun * (uSpecStrength / ${defaultGraphicPreset.specStrength});
  }
`;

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

/** Bake welded smooth shading normals on faceted low-poly foliage so cel bands
 * wrap smoothly across canopies instead of breaking into wireframe facets. */
function buildSmoothFoliageGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const clone = source.clone();
  const position = clone.getAttribute('position');
  if (!position || position.count < 3) return clone;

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

  const index = clone.getIndex();
  const count = index ? index.count : position.count;
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const seen = new Set<string>();
  for (let i = 0; i + 2 < count; i += 3) {
    const a = canonical[index ? index.getX(i) : i]!;
    const b = canonical[index ? index.getX(i + 1) : i + 1]!;
    const c = canonical[index ? index.getX(i + 2) : i + 2]!;
    if (a === b || b === c || a === c) continue;
    const lo = Math.min(a, b, c);
    const hi = Math.max(a, b, c);
    const key = `${lo}:${a + b + c - lo - hi}:${hi}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ab.subVectors(points[b]!, points[a]!);
    ac.subVectors(points[c]!, points[a]!);
    const areaNormal = ab.cross(ac);
    if (areaNormal.lengthSq() < 1e-20) continue;
    sums[a]!.add(areaNormal);
    sums[b]!.add(areaNormal);
    sums[c]!.add(areaNormal);
  }
  for (const sum of sums) {
    if (sum.lengthSq() > 1e-20) sum.normalize();
    else sum.set(0, 1, 0);
  }
  const normals = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const n = sums[canonical[i]!]!;
    normals[i * 3] = n.x;
    normals[i * 3 + 1] = n.y;
    normals[i * 3 + 2] = n.z;
  }
  clone.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return clone;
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
    if (triangles.has(key)) continue;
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
  // Reject flat open cards/planes (where most edges are boundary edges) while
  // allowing 3D shells like trees whose trunk bottoms are open.
  if (hullIndex.length < 12) return;
  let sharedEdges = 0;
  for (const e of edges.values()) {
    if (e.count === 2 && e.winding === 0) sharedEdges++;
  }
  if (sharedEdges / edges.size < 0.75) return;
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

function resolveMaterialSurface(material: SourceMaterial, fallback: CelSurface): CelSurface {
  const tagged = material.userData?.celSurface;
  if (tagged === 'glass') return tagged;
  if (tagged === 'glow') return fallback === 'hero' ? 'car-glow' : 'glow';
  // Auto-detect stock paper car glazing (0x405e6e) and rear lamps (0xa22534) / headlamps (0xffefc9).
  if (fallback === 'hero' && !material.map) {
    const hex = material.color.getHex();
    if (hex === 0x405e6e) return 'glass';
    if (hex === 0xffefc9 || hex === 0xa22534) return 'car-glow';
  }
  return fallback;
}

/** Computes world-space center and bounding radius for grid bounds across Builder and Mode 2. */
export function computeGridSceneBounds(
  bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number } | null,
  cellSize: number,
): { readonly center: THREE.Vector3; readonly radius: number } {
  if (!bounds) {
    return { center: new THREE.Vector3(), radius: Math.max(4, 4.5 * cellSize) };
  }
  const center = new THREE.Vector3(
    ((bounds.minX + bounds.maxX) * 0.5) * cellSize,
    0,
    ((bounds.minZ + bounds.maxZ) * 0.5) * cellSize,
  );
  const spanX = Math.max(1, bounds.maxX - bounds.minX + 1);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ + 1);
  const radius = Math.max(4, Math.hypot(spanX, spanZ) * 0.65 * cellSize + 1.5);
  return { center, radius };
}

/** Maps a catalog piece definition to its shared graphic style role. */
export function getPieceGraphicRole(piece: RoadBlockPieceDefinition): GraphicRole {
  if (piece.graphicRole) return piece.graphicRole;
  const isNatureTree =
    (piece.category === 'scenery' &&
      (piece.modelUrl.includes('tree') || piece.modelUrl.includes('foliage') || piece.modelUrl.includes('nature-kit')) &&
      !piece.modelUrl.includes('stone') &&
      !piece.modelUrl.includes('rock')) ||
    piece.id.includes('tree');
  if (isNatureTree) return 'foliage';
  if (piece.category === 'building' || piece.id.includes('tunnel') || piece.id.includes('bridge')) {
    return 'structure';
  }
  if (
    piece.category === 'road' ||
    piece.id.startsWith('pavement-') ||
    piece.id.startsWith('terrain-')
  ) {
    return 'ground';
  }
  return 'prop';
}

function createCanvasGlowTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Grounded contact shadow disc tucked directly beneath a car's wheels. */
export function createCarContactShadow(bounds?: THREE.Box3): THREE.Mesh {
  const geometry = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: 0x0c0f1e,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const shadow = new NonInteractiveMesh(geometry, material);
  shadow.name = 'car-contact-shadow';
  if (bounds) {
    const size = bounds.getSize(new THREE.Vector3());
    shadow.scale.set(size.x * 0.56, 1, size.z * 0.55);
  } else {
    shadow.scale.set(0.095, 1, 0.165);
  }
  shadow.position.y = 0.002;
  return shadow;
}

/** Tapered warm headlight cone and optional twin crimson tail-light glow quads. */
export function createCarGlowRig(bounds: THREE.Box3, { tailHalos = true } = {}): THREE.Group {
  const rig = new THREE.Group();
  rig.name = 'car-anime-glow';
  const size = bounds.getSize(new THREE.Vector3());
  const halfLen = size.z / 2;
  const halfWid = size.x / 2;

  const beamTex = createCanvasGlowTexture(96, 128, (ctx) => {
    const grad = ctx.createLinearGradient(0, 128, 0, 0);
    grad.addColorStop(0, 'rgba(255,242,216,0.56)');
    grad.addColorStop(0.4, 'rgba(255,216,164,0.22)');
    grad.addColorStop(1, 'rgba(255,200,150,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(30, 128);
    ctx.lineTo(66, 128);
    ctx.lineTo(94, 4);
    ctx.lineTo(2, 4);
    ctx.closePath();
    ctx.filter = 'blur(4px)';
    ctx.fill();
  });
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex ?? null,
    color: 0xffefd0,
    opacity: beamTex ? 1 : 0.25,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const beamLen = 0.52;
  const beamGeo = new THREE.PlaneGeometry(size.x * 2.2, beamLen).rotateX(-Math.PI / 2);
  const beam = new NonInteractiveMesh(beamGeo, beamMat);
  beam.name = 'car-headlight-cone';
  beam.position.set(0, 0.005, -(halfLen + beamLen / 2 - 0.02));
  rig.add(beam);

  if (!tailHalos) return rig;

  const tailTex = createCanvasGlowTexture(64, 64, (ctx) => {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,84,108,0.88)');
    grad.addColorStop(0.38, 'rgba(255,28,64,0.32)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  });
  const tailMat = new THREE.MeshBasicMaterial({
    map: tailTex ?? null,
    color: 0xff4c68,
    opacity: tailTex ? 1 : 0.5,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const tailGeo = new THREE.PlaneGeometry(0.068, 0.040);
  for (const side of [-1, 1]) {
    const halo = new NonInteractiveMesh(tailGeo, tailMat);
    halo.name = 'car-taillight-glow';
    halo.position.set(side * halfWid * 0.54, 0.046, halfLen + 0.005);
    halo.rotation.x = -0.32;
    rig.add(halo);
  }
  return rig;
}

interface GraphicRig {
  sun: THREE.DirectionalLight;
  fill: THREE.HemisphereLight;
  ground: THREE.Mesh;
  center: THREE.Vector3;
  radius: number;
  streetShadowBounds?: readonly THREE.Box3[];
}

/** Shared cel, ink, lighting, sky and shadow pipeline for Look-Dev, City Builder and Mode 2. */
export function createGraphicStyle({ legacyLookDev = false } = {}) {
  const calibratedDusk = !legacyLookDev;
  let preset = { ...(legacyLookDev ? legacyLookDevPreset : defaultGraphicPreset) };
  const owned = new Set<THREE.BufferGeometry | THREE.Material>();
  const materialCaches: Record<CelSurface, WeakMap<SourceMaterial, THREE.MeshLambertMaterial>> = {
    hero: new WeakMap(),
    structure: new WeakMap(),
    prop: new WeakMap(),
    foliage: new WeakMap(),
    glass: new WeakMap(),
    glow: new WeakMap(),
    'car-glow': new WeakMap(),
    ground: new WeakMap(),
    'single-wound-ground': new WeakMap(),
    turf: new WeakMap(),
  };
  const singleWoundGround = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry | null>();
  const smoothFoliageCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
  const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry | null>();
  const creaseCaches = [new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>(),
    new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()] as const;
  const styled = new WeakSet<THREE.Mesh>();
  const rigs = new Map<THREE.Scene, GraphicRig>();
  const shadowResolution = shouldEnableWebGlAntialias() ? 2048 : 1024;
  const streetShadowCoverage = { value: 0 };
  const viewport = { value: new THREE.Vector2(1, 1) };
  const widths = {
    hero: { value: preset.heroWidth },
    structure: { value: preset.structureWidth },
    prop: { value: preset.propWidth },
    foliage: { value: preset.propWidth },
  };
  const horizon = { value: new THREE.Color(preset.skyHorizon) };
  const zenith = { value: new THREE.Color(preset.skyZenith) };
  const sunDir = { value: new THREE.Vector3(0.6, 0.35, 0.45).normalize() };
  const bands = { value: new THREE.Vector2(preset.lowBand, preset.highBand) };
  const shade = { value: new THREE.Color(preset.shadowTint) };
  const rimStrength = { value: preset.rimStrength };
  const specStrength = { value: preset.specStrength };
  const sunsetBlend = { value: preset.sunsetBlend };
  const ridgeStrength = { value: preset.horizonRidgeStrength };
  const hdrScene = { value: 0 };

  function syncHdrScene(renderer: THREE.WebGLRenderer): void {
    hdrScene.value = isPostProcessingScenePass(renderer) ? 1 : 0;
  }

  function own<T extends THREE.BufferGeometry | THREE.Material>(resource: T): T {
    owned.add(resource);
    const released = () => {
      owned.delete(resource);
      resource.removeEventListener('dispose', released);
    };
    resource.addEventListener('dispose', released);
    return resource;
  }

  const creaseInk = own(new THREE.LineBasicMaterial({
    color: CREASE_INK, transparent: true, opacity: preset.creaseOpacity, depthWrite: false, toneMapped: false,
  }));
  const softCreaseInk = own(new THREE.LineBasicMaterial({
    color: CREASE_INK, transparent: true, opacity: preset.creaseOpacity * 0.52, depthWrite: false, toneMapped: false,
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
          vec2 dir = (push.xy * clip.w - clip.xy * push.w) * uViewportSize;
          dir /= max(length(dir), 1e-6);
          float distanceScale = mix(1.0, 0.28, smoothstep(2.4, 11.0, clip.w));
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
    const isGround = surface === 'ground' || surface === 'single-wound-ground' || surface === 'turf';
    const isFoliage = surface === 'foliage';
    const isHero = surface === 'hero';
    const isStructure = surface === 'structure';
    const isGlass = surface === 'glass';
    const isGlow = surface === 'glow' || surface === 'car-glow';

    const material = own(new THREE.MeshLambertMaterial({
      name: source.name,
      color: source.color,
      map: source.map,
      alphaMap: source.alphaMap,
      alphaTest: source.alphaTest,
      alphaToCoverage: source.alphaToCoverage,
      vertexColors: source.vertexColors,
      flatShading: isFoliage ? false : ('flatShading' in source && source.flatShading),
      opacity: source.opacity,
      transparent: source.transparent,
      side: source.side,
      shadowSide: surface === 'single-wound-ground' ? THREE.BackSide : source.shadowSide,
      depthWrite: source.depthWrite,
      polygonOffset: source.polygonOffset || !isGround,
      polygonOffsetFactor: source.polygonOffset ? source.polygonOffsetFactor : 1,
      polygonOffsetUnits: source.polygonOffset ? source.polygonOffsetUnits : 1,
    }));

    const surfaceFlags = {
      value: new THREE.Vector4(
        isHero ? 1.0 : isFoliage ? 0.45 : isStructure ? 0.16 : 0.18, // x: rim multiplier
        isHero ? 1.0 : surface === 'prop' ? 0.4 : 0.0,               // y: specular multiplier
        isGlow ? 2.0 : isGlass ? 1.0 : 0.0,                          // z: 0=cel, 1=smoky dusk glass, 2=anime emissive glow
        isFoliage ? 0.28 : isStructure ? 0.18 : 0.0,                 // w: vertical depth gradient
      ),
    };
    const gradePavement = { value: isGround && !source.userData.preserveGroundColor ? 1.0 : 0.0 };

    material.onBeforeRender = syncHdrScene;
    material.onBeforeCompile = shader => {
      const shadowAnchor = '#include <shadowmap_pars_fragment>';
      const lightingBlock = /#include <lights_lambert_fragment>[\s\S]*?(?=\s*#include <envmap_fragment>)/;
      if (!shader.fragmentShader.includes(shadowAnchor)) {
        throw new Error(`Graphic cel shader: missing Lambert anchor ${shadowAnchor}`);
      }
      if (!lightingBlock.test(shader.fragmentShader)) {
        throw new Error('Graphic cel shader: missing Lambert lighting block (<lights_lambert_fragment> through <envmap_fragment>)');
      }
      shader.uniforms.uCelBands = bands;
      shader.uniforms.uShadowTint = shade;
      shader.uniforms.uStreetShadowCoverage = streetShadowCoverage;
      shader.uniforms.uRimStrength = rimStrength;
      shader.uniforms.uSpecStrength = specStrength;
      shader.uniforms.uSunsetBlend = sunsetBlend;
      shader.uniforms.uSkyHorizon = horizon;
      shader.uniforms.uSkyZenith = zenith;
      shader.uniforms.uSurfaceFlags = surfaceFlags;
      shader.uniforms.uGradePavement = gradePavement;
      shader.uniforms.uBalanceBuildingLight = { value: isStructure && source.userData.buildingPaint ? 1 : 0 };
      shader.uniforms.uHdrScene = hdrScene;
      if (surface === 'turf') shader.uniforms.uSunDir = sunDir;
      shader.uniforms.uCarFinish = { value: new THREE.Vector2(source.userData.carEnamel ? 1 : 0, source.userData.cabinGlass ? 1 : 0) };

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */`
          #include <common>
          varying vec3 vCelWorldPos;
          varying vec3 vCelWorldNormal;
          varying float vCelLocalY;
        `)
        .replace('#include <worldpos_vertex>', /* glsl */`
          #include <worldpos_vertex>
          vec4 celWorld = modelMatrix * vec4(transformed, 1.0);
          vCelWorldPos = celWorld.xyz;
          vCelWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          vCelLocalY = transformed.y;
        `);

      shader.fragmentShader = shader.fragmentShader
        .replace(shadowAnchor, /* glsl */`
          #include <shadowmap_pars_fragment>
          #include <shadowmask_pars_fragment>
          varying vec3 vCelWorldPos;
          varying vec3 vCelWorldNormal;
          varying float vCelLocalY;
          uniform vec2 uCelBands;
          uniform vec3 uShadowTint;
          uniform float uStreetShadowCoverage;
          uniform float uRimStrength;
          uniform float uSpecStrength;
          uniform float uSunsetBlend;
          uniform vec3 uSkyHorizon;
          uniform vec3 uSkyZenith;
          uniform vec4 uSurfaceFlags;
          uniform float uGradePavement;
          uniform float uBalanceBuildingLight;
          uniform vec2 uCarFinish; // enamel skylight, tinted cabin reflection
          uniform float uHdrScene;
          ${hdrLuminance}
          ${calibratedDusk ? '#define CALIBRATED_DUSK' : ''}
          ${calibratedDusk && isHero ? '#define CAR_BODY\n' + carShading : ''}
          ${calibratedDusk && surface === 'car-glow' ? '#define CAR_LAMP' : ''}
          ${surface === 'turf' ? '#define TURF' : ''}
          #ifdef TURF
            uniform vec3 uSunDir;
          #endif

          #ifdef CALIBRATED_DUSK
            float celGlint(vec3 normal, vec3 lightDir, vec3 viewDir, float facing) {
              float ndoth = max(dot(normal, normalize(lightDir + viewDir)), 0.0);
              float edge = clamp(fwidth(ndoth) * 0.65, 0.004, 0.025);
              // Leave grazing angles to the silhouette band, not the key glint.
              return smoothstep(0.94 - edge, 0.94 + edge, ndoth) * smoothstep(0.32, 0.52, facing);
            }
          #endif
        `)
        .replace(lightingBlock, /* glsl */`
          float incidence = 1.0;
          vec3 sunColor = vec3(1.0);
          vec3 lightDir = vec3(0.0, 1.0, 0.0);
          #if NUM_DIR_LIGHTS > 0
            lightDir = directionalLights[0].direction;
            incidence = max(dot(normal, lightDir), 0.0);
            sunColor = directionalLights[0].color;
          #endif

          // Re-sharpen PCF-filtered shadows into razor-clean graphic anime shadows.
          float rawShadow = getShadowMask();
          float shadowAA = clamp(0.65 * fwidth(rawShadow), 0.035, 0.14);
          float shadowMask = smoothstep(0.5 - shadowAA, 0.5 + shadowAA, rawShadow);

          // Gentle upward exposure lift keeps sunlit streets crisp at low sunset angles,
          // while cast shadows plunge cleanly into deep twilight indigo.
          float upExposure = clamp(vCelWorldNormal.y, 0.0, 1.0) * 0.24;
          float aa = clamp(0.65 * fwidth(incidence), 0.004, 0.05);
          // In the chase view, quantize the sunlit surface first, then use
          // the PCF result as coverage. Quantizing the filtered cast edge
          // again exaggerates texel steps and makes the PCF noise visible.
          float key = clamp((incidence + upExposure) * mix(shadowMask, 1.0, uStreetShadowCoverage), 0.0, 1.0);
          float coverage = mix(1.0, rawShadow, uStreetShadowCoverage);
          float mid = smoothstep(uCelBands.x - aa, uCelBands.x + aa, key);
          float lit = smoothstep(uCelBands.y - aa, uCelBands.y + aa, key);

          vec3 fill = vec3(0.5);
          #if NUM_HEMI_LIGHTS > 0
            fill = getHemisphereLightIrradiance(hemisphereLights[0], normal);
          #endif

          #ifdef CALIBRATED_DUSK
            // Balance sunlit streets and painted buildings before shadow coverage.
            // Keep the tan-stone correction below exclusive to pavement.
            if (uGradePavement > 0.5 || uBalanceBuildingLight > 0.5) {
              float green = diffuseColor.g - max(diffuseColor.r, diffuseColor.b);
              float street = 1.0 - smoothstep(0.0, 0.025, green);
              float brightness = dot(sunColor, vec3(0.299, 0.587, 0.114));
              vec3 skylight = brightness * vec3(0.95, 1.0, 1.06);
              sunColor = mix(sunColor, skylight, 0.67 * street);
            }
            // Deepen into twilight without pushing the blue channel into cornflower.
            vec3 duskShadowTint = mix(uShadowTint, uShadowTint * vec3(0.74, 0.76, 0.84), uSunsetBlend);
            vec3 deepShadow = duskShadowTint * mix(vec3(0.84), vec3(1.14), clamp(fill, 0.0, 1.0));
          #else
            vec3 duskShadowTint = mix(uShadowTint, uShadowTint * vec3(0.72, 0.72, 0.94), uSunsetBlend);
            vec3 deepShadow = duskShadowTint * mix(vec3(0.76, 0.82, 1.02), vec3(1.06, 1.10, 1.24), clamp(fill, 0.0, 1.0));
          #endif
          vec3 coolMid = mix(deepShadow, sunColor * vec3(0.98, 0.96, 1.00), mix(0.58, 0.48, uSunsetBlend));
          vec3 lightBand = mix(deepShadow, coolMid, mid);
          lightBand = mix(deepShadow, mix(lightBand, sunColor, lit), coverage);
          mid *= coverage;
          lit *= coverage;

          // Correct the original tan stone separately from the lighting. Neutral
          // City Kit pavement and cool asphalt keep their source colours.
          vec3 baseRgb = diffuseColor.rgb;
          if (uGradePavement > 0.5) {
            float luma = dot(baseRgb, vec3(0.299, 0.587, 0.114));
            float isWarmTan = smoothstep(0.01, 0.06, baseRgb.r - baseRgb.g)
              * smoothstep(0.02, 0.10, baseRgb.g - baseRgb.b)
              * smoothstep(0.12, 0.35, luma);
            vec3 crispStone = vec3(luma * 0.88, luma * 0.96, luma * 1.18);
            baseRgb = mix(baseRgb, crispStone, isWarmTan * 0.95);
          }

          // Subtle vertical height gradient adds sunlit painterly volume to buildings and tree crowns.
          float gradStr = uSurfaceFlags.w;
          if (gradStr > 0.001) {
            float hNorm = clamp(vCelLocalY * 0.95, 0.0, 1.0);
            vec3 bottomTint = mix(vec3(1.0), vec3(0.78, 0.82, 0.96), gradStr);
            vec3 topTint = mix(vec3(1.0), vec3(1.10, 1.07, 1.00), gradStr);
            lightBand *= mix(bottomTint, topTint, hNorm);
          }

          #ifdef TURF
            // Use the horizontal sun direction so shallow grades remain legible at dusk.
            // The broad transitions follow the interpolated slope across cell boundaries.
            vec3 turfNormal = normalize(vCelWorldNormal);
            float bankFacing = dot(turfNormal.xz, normalize(uSunDir.xz));
            float sunwardBank = smoothstep(0.085, 0.12, bankFacing);
            // A slope nearly side-on to the sun needs a cooler flank even if
            // its upward-facing normal still falls into the lit cel band.
            float shadedBank = smoothstep(0.018, 0.046, 0.46 * length(turfNormal.xz) - bankFacing);
            float height = max(vCelWorldPos.y, 0.0);
            float heightLift = height / (height + 0.34);
            float sunlight = mix(0.16, 1.0, rawShadow);
            vec3 litTurf = vec3(1.0) + max(heightLift, sunwardBank)
              * vec3(0.88, 0.65, 0.27) * sunlight;
            lightBand *= mix(litTurf, vec3(0.36, 0.54, 0.80), shadedBank * 0.92);
          #endif

          vec3 viewDir = normalize(vViewPosition);
          vec3 outgoingLight;

          // Painted panels pick up cool skylight; keep directional warmth on the rim.
          if (uCarFinish.x > 0.0) {
            float value = dot(lightBand, vec3(0.299, 0.587, 0.114));
            vec3 skyFill = value * vec3(0.94, 1.0, 1.14);
            lightBand = mix(lightBand, skyFill, 0.76 * mid);
          }

          #ifdef CAR_BODY
          outgoingLight = shadeCar(baseRgb, normal, lightDir, viewDir, lightBand,
                                   mix(shadowMask, rawShadow, uStreetShadowCoverage));
          #else
          if (uSurfaceFlags.z > 1.5) {
            // Warm cozy anime emissive glow intensifies naturally as dusk deepens.
            float duskBoost = mix(1.02, 1.38, uSunsetBlend);
            float glowBoost = mix(1.12, 1.36, clamp(1.0 - lit * 0.5, 0.0, 1.0)) * duskBoost;
            outgoingLight = baseRgb * glowBoost + vec3(0.08, 0.05, 0.02) * uSunsetBlend;
            #ifdef CAR_LAMP
              // Preserve red lens colour instead of clipping it to warm white.
              if (baseRgb.r > 0.4 && baseRgb.g < 0.10) {
                outgoingLight = vec3(0.68, 0.005, 0.014) * (0.82 + 0.18 * mid)
                  + vec3(0.31, 0.041, 0.016) * smoothstep(0.7, 0.95, baseRgb.r);
              }
            #endif
          } else if (uSurfaceFlags.z > 0.5) {
            // Sleek deep teal-cobalt Ghibli glass (zero clipart // lines): crisp sky-to-sunset reflection.
            float skyT = clamp(vCelWorldNormal.y * 0.52 + 0.44 + fract(vCelWorldPos.y * 0.7) * 0.10, 0.0, 1.0);
            vec3 skyRefl = mix(uSkyHorizon * 0.58, uSkyZenith * 1.15, skyT);
            float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.1);
            vec3 glassDeep = mix(vec3(0.14, 0.25, 0.36), skyRefl, 0.45 + fresnel * 0.38);
            outgoingLight = glassDeep * mix(vec3(0.78, 0.84, 1.02), vec3(1.15, 1.12, 1.08), max(mid * 0.5, lit));
            #ifdef CALIBRATED_DUSK
              float facing = max(dot(normal, viewDir), 0.0);
              if (uSpecStrength > 0.0) {
                outgoingLight += vec3(1.0, 0.89, 0.73) * celGlint(normal, lightDir, viewDir, facing) * lit * uSpecStrength * 0.46;
              }
              outgoingLight += mix(uSkyZenith, uSkyHorizon, 0.47) * (1.0 - smoothstep(0.14, 0.26, facing)) * uRimStrength;
            #else
              outgoingLight += mix(uSkyHorizon, vec3(1.0, 0.96, 0.88), 0.5) * smoothstep(0.62, 0.78, fresnel) * 0.28;
            #endif
          } else {
            outgoingLight = baseRgb * lightBand;
            if (uCarFinish.y > 0.0) {
              float grazing = 1.0 - clamp(dot(normal, viewDir), 0.0, 1.0);
              // Track the reflected horizon as the car turns, rather than painting
              // a highlight onto the window. Keep the seats visible face-on.
              vec3 reflected = reflect(normalize(vCelWorldPos - cameraPosition), normalize(vCelWorldNormal));
              float horizon = 1.0 - smoothstep(0.02, 0.24, abs(reflected.y));
              float sky = smoothstep(-0.06, 0.18, reflected.y);
              vec3 reflection = mix(uSkyZenith * 0.42, uSkyZenith, sky);
              reflection = mix(reflection, uSkyHorizon, horizon * 0.52);
              outgoingLight = baseRgb * (0.26 + sky * 0.25) + reflection * (0.13 + 0.34 * grazing * grazing);
            }
            float baseLuma = dot(baseRgb, vec3(0.299, 0.587, 0.114));
            float nonRubber = smoothstep(0.05, 0.18, baseLuma);

            // Slick cel specular highlight on hero cars and glossy surfaces.
            float surfaceSpec = uSurfaceFlags.y * uSpecStrength;
            // Evaluate celGlint's derivatives before the per-fragment luminance cutoff.
            if (surfaceSpec > 0.001) {
              #ifdef CALIBRATED_DUSK
                float specStep = celGlint(normal, lightDir, viewDir, max(dot(normal, viewDir), 0.0)) * lit;
              #else
                vec3 halfVec = normalize(lightDir + viewDir);
                float ndoth = max(dot(normal, halfVec), 0.0);
                float specStep = smoothstep(0.91, 0.95, ndoth) * lit;
              #endif
              float specAmt = surfaceSpec * nonRubber;
              if (specAmt > 0.001) {
                outgoingLight += mix(vec3(1.0, 0.92, 0.88), uSkyHorizon, 0.35) * specStep * specAmt;
              }
            }

            // Anime sunset rim glow tracing silhouettes against deep twilight shadows.
            float rimAmt = uSurfaceFlags.x * uRimStrength * nonRubber;
            if (rimAmt > 0.001) {
              float rimDir = clamp(vCelWorldNormal.y * 0.5 + 0.55, 0.0, 1.0);
              #ifdef CALIBRATED_DUSK
                float facing = max(dot(normal, viewDir), 0.0);
                float rimStep = (1.0 - smoothstep(0.12, 0.25, facing)) * rimDir * mix(0.55, 1.0, mid);
                vec3 rimCol = mix(uSkyZenith, uSkyHorizon, 0.47);
              #else
                float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.3);
                float rimStep = smoothstep(0.52, 0.66, fresnel * rimDir) * mix(0.32, 1.0, max(mid, lit));
                vec3 rimCol = mix(uSkyHorizon * 1.15, vec3(1.0, 0.94, 0.92), 0.48);
              #endif
              outgoingLight += rimCol * rimStep * rimAmt;
            }
          }
          #endif

          if (uHdrScene > 0.5) {
            if (uSurfaceFlags.z > 1.5 && opacity >= 1.0) {
              // Give even saturated red emitters scene radiance above white.
              // Brighter authored lenses remain visible at higher thresholds.
              float luma = linearLuminance(outgoingLight);
              float radiance = 1.35 + min(luma, 2.0) * 0.6;
              outgoingLight *= radiance / max(luma, 0.001);
            } else {
              outgoingLight = limitDiffuseLuminance(outgoingLight);
            }
          }
        `);
    };
    material.customProgramCacheKey = () => `graphic-dusk-r187-${surface}-${calibratedDusk}`;
    cache.set(source, material);
    return material;
  }

  const skyGeometry = own(new THREE.PlaneGeometry(2, 2));
  const skyMaterial = own(new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    defines: calibratedDusk ? { CALIBRATED_DUSK: 1 } : {},
    uniforms: {
      uRidgeStrength: ridgeStrength,
      uHorizon: horizon,
      uZenith: zenith,
      uSunDir: sunDir,
      uSunsetBlend: sunsetBlend,
      uHdrScene: hdrScene,
    },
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
      uniform vec3 uSunDir;
      uniform float uSunsetBlend;
      uniform float uHdrScene;
      ${hdrLuminance}

      #ifdef CALIBRATED_DUSK
        uniform float uRidgeStrength;

        float ridgeMask(float elev, float crest) {
          float edge = max(fwidth(elev - crest) * 0.65, 0.001);
          return 1.0 - smoothstep(crest - edge, crest + edge, elev);
        }
      #endif

      float cloudPuff(vec2 p, vec2 c, vec2 r) {
        vec2 d = (p - c) / r;
        return 1.0 - dot(d, d);
      }

      void main() {
        vec3 dir = normalize(vRay);
        float elev = dir.y;

        // Blend smoothly from radiant Ghibli afternoon (0.0) -> northern-summer-night / autumn rose-gold dusk (1.0).
        vec3 effHorizon = mix(uHorizon, mix(uHorizon, vec3(0.96, 0.62, 0.54), 0.58), uSunsetBlend);
        vec3 effZenith = mix(uZenith, mix(uZenith, vec3(0.15, 0.22, 0.42), 0.72), uSunsetBlend);
        vec3 dayMid = mix(effHorizon, effZenith, 0.48) + vec3(0.04, 0.07, 0.10);
        vec3 duskMid = mix(effHorizon, effZenith, 0.46) + vec3(0.14, 0.01, 0.07);
        vec3 midSky = mix(dayMid, duskMid, uSunsetBlend);

        vec3 sky = mix(effHorizon, midSky, smoothstep(0.0, 0.24, elev));
        sky = mix(sky, effZenith, smoothstep(0.18, 0.62, elev));

        // Low sunset sun disc against a broad northern-dusk atmospheric gradient.
        vec3 sunTarget = normalize(vec3(-0.20, mix(0.145, 0.105, uSunsetBlend), -1.0));
        float sunCos = max(dot(dir, sunTarget), 0.0);
        float sunDisc = smoothstep(0.9984, 0.9993, sunCos);
        float sunHaloInner = pow(sunCos, 42.0) * mix(0.42, 0.62, uSunsetBlend);
        float sunHaloOuter = pow(sunCos, 6.5) * mix(0.28, 0.44, uSunsetBlend);
        sky += mix(vec3(1.0, 0.84, 0.60), vec3(1.0, 0.68, 0.48), uSunsetBlend) * sunHaloOuter;
        sky += vec3(1.0, 0.92, 0.76) * sunHaloInner;
        vec3 sunColor = vec3(1.0, 0.97, 0.89);
        if (uHdrScene > 0.5) {
          sky = limitDiffuseLuminance(sky);
          sunColor *= 3.0;
        }
        sky = mix(sky, sunColor, sunDisc);

        // Sculptural sunlit clouds that warm into rose-gold & twilight-violet as sunset deepens.
        if (elev > 0.025 && elev < 0.38) {
          float az = atan(dir.x, -dir.z);
          float wrapX = fract(az * 0.48 + 0.18);
          vec2 uv = vec2(wrapX, elev);
          float shape = -1.0;
          shape = max(shape, cloudPuff(uv, vec2(0.26, 0.145), vec2(0.055, 0.042)));
          shape = max(shape, cloudPuff(uv, vec2(0.32, 0.195), vec2(0.062, 0.068)));
          shape = max(shape, cloudPuff(uv, vec2(0.38, 0.155), vec2(0.058, 0.046)));
          shape = max(shape, cloudPuff(uv, vec2(0.20, 0.120), vec2(0.058, 0.028)));
          shape = max(shape, cloudPuff(uv, vec2(0.74, 0.135), vec2(0.054, 0.036)));
          shape = max(shape, cloudPuff(uv, vec2(0.80, 0.165), vec2(0.048, 0.046)));
          shape = max(shape, cloudPuff(uv, vec2(0.85, 0.130), vec2(0.055, 0.030)));
          float baseCut = smoothstep(0.095, 0.115, elev);
          float mask = smoothstep(0.0, 0.055, shape) * baseCut;
          float litBand = smoothstep(0.125, 0.185, elev + 0.025 * sin(wrapX * 18.0));
          vec3 cloudShadow = mix(
            mix(effZenith, vec3(0.68, 0.72, 0.88), 0.68),
            mix(effZenith, vec3(0.56, 0.44, 0.62), 0.62),
            uSunsetBlend
          );
          vec3 cloudMid = mix(effHorizon, vec3(1.0, 0.86, 0.74), 0.52);
          vec3 cloudTop = mix(vec3(1.0, 0.985, 0.94), vec3(1.0, 0.90, 0.76), uSunsetBlend);
          vec3 cloudColor = mix(cloudShadow, cloudMid, smoothstep(0.0, 0.55, litBand));
          cloudColor = mix(cloudColor, cloudTop, smoothstep(0.45, 1.0, litBand));
          sky = mix(sky, cloudColor, mask * 0.92);
        }

        // Warm atmospheric sunset horizon mist.
        float mist = exp(-abs(elev) * 15.0);
        vec3 mistColor = mix(effHorizon, vec3(1.0, 0.78, 0.64), 0.5);
        float mistCoverage = mist * mix(0.40, 0.56, uSunsetBlend);
        #ifdef CALIBRATED_DUSK
          // World-azimuth profiles: periodic across the -pi/pi seam and fixed as the camera moves.
          float az = atan(dir.x, -dir.z);
          float farHill = 0.117 + 0.018 * sin(7.0 * az + 0.8) + 0.017 * sin(13.0 * az - 1.5);
          float midHill = 0.084 + 0.014 * sin(9.0 * az - 0.5) + 0.012 * sin(17.0 * az + 1.0);
          float pineHeight = 0.013 + 0.005 * sin(67.0 * az) + 0.003 * cos(37.0 * az);
          float pineTips = pow(1.0 - abs(2.0 * fract(az * (143.0 / 6.2831853)) - 1.0), 1.7);
          float nearHill = 0.046 + 0.010 * sin(11.0 * az + 1.7) + 0.006 * cos(19.0 * az) + pineHeight * pineTips;
          float strength = uRidgeStrength * mix(0.68, 1.0, uSunsetBlend);
          vec3 ridgeInk = mix(vec3(0.12, 0.20, 0.28), vec3(0.085, 0.10, 0.17), uSunsetBlend);
          float nearMask = ridgeMask(elev, nearHill) * strength;
          sky = mix(sky, mix(mistColor, ridgeInk, 0.47), ridgeMask(elev, farHill) * strength);
          sky = mix(sky, mix(mistColor, ridgeInk, 0.68), ridgeMask(elev, midHill) * strength);
          sky = mix(sky, mix(mistColor, ridgeInk, 0.87), nearMask);
          mistCoverage *= 1.0 - nearMask * 0.32;
        #endif
        sky = mix(sky, mistColor, mistCoverage);
        #ifdef CALIBRATED_DUSK
          // The fully fogged meadow ends in uHorizon, not the sunlit mist color.
          // Match it at and below the world horizon (elev == 0) while keeping the crests crisp.
          sky = mix(uHorizon, sky, smoothstep(0.0, 0.032, elev));
        #endif

        gl_FragColor = vec4(sky, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
  skyMaterial.onBeforeRender = syncHdrScene;

  // Subdivide the large meadow to preserve rasterized depth precision beneath
  // flush roads when the camera looks along the ground.
  const groundGeometry = own(new THREE.PlaneGeometry(1, 1, 64, 64).rotateX(-Math.PI / 2));
  // Rich, sunlit deep emerald-pine meadow (alive, Ghibli/Art-of-Rally energy, zero brown, zero neon lime).
  const groundSource = new THREE.MeshLambertMaterial({ color: TERRAIN_COLORS.grass });
  const groundMaterial = celMaterial(groundSource, 'turf');
  groundSource.dispose();
  let inactiveGroundMaterial: THREE.Material | undefined;
  const pavementSource = new THREE.MeshLambertMaterial({ color: TERRAIN_COLORS.pavement });
  const pavementMaterial = celMaterial(pavementSource, 'ground');
  pavementSource.dispose();

  const daySunColor = new THREE.Color(0xfff4e2);
  const duskSunColor = new THREE.Color(0xffc9a6);
  const daySkyFill = new THREE.Color(0x8eb8f2);
  const duskSkyFill = new THREE.Color(0x5265ab);
  const dayGroundFill = new THREE.Color(0x6f6778);
  const duskGroundFill = new THREE.Color(0x313454);

  function fitShadowCamera(sun: THREE.DirectionalLight, bounds: readonly THREE.Box3[]): void {
    const shadow = sun.shadow;
    sun.updateWorldMatrix(true, false);
    shadow.updateMatrices(sun);
    const camera = shadow.camera;
    const projected = new THREE.Box3();
    const lightBox = new THREE.Box3();
    for (const box of bounds) projected.union(lightBox.copy(box).applyMatrix4(camera.matrixWorldInverse));
    // Leave room for normal bias and PCF taps just outside caster silhouettes.
    const size = projected.getSize(new THREE.Vector3());
    const pad = 0.12 + 2 * Math.max(size.x / shadow.mapSize.x, size.y / shadow.mapSize.y);
    camera.left = projected.min.x - pad;
    camera.right = projected.max.x + pad;
    camera.bottom = projected.min.y - pad;
    camera.top = projected.max.y + pad;
    camera.updateProjectionMatrix();
    shadow.needsUpdate = true;
  }

  function syncSun({ sun, fill, center, radius, streetShadowBounds }: GraphicRig) {
    const elevation = THREE.MathUtils.degToRad(preset.sunElevation);
    const distance = radius * 2.8;
    const horizontal = distance * Math.cos(elevation);
    sun.target.position.copy(center);
    sun.target.updateMatrixWorld();
    sun.position.set(center.x + horizontal * 0.8, center.y + distance * Math.sin(elevation), center.z + horizontal * 0.6);
    sunDir.value.copy(sun.position).sub(center).normalize();
    const t = THREE.MathUtils.clamp(preset.sunsetBlend, 0, 1);
    sun.color.copy(daySunColor).lerp(duskSunColor, t);
    sun.intensity = THREE.MathUtils.lerp(1.22, 1.06, t);
    fill.color.copy(daySkyFill).lerp(duskSkyFill, t);
    fill.groundColor.copy(dayGroundFill).lerp(duskGroundFill, t);
    fill.intensity = THREE.MathUtils.lerp(0.96, 0.74, t);
    const camera = sun.shadow.camera;
    const extent = radius * 1.16;
    camera.left = camera.bottom = -extent;
    camera.right = camera.top = extent;
    camera.near = radius * 1.4;
    camera.far = radius * 4.2;
    camera.updateProjectionMatrix();
    sun.shadow.bias = preset.shadowBias;
    sun.shadow.normalBias = preset.shadowNormalBias;
    sun.shadow.needsUpdate = true;
    if (streetShadowBounds?.length) fitShadowCamera(sun, streetShadowBounds);
  }

  return {
    groundMaterial,
    pavementMaterial,
    configureRenderer(renderer: THREE.WebGLRenderer): void {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = preset.toneMapping === 'neutral' ? THREE.NeutralToneMapping : THREE.NoToneMapping;
      renderer.toneMappingExposure = 1;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
    },

    setPreset(next: GraphicPreset): void {
      preset = { ...next };
      widths.hero.value = preset.heroWidth;
      widths.structure.value = preset.structureWidth;
      widths.prop.value = preset.propWidth;
      widths.foliage.value = preset.propWidth;
      creaseInk.opacity = preset.creaseOpacity;
      softCreaseInk.opacity = preset.creaseOpacity * 0.52;
      rimStrength.value = preset.rimStrength;
      specStrength.value = preset.specStrength;
      sunsetBlend.value = THREE.MathUtils.clamp(preset.sunsetBlend, 0, 1);
      ridgeStrength.value = THREE.MathUtils.clamp(preset.horizonRidgeStrength, 0, 1);
      bands.value.set(preset.lowBand, preset.highBand);
      shade.value.set(preset.shadowTint);
      horizon.value.set(preset.skyHorizon);
      zenith.value.set(preset.skyZenith);
      for (const [scene, rig] of rigs) {
        if (scene.background instanceof THREE.Color) scene.background.copy(horizon.value);
        scene.fog?.color.copy(horizon.value);
        syncSun(rig);
      }
    },

    setViewportSize(width: number, height: number): void {
      viewport.value.set(Math.max(1, width), Math.max(1, height));
    },

    style(root: THREE.Object3D, role: GraphicRole): void {
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh) || styled.has(object)) return;
        // Reflective sign faces keep their unlit yellow and ink even in a shaded cut.
        if (object.userData.roadFixture && object.material instanceof THREE.MeshBasicMaterial) return;
        const source = Array.isArray(object.material) ? object.material : [object.material];
        if (!source.length || !source.every((mat): mat is SourceMaterial =>
          mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshLambertMaterial ||
          mat instanceof THREE.MeshBasicMaterial)) return;
        styled.add(object);
        const print = source.every(mat => mat.polygonOffset && mat.polygonOffsetFactor < 0);
        const noHull = Boolean(object.userData?.noHull);
        const noCreases = Boolean(object.userData?.noCreases);

        let surface: CelSurface = role;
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

        if (role === 'foliage') {
          const original = object.geometry;
          let smoothed = smoothFoliageCache.get(original);
          if (!smoothed) {
            smoothed = own(buildSmoothFoliageGeometry(original));
            smoothFoliageCache.set(original, smoothed);
          }
          object.geometry = smoothed;
        }

        const materials = source.map(material => celMaterial(material, resolveMaterialSurface(material, surface)));
        object.material = Array.isArray(object.material) ? materials : materials[0]!;
        object.receiveShadow = true;
        object.castShadow = !print && !object.userData.roadFixture;
        if (print) return;

        if (role !== 'ground' && !noHull && source.every(mat => !mat.transparent && !mat.alphaTest)) {
          if (!hullCache.has(object.geometry)) {
            const geometry = buildOutlineHull(object.geometry);
            hullCache.set(object.geometry, geometry ? own(geometry) : null);
          }
          const geometry = hullCache.get(object.geometry);
          if (geometry) {
            const hull = new GraphicHull(geometry, hullInk(role));
            hull.name = 'graphic-hull';
            hull.renderOrder = 1;
            styled.add(hull);
            object.add(hull);
          }
        }

        if (role === 'foliage' || noCreases) return;

        const cache = creaseCaches[role === 'ground' ? 1 : 0];
        let geometry = cache.get(object.geometry);
        if (!geometry) {
          geometry = own(buildCreases(object.geometry, role === 'ground'));
          cache.set(object.geometry, geometry);
        }
        if (geometry.getAttribute('position')?.count) {
          const inkMat = role === 'structure' && noHull ? softCreaseInk : creaseInk;
          const lines = new NonInteractiveLineSegments(geometry, inkMat);
          lines.name = 'graphic-creases';
          lines.renderOrder = 2;
          object.add(lines);
        }
      });
    },

    setupScene(scene: THREE.Scene, radius: number, builder = false): void {
      if (rigs.has(scene)) return;
      scene.background = horizon.value.clone();
      scene.fog = new THREE.Fog(horizon.value, Math.max(6.0, radius * 1.35), Math.max(32, radius * 4.2));
      const sky = new NonInteractiveMesh(skyGeometry, skyMaterial);
      sky.name = 'graphic-sky';
      sky.frustumCulled = false;
      sky.renderOrder = -100;
      if (builder) inactiveGroundMaterial ??= own(createTerrainMaterial(TERRAIN_COLORS.grass, groundMaterial, true));
      const ground = new NonInteractiveMesh(groundGeometry, builder ? inactiveGroundMaterial : groundMaterial);
      ground.name = 'graphic-ground';
      ground.position.y = -0.004;
      ground.scale.setScalar(Math.max(400, radius * 14));
      ground.receiveShadow = true;
      styled.add(sky).add(ground);
      // Cozy golden-afternoon sky fill + radiant warm sunlit key light.
      const fill = new THREE.HemisphereLight(0x8eb8f2, 0x6f6778, 0.94);
      const sun = new THREE.DirectionalLight(0xffeed6, 1.20);
      sun.name = 'graphic-sun';
      sun.castShadow = true;
      sun.shadow.mapSize.setScalar(shadowResolution);
      const rig = { sun, fill, ground, center: new THREE.Vector3(), radius };
      syncSun(rig);
      scene.add(sky, ground, fill, sun, sun.target);
      rigs.set(scene, rig);
    },

    syncSceneBounds(scene: THREE.Scene, center: THREE.Vector3, radius: number): void {
      const rig = rigs.get(scene);
      if (!rig) return;
      const safeRadius = Math.max(2, radius);
      rig.center.copy(center);
      rig.radius = safeRadius;
      rig.ground.position.set(center.x, -0.004, center.z);
      rig.ground.scale.setScalar(Math.max(400, safeRadius * 14));
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = Math.max(6.0, safeRadius * 1.35);
        scene.fog.far = Math.max(32, safeRadius * 4.2);
      }
      syncSun(rig);
    },

    /** Race-only: fit once to static world bounds, not to the current pane or cutaways. */
    fitStreetShadows(scene: THREE.Scene, bounds: readonly THREE.Box3[]): void {
      const rig = rigs.get(scene);
      if (!rig) return;
      rig.streetShadowBounds = bounds.filter((box) => !box.isEmpty()).map((box) => box.clone());
      streetShadowCoverage.value = 1;
      if (rig.streetShadowBounds.length) fitShadowCamera(rig.sun, rig.streetShadowBounds);
    },

    dispose(): void {
      for (const resource of owned) resource.dispose();
      for (const { sun } of rigs.values()) sun.shadow.dispose();
      rigs.clear();
      hullInks.clear();
    },
  };
}
