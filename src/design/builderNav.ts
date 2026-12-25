export const BUILDER_NAV_ICONS = {
  menu: 'M4.8 3.2h18.4l-4 4.8H.8z M4.8 9.6h18.4l-4 4.8H.8z M4.8 16h18.4l-4 4.8H.8z',
  close: 'm6 6 12 12M6 18 18 6',
  race: 'M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0m5-11v10m5-8v10M5 10c5-4 9 4 14 0',
  cities: 'M3 19V7h18v12H3Zm0-9h18M6 7V4h12v3m-9 7h6',
  back: 'm10 5-7 7 7 7m-7-7h17',
} as const;

export function createBuilderNavButton(
  label: string,
  icon: keyof typeof BUILDER_NAV_ICONS,
  testId: string,
  showLabel = false,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'builder-nav-button';
  button.dataset.testid = testId;
  button.dataset.icon = icon;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', BUILDER_NAV_ICONS[icon]);
  svg.append(path);
  button.append(svg);

  if (showLabel) button.append(label);
  else {
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  return button;
}
