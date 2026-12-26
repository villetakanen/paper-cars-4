import { globSync } from 'node:fs';
import { extname, relative } from 'node:path';

export const repositoryRoot = process.cwd();
export const contentDirectory = 'apps/studio/content/';
export const racingAssetsDirectory = 'apps/studio/racing/assets/';

const imageTypes = {
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

const racingAssetTypes = {
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
};

export function studioAssetType(path) {
  if (path.startsWith(contentDirectory)) {
    return imageTypes[extname(path).toLowerCase()];
  }
  if (path.startsWith(racingAssetsDirectory)) {
    return racingAssetTypes[extname(path).toLowerCase()];
  }
}

export function studioAssetPaths() {
  return [contentDirectory, racingAssetsDirectory].flatMap((directory) =>
    globSync(`${directory}**/*`, {
      cwd: repositoryRoot,
      withFileTypes: true,
    }).filter((entry) => entry.isFile()).map((entry) => relative(repositoryRoot, `${entry.parentPath}/${entry.name}`))
      .filter(studioAssetType),
  );
}

export function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}
