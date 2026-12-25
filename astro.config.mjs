import { rename, rmdir } from 'node:fs/promises';
import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';
import { studioLinks } from './apps/studio/lib/markdown-links.mjs';

const studioEnabled = process.env.PAPER_CARS_STUDIO === '1';

export default defineConfig({
  build: { format: studioEnabled ? 'directory' : 'file' },
  devToolbar: { enabled: false },
  server: { host: 'localhost', port: 5173 },
  vite: {
    resolve: { tsconfigPaths: true },
    server: { strictPort: true },
  },
  integrations: studioEnabled ? [
    {
      name: 'paper-cars-studio',
      hooks: {
        'astro:config:setup': ({ config, injectRoute }) => {
          config.markdown.processor.options.mdastPlugins.push(studioLinks);
          for (const [pattern, page] of [
            ['/studio/', 'index.astro'],
            ['/studio/[...slug]/', 'chapter.astro'],
            ['/studio/_assets/[...path]', 'asset.js'],
            ['/studio/_source/[...path]', 'source.js'],
          ]) {
            injectRoute({ pattern, entrypoint: new URL(`./apps/studio/routes/${page}`, import.meta.url) });
          }
        },
        'astro:build:done': async ({ dir }) => {
          // Studio uses directory URLs. The standalone studies keep their flat files.
          for (const study of ['cars', 'chrome', 'lookdev', 'typography']) {
            await rename(new URL(`${study}/index.html`, dir), new URL(`${study}.html`, dir));
            await rmdir(new URL(`${study}/`, dir));
          }
        },
      },
    },
    mdx(),
  ] : [],
});
