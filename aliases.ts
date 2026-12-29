import { fileURLToPath } from 'node:url';

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The Vite aliases that let code cross folders. This is one package, not a workspace.
 * TypeScript cannot read this file, so `paths` in tsconfig.json repeats the list for the type checker.
 */
export const aliases = {
  '@city': folder('./src/city'),
  '@rendering': folder('./src/render'),
  '@design': folder('./packages/design'),
  '@studio': folder('./apps/studio'),
};
