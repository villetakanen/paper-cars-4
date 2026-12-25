import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const standaloneStudies = new Set(['/cars.html', '/chrome.html', '/lookdev.html', '/typography.html']);

export default defineConfig({
  plugins: [{
    name: 'paper-cars-study-test-pages',
    configureServer(server) {
      // Chromium tests use Vite to serve the same source documents as Astro.
      server.middlewares.use((request, _response, next) => {
        const navigation = request as typeof request & { url?: string };
        const path = navigation.url?.split('?')[0];
        if (path && standaloneStudies.has(path)) {
          navigation.url = `/src/dev-docs/pages${navigation.url}`;
        }
        next();
      });
    },
  }],
  resolve: { tsconfigPaths: true },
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
      { name: 'design-markers', description: 'Race marker presentation and checkpoint cues' },
      { name: 'design-scenery', description: 'Painted scenery in game views' },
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
            commands: {
              async checkIndustrialStudy({ context }) {
                const { checkIndustrial } = await import('./scripts/check-industrial.mjs');
                await checkIndustrial(() => context.newPage());
              },
            },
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
