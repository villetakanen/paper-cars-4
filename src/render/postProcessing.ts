import * as THREE from 'three';

export interface PostProcessingPreset {
  bloomThreshold: number;
  bloomStrength: number;
  /** Approximate halo radius in CSS pixels. */
  bloomRadius: number;
  /** Multiplier of the view's atmospheric fade onset. */
  fadeStart: number;
  /** Multiplier of the view's maximum atmospheric fade. */
  fadeStrength: number;
}

export const northernDuskPostProcessingPreset: Readonly<PostProcessingPreset> = Object.freeze({
  bloomThreshold: 1.03,
  bloomStrength: 0.34,
  bloomRadius: 9,
  fadeStart: 1,
  fadeStrength: 1,
});

export interface PostProcessingAtmosphere {
  /** Positive view-space depths in world units. */
  start: number;
  end: number;
  strength: number;
  horizonColor: THREE.ColorRepresentation;
}

export function builderAtmosphere(
  targetViewDepth: number,
  horizonColor: THREE.ColorRepresentation,
  worldUnits = 1,
): PostProcessingAtmosphere {
  return {
    start: targetViewDepth + 0.4 * worldUnits,
    end: targetViewDepth + 5 * worldUnits,
    strength: 0.35,
    horizonColor,
  };
}

export function chaseAtmosphere(
  carViewDepth: number,
  horizonColor: THREE.ColorRepresentation,
  worldUnits = 1,
): PostProcessingAtmosphere {
  return {
    start: carViewDepth + 1.6 * worldUnits,
    end: carViewDepth + 11 * worldUnits,
    strength: 0.78,
    horizonColor,
  };
}

const hdrSceneTargets = new WeakSet<THREE.WebGLRenderTarget>();

export function isPostProcessingScenePass(renderer: THREE.WebGLRenderer): boolean {
  const target = renderer.getRenderTarget();
  return target !== null && hdrSceneTargets.has(target);
}

function identifyWebGlRenderer(gl: WebGL2RenderingContext): string | null {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as string | null : null;
}

function isHardwareRenderer(name: string | null): boolean {
  return !!name &&
    !/swiftshader|llvmpipe|softpipe|software|basic render|swrast|warp|virgl|virtual/i.test(name) &&
    /apple|intel|amd|ati |radeon|nvidia|geforce|tegra|adreno|mali|powervr|immortalis|vivante|v3d|videocore|xclipse/i.test(name);
}

const vertexShader = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const extractBloom = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D sceneColor;
  uniform vec2 texel;
  uniform float threshold;

  vec3 bright(vec2 at) {
    vec3 rgb = texture2D(sceneColor, at).rgb;
    float luminance = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    return rgb * smoothstep(threshold, threshold + 0.20, luminance);
  }

  void main() {
    vec3 bloom = bright(vUv + texel * vec2(-0.5, -0.5))
      + bright(vUv + texel * vec2(0.5, -0.5))
      + bright(vUv + texel * vec2(-0.5, 0.5))
      + bright(vUv + texel * vec2(0.5, 0.5));
    gl_FragColor = vec4(bloom * 0.25, 1.0);
  }
`;

const blurBloom = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D bloomColor;
  uniform vec2 stepUv;

  void main() {
    // Linear filtering combines each adjacent pair of the Gaussian kernel.
    vec3 bloom = texture2D(bloomColor, vUv).rgb * 0.227027;
    bloom += (texture2D(bloomColor, vUv - 1.384615 * stepUv).rgb
      + texture2D(bloomColor, vUv + 1.384615 * stepUv).rgb) * 0.316216;
    bloom += (texture2D(bloomColor, vUv - 3.230769 * stepUv).rgb
      + texture2D(bloomColor, vUv + 3.230769 * stepUv).rgb) * 0.070270;
    gl_FragColor = vec4(bloom, 1.0);
  }
`;

const composite = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D sceneColor;
  uniform sampler2D sceneDepth;
  uniform sampler2D bloomColor;
  uniform vec2 clipDepth;
  uniform bool orthographicView;
  uniform vec3 atmosphere;
  uniform vec3 middleMist;
  uniform vec3 farMist;
  uniform vec3 horizonColor;
  uniform float bloomStrength;

  float viewDepth(float z) {
    float near = clipDepth.x;
    float far = clipDepth.y;
    if (orthographicView) return mix(near, far, z);
    return near * far / mix(far, near, z);
  }

  vec3 displayColor(vec3 rgb) {
    // Preserve the hue of HDR emitters when returning them to display range.
    float luminance = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    return luminance > 1.001 ? rgb / max(1.0, max(rgb.r, max(rgb.g, rgb.b))) : rgb;
  }

  void main() {
    vec4 center = texture2D(sceneColor, vUv);
    vec3 color = displayColor(center.rgb);
    if (atmosphere.z > 0.0) {
      float z = texture2D(sceneDepth, vUv).r;
      // The procedural sky leaves the depth buffer clear.
      if (z < 1.0) {
        float depthFade = smoothstep(atmosphere.x, atmosphere.y, viewDepth(z));
        float fade = depthFade * atmosphere.z;
        // Progress from rose lavender to sunlit peach mist independently of the view's fade strength.
        vec3 mist = mix(middleMist, farMist, smoothstep(0.5, 1.0, depthFade));
        mist = mix(mist, horizonColor, 0.06);
        float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
        color = mix(color, vec3(luminance), fade * 0.22);
        color = mix(color, mist, fade);
      }
    }
    if (bloomStrength > 0.0) {
      vec3 halo = texture2D(bloomColor, vUv).rgb * bloomStrength;
      color += halo * max(vec3(0.0), 1.0 - color);
    }
    gl_FragColor = vec4(color, center.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createTargets(width: number, height: number, samples: number) {
  const depth = new THREE.DepthTexture(width, height);
  const scene = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType, depthTexture: depth, samples,
  });
  hdrSceneTargets.add(scene);
  const bloomWidth = Math.ceil(width / 2);
  const bloomHeight = Math.ceil(height / 2);
  const options = { type: THREE.HalfFloatType, depthBuffer: false };
  const bright = new THREE.WebGLRenderTarget(bloomWidth, bloomHeight, options);
  const scratch = new THREE.WebGLRenderTarget(bloomWidth, bloomHeight, options);
  return { scene, depth, bright, scratch, dispose() {
    scene.dispose(); // Three disposes the attached depth texture with the scene target.
    bright.dispose();
    scratch.dispose();
  } };
}

export function createPostProcessing(renderer: THREE.WebGLRenderer, {
  identifyRenderer = identifyWebGlRenderer,
}: { identifyRenderer?: (gl: WebGL2RenderingContext) => string | null } = {}) {
  const gl = renderer.getContext() as WebGL2RenderingContext; // Three r187 requires WebGL 2.
  let enabled = false;
  let samples = 0;
  try {
    enabled = isHardwareRenderer(identifyRenderer(gl)) && !!gl.getExtension('EXT_color_buffer_float');
    if (enabled && gl.getContextAttributes()?.antialias) {
      const counts: Int32Array = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
      samples = counts.find(count => count > 0 && count <= 4) ?? 0;
    }
  } catch {
    // Privacy settings can hide renderer identity or prevent querying capabilities.
    enabled = false;
  }

  const viewport = new THREE.Vector4();
  const scissor = new THREE.Vector4();
  let targets: ReturnType<typeof createTargets> | undefined;
  let passes: ReturnType<typeof createPasses> | undefined;
  let disposed = false;

  function render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    atmosphere: PostProcessingAtmosphere,
    preset: Readonly<PostProcessingPreset> = northernDuskPostProcessingPreset,
    effectPixelRatio = renderer.getPixelRatio(),
  ) {
    const bloom = preset.bloomStrength > 0 && preset.bloomRadius > 0;
    const fade = THREE.MathUtils.clamp(atmosphere.strength * preset.fadeStrength, 0, 1);
    if (!enabled || disposed || renderer.getRenderTarget() !== null || (!bloom && fade === 0)) {
      renderer.render(scene, camera);
      return;
    }
    renderer.getViewport(viewport);
    renderer.getScissor(scissor);
    const dpr = renderer.getPixelRatio();
    const width = Math.round(viewport.z * dpr);
    const height = Math.round(viewport.w * dpr);
    if (width < 1 || height < 1 || width > renderer.capabilities.maxTextureSize || height > renderer.capabilities.maxTextureSize) {
      renderer.render(scene, camera);
      return;
    }

    if (targets?.scene.width !== width || targets.scene.height !== height) {
      targets?.dispose();
      targets = createTargets(width, height, samples);
    }
    passes ??= createPasses();
    const { extract, blurX, blurY, output, draw } = passes;
    const { autoClear, autoClearColor, autoClearDepth } = renderer;
    const scissorTest = renderer.getScissorTest();
    try {
      renderer.setRenderTarget(targets.scene);
      // Offscreen scene buffers must start clean, even if the caller draws into a canvas mosaic.
      renderer.autoClear = renderer.autoClearColor = renderer.autoClearDepth = true;
      renderer.render(scene, camera);
      renderer.autoClear = false;

      if (bloom) {
        extract.uniforms.sceneColor.value = targets.scene.texture;
        extract.uniforms.texel.value.set(1 / width, 1 / height);
        extract.uniforms.threshold.value = preset.bloomThreshold;
        renderer.setRenderTarget(targets.bright);
        draw(renderer, extract);

        const radius = preset.bloomRadius * effectPixelRatio / 3.230769;
        blurX.uniforms.bloomColor.value = targets.bright.texture;
        blurX.uniforms.stepUv.value.set(radius / width, 0);
        renderer.setRenderTarget(targets.scratch);
        draw(renderer, blurX);
        blurY.uniforms.bloomColor.value = targets.scratch.texture;
        blurY.uniforms.stepUv.value.set(0, radius / height);
        renderer.setRenderTarget(targets.bright);
        draw(renderer, blurY);
      }

      output.uniforms.sceneColor.value = targets.scene.texture;
      output.uniforms.sceneDepth.value = targets.depth;
      output.uniforms.bloomColor.value = bloom ? targets.bright.texture : targets.scene.texture;
      output.uniforms.clipDepth.value.set(camera.near, camera.far);
      output.uniforms.orthographicView.value = camera instanceof THREE.OrthographicCamera;
      const start = Math.max(0, atmosphere.start * preset.fadeStart);
      output.uniforms.atmosphere.value.set(start, start + Math.max(0.001, atmosphere.end - atmosphere.start), fade);
      output.uniforms.horizonColor.value.set(atmosphere.horizonColor);
      output.uniforms.bloomStrength.value = bloom ? preset.bloomStrength : 0;
      restoreCanvas();
      draw(renderer, output);
    } finally {
      restoreCanvas();
      renderer.autoClear = autoClear;
      renderer.autoClearColor = autoClearColor;
      renderer.autoClearDepth = autoClearDepth;
    }

    function restoreCanvas() {
      renderer.setRenderTarget(null);
      // Three floors restored framebuffer rectangles but rounds its public setters.
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
    }
  }

  return { enabled, render, dispose() {
    if (disposed) return;
    disposed = true;
    targets?.dispose();
    passes?.dispose();
    targets = undefined;
    passes = undefined;
  } };
}

function createPasses() {
  const geometry = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    .setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  function material<T extends Record<string, THREE.IUniform>>(fragmentShader: string, uniforms: T, toneMapped = false) {
    return Object.assign(new THREE.ShaderMaterial({
      vertexShader, fragmentShader, uniforms, toneMapped, depthTest: false, depthWrite: false,
      blending: THREE.NoBlending,
    }), { uniforms });
  }

  const extract = material(extractBloom, {
    sceneColor: { value: null as THREE.Texture | null },
    texel: { value: new THREE.Vector2() },
    threshold: { value: 0 },
  });
  const blur = () => material(blurBloom, {
    bloomColor: { value: null as THREE.Texture | null },
    stepUv: { value: new THREE.Vector2() },
  });
  const blurX = blur();
  const blurY = blur();
  const output = material(composite, {
    sceneColor: { value: null as THREE.Texture | null },
    sceneDepth: { value: null as THREE.DepthTexture | null },
    bloomColor: { value: null as THREE.Texture | null },
    clipDepth: { value: new THREE.Vector2() },
    orthographicView: { value: false },
    atmosphere: { value: new THREE.Vector3() },
    middleMist: { value: new THREE.Color(0xd6b0c6) },
    farMist: { value: new THREE.Color(0xecc4cb) },
    horizonColor: { value: new THREE.Color() },
    bloomStrength: { value: 0 },
  }, true);
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>(geometry, extract);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const camera = new THREE.Camera();
  return { extract, blurX, blurY, output, draw(renderer: THREE.WebGLRenderer, pass: THREE.ShaderMaterial) {
    mesh.material = pass;
    renderer.render(scene, camera);
  }, dispose() {
    geometry.dispose();
    extract.dispose();
    blurX.dispose();
    blurY.dispose();
    output.dispose();
  } };
}
