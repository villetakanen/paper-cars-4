import { TOOLBAR_CATEGORIES, type ToolId } from './registry.js';
import type { ToolbarIcon } from './types.js';

export interface ToolbarHandle {
  readonly element: HTMLElement;
  setActiveTool(tool: ToolId | null): void;
  setDisabled(disabled: boolean): void;
  closeGroup(restoreFocus?: boolean): boolean;
  dispose(): void;
}

export function createToolbar(options: {
  readonly idSuffix: string;
  readonly onSelectTool: (tool: ToolId | null) => void;
}): ToolbarHandle {
  const element = document.createElement('div');
  element.className = 'builder-tool-strip';
  element.setAttribute('role', 'toolbar');
  element.setAttribute('aria-label', 'Builder tool strip');
  element.setAttribute('aria-orientation', 'vertical');

  const listeners = new AbortController();
  const listenerOptions = { signal: listeners.signal };
  type CategoryId = (typeof TOOLBAR_CATEGORIES)[number]['id'];
  const selectedByCategory = new Map<CategoryId, ToolId>(
    TOOLBAR_CATEGORIES.map(({ id, tools }) => [id, tools[0].id]),
  );
  let activeTool: ToolId | null = null;
  let openCategory: CategoryId | null = null;
  let disabled = false;

  const categories = TOOLBAR_CATEGORIES.map(({ id, label, tools }) => {
    const slot = document.createElement('div');
    slot.className = 'builder-tool-strip__slot';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'builder-tool-strip__trigger';
    const hasFlyout = tools.length > 1;
    let group: HTMLDivElement | null = null;
    let choices: Array<{ tool: (typeof tools)[number]; choice: HTMLButtonElement }> = [];

    if (hasFlyout) {
      group = document.createElement('div');
      group.className = 'builder-tool-strip__flyout';
      group.id = `builder-tools-${id}-${options.idSuffix}`;
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      trigger.setAttribute('aria-controls', group.id);

      choices = tools.map((tool) => {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.className = 'builder-tool-strip__choice';
        choice.append(toolIcon(tool.icon), tool.label);
        choice.addEventListener('click', () => {
          if (interactionBlocked()) return;
          closeGroup(true);
          select(tool.id);
        }, listenerOptions);
        group!.append(choice);
        return { tool, choice };
      });
    }

    trigger.addEventListener('click', () => {
      if (interactionBlocked()) return;
      const displayedTool = selectedByCategory.get(id) ?? tools[0].id;
      if (displayedTool === activeTool) {
        if (!hasFlyout) return;
        openCategory = openCategory === id ? null : id;
        sync();
      } else {
        select(displayedTool);
      }
    }, listenerOptions);
    if (group) slot.append(trigger, group);
    else slot.append(trigger);
    element.append(slot);
    return { id, tools, trigger, group, choices };
  });

  function interactionBlocked(): boolean {
    return disabled || element.closest('[inert]') !== null;
  }

  function sync(): void {
    for (const { id, tools, trigger, group, choices } of categories) {
      const displayed = tools.find((tool) => tool.id === selectedByCategory.get(id)) ?? tools[0];
      if (trigger.dataset.tool !== displayed.id) {
        trigger.dataset.tool = displayed.id;
        trigger.replaceChildren(toolIcon(displayed.icon));
        trigger.title = displayed.label;
        trigger.setAttribute('aria-label', displayed.label);
      }
      trigger.setAttribute('aria-pressed', String(displayed.id === activeTool));
      if (group) {
        trigger.setAttribute('aria-expanded', String(id === openCategory));
        group.hidden = id !== openCategory;
      }
      trigger.disabled = disabled;
      for (const { tool, choice } of choices) {
        choice.setAttribute('aria-pressed', String(tool.id === activeTool));
        choice.disabled = disabled;
      }
    }
  }

  function closeGroup(restoreFocus = false): boolean {
    if (openCategory === null) return false;
    const closed = openCategory;
    openCategory = null;
    sync();
    if (restoreFocus) categories.find(({ id }) => id === closed)?.trigger.focus();
    return true;
  }

  function setActiveTool(tool: ToolId | null): void {
    if (activeTool === tool) return;
    activeTool = tool;
    openCategory = null;
    const category = categories.find(({ tools }) => tools.some(({ id }) => id === tool));
    if (category && tool !== null) selectedByCategory.set(category.id, tool);
    sync();
  }

  function select(tool: ToolId): void {
    if (activeTool === tool) return;
    setActiveTool(tool);
    options.onSelectTool(tool);
  }

  function dismissOutside(event: Event): void {
    if (event.target instanceof Node && !element.contains(event.target)) closeGroup();
  }

  element.addEventListener('keydown', (event) => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  }, listenerOptions);
  document.addEventListener('pointerdown', dismissOutside, { capture: true, ...listenerOptions });
  document.addEventListener('focusin', dismissOutside, listenerOptions);

  sync();
  return {
    element,
    setActiveTool,
    setDisabled(nextDisabled) {
      if (disabled === nextDisabled) return;
      disabled = nextDisabled;
      if (disabled) openCategory = null;
      sync();
    },
    closeGroup,
    dispose() { listeners.abort(); },
  };
}

function toolIcon(icon: ToolbarIcon): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (typeof icon !== 'string') svg.classList.add('builder-tool-strip__layered-icon');
  for (const layer of typeof icon === 'string' ? [{ path: icon }] : icon) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', layer.path);
    if (layer.fill) path.setAttribute('fill', layer.fill);
    if (layer.stroke) path.setAttribute('stroke', layer.stroke);
    svg.append(path);
  }
  return svg;
}
