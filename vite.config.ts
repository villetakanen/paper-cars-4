import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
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
