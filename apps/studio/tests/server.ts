import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    studioURL: string;
  }
}

// Start Studio for the tests, or point them at a server that is already running.
// STUDIO_URL=<origin> uses that server.
export default async function setup(project: TestProject) {
  const running = process.env.STUDIO_URL;
  if (running) {
    project.provide('studioURL', new URL(running).origin);
    return;
  }

  const child = fork(fileURLToPath(new URL('./devServer.ts', import.meta.url)), [], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ASTRO_TELEMETRY_DISABLED: '1' },
  });
  const exited = once(child, 'exit');
  const studioURL = await Promise.race([
    once(child, 'message', { signal: AbortSignal.timeout(30_000) }).then(([url]) => String(url)),
    exited.then(([code, signal]) => { throw new Error(`Studio exited before startup (${code ?? signal})`); }),
  ]);
  project.provide('studioURL', studioURL);
  return async () => {
    if (child.connected) child.disconnect();
    await exited;
  };
}
