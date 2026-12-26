import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';
import { aliases } from './aliases.ts';
import { studioLinks } from './apps/studio/lib/markdown-links.ts';

const studioEnabled = process.env.PAPER_CARS_STUDIO === '1';

export default defineConfig({
  build: { format: studioEnabled ? 'directory' : 'file' },
  devToolbar: { enabled: false },
  server: { host: 'localhost', port: 5173 },
  vite: {
    resolve: { alias: aliases },
    define: { 'import.meta.env.PAPER_CARS_STUDIO': JSON.stringify(studioEnabled ? '1' : '') },
    server: { strictPort: true },
  },
  integrations: studioEnabled ? [
    {
      name: 'paper-cars-studio',
      hooks: {
        'astro:config:setup': ({ config, injectRoute }) => {
          // Astro types the processor options as a plain object. The default processor keeps its plugins here.
          const markdown = config.markdown.processor.options as { mdastPlugins: unknown[] };
          markdown.mdastPlugins.push(studioLinks);
          for (const [pattern, page] of [
            ['/studio/', 'index.astro'],
            ['/studio/[...slug]/', 'chapter.astro'],
            ['/studio/_assets/[...path]', 'asset.ts'],
            ['/studio/_source/[...path]', 'source.ts'],
          ] as const) {
            injectRoute({ pattern, entrypoint: new URL(`./apps/studio/routes/${page}`, import.meta.url) });
          }
        },
      },
    },
    mdx(),
  ] : [],
});
