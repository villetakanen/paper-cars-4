if (import.meta.env.DEV) {
  void import('./main.js');
} else {
  document.getElementById('lookdev-status')!.textContent = 'Look-Dev is only available on the Vite development server.';
}
