---
generated:
  by: google/gemini-4-neon
  at: "2026-12-18T06:35:00Z"
verified: []
---

# 0.4.0 Art Direction & Graphics Engineering Brief

Non-normative art direction and graphics engineering brief for the 0.4.0 visual release ([GitHub #24](https://github.com/villetakanen/paper-cars-4/issues/24) through [#28](https://github.com/villetakanen/paper-cars-4/issues/28)). Expected behaviour is mirrored into `specs/` alongside implementation.

> [!NOTE]
> For the current living art direction, post-0.4.0 colour/craft updates, and UI design-system tokens, see [DESIGN.md](../../DESIGN.md). This document preserves the 0.4.0 Gate 0 preset, asset disposition record, and `#24`–`#28` contracts.

This brief locks the **Gate 0 approved visual direction**, the exact `defaultGraphicPreset` JSON, the Three.js shader/ink/shadow/glow architecture, the recorded Gate 0 asset decisions, and the cross-epic contracts for `#24`–`#28`.

---

## 1. Visual North Star: Northern Dusk × Shirow-Ghibli Graphic Cel

The approved look sits at the **midpoint between two visual reference anchors** — simplified into crisp, modern, low-poly stylized 3D:

- **Mood & lighting anchor:** [northern-dusk-mood.jpeg](references/northern-dusk-mood.jpeg) — near-sunset Nordic summer night / autumn dusk atmosphere: glowing rose-peach-gold low sun, soft horizon mist, luminous cool twilight shadows, dark lush evergreen ground, crisp hero car contrast, and warm glowing headlights, tail lights, and street-level shop/vending lights.
- **Energy & town-craft anchor:** [shirow-ghibli-street.jpg](references/shirow-ghibli-street.jpg) — playful, cozy Masamune Shirow × Studio Ghibli miniature town energy: crisp sunlit ivory-white walls, **only two painterly accent hues** (vermilion-red & verdigris-teal pitched roofs and striped café awnings), clean low-poly rooftop mechanical charm, fiery autumn trees against deep pines, and alternating red/white racing curbs.

### Approved Gate 0 Live WebGL Baselines

| Tile | Approved Reference Capture |
| --- | --- |
| **05 · Prototype Façade + Street Canyon** | [lookdev-05-street-canyon.png](references/lookdev-05-street-canyon.png) |
| **06 · Foliage A/B** | [lookdev-06-foliage-ab.png](references/lookdev-06-foliage-ab.png) |
| **08 · Builder Overview** | [lookdev-08-builder-overview.png](references/lookdev-08-builder-overview.png) |
| **09 · Low Chase Reference** | [lookdev-09-low-chase.png](references/lookdev-09-low-chase.png) |

### Anti-Drift Guardrails (What This Look Is NOT)

| Reject (Drift / Slop) | Require Instead |
| --- | --- |
| **Cardboard / sepia / brown wash** (yellow light on tan concrete, mustard ground, brown walls) | Crisp **ivory-white / cool stone** architecture, **linear-RGB pale stone pavement neutralizer**, deep emerald-pine ground (`#4b7454`) |
| **Candy / wide rainbow gamut** (neon lime grass, baby-blue `//` clipart window stripes, 6-color pastel storefronts) | **60 / 30 / 10 disciplined gamut**: 60% clean ivory-white, cool pale stone, deep slate asphalt & emerald-pine; 30% luminous periwinkle-indigo dusk shadows; 10% vermilion/verdigris accents, fiery autumn foliage, hero cars, and warm dusk glows |
| **Bleak goth gloom / sterile CAD** (pitch-black shadows, dark grey void, heavy uniform black wireframe cages) | Luminous `#6072a4` twilight shadows under `sunsetBlend: 0.98`, refined two-weight ink (`0.58` crease opacity), smooth silhouette-only foliage with `0` interior facet lines |
| **Pixelated sawtooth `BasicShadowMap` shadows** | `THREE.PCFShadowMap` re-sharpened in-shader via `fwidth`-based `smoothstep` + grounded contact shadows under cars |
| **Fussy 30-box dollhouse buildings OR blank sticker-window cubes** | Cozy low-poly Ghibli × Shirow shops: single-piece overhanging pitched roofs, recessed doors, striped café awnings, thin-framed recessed windows (front & side), warm wall lanterns, and tiny planters |
| **Comic screentone dots / cartoon starbursts** | Clean flat cel bands + subtle golden-hour anime bloom, headlights, crimson tail lights, and Builder tilt-shift border fade |

---

## 2. Locked Gate 0 Preset (`defaultGraphicPreset`)

Single source of truth in [src/render/graphicStyle.ts](../../src/render/graphicStyle.ts):

```json
{
  "heroWidth": 2.6,
  "structureWidth": 1.6,
  "propWidth": 1.1,
  "creaseOpacity": 0.58,
  "rimStrength": 0.28,
  "specStrength": 0.64,
  "sunsetBlend": 0.98,
  "bloomStrength": 0.34,
  "shadowTint": "#6072a4",
  "lowBand": 0.46,
  "highBand": 0.61,
  "sunElevation": 22,
  "skyHorizon": "#ffd29e",
  "skyZenith": "#286ec4",
  "shadowBias": -0.0029,
  "shadowNormalBias": 0.036,
  "toneMapping": "none"
}
```

### Colour & Pavement Governance

1. **Stone pavements (not brown):** Kenney Road Block Kit's `colormap.png` remains unmodified on disk (`THREE.SRGBColorSpace`), while the shared `ground` cel shader gently neutralizes strictly warm-tan concrete pixels (`r > g > b`) in linear RGB toward cool pale architectural stone (`vec3(luma * 0.88, luma * 0.96, luma * 1.18)`), never altering green `terrain-grass` turf.
2. **Ink palette:** Deep slate-indigo silhouettes (`#1d233a`) and softer slate-indigo inner creases (`#262f4d` at `0.58` opacity) — never pure black.
3. **Renderer parity:** City Builder (`src/stage/cityStage.ts`) and Mode 2 (`src/mode2/mountMode2.ts`) must both initialize via `graphicStyle.configureRenderer(renderer)` (`SRGBColorSpace`, `NoToneMapping`, `exposure = 1`, `PCFShadowMap` enabled).

---

## 3. Lighting, Shadows, Sky, Ground & Anime Glows

- **Near-sunset key + twilight fill (`sunsetBlend = 0.98`):** One low-angle directional sun (`22°` elevation, blending smoothly from warm daylight `#fff4e2` toward rose-gold sunset `#ffc9a6` at intensity `1.06`) paired with one twilight hemisphere fill (`#5265ab` sky / `#313454` ground). No secondary competing directional fill light.
- **Anti-aliased cel shadows:** `THREE.PCFShadowMap` (`2048 × 2048` on GPU, `1024 × 1024` on SwiftShader/llvmpipe) re-sharpened inside the cel shader (`smoothstep(0.5 - aa, 0.5 + aa, rawShadow)`), eliminating sawtooth staircases and eave acne while keeping shadow borders graphic and razor-clean.
- **Sky-exposure lift:** Horizontal upward-facing surfaces receive a gentle `vCelWorldNormal.y * 0.24` lift multiplied by `shadowMask`, keeping sunlit roads, stone sidewalks, and car roofs bright at `22°` low sunset elevation while cast shadows drop cleanly into `#6072a4` twilight indigo.
- **Sky dome:** Procedural full-screen ray shader blending warm sunset horizon (`#ffd29e` shifted rose-coral by `sunsetBlend`) through rose-violet mid-sky to cobalt-twilight zenith, with a low glowing sunset disc, atmospheric horizon mist, and sculptural 3-stop sunlit clouds.
- **Ground:** Seamless deep emerald-pine parkland (`#4b7454`) extending to horizon fog (no kraft-board plinth), paired with a warm dusk border vignette in City Builder framing.
- **Anime glows:**
  - Emissive `'glow'` surface class for warm café shopfronts, wall lanterns, car lamps, and gantry lights (intensifying smoothly with `sunsetBlend`).
  - Sleek dark teal-cobalt `'glass'` surface class with smooth sky-to-sunset reflection and subtle Fresnel edge (zero diagonal `//` clipart stripes).
  - Grounded contact shadow plate + tapered additive warm headlight cone + twin crimson tail-light glow halos attached to racing cars.
  - Lightweight screen-blended anime bloom (`bloomStrength: 0.34`) and subtle Builder tilt-shift border softness.

---

## 4. Two-Weight Ink & Foliage Pipeline (`src/render/graphicStyle.ts`)

1. **Outer Silhouette Contours (`THREE.BackSide` smooth-normal extrusion):**
   - Welded smooth-normal attribute (`aOutlineNormal`) baked once per geometry; allows 3D shells with open bases (e.g., tree trunks) whenever `sharedEdges / totalEdges >= 0.75`, while rejecting flat 2D cards.
   - Near-street distance attenuation (`mix(1.0, 0.28, smoothstep(2.4, 11.0, clip.w))`) prevents distant street canyons from collapsing into dark scribbles.
   - Role weights: `hero: 2.6 px`, `structure: 1.6 px`, `prop` / `foliage: 1.1 px`, `ground: 0 px`.
   - Recessed architectural detail meshes (`userData.noHull = true`) skip outer hulls so windows and trim stay crisp.
2. **Smooth Silhouette-Only Foliage (`role: 'foliage'`):**
   - Bakes welded smooth vertex normals across low-poly tree canopies so cel bands wrap smoothly like painted Ghibli foliage.
   - Renders bold outer silhouette ink with **`0` interior wireframe crease lines**.
3. **Inner Technical Creases:**
   - Welded crease extractor (`buildCleanCreaseEdgesGeometry`, `32°` threshold) at `0.58` opacity in `#262f4d` on cars, structural massing, props, and interior road curbs (stripping tile-perimeter stitch edges on `ground`).

---

## 5. Gate 0 Asset Disposition Record (Approved)

Recorded from live Look-Dev inspection of Tiles `01–07`:

| Asset Group | Gate 0 Decision | Styling Role & Notes for `#27` |
| --- | --- | --- |
| **Kenney Road Block Kit 2.0 (roads, corners, crossings, turf)** | **Approved** | `ground` role (`0 px` hull, interior curb creases, linear-RGB stone pavement neutralizer) |
| **Kenney Nature Kit (autumn oaks, detailed/fat fall trees, boulder)** | **Approved** | Trees use `foliage` role (smooth cel canopy + outer silhouette, `0` interior creases); boulders use `prop` role |
| **Kenney Road Block Kit 2.0 native pines & broadleaf (`tree-pine.glb`, `tree.glb`, `rocks-grey.glb`)** | **Approved (evergreen contrast)** | Trees use `foliage` role alongside Nature Kit autumn trees to provide deep evergreen contrast against orange foliage; rocks use `prop` role |
| **Kenney Racing Kit barriers (`barrier-red`, `barrier-white`)** | **Approved** | `prop` role |
| **Kenney Racing Kit pylons (`pylon`)** | **Approved** | `prop` role |
| **Kenney Racing Kit start-light gantry (`overhead-lights`)** | **Approved** | `structure` role (+ subtle red emissive light glow) |
| **Kenney Racing Kit covered grandstand (`grand-stand-covered`)** | **Approved** | `structure` role |

---

## 6. Contracts & Handoff Boundaries Across `#24`–`#28`

| Issue | Owns | Must Respect From `#24` | Explicitly Deferred / Out of Scope |
| --- | --- | --- | --- |
| **#24** | Gate 0 Look-Dev + locked preset + reference captures, asset disposition record, unified cel/ink/shadow/sky/glow pipeline wired into Builder (`cityStage.ts`) & Mode 2 (`mountMode2.ts`, `scene.ts`) with identical renderer config | — | Marker visual redesign (keep existing markers readable), dynamic race speed lines wiring, car remodels, procedural buildings |
| **#25** | Low street-level chase camera, split layout comparison, per-pane building occlusion fade/cutaway, minimal chase HUD, optional speed-line overlay | Per-pane `uViewportSize` update; occlusion fade fades mesh + hull + creases together; crisp street-level shadow frustum | Marker visual redesign |
| **#26** | Deterministic procedural buildings + saved-house migration | Match Look-Dev Tile `05`/`09` cozy Ghibli × Shirow blueprint: single-piece overhanging pitched roofs, ivory-white walls, vermilion/verdigris accents, striped awnings, recessed doorways & framed windows (`noHull` on trim), warm wall lanterns, minimal Shirow rooftop tech | Stacked multi-level cells (`0.5.0`) |
| **#27** | Flat Road Block Kit expansion + dirt + terrain + approved foliage & Racing Kit props + rebuilt starter city | Follow Gate 0 asset disposition (Nature Kit autumn + Road Block Kit pines + all 4 Racing Kit props); route all new GLBs through `createGraphicStyle()` | Height pieces / bridges / tunnels / dirt grip physics (`0.5.0`) |
| **#28** | Full-screen Builder canvas, slim translucent tray, saved-city sheet, dark translucent shell & live-city menu backdrop | Render tray piece thumbnails through `createGraphicStyle()`; align dark translucent shell accents with twilight-indigo + warm-amber palette | New 3D car models & 3D garage previews (`0.5.0`) |

---

## 7. Post-0.4.0 Visual Direction Notes (Classic-Anime Cel Craft & Live Post-Processing)

Follow-up visual review against the Northern Dusk, Shirow-Ghibli street, and classic 80s/90s anime industrial craft direction identified four targeted post-0.4.0 refinements to pursue in small Look-Dev-first iterations (tracked in [backlog.md](../backlog.md) and codified in [DESIGN.md](../../DESIGN.md)):

- **Live WebGL selective bloom & depth of field**: Move beyond Look-Dev's 2D-canvas `applyAnimePost` prototype (`src/lookdev/main.ts`) into a shared WebGL pass for Builder and Mode 2 — using luminance-threshold selective bloom so emissives (`glow` surfaces, car lamps, sun disc) halo softly without softening ivory walls or ink, paired with Builder tilt-shift DoF and subtle distant roll-off in Mode 2.
- **Deeper slate-indigo dusk shadows & punchier accents**: Rein in over-saturated cornflower-blue drift on shaded ivory walls by shifting dusk shadows toward deeper, slightly desaturated slate-indigo, brighten muted procedural building accents (`src/city/buildings.ts`) toward crisp vermilion and verdigris, and add subtle base/eave crevice darkening.
- **Classic-anime mechanical & architectural craft**: Add selective fine creases on awnings/parapets/rooftop hardware, 2–3 compact Shirow-style rooftop/wall details (AC box, vent pipes, slim signboard/antenna), warm sidewalk glow pools outside lit storefronts, chamfered folded-plane anime car craft (no masking tape), layered misty sunset hills in the sky shader, and graphic road markings.
