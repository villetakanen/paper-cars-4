type CourseFixture = 'open' | 'stacked';

function parseFixture(value: string | null | undefined): CourseFixture {
  return value === 'stacked' ? 'stacked' : 'open';
}

/** Owns the isolated production course document and its disposable in-memory city library. */
export class MarkerCourseElement extends HTMLElement {
  #events?: AbortController;

  connectedCallback(): void {
    this.disconnectedCallback();
    const events = new AbortController();
    this.#events = events;
    const host = this.querySelector<HTMLElement>('[data-course-host]')!;
    const status = this.querySelector<HTMLElement>('[data-course-status]')!;
    const reset = this.querySelector<HTMLButtonElement>('[data-course-reset]')!;
    const fixture = this.querySelector<HTMLSelectElement>('[data-course-fixture]')!;
    let frame: HTMLIFrameElement | undefined;

    const dispose = () => {
      const current = frame;
      frame = undefined;
      if (current) {
        try {
          current.contentWindow?.dispatchEvent(new Event('marker-course-dispose'));
        } finally {
          current.remove();
        }
      }
      host.replaceChildren();
    };
    const syncFixtureUrl = (selected: CourseFixture) => {
      const url = new URL(location.href);
      url.searchParams.set('fixture', selected);
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      if (nextUrl !== `${location.pathname}${location.search}${location.hash}`) {
        history.replaceState(history.state, '', nextUrl);
      }
    };
    const loadFixture = () => {
      dispose();
      if (events.signal.aborted || !this.isConnected) return;
      const selected = parseFixture(fixture.value);
      fixture.value = selected;
      const next = document.createElement('iframe');
      next.title = 'Production course editor';
      next.dataset.courseFrame = '';
      next.src = `${import.meta.env.BASE_URL}studio/_marker-course/?fixture=${selected}`;
      frame = next;
      status.textContent = 'Loading production course editor…';
      host.append(next);
    };

    reset.addEventListener('click', loadFixture, { signal: events.signal });
    fixture.addEventListener('change', () => {
      const selected = parseFixture(fixture.value);
      fixture.value = selected;
      syncFixtureUrl(selected);
      loadFixture();
    }, { signal: events.signal });
    window.addEventListener('message', (event) => {
      const active = frame;
      if (
        events.signal.aborted ||
        !active?.isConnected ||
        event.origin !== location.origin ||
        event.source !== active.contentWindow
      ) return;
      if (event.data?.type === 'marker-course-ready') {
        status.textContent = 'Production Builder ready. Edits stay in memory.';
      } else if (event.data?.type === 'marker-course-error') {
        status.textContent = 'Course editor could not open. Reset to try again.';
      }
    }, { signal: events.signal });
    window.addEventListener('pagehide', () => {
      dispose();
      if (!events.signal.aborted) status.textContent = 'Course editor paused.';
    }, { signal: events.signal });
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted || events.signal.aborted || !this.isConnected || frame?.isConnected) return;
      loadFixture();
    }, { signal: events.signal });
    events.signal.addEventListener('abort', dispose, { once: true });

    fixture.value = parseFixture(new URLSearchParams(location.search).get('fixture'));
    loadFixture();
  }

  disconnectedCallback(): void {
    const events = this.#events;
    this.#events = undefined;
    events?.abort();
  }
}
