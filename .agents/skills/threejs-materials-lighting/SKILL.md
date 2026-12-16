---
name: threejs-materials-lighting
description: >
  Lights and shades Paper Cars 4's three.js r187 scenes: MeshStandardMaterial, matte paper
  and Kenney GLB surfaces, directional/hemisphere autumn lighting, shadows, sRGB textures,
  and tone mapping. Use when meshes render black or washed out, shadows have acne or clip,
  or procedural papercraft cars need readable creases and lighting. Not for physics
  (`physics-tuning`), camera follow (`camera-systems`), or visual juice (`game-feel`).
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T11:47:10Z"
verified: []
---

<!-- Adapted for Paper Cars 4 from gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, commit b673603e9cbb12c02bf8efe8f21881bbfeeae2e5). -->

# three.js materials and lighting (r187)

Makes Paper Cars 4's autumn miniature city and procedural papercraft cars read cleanly in
**three.js r187** (`three ^0.187.0`). Shared autumn lighting, sky backdrop, cel-edge lines,
and Kenney material helpers live in `src/render/autumnScenery.ts`; resource cleanup lives in
`src/render/dispose.ts`; Mode 2 car and track rendering live in `src/mode2/scene.ts`.

## When to use

- A Kenney GLB, procedural papercraft car mesh, or marker renders black, flat, or washed out.
- Authoring or shading procedural deformable papercraft car geometry (matte paper roughness,
  crease normals/flat shading, cel-edge outlines, and readable damage deformation).
- Enabling or tuning directional sun shadows (`syncAutumnSunLight`), hemisphere fill,
  sRGB colour textures, or tone mapping across City Builder (`src/stage/cityStage.ts`) and
  Mode 2 (`src/mode2/scene.ts`).

**Not this skill:** camera follow/split-screen math (`camera-systems`), car physics
(`physics-tuning`), trauma shake/hit-stop (`game-feel`), or Playwright input journeys
(`web-game-playtest`).

## Workflow

1. **Rule out geometry first.** Temporarily swap a missing mesh's material for
   `MeshNormalMaterial`. If it still does not appear, the bug is transform, winding order,
   camera frustum, or disposal—not lighting.
2. **Default to `MeshStandardMaterial`.** It matches Kenney's glTF PBR workflow and responds
   to our hemisphere + directional autumn sun rig (`createAutumnSceneLighting`). For folded
   papercraft cars, use matte paper values (`roughness: 0.8–0.92`, `metalness: 0.0`) and
   recompute vertex normals (`geometry.computeVertexNormals()`) after vertex crumple so
   folded dents catch light cleanly. Use `MeshBasicMaterial` / `SpriteMaterial` for unlit
   HUD badges and marker flags (`markerFlag`).
3. **Reuse the shared autumn light rig.** Keep City Builder and Mode 2 visually cohesive via
   `createAutumnSceneLighting` and `syncAutumnSunLight` in `src/render/autumnScenery.ts`
   rather than inventing ad-hoc lights. Physically based intensities since r155 expect key
   lights around `2–3`.
4. **Enable shadows in all three places when used:** `renderer.shadowMap.enabled = true`
   (with `THREE.PCFShadowMap`, already soft since r182), `sunLight.castShadow = true` with
   its orthographic shadow camera fitted to city `bounds`, and per-mesh
   `castShadow` / `receiveShadow`. Always add `sunLight.target` to the scene.
5. **Tag colour textures sRGB; keep data maps linear.** Any `CanvasTexture` or manually
   loaded colour map must set `tex.colorSpace = THREE.SRGBColorSpace` (as `markerFlag` in
   `src/mode2/scene.ts` does). `GLTFLoader` tags glTF colour textures automatically.
6. **Dispose created materials, geometries, and textures.** Route scene teardown through
   `disposeObject3DResources` (`src/render/dispose.ts`) so repeated Builder ↔ Mode 2
   transitions never leak WebGL resources.
7. **Verify** with `npm run typecheck`, `npm run build`, and a browser visual check.

## Patterns (three.js r187)

### 1. Matte papercraft material + live vertex-crumple normal update

```ts
import * as THREE from 'three';

const paperMaterial = new THREE.MeshStandardMaterial({
  color: 0xe84535,
  roughness: 0.86, // matte folded cardstock
  metalness: 0.0,
  flatShading: true, // crisp origami/papercraft facet reads
});

// After deforming geometry.attributes.position in-place on impact:
geometry.attributes.position.needsUpdate = true;
geometry.computeVertexNormals();
geometry.computeBoundingSphere();
```

### 2. Fitted directional shadow camera (r187)

```ts
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // soft since r182; avoid PCFSoftShadowMap

sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); // default is 512
const cam = sun.shadow.camera;
cam.near = 0.5;
cam.far = 40;
cam.left = -halfExtent;
cam.right = halfExtent;
cam.top = halfExtent;
cam.bottom = -halfExtent;
cam.updateProjectionMatrix();
scene.add(sun, sun.target);
```

### 3. Tone mapping & sRGB canvas textures

```ts
const map = new THREE.CanvasTexture(canvas);
map.colorSpace = THREE.SRGBColorSpace; // colour textures are sRGB
// Keep renderer.toneMapping consistent across City Builder and Mode 2.
```

## Verify

1. Run `npm run typecheck` and `npm run build`.
2. Run `npm run test:browser` (or `web-game-playtest`) and inspect a screenshot of both City
   Builder and Mode 2 split-screen:
   - Highlights face the autumn sun; folded car creases and crumple dents read clearly
     against the road surface.
   - No `PCFSoftShadowMap` deprecation warnings or WebGL errors in the console.
   - All manually created colour `CanvasTexture`s use `THREE.SRGBColorSpace`.

## Gotchas

- **Mesh is pure black** → lit material with no light and no `scene.environment`, or
  inverted/missing normals on a custom procedural mesh (call `computeVertexNormals()` and
  check triangle winding).
- **Deformed paper car looks smooth/blobby instead of crumpled** → `position.needsUpdate`
  was set without recomputing normals, or indexed shared vertices are smoothing across
  creases (use `flatShading: true` or non-indexed triangles for sharp paper folds).
- **Too dark even with lights** → pre-r155 light intensities. Keep directional key around
  `2–3` with a warm hemisphere fill.
- **Shadows cut off or blocky** → directional shadow camera does not fit city `bounds`, or
  `shadow.mapSize` is left at default `512`. Fit frustum to `bounds` and tune `shadow.bias`
  / `shadow.normalBias` to prevent acne.
- **`PCFSoftShadowMap` warning** → use `THREE.PCFShadowMap` (soft by default since r182).
- **Split-screen performance drop** → Mode 2 renders the scene twice per frame (left/right
  viewports). Avoid point-light shadows (6 passes each); keep at most one shadow-casting
  directional light and batch cel edges (`createBatchedCelEdgeLines`).
- **Colours washed out** → missing `colorSpace = THREE.SRGBColorSpace` on manually loaded
  or canvas-drawn colour textures.

## References

- [`references/materials-lights-table.md`](references/materials-lights-table.md): material
  selection table, light parameters/units, transparency/cutout sorting, `RoomEnvironment`
  IBL, and tone mapping reference for r187.

## Related skills

- `web-game-playtest`: capture and inspect actual rendered WebGL frames in Playwright.
- `game-feel`: material tint/flash and visual-only recoil cues on top of car materials.
- `camera-systems`: split-screen viewports and frustum framing.
