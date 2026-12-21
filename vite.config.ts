// @ts-expect-error This config runs in Node; project types omit Node's built-ins.
import { fileURLToPath } from 'node:url';
// @ts-expect-error This config runs in Node; project types omit Node's built-ins.
import { createHash } from 'node:crypto';
// @ts-expect-error This config runs in Node; project types omit Node's built-ins.
import { readdirSync, readFileSync } from 'node:fs';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const specsPath = fileURLToPath(new URL('./specs/', import.meta.url));

function specRevision(): string {
  const hash = createHash('sha256');
  const specs: string[] = readdirSync(specsPath, { recursive: true, withFileTypes: true })
    .filter((entry: { isFile(): boolean }) => entry.isFile())
    .map((entry: { parentPath: string; name: string }) =>
      `${entry.parentPath}/${entry.name}`.slice(specsPath.length).replaceAll('\\', '/'),
    );
  for (const spec of specs.sort()) {
    // Hash relative paths and contents so content changes, additions, and removals all invalidate saves.
    hash.update(JSON.stringify([spec, readFileSync(specsPath + spec, 'utf8')]));
  }
  return hash.digest('hex');
}

export default defineConfig({
  define: {
    __CITY_LIBRARY_SPEC_REVISION__: JSON.stringify(specRevision()),
  },
  plugins: [{
    name: 'city-library-spec-revision',
    configureServer(server) {
      server.watcher.on('all', (event, path) => {
        if ((event === 'add' || event === 'change' || event === 'unlink') && path.startsWith(specsPath)) {
          void server.restart();
        }
      });
    },
  }],
  build: {
    rolldownOptions: {
      input: ['index.html', 'lookdev.html', 'typography.html', 'chrome.html', 'cars.html'].map((page) =>
        fileURLToPath(new URL(page, import.meta.url)),
      ),
    },
  },
  test: {
    tags: [
      { name: 'geometry', description: 'Road and race marker geometry matrix' },
      { name: 'exhaustive', description: 'Catalog cases beyond the fast sample' },
      { name: 'smoke', description: 'Core Chromium integration journeys' },
    ],
    projects: [
      {
        extends: true,
        test: {
          name: 'headless',
          environment: 'node',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.browser.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          include: ['src/**/*.browser.test.ts'],
          // Concurrent WebGL pages can starve the frame-driven race tests.
          fileParallelism: false,
          browser: {
            enabled: true,
            headless: true,
            ui: false,
            provider: playwright(),
            viewport: {
              width: 1280,
              height: 800,
            },
            instances: [
              {
                name: 'browser',
                browser: 'chromium',
              },
            ],
          },
        },
      },
    ],
  },
});
