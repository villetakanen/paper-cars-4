// @ts-expect-error This config runs in Node; project types omit Node's built-ins.
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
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
