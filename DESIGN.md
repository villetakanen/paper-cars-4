---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T10:41:51Z"
verified: []
---

# Paper Cars 4 — Art Direction & Design System

> [!NOTE]
> Non-normative living art direction, visual guardrails, and UI design-system guidance. Expected product behaviour lives in [`specs/`](specs/); historical 0.4.0 Gate 0 engineering contracts and the locked preset live in [04-art-direction-and-gfx-engineering.md](docs/design-notes/04-art-direction-and-gfx-engineering.md).

---

## 1. Visual North Star: Classic-Anime Dusk & Mechanical Craft

Paper Cars 4 targets a cohesive **classic 80s/90s anime cel & industrial-craft** aesthetic (Otomo / Shirow / *Initial D* dusk): **fun, energetic, and tactile — never childish or toy-plastic**.

Three pillars anchor the look:

1. **Northern Dusk Atmosphere** ([northern-dusk-mood.jpeg](docs/design-notes/references/northern-dusk-mood.jpeg)) — Low rose-gold sunset (`22°` sun elevation), layered misty distant hills, long crisp shadows cutting across cool asphalt, warm pools of light from headlights, crimson tail lights, streetlamps, and storefronts, plus energetic drift smoke.
2. **Town Craft & Street Energy** ([shirow-ghibli-street.jpg](docs/design-notes/references/shirow-ghibli-street.jpg)) — Sunlit warm-ivory buildings with disciplined vermilion and verdigris accents, crisp architectural craft (projecting roof slabs, striped awnings, recessed doorways and framed windows, compact rooftop AC/vents, red/white racing curbs, truss start-light gantries), and fiery autumn foliage contrasting against deep evergreens.
3. **Classic-Anime Cel Finish** — Restrained high-contrast colour blocking, razor-clean outer silhouettes paired with fine interior panel seams that explain structure without clutter, stepped cel lighting bands with grounded crevice contrast, selective emissive bloom, and crisp atmospheric perspective.

### Terrain at racing speed

See the [terrain design note](docs/design-notes/terrain-at-racing-speed.md) for the visual studies and how to judge the same bend in Look-Dev, Builder and a race.

**Ordinary cars doing extraordinary things** works because the world takes the cars seriously. Give a bridge enough weight to carry a truck. Then let the player jump the gap. The miniature scale comes from the Builder camera. Keep the proportions of the road, structures and vehicles convincing all the way down to chase height.

Use the [rock cutting](docs/design-notes/references/rock-cut-cel-study.png) as the **cel rendering reference**. A few large planes carry the weight of the rock. Deep fractures interrupt its silhouette. A thin strip of sunset catches the top edges. The bright guardrail and repeating chevrons lead the eye through the bend before the driver can see the exit. Keep that graphic clarity when borrowing from the three mood references below.

| Mood reference | What to carry into the game |
| --- | --- |
| [Harbour jump](docs/design-notes/references/harbour-jump.jpg) | **Scale and play.** Heavy concrete decks frame the empty space under the airborne pickup. Cranes and pinpricks of light far below tell you how high it is. |
| [Autumn rally descent](docs/design-notes/references/autumn-rally-descent.jpg) | **The shape of the drive.** The road drops away and reappears across the slope. Low rock cuts, poles and rails trace the next bends. Let the tyres throw a few leaves. Leave the pastoral nostalgia out. |
| [Blue-hour truss bridge](docs/design-notes/references/blue-hour-truss-bridge.jpg) | **Rhythm and light.** Repeated steel diagonals and pools of amber light give the driver a sense of speed. Against the cool span, a distant pair of tail lights is enough to pick out a rival. |

Let grass follow broad slopes and expose broken rock on steep faces. Where a road cuts into a bank, show what holds it up. A concrete wall can taper into exposed bedrock as the grade changes. From above, the player should be able to trace the climb. From the car, the same bank should tell them where the road turns.

The rock cutting is a generated concept. The other three images were supplied as visual references. All four are art direction studies. Vehicle designs and liveries follow the [car design notes](docs/design-notes/mode-2-car-design.md).

---

## 2. World Colour Discipline (60 / 30 / 10)

| Share | Role | Target Palette & Behaviour |
| --- | --- | --- |
| **60%** | **Neutral structural base** | Sunlit ivory/bone walls (`#e9e5db`–`#fbf8f2`), pale cool architectural stone pavements (linear-RGB neutralized so concrete never reads warm-tan), cool slate asphalt, and deep emerald-pine meadow (`#4b7454`). |
| **30%** | **Luminous slate-indigo dusk shadows** | Cool twilight shadows that stay **deep and slightly desaturated slate-indigo** rather than electric or cornflower blue, letting lit bone-white walls, vermilion accents, and warm glows lead the frame. |
| **10%** | **Focused accents & emissive glows** | Punchy vermilion-orange and verdigris-teal architectural accents, fiery autumn oaks against deep evergreen pines, restrained factory paint with dark trim and small period graphics, and warm dusk glows (café windows, wall lanterns, headlights, crimson tail-light bars, mint/amber technical cues). |

### Anti-Drift Guardrails

| Reject (Drift / Slop) | Require Instead |
| --- | --- |
| **Cardboard / sepia / brown wash** (yellow light on tan concrete, kraft-board plinth, brown walls) | Crisp bone-ivory walls, linear-RGB neutralized pale stone pavements, seamless emerald-pine ground to horizon fog |
| **Candy / wide rainbow gamut** (neon lime turf, 6-colour pastel storefronts, baby-blue `//` window clipart) | Disciplined 60 / 30 / 10 palette with two primary architectural accents (vermilion & verdigris) and dark teal-cobalt reflective glass |
| **Over-saturated electric-blue shadows** (shading white walls into bright cornflower blue) | Deeper, restrained slate-indigo shadow tint with subtle base/eave crevice darkening for grounding |
| **Masking-tape hobby clutter or bare sticker-window cubes** | Clean folded-plane anime vehicle craft and articulated recessed architectural openings with compact mechanical details |
| **Milky wash or optical defocus** | Selective WebGL bloom around emissives and the sun disc, with crisp ink and walls at all distances |
| **Pixelated sawtooth shadows or comic screentone clichés** | `THREE.PCFShadowMap` re-sharpened in-shader (`fwidth` `smoothstep`) + clean flat cel bands |

---

## 3. 3D Rendering, Ink, Lighting & Post-Processing Principles

All 3D views share one rendering pipeline ([`src/render/graphicStyle.ts`](src/render/graphicStyle.ts)) and identical renderer configuration (`SRGBColorSpace`, `NoToneMapping`, `exposure = 1`, `PCFShadowMap`) across Look-Dev ([`lookdev.html`](lookdev.html)), City Builder ([`src/stage/cityStage.ts`](src/stage/cityStage.ts)), and Mode 2 ([`src/mode2/mountMode2.ts`](src/mode2/mountMode2.ts)).

- **Two-weight ink discipline**:
  - Outer silhouette contours (`THREE.BackSide` smooth-normal extrusion) in deep slate-indigo (`#1d233a`) attenuated smoothly with distance (`hero: 2.6 px`, `structure: 1.6 px`, `prop`/`foliage: 1.1 px`, `ground: 0 px`).
  - Inner technical creases in softer slate-indigo (`#262f4d`, `0.58` opacity) explaining form without wireframe noise.
  - Foliage canopies bake welded smooth normals and render outer silhouettes with **`0` interior facet creases**.
  - Mechanical and architectural trim uses selective fine creases where it sharpens silhouette readability, plus subtle base/eave crevice contrast so objects sit firmly on the street.
- **Lighting & atmosphere**:
  - One low-angle warm sunset key (`DirectionalLight`, `22°` elevation, blending `#fff4e2` → `#ffc9a6`) paired with one twilight hemisphere fill (`#5265ab` sky / `#313454` ground).
  - Procedural ray sky shader blending sunset horizon (`#ffd29e`) through rose-violet mid-sky to cobalt-twilight zenith, with sunset disc, horizon mist, sculptural 3-stop clouds, and *(planned)* 2–3 layered distant misty hill/pine-ridge silhouettes in the sky shader.
  - Grounded warm dusk light pools outside lit shopfronts and lanterns without costly dynamic point lights.
- **Shared WebGL finish**
  - **Selective luminance-threshold bloom** gives emissive windows, headlamps, crimson tail-light bars, gantry lights, and the sun disc soft halos.
  - **Atmospheric perspective** lowers the contrast and saturation of distant colours. Scenery and ink take on dusty mauve and smoky lavender in the middle distance, then fade toward rose grey in the far distance, cooler than the warm peach-apricot sky at the horizon. Distant ink lightens while silhouettes and fine lines stay crisp. Builder uses a subtle fade. Chase views use a stronger fade while preserving the contrast of the car and nearby route and keeping the HUD clear.
  - Look-Dev tunes the shared finish with bloom controls and atmospheric fade start and strength. Each chase pane draws its own view. Software WebGL, including SwiftShader, draws the ordinary cel scene with both effects bypassed.

---

## 4. Asset & Craft Guidelines

- **Procedural Buildings** ([`src/render/proceduralBuilding.ts`](src/render/proceduralBuilding.ts), [`src/city/buildings.ts`](src/city/buildings.ts)):
  - Read the silhouette first. From Builder, distinguish the sawtooth workshop roofs, water tank, hose tower and apartment stair core. From the car, use continuous bands of glazing, deep canopy shadows, striped awnings and compact signs to identify a street.
  - Leave most of each wall quiet. Concentrate mechanical detail where equipment connects to the building, such as a vent with a short duct, a bank of return pipes or a meter box with conduit. Use warm ivory for concrete, slate for recesses and small areas of oxide red or verdigris for orientation.
  - In Paper Harbor Commons, the workshop and terminal frame the pit straight. The market awnings mark the central junction, the fire station sits above the climb and the signal box marks the valley crossing. Keep trees and open verges between these groups so a driver can pick out the next landmark.
- **Cars** ([`src/mode2/carModel.ts`](src/mode2/carModel.ts), Seed 2 in [`docs/backlog.md`](docs/backlog.md)):
  - [1980s car design notes](docs/design-notes/mode-2-car-design.md): ordinary cars doing extraordinary things. A weekend rally coupé, a family saloon and a practical off-roader share the believable proportions and simple, broad planes of the Toyota in Northern Dusk. Judge detail at street-level chase distance.
  - Three distinct rear and side silhouettes built from a few deliberate folds with sparing panel ink, distinct glazing, thin pillars and wheels tucked into cut arches, model-specific factory paints with subtle period stripes (reserve vermilion and cobalt for player UI), and distinct rear lamp shapes that read even without bloom — **no masking tape or hobby-craft clutter**.
- **Roads, Props & Effects**:
  - Use the [Kenney City Kit Roads 2.0 studies](src/lookdev/assets/README.md) as the visual reference for ordinary streets. On a 16 m tile, try 12.8 m of asphalt with 1.6 m on each side for pale pavement or a grass verge. Judge the proportions from chase height and above. Follow the centre line into the bend and check that the road looks equally wide across the join.
  - CC0 Kenney Road Block Kit (flat roads, curbs, terrain), Nature Kit autumn trees, Road Block Kit pines/rocks, and Racing Kit props (barriers, pylons, start-light gantry, covered grandstand) styled via `createGraphicStyle()`.
  - Upcoming polish: crisp graphic road markings (stop lines, lane arrows, curb polish) and cel-shaded anime puff-cloud drift smoke + dark tire marks.

---

## 5. UI Chrome, HUD & Typography System

### Chrome North Star

Modern high-design motorsport & broadcast telemetry (*Ridge Racer Type 4*, *Wipeout*, *Art of Rally*, *Gran Turismo*) floating cleanly over the cel-shaded 3D world. **Slick, minimalistic, borderless, and shadowless** — zero drop shadows (explicitly rejecting hard comic/neo-brutalist offset shadows), zero four-sided box borders, and zero bubbly `999px` rounded pills. Keeping 2D Chrome free of dark outlines and drop shadows creates effortless figure-ground separation from the `#1d233a`-inked 3D city.

*(Legacy styles in [`src/styles.css`](src/styles.css) and [`src/mode2/mode2.css`](src/mode2/mode2.css) are migrating incrementally to this system through [#28](https://github.com/villetakanen/paper-cars-4/issues/28), [#29](https://github.com/villetakanen/paper-cars-4/issues/29), and the UI Chrome & HUD seeds in [`docs/backlog.md`](docs/backlog.md).)*

### Shape Language (Skewed Parallelograms + Two-Tier Discipline)

- **Horizontal top and bottom edges with forward-slanted left and right edges** (`~4°–11°`, calibrated toward `Kanit` italic's `~10°–11°` forward lean; exact slant angle finalized on dev specimens).
- **Kinetic & HUD elements** — buttons, Launch Menu bars, HUD timer and checkpoint strips, segmented checkpoint pips, `P1`/`P2` tags, Garage `START STAGE` CTA, category tabs, and active indicators — render as **skewed parallelogram plates**.
- **Tall structural containers** — Builder piece dock, saved-city sheet, Garage stats panes — use **orthogonal `0°` flat or translucent surfaces with crisp `0px–2px` corners** (still borderless and shadowless), hosting skewed parallelogram headers, tabs, and action bars inside so tall scrolling panels keep clean alignment.
- **CSS implementation rule**: apply skew only to a visual background plate (`::before` with `transform: skewX(...)`) or `clip-path: polygon(...)` — **never skew-and-counter-skew text wrappers**, keeping monospace/UI glyphs razor-sharp and `:focus-visible` states clean.

### Surfaces & Optical Effects

- **Passive surfaces**: sleek translucent midnight-indigo (`rgba(15, 19, 32, 0.68)` with `backdrop-filter: blur(12px) saturate(1.25)`) or crisp flat `#111522` so the sunset sky and street lights softly warm the chrome from behind without muddying text.
- **Active / primary surfaces**: crisp solid graphic fills — Rally Vermilion (`#e84535`) or Warm Bone (`#f4efe6`) with inverted ink text (`#111522`). Hover and active states snap cleanly into solid skewed fills or slide a thin slanted `3px–4px` leading-edge accent stripe (never glowing outlines).
- **Subtle optical accents**: decorative backing plates and kinetic slashes may use subtle blend modes (`mix-blend-mode: hard-light`, `overlay`, or `screen`) or faint luminous edge sheen; keep foreground typography and telemetry numbers in normal blend mode over a controlled contrast scrim so readouts stay crisp over the bright sunset horizon.

### World-Matched UI Colour Tokens

Replacing legacy Tailwind blue (`#3b82f6`) and emerald (`#10b981`) with tokens drawn directly from the 3D palette:

| Token Role | Value | Usage |
| --- | --- | --- |
| **Midnight Indigo Ink** | `#111522` / `rgba(15, 19, 32, 0.68)` | Backdrop, passive translucent surfaces, inverted active-button text |
| **Warm Bone / Paper White** | `#f4efe6` (`#cbd5e1` secondary, `#8b96ad` muted) | Primary text, active solid plates, crisp telemetry |
| **Rally Vermilion** | `#e84535` | Primary CTA, active stage stripe, Player 1 identity |
| **CRT Mint / Verdigris** | `#4cd4b0` / `#368a84` | Telemetry readouts, race-ready LED, technical status |
| **Sunset Amber** | `#f6b96b` | Personal bests, finish highlights, dusk accents |
| **Signal Cobalt** | `#4f86f7` | Player 2 identity |
| **Active Checkpoint Cue** | `#d7ff44` | High-visibility bearing chevron and active checkpoint target |

### Typography Pairing ([GitHub #29](https://github.com/villetakanen/paper-cars-4/issues/29))

- **Display (`--font-display: 'Kanit', sans-serif`)** — weights `700` / `800` / `900`, regular & italic. Forward-leaning italic pairs directly with skewed parallelogram plates for titles, stage callouts, numbered menu indices, and bold HUD headers.
- **HUD / Telemetry (`--font-hud: 'JetBrains Mono', monospace`)** — weights `600` / `700` / `800` with `font-variant-numeric: tabular-nums` for split clocks, checkpoint counters, hardware keycaps, and coordinates.
- **UI (`--font-ui: 'Plus Jakarta Sans', sans-serif`)** — weights `400` / `500` / `600` / `700` for crisp UI labels, descriptions, and controls.

### Screen-by-Screen Chrome Grammar

- **Mode 2 Race HUD**: 100% viewport height (no browser-style top bar during racing; quiet corner leave trigger). Floating motorsport corners with slanted `CP` counter + segmented LED pips + crisp bearing chevron, bold tabular split clock + quiet `BEST` anchored by a single slanted accent stripe, unobtrusive hardware keycaps, and vermilion `P1` / cobalt `P2` split-screen tags.
- **Launch Menu**: Asymmetric editorial title lockup floating over the live 3D city backdrop (no centered SaaS modal card), with numbered skewed menu bars (`01 TIME TRIAL`, `02 SPLIT-SCREEN`, `03 CITY BUILDER`).
- **Garage / Car Select**: Frame the selected car large against a straight paved road at dusk. Let warm light catch its rear and right edges. Float a compact, translucent `SPEED / DRIFT / GRIP` pane with segmented bars at top left and skewed car-name buttons along the bottom. Keep `START STAGE` distinct and leave the silhouette clear in each player’s view.
- **City Builder**: Full-bleed 3D canvas with slim floating city badge + saved-city drawer trigger, compact slanted `RACE` / `MENU` triggers, and a crisp borderless/translucent piece dock with skewed category tabs and keycap-badged tools (`[R]`, `[X]`).

### UI Chrome Anti-Drift Guardrails

| Reject (Drift / Slop) | Require Instead |
| --- | --- |
| **Drop shadows / `--shadow-hard`** (comic offset blocks or soft elevation shadows) | Shadowless surfaces; figure-ground contrast comes from clean fill value, translucency, and crisp alignment |
| **Four-sided box borders & `999px` rounded SaaS pills** | Borderless skewed parallelogram plates (`~4°–11°`) for kinetic/HUD items; crisp `0px–2px` orthogonal containers; single slanted `3px–4px` accent stripes where an anchor is needed |
| **Generic Tailwind blue / emerald accents** | World-matched Midnight Indigo, Warm Bone, Rally Vermilion, CRT Mint, Sunset Amber, and Signal Cobalt |
| **Browser header bar & boxed multi-line HUD cards during racing** | 100% street viewport with floating corner motorsport telemetry |
| **Skewing text wrappers directly** | Skew only `::before` plates or `clip-path` geometry so `Kanit`, `JetBrains Mono`, and `Plus Jakarta Sans` stay razor-sharp |

---

## 6. Look-Dev-First Visual Iteration Workflow

Before starting visual work, name the primary visual target and what each supporting reference contributes. For example, the [Sports Car brief](docs/design-notes/mode-2-car-design.md) anchors proportions in the AE86 side photo, uses illustrations to simplify the forms and takes its lighting from Northern Dusk.

1. **Prototype on dev specimen pages first.**
   - **3D rendering, shaders, lighting, sky & post-processing**: prototype on [`lookdev.html`](lookdev.html) with live sliders and reference captures before touching production scenes.
   - **Typography, Chrome & HUD**: prototype on the hidden `/typography.html` page and sibling dev-docs pages via the shared dev-docs side tray ([GitHub #29](https://github.com/villetakanen/paper-cars-4/issues/29)) over real dusk street captures before modifying live screens.
2. **Ship in small, bounded increments.** Pull one focused visual or Chrome seed at a time from [`docs/backlog.md`](docs/backlog.md) rather than mixing large visual rewrites with gameplay or geometry overhauls.
3. **Maintain renderer & token parity.** Never leave post-processing, colour grading, or typography tokens exclusive to dev pages; wire approved 3D parameters through [`src/render/graphicStyle.ts`](src/render/graphicStyle.ts) and UI tokens into the shared stylesheets.
