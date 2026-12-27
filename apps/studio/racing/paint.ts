import * as THREE from 'three';

/** Local-space bounds of the supplied Kenney overhead-arch-striped.glb identity mesh. */
export const ARCH_LOCAL_BOUNDS = Object.freeze({
  halfX: 2.76469,
  heightY: 2.76469,
  halfZ: 0.61875,
});

/** Verified single-material UV strip for overhead-arch-striped.glb (glTF V = 0 top, 1 bottom). */
export const ARCH_UV_LAYOUT = Object.freeze({
  u: 0.59375,
  vMin: 0.525,
  vMax: 0.975,
  redBelowV: 0.75,
});

/** Brand Light Jade token matching packages/design/colour-tokens.css (--light-jade). */
export const LIGHT_JADE_HEX = '#00d69b';

/** Manufactured Ceramic White token matching packages/design/colour-tokens.css (--ceramic-white). */
export const CERAMIC_WHITE_HEX = '#eff2f1';

export const STRIPE_PALETTE = Object.freeze({
  ivory: '#f2ede2',
  charcoal: '#262b33',
});

const ARCH_RECOLOR_GLSL = /* glsl */`
  const float ARCH_STRIPE_V_SPLIT = ${ARCH_UV_LAYOUT.redBelowV.toFixed(4)};

  vec3 archLinearToSrgb(vec3 c) {
    vec3 clamped = clamp(c, 0.0, 1.0);
    return mix(
      clamped * 12.92,
      1.055 * pow(max(clamped, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), clamped)
    );
  }

  vec3 archSrgbToLinear(vec3 c) {
    vec3 clamped = clamp(c, 0.0, 1.0);
    return mix(
      clamped / 12.92,
      pow(max((clamped + 0.055) / 1.055, vec3(1e-6)), vec3(2.4)),
      step(vec3(0.04045), clamped)
    );
  }

  vec3 archRecolorBands(vec3 linearColor, float vCoord, vec3 jadeLinear, vec3 ceramicLinear) {
    vec3 origSrgb = archLinearToSrgb(linearColor);
    vec3 jadeSrgb = archLinearToSrgb(jadeLinear);
    vec3 ceramicSrgb = archLinearToSrgb(ceramicLinear);
    float hi = max(origSrgb.r, max(origSrgb.g, origSrgb.b));
    float lo = min(origSrgb.r, min(origSrgb.g, origSrgb.b));
    float sat = hi > 1e-4 ? (hi - lo) / hi : 0.0;
    float redLead = origSrgb.r - max(origSrgb.g, origSrgb.b);
    float halfEdge = max(fwidth(vCoord) * 0.5, 0.0005);
    float inRedBand = 1.0 - smoothstep(ARCH_STRIPE_V_SPLIT - halfEdge, ARCH_STRIPE_V_SPLIT + halfEdge, vCoord);
    float inIvoryBand = smoothstep(ARCH_STRIPE_V_SPLIT - halfEdge, ARCH_STRIPE_V_SPLIT + halfEdge, vCoord);
    float isRed = smoothstep(0.08, 0.25, redLead) * smoothstep(0.15, 0.55, sat);
    float isIvory = smoothstep(0.45, 0.65, hi) * (1.0 - smoothstep(0.28, 0.44, sat));
    float redMask = inRedBand * isRed;
    float ivoryMask = inIvoryBand * isIvory;
    // Preserve restrained native texture shading across both painted UV bands.
    float shade = mix(1.0, clamp(hi / 0.92, 0.65, 1.08), 0.55);
    vec3 jadeRecolored = clamp(jadeSrgb * shade, 0.0, 1.0);
    vec3 ceramicRecolored = clamp(ceramicSrgb * shade, 0.0, 1.0);
    vec3 result = mix(linearColor, archSrgbToLinear(jadeRecolored), redMask);
    return mix(result, archSrgbToLinear(ceramicRecolored), ivoryMask);
  }
`;

/**
 * Clone a production cel-styled arch material and replace native red (V < 0.75)
 * with Light Jade (#00d69b) and native ivory (V >= 0.75) with Ceramic White (#eff2f1),
 * preserving UV stripe boundaries and restrained native texture shading.
 */
export function createArchPaintMaterial(
  styledBase: THREE.MeshLambertMaterial,
): THREE.MeshLambertMaterial {
  if (!styledBase.map) {
    throw new Error('Expected the arch cel-styled material to retain its GLB colormap texture.');
  }
  const material = styledBase.clone();
  material.onBeforeRender = styledBase.onBeforeRender;
  const baseCompile = styledBase.onBeforeCompile;

  material.onBeforeCompile = (shader, renderer) => {
    baseCompile.call(material, shader, renderer);
    shader.uniforms.uArchJade = { value: new THREE.Color(LIGHT_JADE_HEX) };
    shader.uniforms.uArchCeramic = { value: new THREE.Color(CERAMIC_WHITE_HEX) };

    if (!shader.vertexShader.includes('#include <common>')) {
      throw new Error('Arch paint shader: missing vertex anchor #include <common>');
    }
    if (!shader.vertexShader.includes('#include <begin_vertex>')) {
      throw new Error('Arch paint shader: missing vertex anchor #include <begin_vertex>');
    }
    if (!shader.fragmentShader.includes('#include <common>')) {
      throw new Error('Arch paint shader: missing fragment anchor #include <common>');
    }
    if (!shader.fragmentShader.includes('#include <map_fragment>')) {
      throw new Error('Arch paint shader: missing fragment anchor #include <map_fragment>');
    }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        varying vec2 vArchUv;
      `)
      .replace('#include <begin_vertex>', /* glsl */`
        #include <begin_vertex>
        vArchUv = uv;
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        varying vec2 vArchUv;
        uniform vec3 uArchJade;
        uniform vec3 uArchCeramic;
        ${ARCH_RECOLOR_GLSL}
      `)
      .replace('#include <map_fragment>', /* glsl */`
        #include <map_fragment>
        diffuseColor.rgb = archRecolorBands(diffuseColor.rgb, vArchUv.y, uArchJade, uArchCeramic);
      `);
  };

  material.customProgramCacheKey = () =>
    `${styledBase.customProgramCacheKey()}-studio-arch-paint`;

  return material;
}
