// Runs Studio's dev server in its own process and reports the address to the test run.
// Astro reads its environment and content store at startup, so it cannot share Vitest's process.
import { dev } from 'astro';

const studio = await dev({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
process.on('disconnect', () => { void studio.stop(); });
process.send?.(`http://127.0.0.1:${studio.address.port}`);
