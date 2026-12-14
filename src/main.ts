import { mountApp } from './app.js';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app mount element in index.html.');
}

mountApp(root);
