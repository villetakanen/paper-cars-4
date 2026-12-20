import type { DriveInput } from './race.js';

type DriveButton = 'left' | 'right' | 'gas' | 'brake';

export function createMobileControls(mode: 'tilt' | 'touch', recenter: () => void) {
  const element = document.createElement('div');
  element.className = 'mode2__mobile';
  element.dataset.controls = mode;

  const notice = document.createElement('p');
  notice.className = 'mode2__mobile-status';
  notice.setAttribute('role', 'status');
  element.append(notice);

  const listeners = new AbortController();
  const { signal } = listeners;
  const held = new Map<number, DriveButton>();
  const buttons = new Map<DriveButton, HTMLButtonElement>();

  function isHeld(control: DriveButton): boolean {
    return Array.from(held.values()).includes(control);
  }

  function release(event: PointerEvent): void {
    const control = held.get(event.pointerId);
    if (control === undefined) return;
    held.delete(event.pointerId);
    buttons.get(control)?.toggleAttribute('data-held', isHeld(control));
  }

  function clear(): void {
    const captures = Array.from(held);
    held.clear();
    for (const [pointer, control] of captures) {
      const button = buttons.get(control)!;
      if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
      button.removeAttribute('data-held');
    }
  }

  function driveButton(control: DriveButton, label: string, text = label): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `mode2__mobile-button mode2__mobile-button--${control}`;
    button.textContent = text;
    button.setAttribute('aria-label', label);
    buttons.set(control, button);
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || held.has(event.pointerId)) return;
      event.preventDefault();
      held.set(event.pointerId, control);
      button.setAttribute('data-held', '');
      try {
        button.setPointerCapture(event.pointerId);
      } catch { /* The pointer can end before capture. The window also listens for release. */ }
    }, { signal });
    button.addEventListener('lostpointercapture', release, { signal });
    button.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
    return button;
  }

  const left = document.createElement('div');
  left.className = 'mode2__mobile-group mode2__mobile-group--left';
  const right = document.createElement('div');
  right.className = 'mode2__mobile-group mode2__mobile-group--right';
  if (mode === 'touch') {
    left.append(driveButton('left', 'Steer left', '←'), driveButton('right', 'Steer right', '→'));
    right.append(driveButton('brake', 'Brake'), driveButton('gas', 'Gas'));
  } else {
    left.append(driveButton('brake', 'Brake'));
    right.append(driveButton('gas', 'Gas'));
    const reset = document.createElement('button');
    reset.className = 'mode2__mobile-button mode2__mobile-recenter';
    reset.type = 'button';
    reset.textContent = 'Recenter';
    reset.addEventListener('click', recenter, { signal });
    element.append(reset);
  }
  element.append(left, right);

  window.addEventListener('pointerup', release, { signal, capture: true });
  window.addEventListener('pointercancel', release, { signal, capture: true });
  window.addEventListener('blur', clear, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); }, { signal });
  return {
    element,
    read(): DriveInput {
      const accelerate = isHeld('gas');
      const braking = isHeld('brake');
      return {
        accelerate,
        brake: braking && !accelerate,
        handbrake: braking && accelerate,
        left: isHeld('left'),
        right: isHeld('right'),
      };
    },
    clear,
    dispose(): void {
      clear();
      listeners.abort();
      element.remove();
    },
    status(text: string): void {
      if (notice.textContent === text) return;
      notice.textContent = text;
      notice.classList.toggle('mode2__mobile-status--count', /^(?:[1-3]|GO!?)$/.test(text));
    },
  };
}
