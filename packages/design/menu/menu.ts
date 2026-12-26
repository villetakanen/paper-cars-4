export interface MenuOptions {
  /** Unique within the page. The drawer takes this id. */
  readonly id: string;
  /** Names the drawer and both buttons, for example "Builder navigation". */
  readonly label: string;
  /** False when the host page stays usable around the open drawer. */
  readonly modal?: boolean;
  readonly open?: boolean;
  /** Prefix for data-testid on the opener, close button, scrim and drawer. */
  readonly testId?: string;
}

export interface MenuElements {
  /** The host places this button. It hides itself while the drawer is open. */
  readonly opener: HTMLButtonElement;
  readonly scrim: HTMLElement;
  /** Holds the close button first. The host appends its own contents. */
  readonly drawer: HTMLElement;
  readonly close: HTMLButtonElement;
}

function createGlyph(): HTMLSpanElement {
  const glyph = document.createElement('span');
  glyph.className = 'menu-glyph';
  glyph.setAttribute('aria-hidden', 'true');
  for (const stroke of ['top', 'middle', 'bottom']) {
    const span = document.createElement('span');
    span.className = `menu-glyph__${stroke}`;
    glyph.append(span);
  }
  return glyph;
}

function createButton(label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.append(createGlyph());
  return button;
}

/** Builds the menu's parts. The host places them, fills the drawer and decides when it opens. */
export function createMenu(options: MenuOptions): MenuElements {
  const { id, label, modal = true, open = false, testId } = options;

  const scrim = document.createElement('div');
  scrim.className = 'menu-scrim';
  scrim.setAttribute('aria-hidden', 'true');

  const drawer = document.createElement('section');
  drawer.className = 'menu-drawer';
  drawer.id = id;
  drawer.setAttribute('role', 'dialog');
  if (modal) drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-label', label);

  const close = createButton(`Close ${label}`);
  close.dataset.open = 'true';
  drawer.append(close);

  const opener = createButton(`Open ${label}`);
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.setAttribute('aria-controls', id);

  if (testId) {
    opener.dataset.testid = `${testId}-toggle`;
    close.dataset.testid = `${testId}-close`;
    scrim.dataset.testid = `${testId}-scrim`;
    drawer.dataset.testid = testId;
  }

  const menu = { opener, scrim, drawer, close };
  setMenuOpen(menu, open);
  return menu;
}

/** Shows or hides the drawer and its dimming layer. Focus is the host's to move. */
export function setMenuOpen(menu: MenuElements, open: boolean): void {
  menu.drawer.hidden = !open;
  menu.scrim.hidden = !open;
  menu.opener.setAttribute('aria-expanded', String(open));
}

export interface MenuPlateOptions {
  /** Makes the plate a link. Without it the plate is a button. */
  readonly href?: string;
  /** The host's main action. Use one per drawer. */
  readonly primary?: boolean;
}

export function createMenuPlate(label: string, options: MenuPlateOptions = {}): HTMLButtonElement | HTMLAnchorElement {
  let plate: HTMLButtonElement | HTMLAnchorElement;
  if (options.href === undefined) {
    plate = document.createElement('button');
    plate.type = 'button';
  } else {
    plate = document.createElement('a');
    plate.href = options.href;
  }
  plate.className = options.primary ? 'menu-plate menu-plate--primary' : 'menu-plate';
  plate.append(label);
  return plate;
}
