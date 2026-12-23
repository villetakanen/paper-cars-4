import type { TerrainPaint } from '../city/terrain.js';
import { TERRAIN_ICONS } from './terrainIcons.js';
import type { ToolbarCategory } from './types.js';

export const PAINT_TOOL_LABELS = {
  pavement: 'Pavement',
  asphalt: 'Asphalt',
  rock: 'Rock',
  dirt: 'Dirt',
  sand: 'Sand',
  grass: 'Grass',
} as const satisfies Record<TerrainPaint, string>;

function paintTool<T extends TerrainPaint>(id: T) {
  return { id, label: PAINT_TOOL_LABELS[id], icon: TERRAIN_ICONS[id] };
}

export const TOOLBAR_CATEGORIES = [
  {
    id: 'elevate-terrain',
    label: 'Elevate terrain',
    tools: [
      {
        id: 'rise',
        label: 'Rise',
        icon: 'M8 6l4-4 4 4m-4-4v9m-4-4l-5 3 9 5 9-5-5-3M3 15l9 5 9-5',
      },
      {
        id: 'lower',
        label: 'Lower',
        icon: 'M8 8l4 4 4-4m-4 4V3m-4 4l-5 3 9 5 9-5-5-3M3 15l9 5 9-5',
      },
    ],
  },
  {
    id: 'paint-terrain',
    label: 'Paint terrain',
    tools: [
      paintTool('pavement'),
      paintTool('asphalt'),
      paintTool('rock'),
      paintTool('dirt'),
      paintTool('sand'),
      paintTool('grass'),
    ],
  },
] as const satisfies readonly ToolbarCategory[];

export type ToolId = (typeof TOOLBAR_CATEGORIES)[number]['tools'][number]['id'];
