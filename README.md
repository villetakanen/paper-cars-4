---
generated:
  by: google-ai-ultra/gemini-4-carbon
  at: "2026-12-14T14:29:04Z"
verified: []
---

# Paper Cars 4

Playful 3D tabletop arcade city-building and split-screen papercraft racing built with TypeScript, Vite, and Three.js.

- Product vision: [vision.md](vision.md)
- Living specifications: [specs/](specs/)
- Agent operating guidance: [AGENTS.md](AGENTS.md)

## Getting Started

Requires **Node.js** `^22.12.0 || ^24.0.0 || >=26.0.0` (Node 22.12+, 24.x, or 26+; odd 23.x and 25.x releases are unsupported by Vitest 5) and **npm**.

```bash
npm install
```

If Playwright's Chromium browser binary is not already installed on your machine (needed for Vitest Browser Mode):

```bash
npx playwright install chromium
```

## Launch & Manually Confirm a Clean Session

1. Start the local Vite development server:

   ```bash
   npm run dev
   ```

2. Open the printed local URL (typically `http://localhost:5173/`) in a **new private/incognito window** (or clear site storage for the origin in DevTools → Application → Storage) so no prior browser storage exists.
3. Confirm the minimal entry screen appears and click **Open City Builder**.
4. Verify the read-only City Builder **Stage** renders **Paper Harbor Commons** from `createStarterCity()`:
   - Recognizable 7×7 miniature tabletop streets, intersections, parkside boulevard, building blocks, and covered tunnel from Kenney's Road Block Kit (CC0).
   - Clearly distinguishable **Start / Finish** (`S/F` checkered gantry at `(-1, 3)`), **ordered Route Checkpoints** (`1` at `(-3, 1)`, `2` at `(-1, -3)`, `3` at `(3, -1)`, `4` at `(0, 1)`), and **Repair Slots** (`+ PIT` at `(2, 3)` and `(0, -1)`), paired with the **Course Legend**.
   - Resize the browser window between wide and narrow aspect ratios to confirm the tabletop framing and marker callouts adapt cleanly.
   - Check DevTools → Application → Local Storage to confirm `localStorage` remains empty.

## Verification & Build Commands

Vitest is configured with separate `headless` and `browser` projects in `vite.config.ts`:

- **Run all test projects** (`headless` + `browser`):

  ```bash
  npm test
  ```

- **Headless domain & helper tests** (`src/**/*.test.ts`, excluding `src/**/*.browser.test.ts`):

  ```bash
  npm run test:headless
  ```

- **Browser tests** (`src/**/*.browser.test.ts`, executed in headless Playwright Chromium via Vitest Browser Mode):

  ```bash
  npm run test:browser
  ```

- **Typecheck & production build**:

  ```bash
  npm run typecheck
  npm run build
  npm run preview
  ```
