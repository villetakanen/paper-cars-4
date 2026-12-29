import { globSync } from 'node:fs';
import { extname, relative } from 'node:path';

export const repositoryRoot = process.cwd();
export const contentDirectory = 'apps/studio/content/';

const imageTypes: Record<string, string> = {
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

export function studioAssetType(path: string): string | undefined {
  if (path.startsWith(contentDirectory)) {
    return imageTypes[extname(path).toLowerCase()];
  }
  return undefined;
}

export function studioAssetPaths(): string[] {
  return globSync(`${contentDirectory}**/*`, {
    cwd: repositoryRoot,
    withFileTypes: true,
  }).filter((entry) => entry.isFile()).map((entry) => relative(repositoryRoot, `${entry.parentPath}/${entry.name}`))
    .filter((path) => studioAssetType(path) !== undefined);
}

export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}
