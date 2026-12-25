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

export type BuilderNavReadiness = 'race-ready' | 'draft' | 'unavailable';

export interface BuilderNavigationOptions {
  readonly id: string;
  readonly modal?: boolean;
  readonly open?: boolean;
  readonly cityHeadingTag?: 'h1' | 'p';
  readonly cityName?: string;
  readonly readinessText?: string;
  readonly readiness?: BuilderNavReadiness;
}

export interface BuilderNavigationElements {
  readonly rail: HTMLElement;
  readonly scrim: HTMLElement;
  readonly panel: HTMLElement;
  readonly toggle: HTMLButtonElement;
  readonly close: HTMLButtonElement;
  readonly cityTitle: HTMLElement;
  readonly summaryBadge: HTMLParagraphElement;
  readonly savedCities: HTMLButtonElement;
  readonly back: HTMLButtonElement;
  readonly race: HTMLButtonElement;
  readonly buttons: readonly HTMLButtonElement[];
}

export function createBuilderNavigation(options: BuilderNavigationOptions): BuilderNavigationElements {
  const {
    id,
    modal = true,
    open = false,
    cityHeadingTag = 'h1',
    cityName,
    readinessText,
    readiness,
  } = options;

  const scrim = document.createElement('div');
  scrim.className = 'builder-navigation-scrim';
  scrim.dataset.testid = 'builder-navigation-scrim';
  scrim.hidden = !open;
  scrim.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('section');
  panel.className = 'builder-navigation';
  panel.id = id;
  panel.dataset.testid = 'builder-navigation';
  panel.hidden = !open;
  panel.setAttribute('role', 'dialog');
  if (modal) panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Builder navigation');

  const close = createBuilderNavButton('Close Builder navigation', 'close', 'builder-navigation-close');
  const identity = document.createElement('div');
  identity.className = 'builder-navigation__identity';
  identity.id = `${panel.id}-city`;
  panel.setAttribute('aria-describedby', identity.id);

  const cityTitle = document.createElement(cityHeadingTag);
  cityTitle.className = 'builder-navigation__city';
  cityTitle.dataset.testid = 'city-name';
  if (cityName !== undefined) cityTitle.textContent = cityName;

  const summaryBadge = document.createElement('p');
  summaryBadge.className = 'builder-navigation__readiness';
  summaryBadge.dataset.testid = 'city-summary-badge';
  if (readinessText !== undefined) summaryBadge.textContent = readinessText;
  if (readiness !== undefined) summaryBadge.dataset.readiness = readiness;
  identity.append(cityTitle, summaryBadge);

  const race = createBuilderNavButton('Race', 'race', 'builder-navigation-race', true);
  const savedCities = createBuilderNavButton('Saved cities', 'cities', 'builder-navigation-saved-cities', true);
  const back = createBuilderNavButton('Back to menu', 'back', 'builder-navigation-back', true);
  panel.append(close, identity, savedCities, back, race);

  const rail = document.createElement('nav');
  rail.className = 'builder-navigation-rail';
  rail.dataset.testid = 'builder-navigation-rail';
  rail.setAttribute('aria-label', 'Builder navigation');
  const toggle = createBuilderNavButton('Open Builder navigation', 'menu', 'builder-navigation-toggle');
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-controls', panel.id);
  toggle.setAttribute('aria-expanded', String(open));
  rail.append(toggle);

  return {
    rail,
    scrim,
    panel,
    toggle,
    close,
    cityTitle,
    summaryBadge,
    savedCities,
    back,
    race,
    buttons: [toggle, race, savedCities, back],
  };
}
