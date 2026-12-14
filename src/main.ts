import { mountApp } from './app.js';
import { createStarterCity } from './city/index.js';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app mount element in index.html.');
}

// Standalone receiver preview; the normal launch and City Builder handoff are issue #5.
const url = new URL(window.location.href);
if (url.searchParams.has('race-preview')) {
  void import('./mode2/mountMode2.js').then(({ mountMode2 }) => {
    mountMode2(root, createStarterCity(), {
      onLeave: () => {
        url.searchParams.delete('race-preview');
        window.history.replaceState(null, '', url);
        mountApp(root);
      },
    });
  }).catch((cause: unknown) => {
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.textContent = `Race preview could not start: ${cause instanceof Error ? cause.message : String(cause)}`;
    root.replaceChildren(alert);
  });
} else {
  mountApp(root);
}
