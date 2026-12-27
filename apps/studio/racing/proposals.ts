interface SampleCheckpoint {
  readonly id: number;
  readonly location: string;
}

const initial: readonly SampleCheckpoint[] = [
  { id: 1, location: 'Market Street' },
  { id: 2, location: 'Bridge · upper deck' },
  { id: 3, location: 'Bridge · lower deck' },
];
const locations = ['Market Street', 'Orchard Road', 'Bridge · upper deck', 'Bridge · lower deck'];

/** A self-contained interaction sketch. It does not edit or validate the game course. */
export class MarkerProposalElement extends HTMLElement {
  #events?: AbortController;

  connectedCallback(): void {
    const events = new AbortController();
    this.#events = events;
    const list = this.querySelector<HTMLOListElement>('[data-proposal-list]')!;
    const status = this.querySelector<HTMLElement>('[data-proposal-status]')!;
    const reset = this.querySelector<HTMLButtonElement>('[data-proposal-reset]')!;
    let checkpoints = initial.map((item) => ({ ...item }));
    let rowEvents = new AbortController();
    events.signal.addEventListener('abort', () => rowEvents.abort(), { once: true });

    const button = (label: string, action: () => void, disabled = false) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = label;
      element.disabled = disabled;
      element.addEventListener('click', action, { signal: rowEvents.signal });
      return element;
    };
    const render = (focusIndex?: number, focusDirection?: 'earlier' | 'later') => {
      rowEvents.abort();
      rowEvents = new AbortController();
      list.replaceChildren();
      checkpoints.forEach((checkpoint, index) => {
        const row = document.createElement('li');
        const label = document.createElement('strong');
        label.textContent = `Checkpoint ${index + 1} · ${checkpoint.location}`;
        const destination = document.createElement('select');
        destination.setAttribute('aria-label', `New location for checkpoint ${index + 1}`);
        for (const location of locations) {
          const option = document.createElement('option');
          option.value = location;
          option.textContent = location;
          option.selected = location === checkpoint.location;
          destination.append(option);
        }
        const move = button(`Move checkpoint ${index + 1}`, () => {
          if (destination.value === checkpoint.location) {
            status.textContent = `Checkpoint ${index + 1} is already at ${checkpoint.location}; its location is unchanged.`;
            return;
          }
          const occupied = checkpoints.some((other) => other.id !== checkpoint.id && other.location === destination.value);
          if (occupied) {
            status.textContent = 'That sample location is already occupied. Choose another location.';
            return;
          }
          checkpoints = checkpoints.map((item) => item.id === checkpoint.id ? { ...item, location: destination.value } : item);
          status.textContent = `Checkpoint ${index + 1} moved to ${destination.value}; its order stays the same.`;
          render(index);
        });
        const remove = button(`Delete checkpoint ${index + 1}`, () => {
          checkpoints = checkpoints.filter((item) => item.id !== checkpoint.id);
          status.textContent = checkpoints.length
            ? `Checkpoint ${index + 1} deleted. Later checkpoints have been renumbered.`
            : 'No checkpoints remain. A production course requires at least one.';
          render(Math.min(index, checkpoints.length - 1));
        });
        const reorder = (offset: number) => {
          const next = index + offset;
          [checkpoints[index], checkpoints[next]] = [checkpoints[next]!, checkpoints[index]!];
          const direction = offset < 0 ? 'earlier' : 'later';
          status.textContent = `Checkpoint ${index + 1} moved ${direction}; it is now checkpoint ${next + 1}.`;
          render(next, direction);
        };
        const earlier = button(`Move checkpoint ${index + 1} earlier`, () => reorder(-1), index === 0);
        earlier.dataset.reorder = 'earlier';
        const later = button(`Move checkpoint ${index + 1} later`, () => reorder(1), index === checkpoints.length - 1);
        later.dataset.reorder = 'later';
        row.append(label, destination, move, remove, earlier, later);
        list.append(row);
      });
      if (focusIndex !== undefined) {
        const row = list.children.item(focusIndex);
        const equivalent = focusDirection && row?.querySelector<HTMLButtonElement>(`button[data-reorder="${focusDirection}"]:not(:disabled)`);
        const otherReorder = focusDirection && row?.querySelector<HTMLButtonElement>('button[data-reorder]:not(:disabled)');
        (equivalent || otherReorder || row?.querySelector<HTMLButtonElement>('button') || reset).focus();
      }
    };
    reset.addEventListener('click', () => {
      checkpoints = initial.map((item) => ({ ...item }));
      status.textContent = 'Sample sequence restored.';
      render();
    }, { signal: events.signal });
    render();
  }

  disconnectedCallback(): void {
    this.#events?.abort();
    this.#events = undefined;
  }
}
