import { statSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentDirectory, encodePath, repositoryRoot, studioAssetType } from './assets.ts';
import { studioSourcePaths } from './source-paths.ts';

const repository = 'https://github.com/villetakanen/paper-cars-4';
const commitRefPattern = /^[0-9a-f]{40}$/i;

function sourceRef(): string {
  const commitRef = process.env.COMMIT_REF;
  return commitRef && commitRefPattern.test(commitRef) ? commitRef : 'dev';
}

// The fields of Astro's Markdown nodes and plugin context that link resolution reads.
interface LinkNode {
  type: string;
  url?: string;
}

interface LinkContext {
  fileURL?: URL;
  setField(node: LinkNode, field: 'url', value: string): void;
}

function resolveLink(node: LinkNode, context: LinkContext): void {
  const { url } = node;
  if (!context.fileURL || !url || /^(?:[/?#]|[\w+.-]+:)/.test(url)) return;

  const target = new URL(url, context.fileURL);
  const file = fileURLToPath(target);
  const path = relative(repositoryRoot, file);
  if (path === '..' || path.startsWith('../')) return;

  const encoded = encodePath(path);
  let href: string;
  if (path === 'DESIGN.md') {
    href = '/studio/';
  } else if (path.startsWith(contentDirectory) && path.endsWith('.mdx')) {
    href = `/studio/${encoded.slice(contentDirectory.length, -4)}/`;
  } else if (path.startsWith('public/')) {
    href = `/${encoded.slice('public/'.length)}`;
  } else if (studioAssetType(path)) {
    href = `/studio/_assets/${encoded}`;
  } else if (node.type !== 'image' && studioSourcePaths.has(path)) {
    href = `/studio/_source/${encoded}.txt`;
  } else {
    // Let Astro process inline local images outside the Studio asset directories.
    if (node.type === 'image') return;
    const kind = statSync(file, { throwIfNoEntry: false })?.isDirectory() ? 'tree' : 'blob';
    href = `${repository}/${kind}/${sourceRef()}/${encoded}`;
  }
  context.setField(node, 'url', `${href}${target.search}${target.hash}`);
}

export const studioLinks = {
  name: 'paper-cars-studio-links',
  link: resolveLink,
  image: resolveLink,
  definition: resolveLink,
};
