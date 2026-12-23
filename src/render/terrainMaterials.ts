import * as THREE from 'three';
import type { TerrainPaint } from '../city/terrain.js';

export const TERRAIN_COLORS: Readonly<Record<TerrainPaint, number>> = {
  pavement: 0xfcfcfd,
  asphalt: 0x343b47,
  rock: 0x666d77,
  dirt: 0x916343,
  sand: 0xcbb27c,
  grass: 0x4b7454,
};

/** Match the shared ground lighting while keeping paint colours and sepia independent. */
export function createTerrainMaterial(
  color: number,
  source?: THREE.Material,
  inactive = false,
  preservePaintColor = false,
): THREE.MeshLambertMaterial {
  const material = source instanceof THREE.MeshLambertMaterial
    ? source.clone() : new THREE.MeshLambertMaterial({ color });
  if (preservePaintColor) material.color.setHex(color);
  material.onBeforeCompile = (shader, renderer) => {
    source?.onBeforeCompile.call(material, shader, renderer);
    if (preservePaintColor && shader.uniforms.uGradePavement) {
      shader.uniforms.uGradePavement = { value: 0 };
    }
    if (inactive) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <colorspace_fragment>', /* glsl */ `
        vec3 terrainSrgb = sRGBTransferOETF(vec4(gl_FragColor.rgb, 1.0)).rgb;
        vec3 terrainSepia = vec3(
          dot(terrainSrgb, vec3(0.393, 0.769, 0.189)),
          dot(terrainSrgb, vec3(0.349, 0.686, 0.168)),
          dot(terrainSrgb, vec3(0.272, 0.534, 0.131))
        );
        gl_FragColor.rgb = sRGBTransferEOTF(vec4(mix(terrainSrgb, clamp(terrainSepia, 0.0, 1.0), 0.5), 1.0)).rgb;
        #include <colorspace_fragment>
      `);
    }
  };
  if (source) material.onBeforeRender = source.onBeforeRender;
  material.customProgramCacheKey = () => `${source?.customProgramCacheKey() ?? ''}-terrain-${inactive}`;
  return material;
}
