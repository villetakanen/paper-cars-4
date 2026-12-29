import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { aliases } from './aliases.ts';

export default defineConfig({
  resolve: { alias: aliases },
  test: {
    tags: [
      { name: 'gameplay-builder', description: 'City Builder editing, navigation and saves' },
      { name: 'gameplay-circuit', description: 'Race entry, circuit progress and results' },
      { name: 'gameplay-driving', description: 'Driving controls, vehicle contact and handling' },
      { name: 'design-camera', description: 'Chase camera visibility' },
      { name: 'design-chrome', description: 'Interface specimens' },
      { name: 'design-colours', description: 'Interface colour references' },
      { name: 'design-industrial', description: 'Industrial scenery study' },
      { name: 'design-lighting', description: 'Lighting, graphic style and post-processing' },
      { name: 'design-lookdev', description: 'Live look development studies' },
      { name: 'design-menu', description: 'Application drawer examples' },
      { name: 'design-markers', description: 'Race marker presentation and checkpoint cues' },
      { name: 'design-scenery', description: 'Painted scenery in game views' },
      { name: 'geometry', description: 'Road and race marker geometry matrix' },
      { name: 'exhaustive', description: 'Catalog cases beyond the fast sample' },
      { name: 'smoke', description: 'Core Chromium integration journeys' },
      { name: 'studio', description: 'Studio navigation and build isolation' },
    ],
    projects: [
      {
        extends: true,
        test: {
          name: 'headless',
          environment: 'node',
          include: ['{src,packages}/**/*.test.ts'],
          exclude: ['{src,packages}/**/*.browser.test.ts'],
        },
      },
      {
        // Chromium against Studio pages served by Astro.
        extends: true,
        test: {
          name: 'studio',
          environment: 'node',
          include: ['apps/studio/tests/**/*.test.ts'],
          globalSetup: ['apps/studio/tests/server.ts'],
          // Concurrent WebGL pages can starve the frame-driven studies.
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: {
          include: ['{src,packages}/**/*.browser.test.ts'],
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
