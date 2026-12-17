---
generated:
  by: google/gemini-4-neon
  at: "2026-12-17T08:47:00Z"
verified: []
---

# 0.4.0 Art Direction & Graphics Engineering Brief

Non-normative art direction and graphics engineering brief for the 0.4.0 visual release ([GitHub #24](https://github.com/villetakanen/paper-cars-4/issues/24) through [#28](https://github.com/villetakanen/paper-cars-4/issues/28)). Expected behaviour still goes through Spec-flow into `specs/` before implementation.

This brief exists to prevent generic "toon/manga shader slop" by locking the actual visual target, the live Look-Dev approval gate, the Three.js rendering architecture, and the visual contracts shared across `#24`–`#28`.

---

## 1. Visual North Star: Stylized Graphic Cel / Technical Ligne Claire

Drop the generic **"anime / manga"** label. In practice, that phrasing pushes implementations toward black-and-white ink cliches, crushed black shadow pools, and noisy comic screentone.

The actual target look is **Stylized Graphic Cel / Technical Ligne Claire** — playful, crisp, and modern, closer to architectural/CAD illustration meets stylized low-poly Three.js showcases (*Auto Modellista*, *Art of Rally*, *Sable*, graphic indie dioramas):

- **Two-weight ink system:** Confident, heavier **outer silhouettes** around 3D forms paired with thinner, crisp **technical / CAD-like inner crease lines** along architectural folds, curbs, rooflines, and car panels.
- **Light, flat 2–3 tone cel bands:** Clean lit, mid, and shadow steps with **minimal heavy darks**. Shadows stay luminous and cool-tinted rather than crushing into black.
- **Curated, rich graphic colour:** Grounded in Kenney Road Block Kit's own sophisticated palette (indigo-slate roads, cool concrete, warm sand, terracotta, sage-olive) paired with warm autumn accents — deliberate and punchy, neither washed-out beige nor childish candy primaries.
- **Grounded with crisp shadows:** One low-angle directional sun casting sharp graphic shadows in both Builder and racing so every car, curb, building, and tree sits firmly on the ground.

### Anti-Slop Guardrails (What This Look Is NOT)

| Reject (Slop) | Require Instead |
| --- | --- |
| Generic comic screentone / Ben-Day dot overlays in shadows | Clean flat cel shadow band tinted toward cool indigo |
| Heavy black shadows (`#000000`) or crushed dark contrast | Luminous cool-tinted shadows preserving surface colour |
| Faint 1px `GL_LINES` (`opacity: 0.3`) pretending to be outlines | True screen-space outer contours + crisp (`0.75–0.90` opacity) inner technical creases |
| Exploded corner gaps on naive inverted-hull outlines | Load-time welded smooth-normal attribute (`aOutlineNormal`) for hull extrusion |
| Busy dark wireframe outlines around every flat road tile | Role-based line hierarchy: bold on cars, medium on buildings/trees/props, `0 px` outer hull on flat road tiles |
| Blurry airbrushed oval meadow fading into flat grey fog | Clean graphic ground plane + stylized banded sky gradient horizon |
| Static SVG / AI / hand-drawn mockups as the "reference frame" gate | Live in-engine WebGL Look-Dev Specimen Page rendering real GLBs through the actual shaders |
| Cartoon impact starbursts / comic text popups | Clean 3D readability; optional lightweight screen-space speed lines only (wired in `#25`) |
| Bundling broken marker redesign into `#24` | Keep existing markers intact/readable in `#24`; redesign markers separately after the world look lands |

---

## 2. Colour System & Palette Governance

Inspection of `public/assets/kenney/road-block-kit/Textures/colormap.png` confirms that Kenney Road Block Kit 2.0 already ships a cohesive architectural-illustration palette:

- **Asphalt & dark trim:** Deep indigo-slate (`#333d66`, `#494f5f`, `#585f70`)
- **Concrete & pavement:** Cool lavender-grey (`#cfd4e3`, `#e2e5f0`) and warm stone/sand (`#d8c5aa`, `#dec7a1`, `#f5e3b3`)
- **Warm architectural accents:** Terracotta and burnt apricot (`#c67551`, `#f2935c`)
- **Turf & foliage bases:** Olive-sage (`#a5bd67`) and emerald-pine (`#5ec780` → `#1e8c67`)
- **Autumn foliage accents (Nature Kit):** Vermilion (`#d95a2b`), amber-orange (`#ff9241`), golden-ochre (`#f2b035`)

### Colour & Tone Rules

1. **Preserve Kenney's original colours:** Do not wash out or globally recolour `colormap.png`. Ensure all albedo textures use `THREE.SRGBColorSpace` and untextured kits (`nature-kit`, `racing-kit`) convert raw sRGB base colours accurately to linear RGB.
2. **Ink colour:** Use a single dark palette ink — **deep indigo-slate (`#1e2230`)** — rather than pure black, harmonizing with the indigo-slate roads and cool shadows.
3. **Shadow tint:** Tint the shadow cel band toward cool slate-indigo (e.g., multiplying lit albedo by a cool desaturated shadow colour around `#6c789c`–`#7b86a8`, tuned in Look-Dev) so shadows read crisp and luminous with zero muddy blackouts.
4. **Reserved gameplay contrast:** Keep high-chroma reds/blues/acid-lime reserved for player car liveries and active gameplay cues (checkpoints/HUD) so they pop cleanly against the curated city palette.
5. **Renderer parity (fix current divergence):** Both City Builder (`src/stage/cityStage.ts`) and Mode 2 (`src/mode2/mountMode2.ts`) must share one renderer configuration function (identical `outputColorSpace = THREE.SRGBColorSpace`, identical `toneMapping` — `THREE.NeutralToneMapping` at `exposure = 1.0`, or `THREE.NoToneMapping` if Look-Dev confirms cleaner graphic hues — and identical shadow map configuration).

---

## 3. Lighting, Shadows, Ground & Sky

Today shadows are disabled in both Builder and Mode 2 (`renderer.shadowMap.enabled` is never turned on, and Mode 2 passes `castShadows: false`, `receiveShadow: false`, and `includeFillLight: false`).

### Lighting Rig (Shared Across Builder & Racing)

- **One low-angle warm key sun (`THREE.DirectionalLight`):** Warm daylight/late-afternoon sun (`#fff4de`), angled low enough (~35°–42° elevation) to throw legible, graphic cast shadows across streets, curbs, cars, and building façades.
- **One hemisphere ambient fill (`THREE.HemisphereLight`):** Crisp sky-blue top fill (`#dceeff`) and warm ground bounce (`#d9c4a3`) to keep unlit faces bright and colourful.
- **No competing secondary directional fill light:** A second directional light creates double shading edges that muddy 2–3 band cel lighting.

### Shadows

- **Enabled in both Builder and Mode 2** (solo and both split-screen panes).
- **Hard-edged graphic shadows:** Use `THREE.BasicShadowMap` or tight `THREE.PCFShadowMap` (no wide soft blur) so cast shadows match the sharp cel-band cutoff.
- **Shadow map resolution & frustum:**
  - `2048 × 2048` on GPU-backed contexts; `1024 × 1024` on software rasterizers (`SwiftShader` / `llvmpipe`, detected via the existing capability helper) to keep browser tests fast.
  - Builder fits the orthographic shadow frustum tightly to city bounds (`syncSunLight`).
  - Mode 2 fits the shadow frustum tightly to the active city bounds (and in `#25` chase view, verify texel density at street level; tighten or follow the active course bounds if needed so car/building shadows stay razor-sharp).
  - Tune `shadow.bias` and `shadow.normalBias` on the Look-Dev page to eliminate self-shadow acne on flat road surfaces and peter-panning under cars.

### Ground & Sky Backdrop

- Replace the current airbrushed olive oval (`autumn-ground-skirt`) fading into flat grey mist (`#d3dde1`).
- **Sky:** Stylized 2–3 band or smooth graphic sky gradient dome (warm cream/apricot near the horizon rising to crisp sky-blue zenith) with light distance haze matched to the horizon band.
- **Ground:** Clean, un-muddied flat/graphic parkland ground extending smoothly to the horizon haze so low chase views (`#25`) read crisply without a floating island rim, while Builder keeps a clean miniature-city composition.

---

## 4. Graphics Engineering Architecture

**Performance budget:** Solid **60 FPS in 2-player split-screen** on a standard laptop integrated GPU, while remaining deterministic and fast under headless Playwright (`SwiftShader`).

**Recommended core stack: Pure Three.js r187 + custom GLSL (zero new npm dependencies required).**

### Why Smooth-Normal Inverted Hulls + Technical Creases Beat Full-Screen Post-Processing Here

| Criterion | Approach 1: Smooth-Normal Inverted Hull + Welded Creases (Recommended) | Approach 2: Full-Screen Depth+Normal Edge Post-Pass (`postprocessing` / MRT) |
| --- | --- | --- |
| **Per-object line hierarchy** | Trivial: bold cars (`2.4 px`), medium buildings/trees (`1.7 px`), flat roads (`0 px`) | Hard: requires extra Object-ID buffer to avoid drawing seams between adjacent flat road tiles |
| **2P split-screen (`setViewport`/`setScissor`)** | Native zero-overhead compatibility; just update `uViewportSize` uniform per pane | Requires per-pane composer/FBO management and scissor-aware passes |
| **Hardware MSAA** | Native WebGL MSAA preserved automatically | Disables default MSAA unless using WebGL2 multisampled float FBOs or SMAA pass |
| **Laptop iGPU & SwiftShader cost** | Very low (single forward pass + cheap back-face vertex draw on outlined meshes only) | Higher fill-rate & memory bandwidth (extra normal+depth render pass per pane) |
| **Thin open cards / non-manifold meshes** | Handled by welded technical crease/boundary lines rather than hull extrusion | Automatic silhouette detection |

*(If the Look-Dev prototype reveals any edge case where inverted hulls fall short on specific props, we can evaluate an optional lightweight screen pass during Gate 0 — not by default.)*

### 4.1 Unified Cel Material Pipeline (`src/render/graphicStyle.ts` or modular `src/render/cel/`)

Every 3D object in the game — Road Block Kit pieces, Nature/Racing Kit props, procedural buildings (`#26`), and paper cars (`carModel.ts`) — passes through **one shared material & outline pipeline**:

- **Cel shading (3 discrete bands):**
  - Built by extending Three.js lighting (`MeshLambertMaterial` / `MeshToonMaterial` via `onBeforeCompile` or a clean custom chunk hook so Three.js directional shadows, fog, vertex colours, and sRGB `map` textures work out of the box without reimplementing shadow sampling).
  - Quantize `N · L` combined with the Three.js directional **cast shadow attenuation** into 3 graphic bands (`lit`, `mid`, `shadow`) using narrow screen-space anti-aliased steps (`fwidth`-based `smoothstep`) so band edges stay crisp without aliasing shimmer.
  - Map the shadow band to a **luminous cool-indigo shadow tint** rather than black.
  - Support an optional crisp **rim highlight** parameter (used subtly on hero cars to pop off dark asphalt).
  - Support a clean **opacity / fade uniform** (`uFade` or standard `transparent`/`opacity`) so `#25` per-pane building occlusion cutaway fades the cel mesh, its outline hull, and its crease lines in lockstep.

### 4.2 Two-Weight Ink System

1. **Outer Silhouette Contours (`THREE.BackSide` Screen-Space Extrusion):**
   - **Smooth-Normal Baker (`bakeOutlineNormals(geometry)`):** At template load time (cached per geometry), weld vertices by quantized position (`1e-4`), accumulate area-weighted face normals across hard UV/shading splits, normalize, and store in a `Float32BufferAttribute` named `aOutlineNormal`. This keeps corners completely watertight on low-poly Kenney meshes!
   - **Clip-Space Constant-Pixel Extrusion:** Extrude vertices along `aOutlineNormal` in clip space using `uOutlineWidthPx` and `uViewportSize`, with a gentle distance clamp so silhouettes stay clean at both close chase distance and zoomed-out Builder overview without bloating distant meshes.
   - **Role-Based Line Weight Hierarchy (starting targets, tuned in Look-Dev):**
     - `hero` (**Cars**): `2.4 px`
     - `structure` (**Buildings, bridges, Racing Kit grandstands/gantries**): `1.7 px`
     - `prop` (**Trees, rocks, barriers, pylons**): `1.4 px`
     - `ground` (**Flat road tiles & terrain blocks**): `0 px` (no outer hull — prevents tile-border grid clutter!)
2. **Thinner Inner Technical / CAD Crease Lines:**
   - Upgrade the existing welded crease extractor (`buildCleanCreaseEdgesGeometry` in `src/render/autumnScenery.ts`) as the shared inner-line generator for all kits, procedural buildings, and cars.
   - Increase ink visibility from the current faint `0.30` opacity to crisp **`0.75–0.90`** in deep indigo-slate (`#1e2230`), keeping `polygonOffset` on host materials and `skipFoundationVerticalSeam: true` on flat road tiles so adjacent blocks join seamlessly without vertical stitch lines.
   - Thin open/non-manifold meshes (flags, thin signs) automatically rely on boundary + crease lines (`thresholdAngle` ~28°–35°) with `0 px` hull extrusion.

### 4.3 Optional Screen Polish & Speed Lines

- **No heavy post-processing composer** required for `#24`.
- **Speed lines:** Implemented as a cheap, non-blocking screen-space radial overlay (transparent shader quad or lightweight 2D canvas/SVG layer per split pane) scaled by forward speed above a threshold. Prototype as an on/off toggle in the Look-Dev chase specimen; wire into live racing in `#25`.
- **Markers:** Out of scope for visual redesign in `#24`. Keep existing markers (`src/stage/markers3d.ts`) rendering cleanly without shadow/outline regressions so race progression and tests stay unbroken until markers receive their own dedicated redesign pass.

---

## 5. Gate 0: Live Look-Dev Specimen Page (Anti-Slop Gate)

Before rewriting production rendering in `cityStage.ts` and `mountMode2.ts`, expanding the road catalogue (`#27`), or building procedural architecture (`#26`), `#24` must deliver a **dev-only Look-Dev Specimen Page** (e.g., `/lookdev.html` or `?lookdev` routed via Vite dev server, excluded from normal gameplay flow).

The page renders **9 live WebGL specimen cases** using the actual Three.js cel shader, smooth-normal outline hulls, welded technical creases, lighting, shadows, and sky/ground pipeline, accompanied by a compact live tuning panel (line weights by role, cel band thresholds, shadow tint, sun angle, sky gradient, speed-line toggle, and copy-as-JSON export):

| # | Specimen Tile | What It Proves / Decides |
| --- | --- | --- |
| 1 | **Single Road Block** | True Kenney colours, `0 px` outer hull, crisp curb technical creases, zero texture/lighting washout |
| 2 | **Road Corner + Intersection Cluster** | Seamless tile joins (zero inter-tile seam lines), cast shadows across curbs and crosswalks |
| 3 | **Hero Paper Car (3/4 Rear & Side)** | Bold `hero` silhouette contour, crisp folded-paper creases, cel bands + subtle rim highlight, grounded shadow |
| 4 | **Car on Road (Scale & Contrast)** | Figure-ground readability of red/blue cars on deep indigo-slate asphalt |
| 5 | **Prototype Procedural Building + Street Canyon** | Street-level façade rhythm, `structure` outline weight, shadow falloff across the road (visual target for `#26`) |
| 6 | **Foliage A/B Comparison** | Side-by-side Nature Kit autumn trees vs Road Block Kit native trees/rocks under the shared pipeline (decides foliage kit for `#27`) |
| 7 | **Candidate Racing Kit Props** | Barriers, pylons, gantry, grandstand restyled through the shared pipeline (decides which props survive into `#27`) |
| 8 | **Builder Overview Frame** | Tabletop framing of a multi-block city showing sky/ground, shadow clarity, and clean technical lines |
| 9 | **Low Chase Reference Frame** | Street-level camera behind the car looking down a building-lined street toward the graphic sky horizon (plus optional speed-lines toggle) |

### Approval Workflow

1. Agent implements the shared cel/ink/shadow module + `/lookdev` specimen page and records the Road Block Kit / Nature / Racing asset disposition list.
2. Human inspects the live `/lookdev` URL in a real browser, reacts to specific tiles, and tunes parameters if needed.
3. Once approved, the locked parameter preset becomes the single source of truth for wiring `#24` into Builder and Mode 2, and Playwright reference captures of tiles #8 and #9 become the visual baseline for `#24`–`#28`.

---

## 6. Contracts & Handoff Boundaries Across `#24`–`#28`

| Issue | Owns | Must Respect From `#24` | Explicitly Deferred / Out of Scope |
| --- | --- | --- | --- |
| **#24** | Look-Dev Specimen Page (Gate 0), asset disposition record, unified cel/ink/shadow/lighting/sky-ground pipeline wired into Builder & Mode 2 with identical renderer config | — | Marker visual redesign (keep existing markers readable), dynamic race speed lines wiring, impact graphics, shadow screentone, car remodels |
| **#25** | Low street-level chase camera, side-by-side vs top-and-bottom split comparison, per-pane building occlusion fade/cutaway, minimal chase HUD, optional lightweight speed-line overlay | Per-pane `uViewportSize` uniform update before each split render; occlusion fade must fade cel mesh + outline hull + crease lines together; crisp chase-distance shadow frustum | Marker visual redesign (adapt existing cues for chase readability only; full marker redesign stays separate) |
| **#26** | Deterministic procedural buildings + saved-house migration | Must route all generated building meshes through `#24`'s shared cel/ink factory (`structure` hull weight + architectural creases + curated palette harmonized with Road Block Kit), matching Look-Dev tile #5 at chase distance | Stacked multi-level cells (`0.5.0`) |
| **#27** | Flat Road Block Kit expansion (~90 road variants + dirt + terrain + approved foliage/Racing Kit props) + rebuilt starter city | Follow the foliage and Racing Kit decisions recorded at Gate 0; route all new GLBs through `#24`'s shared pipeline (`ground` role = `0 px` hull for flat roads, `prop` role for trees/rocks/props) | Height pieces / bridges / tunnels / dirt grip physics (`0.5.0`) |
| **#28** | Full-screen Builder canvas, slim translucent tray, saved-city sheet, dark translucent shell & live-city menu backdrop | Render Builder piece thumbnails through `#24`'s actual cel/ink pipeline so tray previews match the live stage; align dark translucent UI accents with `#24`'s curated palette | New 3D car models & 3D garage previews (`0.5.0`) |

---

## 7. Engineering Verification Checklist

Before `#24` (or any downstream visual epic) is considered ready for review:

- [ ] **Look parity:** Builder (`cityStage.ts`) and Mode 2 (`mountMode2.ts`) use the same shared renderer setup, tone mapping, lighting rig, shadow configuration, and cel/ink material factory.
- [ ] **No outline defects:** Zero exploded corner gaps on inverted-hull meshes; zero inter-tile grid lines on adjacent flat road blocks; zero Z-fighting on inner technical creases.
- [ ] **Shadows active & clean:** Crisp cast shadows visible in Builder, Time Trial, and both split-screen panes with no shadow acne or detached floating shadows.
- [ ] **Split-screen accuracy:** `uViewportSize` updates per viewport pane so outline pixel thickness matches between solo and split-screen (both side-by-side and stacked).
- [ ] **Performance:** 60 FPS target in 2P split-screen on integrated laptop GPU; software rasterizer (`SwiftShader`) automatically scales down MSAA/shadow-map size so Playwright browser tests stay fast and deterministic.
- [ ] **Regression checks:** `pnpm typecheck`, `pnpm test:headless`, and `pnpm test:browser` pass, with live browser inspection against the approved Look-Dev baseline.
