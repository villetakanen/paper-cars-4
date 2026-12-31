---
generated:
  by: google/gemini-helium
  at: "2026-12-27T17:04:23Z"
verified: []
---

# Paper Cars 4

Build tracks and race them in a warm autumn town with solo Time Trial and same-keyboard split-screen. The game uses TypeScript and Three.js. Astro and Vite serve the game and its companion design diary, Studio.

- Product vision: [vision.md](vision.md)
- Living specifications: [specs/](specs/) · [Platform support](specs/platform-support/spec.md)
- Agent operating guidance: [AGENTS.md](AGENTS.md)

## Development site

Each push to `dev` triggers a build on the Netlify project `paper-cars-4-dev`. Netlify runs `pnpm build` and publishes `dist/` to [pc-dev.villetakanen.com](https://pc-dev.villetakanen.com/), which ships the game and Studio together at `/` and `/studio/`. Feature branches leave this site unchanged.

## Getting Started

Requires **Node.js** `^22.23.4 || ^24.0.0 || >=26.0.0` (22.23.4+ on the 22.x line, 24.x, or 26+) and **pnpm** (version pinned in `package.json`).

```bash
pnpm install --frozen-lockfile
```

If Playwright's Chromium browser binary is not already installed on your machine (needed for Vitest Browser Mode):

```bash
pnpm exec playwright install chromium
```

## Game and Studio

Run `pnpm dev` and open `http://localhost:5173/` for the game. Open `/studio/` directly on the same origin—or select **Studio** from the game menu drawer—to read the live design guide and browse the chapters. [DESIGN.md](DESIGN.md)

- Colours at `/studio/art-direction/colours/`. [Chapter source](apps/studio/content/art-direction/colours.mdx)
- Industrial streets at `/studio/world/industrial/`. [Chapter source](apps/studio/content/world/industrial.mdx)
- Menu at `/studio/ux/menu/`. [Chapter source](apps/studio/content/ux/menu.mdx)
- Race markers at `/studio/racing/markers/`. [Chapter source](apps/studio/content/racing/markers.mdx)

There is one build path: `pnpm build` writes both the game and Studio to `dist/`, for local preview and production alike. `pnpm build:studio` is an alias for `pnpm build`. Run `pnpm build` followed by `pnpm preview` to check the built game, Studio pages, direct chapter links and retired-page absence locally. The game loads no Studio-only resources, and the retired standalone study pages (`/cars.html`, `/chrome.html`, `/lookdev.html` and `/typography.html`) remain absent on every build and server.

Run `pnpm test:studio` to check Studio in Chromium. It starts its own dev server and covers navigation (including **Racing → Race markers** and its marker course route), the interactive colours example, game resource isolation, retired-page absence, the Menu examples and the industrial, Rally Chrome and Look-Dev studies. Set `STUDIO_URL=http://localhost:4321` to run the same tests against a server or preview you already have running. [Studio tests](apps/studio/tests/)

### Author a Studio chapter

1. Add an `.mdx` file to the content collection. Its relative path sets the URL. For example, `world/example.mdx` opens at `/studio/world/example/`. [Content directory](apps/studio/content/)
2. Set `title`, `chapter` (a list of topic labels such as `[World]`), numeric `order`, `summary`, `generated` and `verified` in the frontmatter. Use `verified: []` until a human reviews the text. The collection validates these fields and groups the articles in the Studio menu. The current page’s headings appear beneath its title. [Collection schema](src/content.config.ts)
3. Keep the rationale, expected observations and links to the relevant spec, implementation and tests in the MDX. Use dated stills when a past decision depends on how something looked at the time.
4. For an interactive example, import an Astro component from `@studio/components/` and render it alongside the explanation. Use shared production code for live references. Load WebGL scenes on demand and release their resources when removed. Give readers steps to reproduce the example and a written explanation that works without WebGL. [Industrial study component](apps/studio/components/IndustrialStudy.astro)
5. To make a linked TypeScript or CSS file readable directly in Studio before it lands on `dev`, add its repository path to the [preview source allowlist](apps/studio/lib/source-paths.ts). Other source links open the repository at `COMMIT_REF` when set to a valid 40-hex commit SHA, or on `dev` otherwise.

## Launch & Manual Verification

### 1. Clean Launch & Starter Checkpoint Verification

1. Start the local Astro development server.

   ```bash
   pnpm run dev
   ```

2. Open the printed local URL (typically `http://localhost:5173/`) in a **new private/incognito window** (or clear site storage for the origin in DevTools → Application → Storage) so no prior browser storage exists.
3. Confirm the dark translucent launch menu presents **1 Player**, **2 Player**, and **Track Builder** stacked in order:
   - Choose **1 Player** to open the Time Trial garage, then return to the menu.
   - Click **Track Builder** to open the starter city for editing.
4. Verify that **Paper Harbor Commons** opens race-ready in Builder.
   - Look for the raised north boulevard and the loop west of downtown. At `(-9, 0)` the north–south bridge crosses Market Street. Both lanes should be clear of supports.
   - Check the **Start / Finish** gantry at `(-1, 3)`, checkpoints 1–4 at `(0, 1)`, `(3, -1)`, `(-8, -3)`, and `(-10, 0)` in order, and repair slots at `(2, 3)` and `(0, -1)`.
   - Check DevTools → Application → Local Storage to confirm `localStorage` remains empty while simply inspecting the unmodified starter city.

### 2. Independent Saved Cities & In-Place Auto-Save

1. Type a name in **New city name** (for example `Harbor Loop`) and click **Create city** to open a blank miniature city.
2. Select road blocks in the **Road pieces** toolbar (such as **Straight Road**, **Road Corner**, or **T-Junction**) and click open snapped grid cells on the **Stage** to build streets; click **Deselect** (or click the active piece button again) to hide the snapping grid and inspect the city.
3. Create a second city (for example `Parkway Sprint`) and place a different road arrangement.
4. Use **Saved cities** to switch between `Harbor Loop`, `Parkway Sprint`, and **Paper Harbor Commons**:
   - Confirm each city opens its own independent street layout.
   - Select a road piece on **Paper Harbor Commons** and place a road block on an open perimeter cell, confirming the block count updates in place without creating a duplicate saved-city option and all starter markers (`S/F`, checkpoints `1`–`4`, and both `+ PIT` bays) remain intact.
5. Select **Pavement** on the left toolbar and drag over several cells, including one with a road. Confirm pavement appears around the road. Undo and redo the stroke, then erase the road and confirm the pavement remains. Click the active tool again to open **Paint terrain**, then choose **Grass**. Paint an untouched square and confirm it loses its sepia tint.
6. Reload the browser tab, click **Track Builder**, and switch through **Saved cities** to confirm the layouts and ground paint persisted under `paper-cars-4.saved-cities`.

Pre-alpha saves have no compatibility guarantee. The game opens compatible cities across releases and spec edits. An unsupported format starts with fresh **Paper Harbor Commons**. A retired block piece affects only the city that uses it. Opening the game leaves storage untouched. The next edit saves the playable cities. Corrupt storage and access errors still surface in Builder.

### 3. Race Markers and Checkpoint Order

1. Open a saved city with roads. Select **Start / Finish**, then click an unmarked road tile. Click another unmarked road tile to move the single `S/F` marker.
2. Select **Repair slot** and click a different unmarked road tile to add a `+ PIT` marker. Clicking an empty cell does not add a marker or a road.
3. Select **Route checkpoint** and click two distinct unmarked road tiles. Their badges show the next two numbers in click order. Existing checkpoints keep their numbers; there is no reorder or remove control.
4. Reload and reopen the city. Confirm the marker locations and checkpoint numbers are unchanged. A city without Start / Finish, at least one route checkpoint, or at least one repair slot remains a draft even when saved.

### 4. Race the Starter or a Saved City

Choose **2 Player** from launch, or open a race-ready saved city in Track Builder and choose **Race**. Player 1 uses **WASD**, and Player 2 uses the **arrow keys**. Clear the numbered checkpoints in order and return to **Start / Finish**. **Leave race** returns to where you started without changing saved data. Trying to race a draft shows why it is not ready instead of starting another city.

For a full starter lap, turn left at the first junction after the start.
Pass checkpoint 1, turn right on Market Street and then left for checkpoint 2.
Follow the high boulevard west through checkpoint 3 and turn left across the
bridge. At the bottom of the descent, turn right and follow the sweeping bends
past the cliff. Pass checkpoint 4 and drive under the bridge back toward town.
Turn right at the first crossroads, then left onto the finish straight.

For a shorter drive back from the bridge, turn left at the bottom of the
descent and follow Orchard Road to the pits. This skips checkpoint 4.
In split-screen, try meeting at the crossing on separate decks. The bridge
at step 7 clears Market Street at step 3.

## Assets & Credits (CC0 Kenney Kits)

3D miniature city, foliage, building, and trackside asset kits are created and distributed by **Kenney** ([www.kenney.nl](https://www.kenney.nl)) under [Creative Commons Zero (CC0 1.0)](https://creativecommons.org/publicdomain/zero/1.0/). Compact curated GLB v2 subsets are vendored under `public/assets/kenney/` with each kit's unmodified official `License.txt`, preserved texture dependencies, and typed provenance metadata in [src/city/catalog.ts](src/city/catalog.ts) and [src/stage/kenneyKits.ts](src/stage/kenneyKits.ts):

| Kit | Version | Source | Local Assets & License | Role |
| --- | --- | --- | --- | --- |
| **City Kit Roads** | `2.0` | [Kenney](https://kenney.nl/assets/city-kit-roads), [archive and asset notes](src/lookdev/assets/README.md) | `public/assets/kenney/city-kit-roads/` | Starter streets, sweeping bends, junctions and pedestrian crossings |
| **Road Block Kit** | `2.0` | [kenney.nl/assets/road-block-kit](https://kenney.nl/assets/road-block-kit), [Kenney’s OpenGameArt archive](https://opengameart.org/content/road-block-kit) | `public/assets/kenney/road-block-kit/` (`License.txt`, original `Textures/colormap.png`) | Raised terrain, native trees and rocks |
| **Nature Kit** | `2.1` | [kenney.nl/assets/nature-kit](https://kenney.nl/assets/nature-kit) | `public/assets/kenney/nature-kit/` (`License.txt`, 15 GLBs) | Trees, bushes and rocks for Woodland, individual placements and background scenery |
| **City Kit (Suburban)** | `2.0` | [kenney.nl/assets/city-kit-suburban](https://kenney.nl/assets/city-kit-suburban) | `public/assets/kenney/city-kit-suburban/` (`License.txt`, `Textures/colormap.png`, 4 GLBs) | Staged suburban props: two fences, a planter, and a sidewalk tree |
| **Racing Kit** | `2.0` | [kenney.nl/assets/racing-kit](https://kenney.nl/assets/racing-kit) | `public/assets/kenney/racing-kit/` (`License.txt`, 10 GLBs) | Barriers, pylon, start-light gantry and covered grandstand for placement; other trackside props and reference race cars |
| **Toy Car Kit** | `1.2` | [Kenney](https://kenney.nl/assets/toy-car-kit) | `public/assets/kenney/toy-car-kit/` (`License.txt`, `Textures/colormap.png`, 1 GLB) | Road Wide launch ramp, with its root transform scaled and seated to fit the grid |

## Verification & Build Commands

Use `pnpm test` while editing and `pnpm check` at handoff. Run focused browser
cases for affected journeys and add smoke tests at integration.

| Command | Scope |
| --- | --- |
| `pnpm check` | Typecheck, then `pnpm test:fast`. |
| `pnpm test` or `pnpm test:fast` | Headless tests except the exhaustive catalog tail. Includes a crosswalk, junction and multi-cell curve in all rotations. |
| `pnpm test:geometry` | Complete road × marker matrix, including the fast sample. |
| `pnpm test:headless` | All Node tests, including the matrix. |
| `pnpm test:browser src/raceEntry.browser.test.ts -t 'held Enter'` | Example focused Chromium regression. Omit the name to run the file; omit both filters for all browser tests. |
| `pnpm test:smoke` | Chromium checks Builder click targeting and marker preservation, solo launch and return, and split-screen driving through the finish. |
| `pnpm test:studio` | Chromium checks of the Studio pages and their studies. Starts a temporary dev server unless `STUDIO_URL` names a running one. |
| `pnpm test:full` | All headless and browser tests for iteration closure, release or an explicit full run. |
| `pnpm build` | Typecheck and produce the build with both the game and Studio. Inspect with `pnpm preview`. |
| `pnpm build:studio` | Alias for `pnpm build`. |

Aim for <3 s fast tests, <20 s ordinary focused verification and <60 s
integration smoke. Keep the entire unfiltered `pnpm test:full` run under two
minutes of wall time, including startup. Measure
before adding expensive work. Keep WebGL serial; don't run competing browser
suites. Generated attachments under `.vitest/` are local, not visual baselines.

Run the affected Chromium groups with `pnpm test:browser --tagsFilter=<tag>`.
The tags are registered in [vite.config.ts](vite.config.ts) and describe what a
test proves. For example, checkpoint visibility belongs to `design-markers`
and checkpoint progression belongs to `gameplay-circuit`. A test can cover both.
Use a `// @module-tag <tag>` comment for a group shared by the whole file, and
`{ tags: ['<tag>'] }` on individual tests in files that cover multiple areas.

| Tag | Coverage |
| --- | --- |
| `gameplay-builder` | City editing, navigation, undo and saves |
| `gameplay-circuit` | Race entry, checkpoint progression, finish and return |
| `gameplay-driving` | Driving controls, handling and road contact |
| `design-camera` | Chase camera visibility |
| `design-chrome` | Interface specimens |
| `design-colours` | Production colour palette |
| `design-industrial` | Interactive industrial study |
| `design-lighting` | Lighting, graphic style and post-processing |
| `design-lookdev` | Live look development studies |
| `design-markers` | Marker presentation and checkpoint cues |
| `design-scenery` | Painted scenery rendered in the game |

- Run the industrial study checks with `pnpm test:studio --tagsFilter=design-industrial`.
  The test opens the Studio article and reports the page URL on failure.
  Set `STUDIO_URL=<server-url>` to replay the checks against a running server or preview.
  The Studio tags are `studio`, `design-chrome`, `design-industrial`, `design-lookdev` and `design-menu`.
- Circuit coverage runs with `pnpm test:browser --tagsFilter=gameplay-circuit`.
- For changes affecting both, run `pnpm test:browser --tagsFilter='design-industrial || gameplay-circuit'`.
  Include every affected downstream group when shared code changes.

Use `pnpm exec vitest list --project browser --static-parse` to inspect browser
discovery. Add the same tag expression to inspect a selection. The unfiltered
`pnpm test:full` includes every browser group and all headless tests. The
`smoke` tag selects the core integration journeys. In headless tests,
`geometry` marks the complete road and marker matrix, and `exhaustive` marks
the cases omitted from fast checks. Review cost and unique regression
protection at iteration closure with [test-konmari](.agents/skills/test-konmari/SKILL.md).
