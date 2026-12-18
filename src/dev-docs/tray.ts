import './tray.css';

// Dev-docs entries are siblings, including when Vite serves them under a base path.
const pages = [
  { label: 'Typography', href: 'typography.html' },
  { label: 'Look-Dev', href: 'lookdev.html' },
  { label: 'Chrome', href: 'chrome.html' },
  { label: 'Cars', href: 'cars.html' },
];

const tray = document.querySelector<HTMLElement>('[data-dev-docs-tray]');
if (tray) {
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label', 'Dev docs');

  const title = document.createElement('p');
  title.textContent = 'Dev docs';
  const list = document.createElement('ul');

  for (const { label, href } of pages) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    if (new URL(link.href).pathname === window.location.pathname) {
      link.setAttribute('aria-current', 'page');
    }
    item.append(link);
    list.append(item);
  }

  nav.append(title, list);
  tray.replaceChildren(nav);
}
