type Point = { x: number; y: number };

export type NavigationMotion = {
  from: Point | null;
  to: Point | null;
  dx: number;
  dy: number;
  zoom: number;
  rotation: number;
};

type NavigationOptions = {
  enabled: () => boolean;
  interrupt: () => void;
  navigate: (motion: NavigationMotion) => void;
};

type MouseDrag = {
  pointerId: number;
  button: 1 | 2;
  start: Point;
  previous: Point;
  dragged: boolean;
  earlyMenu: MouseEvent | null;
};

type TouchPair = { centre: Point; distance: number; angle: number };

const RIGHT_CLICK_SLOP = 12;
const KEY_PAN_SPEED = 420;
const KEY_ROTATION_SPEED = Math.PI / 2;
const KEY_ZOOM_STEP = 1.15;
const MOVEMENT_KEYS = new Set(['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'q', 'e']);
const CONTROLS = [
  'input', 'textarea', 'select', 'audio[controls]', 'video[controls]', '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"]', '[role="slider"]', '[role="spinbutton"]', '[role="combobox"]', '[role="listbox"]',
  '[role="menu"]', '[role="menubar"]', '[role="tablist"]', '[role="radiogroup"]', '[role="tree"]', '[role="grid"]',
].join(',');

function pointAt(event: MouseEvent): Point {
  return { x: event.clientX, y: event.clientY };
}

function pairAt(touches: Map<number, Point>): TouchPair | null {
  const points = touches.values();
  const first = points.next().value;
  const second = points.next().value;
  if (!first || !second) return null;
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  return {
    centre: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(dx, dy),
    angle: Math.atan2(dy, dx),
  };
}

function consume(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

export function bindNavigationInput(canvas: HTMLCanvasElement, options: NavigationOptions): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const capture = { capture: true, signal };
  const previousTouchAction = canvas.style.touchAction;
  canvas.style.touchAction = 'none';

  const touches = new Map<number, Point>();
  const keys = new Set<string>();
  let touchGesture = false;
  let touchBeforeMove: TouchPair | null = null;
  let touchFrame: number | null = null;
  let suppressTouchActivation = false;
  let mouseDrag: MouseDrag | null = null;
  let suppressRightMenu = false;
  let replayedMenu: MouseEvent | null = null;
  let keyFrame: number | null = null;
  let previousFrame = 0;

  function move(motion: Partial<NavigationMotion>): void {
    options.navigate({ from: null, to: null, dx: 0, dy: 0, zoom: 1, rotation: 0, ...motion });
  }

  function stopKeys(): void {
    keys.clear();
    if (keyFrame !== null) cancelAnimationFrame(keyFrame);
    keyFrame = null;
  }

  function keyboardTarget(target: EventTarget | null): boolean {
    return target instanceof Element && Boolean(target.closest(CONTROLS));
  }

  function moveWithKeys(seconds: number): void {
    const dx = Number(keys.has('arrowleft')) - Number(keys.has('arrowright'));
    const dy = Number(keys.has('arrowup')) - Number(keys.has('arrowdown'));
    const rotation = Number(keys.has('e')) - Number(keys.has('q'));
    const pan = KEY_PAN_SPEED * seconds / (Math.hypot(dx, dy) || 1);
    if (dx || dy || rotation) move({ dx: dx * pan, dy: dy * pan, rotation: rotation * KEY_ROTATION_SPEED * seconds });
  }

  function tickKeys(now: number): void {
    keyFrame = null;
    if (!options.enabled() || keyboardTarget(document.activeElement)) {
      stopKeys();
      return;
    }
    moveWithKeys(Math.max(0, Math.min((now - previousFrame) / 1000, 0.05)));
    previousFrame = now;
    if (keys.size) keyFrame = requestAnimationFrame(tickKeys);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey) {
      stopKeys();
      return;
    }
    if (event.defaultPrevented || event.isComposing || keyboardTarget(event.target) || !options.enabled()) return;
    const key = event.key.toLowerCase();
    if (key === '+' || key === '-') {
      event.preventDefault();
      options.interrupt();
      move({ zoom: key === '+' ? KEY_ZOOM_STEP : 1 / KEY_ZOOM_STEP });
    } else if (MOVEMENT_KEYS.has(key)) {
      event.preventDefault();
      if (event.repeat || keys.has(key)) return;
      options.interrupt();
      keys.add(key);
      if (keyFrame !== null) return;
      moveWithKeys(1 / 60);
      previousFrame = performance.now();
      keyFrame = requestAnimationFrame(tickKeys);
    }
  }

  function onKeyUp(event: KeyboardEvent): void {
    keys.delete(event.key.toLowerCase());
    if (!keys.size) stopKeys();
  }

  function onWheel(event: WheelEvent): void {
    if (!options.enabled() || event.ctrlKey || event.metaKey || event.altKey || !event.deltaY) return;
    consume(event);
    options.interrupt();
    const distance = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    const point = pointAt(event);
    move({ from: point, to: point, zoom: Math.exp(-Math.max(-240, Math.min(240, distance)) / 500) });
  }

  function capturePointer(event: PointerEvent, pointerId: number): void {
    if (event.isTrusted && !canvas.hasPointerCapture(pointerId)) canvas.setPointerCapture(pointerId);
  }

  function onPointerDown(event: PointerEvent): void {
    if (!mouseDrag) suppressRightMenu = false;
    if (!touchGesture) suppressTouchActivation = false;
    if (event.target !== canvas) return;

    if (event.pointerType === 'touch') {
      if (!touches.size && !options.enabled()) return;
      touches.set(event.pointerId, pointAt(event));
      if (touches.size > 1 && !touchGesture) {
        touchGesture = true;
        suppressTouchActivation = true;
        options.interrupt();
        for (const pointerId of touches.keys()) capturePointer(event, pointerId);
      }
      if (touchGesture) {
        capturePointer(event, event.pointerId);
        consume(event);
      }
      return;
    }

    if ((event.button !== 1 && event.button !== 2) || !options.enabled()) return;
    const point = pointAt(event);
    mouseDrag = {
      pointerId: event.pointerId, button: event.button, start: point, previous: point,
      dragged: event.button === 1, earlyMenu: null,
    };
    capturePointer(event, event.pointerId);
    if (event.button === 1) {
      consume(event);
      options.interrupt();
    }
  }

  function updateRightDrag(event: PointerEvent, drag: MouseDrag): void {
    if (drag.dragged) return;
    const crossedSlop = (sample: MouseEvent) =>
      Math.hypot(sample.clientX - drag.start.x, sample.clientY - drag.start.y) > RIGHT_CLICK_SLOP;
    if (crossedSlop(event) || event.getCoalescedEvents?.().some(crossedSlop)) {
      drag.dragged = true;
      options.interrupt();
    }
  }

  function moveMouse(event: PointerEvent, drag: MouseDrag): void {
    if (!options.enabled()) return;
    if (drag.button === 2) updateRightDrag(event, drag);
    if (!drag.dragged) return;
    const point = pointAt(event);
    const dx = point.x - drag.previous.x;
    const dy = point.y - drag.previous.y;
    drag.previous = point;
    if (drag.button === 1) {
      if (dx || dy) move({ dx, dy });
    } else if (dx) {
      move({ rotation: dx / 180 });
    }
  }

  function onPointerMove(event: PointerEvent): void {
    const drag = mouseDrag;
    if (drag?.pointerId === event.pointerId) {
      consume(event);
      if (event.buttons & (drag.button === 1 ? 4 : 2)) moveMouse(event, drag);
      else abandonMouseDrag(drag);
      return;
    }
    if (!touches.has(event.pointerId)) return;
    const before = pairAt(touches);
    touches.set(event.pointerId, pointAt(event));
    if (!touchGesture) return;
    consume(event);
    if (before && touchFrame === null) {
      touchBeforeMove = before;
      touchFrame = requestAnimationFrame(flushTouch);
    }
  }

  function flushTouch(): void {
    if (touchFrame !== null) cancelAnimationFrame(touchFrame);
    touchFrame = null;
    const before = touchBeforeMove;
    touchBeforeMove = null;
    const after = pairAt(touches);
    if (!before || !after || !options.enabled()) return;
    const hasSpan = before.distance > 1 && after.distance > 1;
    const turn = after.angle - before.angle;
    const zoom = hasSpan ? after.distance / before.distance : 1;
    const rotation = hasSpan ? Math.atan2(Math.sin(turn), Math.cos(turn)) : 0;
    if (!rotation && zoom === 1 && before.centre.x === after.centre.x && before.centre.y === after.centre.y) return;
    move({
      from: before.centre, to: after.centre,
      zoom, rotation,
    });
  }

  function replayContextMenu(early: MouseEvent): void {
    replayedMenu = new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2, clientX: early.clientX, clientY: early.clientY,
    });
    canvas.dispatchEvent(replayedMenu);
    replayedMenu = null;
  }

  function endPointer(event: PointerEvent): void {
    const drag = mouseDrag;
    if (drag?.pointerId === event.pointerId) {
      mouseDrag = null;
      consume(event);
      const released = event.type === 'pointerup' && event.button === drag.button && options.enabled();
      if (released) moveMouse(event, drag);
      if (drag.button === 2) {
        const overCanvas = !event.isTrusted || document.elementFromPoint(event.clientX, event.clientY) === canvas;
        const click = released && overCanvas && !drag.dragged;
        suppressRightMenu = !click || drag.earlyMenu !== null;
        // Browsers that open the context menu on press must wait until the
        // release determines whether the right button was used to navigate.
        if (click && drag.earlyMenu) replayContextMenu(drag.earlyMenu);
        if (!click && !drag.dragged) options.interrupt();
      }
    } else if (touches.has(event.pointerId)) {
      if (touchGesture) {
        flushTouch();
        consume(event);
      }
      touches.delete(event.pointerId);
      if (touches.size === 0) touchGesture = false;
    }
  }

  function onLostPointerCapture(event: PointerEvent): void {
    // Touch tracking continues on window through editor capture changes.
    if (mouseDrag?.pointerId === event.pointerId) abandonMouseDrag(mouseDrag);
  }

  function abandonMouseDrag(drag: MouseDrag): void {
    suppressRightMenu = drag.button === 2;
    mouseDrag = null;
    if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
    options.interrupt();
  }

  function onContextMenu(event: MouseEvent): void {
    if (event === replayedMenu) return;
    if (mouseDrag?.button === 2) {
      consume(event);
      mouseDrag.earlyMenu = event;
    } else if (suppressRightMenu && event.button === 2) {
      consume(event);
    } else if (suppressTouchActivation && event.target === canvas) {
      consume(event);
    }
  }

  function reset(): void {
    stopKeys();
    if (touchFrame !== null) cancelAnimationFrame(touchFrame);
    touchFrame = null;
    touchBeforeMove = null;
    if (touches.size || mouseDrag) options.interrupt();
    if (mouseDrag) {
      suppressRightMenu ||= mouseDrag.button === 2;
      if (canvas.hasPointerCapture(mouseDrag.pointerId)) canvas.releasePointerCapture(mouseDrag.pointerId);
      mouseDrag = null;
    }
    for (const pointerId of touches.keys()) {
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    }
    touches.clear();
    touchGesture = false;
  }

  canvas.addEventListener('wheel', onWheel, { ...capture, passive: false });
  canvas.addEventListener('click', event => { if (suppressTouchActivation) consume(event); }, capture);
  canvas.addEventListener('auxclick', event => { if (event.button === 1) consume(event); }, capture);
  window.addEventListener('pointerdown', onPointerDown, capture);
  window.addEventListener('pointermove', onPointerMove, capture);
  window.addEventListener('pointerup', endPointer, capture);
  window.addEventListener('pointercancel', endPointer, capture);
  window.addEventListener('lostpointercapture', onLostPointerCapture, capture);
  window.addEventListener('contextmenu', onContextMenu, capture);
  window.addEventListener('keydown', onKeyDown, { signal });
  window.addEventListener('keyup', onKeyUp, capture);
  window.addEventListener('blur', reset, { signal });
  document.addEventListener('focusin', stopKeys, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); }, { signal });

  return () => {
    listeners.abort();
    reset();
    canvas.style.touchAction = previousTouchAction;
  };
}
