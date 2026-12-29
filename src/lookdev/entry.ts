if (import.meta.env.DEV) {
  void import('./main.js');
} else {
  document.getElementById('lookdev-status')!.textContent = 'Run pnpm dev to open the live Look-Dev specimens.';
}
