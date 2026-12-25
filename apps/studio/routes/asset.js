import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { repositoryRoot, studioAssetPaths, studioAssetType } from '../lib/assets.mjs';

export function getStaticPaths() {
  return studioAssetPaths().map((path) => ({ params: { path } }));
}

export async function GET({ params }) {
  const { path } = params;
  const content = await readFile(join(repositoryRoot, path));
  return new Response(content, { headers: { 'Content-Type': studioAssetType(path) } });
}
