import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const provenance = z.object({ by: z.string().min(1), at: z.iso.datetime() });

const studio = defineCollection({
  loader: glob({
    pattern: '**/*.mdx',
    base: './apps/studio/content',
    generateId: ({ entry }) => entry.replace(/\.mdx$/, ''),
  }),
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
