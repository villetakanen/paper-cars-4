import { globSync } from 'node:fs';
import { extname, relative } from 'node:path';

export const repositoryRoot = process.cwd();
export const contentDirectory = 'apps/studio/content/';
export const racingAssetsDirectory = 'apps/studio/racing/assets/';

const imageTypes: Record<string, string> = {
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

const racingAssetTypes: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
};

export function studioAssetType(path: string): string | undefined {
  if (path.startsWith(contentDirectory)) {
    return imageTypes[extname(path).toLowerCase()];
  }
  if (path.startsWith(racingAssetsDirectory)) {
    return racingAssetTypes[extname(path).toLowerCase()];
  }
  return undefined;
}

export function studioAssetPaths(): string[] {
  return [contentDirectory, racingAssetsDirectory].flatMap((directory) =>
    globSync(`${directory}**/*`, {
      cwd: repositoryRoot,
      withFileTypes: true,
    }).filter((entry) => entry.isFile()).map((entry) => relative(repositoryRoot, `${entry.parentPath}/${entry.name}`))
      .filter((path) => studioAssetType(path) !== undefined),
  );
}

export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}
