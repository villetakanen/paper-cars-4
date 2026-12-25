import type { CollectionEntry } from 'astro:content';

type StudioEntry = CollectionEntry<'studio'>;

export interface TopicGroup {
  title: string;
  groups: TopicGroup[];
  entries: StudioEntry[];
}

export function studioEntryPath(entry: StudioEntry): string {
  return `/studio/${entry.id}/`;
}

export function buildTopicTree(entries: readonly StudioEntry[]): TopicGroup {
  const root: TopicGroup = { title: '', groups: [], entries: [] };
  const ordered = [...entries].sort((a, b) =>
    a.data.order - b.data.order || a.data.title.localeCompare(b.data.title, 'en') || a.id.localeCompare(b.id, 'en'),
  );

  for (const entry of ordered) {
    let group = root;
    for (const title of entry.data.chapter) {
      let child = group.groups.find((candidate) => candidate.title === title);
      if (!child) {
        child = { title, groups: [], entries: [] };
        group.groups.push(child);
      }
      group = child;
    }
    group.entries.push(entry);
  }

  return root;
}
