import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import { repositoryRoot, studioAssetPaths, studioAssetType } from '../lib/assets.ts';

export const getStaticPaths: GetStaticPaths = () =>
  studioAssetPaths().map((path) => ({ params: { path } }));

export const GET: APIRoute = async ({ params }) => {
  const path = params.path;
  const type = path && studioAssetType(path);
  if (!path || !type) return new Response(null, { status: 404 });
  const content = await readFile(join(repositoryRoot, path));
  return new Response(content, { headers: { 'Content-Type': type } });
};
