import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { repositoryRoot } from '../lib/assets.mjs';
import { studioSourcePaths } from '../lib/source-paths.mjs';

export function getStaticPaths() {
  return [...studioSourcePaths].map((path) => ({ params: { path: `${path}.txt` }, props: { path } }));
}

export async function GET({ props }) {
  const file = join(await realpath(repositoryRoot), props.path);
  if (await realpath(file) !== file) return new Response(null, { status: 404 });
  const source = await readFile(file);
  return new Response(source, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
