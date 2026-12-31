import type { TerrainPaint } from '../city/terrain.js';
import type { SceneryTool } from '../city/scenery.js';
import type { RaceMarkerType } from '../city/markers.js';
import { TERRAIN_ICONS } from './terrainIcons.js';
import type { ToolbarCategory, ToolbarIconLayer } from './types.js';

export const PAINT_TOOL_LABELS = {
  pavement: 'Pavement',
  asphalt: 'Asphalt',
  rock: 'Rock',
  dirt: 'Dirt',
  sand: 'Sand',
  grass: 'Grass',
} as const satisfies Record<TerrainPaint, string>;

export const SCENERY_TOOL_LABELS = {
  woodland: 'Woodland',
  industrial: 'Industrial',
  'clear-scenery': 'Clear scenery',
} as const satisfies Record<SceneryTool, string>;

export const MARKER_TOOL_LABELS = {
  'start-finish': 'Start / Finish',
  'route-checkpoint': 'Route checkpoint',
  'repair-slot': 'Repair slot',
} as const satisfies Record<RaceMarkerType, string>;

const ARCH_INK = '#242631';
const ARCH_WHITE = '#eff2f1';
const ARCH_JADE = '#00d69b';
const PIT_PETROL = '#21615b';
const PIT_IVORY = '#fff0cc';
const PIT_AMBER = '#e4a03e';

const MARKER_ICONS = {
  'start-finish': [
    { path: 'M2.5 15.5A9.5 9.5 0 0 1 21.5 15.5L17.2 15.5A5.2 5.2 0 0 0 6.8 15.5Z', fill: ARCH_INK, stroke: ARCH_INK },
    { path: 'M2.5 15.5A9.5 9.5 0 0 1 3.44 11.38L7.31 13.24A5.2 5.2 0 0 0 6.8 15.5Z', fill: ARCH_WHITE },
    { path: 'M3.44 11.38A9.5 9.5 0 0 1 6.08 8.07L8.76 11.43A5.2 5.2 0 0 0 7.31 13.24Z', fill: ARCH_JADE },
    { path: 'M6.08 8.07A9.5 9.5 0 0 1 9.89 6.24L10.84 10.43A5.2 5.2 0 0 0 8.76 11.43Z', fill: ARCH_WHITE },
    { path: 'M9.89 6.24A9.5 9.5 0 0 1 14.11 6.24L13.16 10.43A5.2 5.2 0 0 0 10.84 10.43Z', fill: ARCH_JADE },
    { path: 'M14.11 6.24A9.5 9.5 0 0 1 17.92 8.07L15.24 11.43A5.2 5.2 0 0 0 13.16 10.43Z', fill: ARCH_WHITE },
    { path: 'M17.92 8.07A9.5 9.5 0 0 1 20.56 11.38L16.69 13.24A5.2 5.2 0 0 0 15.24 11.43Z', fill: ARCH_JADE },
    { path: 'M20.56 11.38A9.5 9.5 0 0 1 21.5 15.5L17.2 15.5A5.2 5.2 0 0 0 16.69 13.24Z', fill: ARCH_WHITE },
    { path: 'M1.8 15.5h5.6v2.2H1.8ZM16.6 15.5h5.6v2.2h-5.6Z', fill: ARCH_INK, stroke: '#94a3b8' },
    { path: 'M6 18.2h12v3H6Z', fill: ARCH_WHITE },
    { path: 'M6 18.2h2v1.5H6ZM10 18.2h2v1.5h-2ZM14 18.2h2v1.5h-2ZM8 19.7h2v1.5H8ZM12 19.7h2v1.5h-2ZM16 19.7h2v1.5h-2Z', fill: ARCH_INK },
  ],
  'route-checkpoint': [
    { path: 'M12 4.5 22 12 12 19.5 2 12Z', fill: ARCH_INK, stroke: '#94a3b8' },
    { path: 'M12 6 20.25 12 12 18 3.75 12Z', fill: ARCH_JADE },
    { path: 'M12 7.9 17.75 12 12 16.1 6.25 12Z', fill: ARCH_INK },
    { path: 'M11.2 10.8 12.6 9.9h1L12.6 14.2M10.9 14.2h3.1', stroke: ARCH_WHITE },
  ],
  'repair-slot': [
    { path: 'M9.5 3h11v18h-11Z', fill: PIT_PETROL, stroke: ARCH_INK },
    { path: 'M11 4.5h8v15h-8Z', stroke: PIT_IVORY },
    { path: 'M12.6 11h4.8v2h-4.8ZM14 9.6h2v4.8h-2Z', fill: PIT_IVORY },
    { path: 'M3.4 9.5h3.6v7.5H3.4Z', fill: PIT_PETROL, stroke: ARCH_INK },
    { path: 'M3 7h4.4v2.6H3Z', fill: PIT_AMBER, stroke: ARCH_INK },
    { path: 'M4 7.8h2.4v.9H4Z', fill: PIT_IVORY },
  ],
} as const satisfies Record<RaceMarkerType, readonly ToolbarIconLayer[]>;

function markerTool<T extends RaceMarkerType>(id: T) {
  return { id, label: MARKER_TOOL_LABELS[id], icon: MARKER_ICONS[id] };
}

export function isSceneryTool(tool: string): tool is SceneryTool {
  return Object.hasOwn(SCENERY_TOOL_LABELS, tool);
}

function paintTool<T extends TerrainPaint>(id: T) {
  return { id, label: PAINT_TOOL_LABELS[id], icon: TERRAIN_ICONS[id] };
}

const ROAD_TOOLS = [
  {
    id: 'road-straight',
    label: 'Straight',
    icon: 'M2 7h20M2 17h20M3 12h3m4.5 0h3m4.5 0h3',
  },
  {
    id: 'road-bend',
    label: 'Corner',
    icon: 'M2 5h8a9 9 0 0 1 9 9v8M2 13h8a1 1 0 0 1 1 1v8M3 9h3m4 .1 2.5.8m2.4 2.7.1 2.6m0 4.1v1.7',
  },
  {
    id: 'road-curve',
    label: 'Large Sweeping Corner',
    icon: 'M2 3a19 19 0 0 1 19 19M2 9a13 13 0 0 1 13 13M3 6l2.5.35m4 1.5 2.15 1.5m3 3.2 1.45 2.3m1.45 4.1.35 2.6',
  },
  {
    id: 'road-launch-ramp',
    label: 'Launch Ramp',
    icon: 'M2 18h16V7c-3 7.5-9 11-16 11M20 5.5l2-1.5m-1.5 5 1.8-.4',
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
      {
        id: 'smooth',
        label: 'Smooth',
        icon: 'M3 16h3c4.5 0 7.5-8 12-8h3M3 20h18',
      },
      {
        id: 'flatten',
        label: 'Flatten',
        icon: 'M3 11h18M3 15h18M12 3v5m-3-3 3 3 3-3',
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
  {
    id: 'scenery',
    label: 'Scenery',
    tools: [
      { id: 'woodland', label: SCENERY_TOOL_LABELS.woodland, icon: 'M8 3l-5 7h3l-4 6h12l-4-6h3L8 3Zm0 13v5m7-16 5 7h-3l4 5h-5m1 0v4' },
      { id: 'industrial', label: SCENERY_TOOL_LABELS.industrial, icon: 'M3 20V12l6-4v4l6-4v4h6v8H3ZM17 12V4h3v8M6 16h2m3 0h2m3 0h2' },
      { id: 'clear-scenery', label: SCENERY_TOOL_LABELS['clear-scenery'], icon: 'm4 14 9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-7 7H8l-4-4a1 1 0 0 1 0-1Zm4-4 8 8m-3 1h8' },
    ],
  },
  {
    id: 'race-markers',
    label: 'Race markers',
    tools: [
      markerTool('start-finish'),
      markerTool('route-checkpoint'),
      markerTool('repair-slot'),
    ],
  },
  {
    id: 'erase',
    label: 'Erase',
    tools: [
      {
        id: 'erase',
        label: 'Erase',
        icon: 'M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14M10 11v5M14 11v5',
      },
    ],
  },
] as const satisfies readonly ToolbarCategory[];

export type ToolId = (typeof TOOLBAR_CATEGORIES)[number]['tools'][number]['id'];
