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
