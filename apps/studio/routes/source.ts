import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import { repositoryRoot } from '../lib/assets.ts';
import { studioSourcePaths } from '../lib/source-paths.ts';

export const getStaticPaths: GetStaticPaths = () =>
  [...studioSourcePaths].map((path) => ({ params: { path: `${path}.txt` }, props: { path } }));

export const GET: APIRoute<{ path: string }> = async ({ props }) => {
  const file = join(await realpath(repositoryRoot), props.path);
  if (await realpath(file) !== file) return new Response(null, { status: 404 });
  const source = await readFile(file);
  return new Response(source, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
