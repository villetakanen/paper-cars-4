import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// The Astro content loader runs in Node.
declare const process: { env: { PAPER_CARS_STUDIO?: string } };

const provenance = z.object({ by: z.string().min(1), at: z.iso.datetime() });

const studio = defineCollection({
  loader: process.env.PAPER_CARS_STUDIO === '1'
    ? glob({
        pattern: '**/*.mdx',
        base: './apps/studio/content',
        generateId: ({ entry }) => entry.replace(/\.mdx$/, ''),
      })
    : { name: 'disabled-studio', load: async ({ store }) => store.clear() },
  schema: z.object({
    title: z.string().min(1),
    chapter: z.array(z.string().min(1)).min(1),
    order: z.number(),
    summary: z.string().min(1),
    // A workbench puts a compact heading above a study that fills the page.
    variant: z.enum(['article', 'workbench']).default('article'),
    generated: provenance,
    verified: z.array(provenance),
  }),
});

export const collections = { studio };
