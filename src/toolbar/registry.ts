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

const ROAD_TOOLS = [
  {
    id: 'empty-road',
    label: 'Straight',
    icon: 'M2 7h20M2 17h20M3 12h3m4.5 0h3m4.5 0h3',
  },
  {
    id: 'empty-road-corner',
    label: 'Corner',
    icon: 'M2 5h8a9 9 0 0 1 9 9v8M2 13h8a1 1 0 0 1 1 1v8M3 9h3m4 .1 2.5.8m2.4 2.7.1 2.6m0 4.1v1.7',
  },
  {
    id: 'empty-road-corner-large',
    label: 'Large Sweeping Corner',
    icon: 'M2 3a19 19 0 0 1 19 19M2 9a13 13 0 0 1 13 13M3 6l2.5.35m4 1.5 2.15 1.5m3 3.2 1.45 2.3m1.45 4.1.35 2.6',
  },
] as const;

export type RoadTool = (typeof ROAD_TOOLS)[number];

export function getRoadTool(id: ToolId | null): RoadTool | undefined {
  return ROAD_TOOLS.find((tool) => tool.id === id);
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
  {
    id: 'roads',
    label: 'Roads',
    tools: ROAD_TOOLS,
  },
] as const satisfies readonly ToolbarCategory[];

export type ToolId = (typeof TOOLBAR_CATEGORIES)[number]['tools'][number]['id'];
