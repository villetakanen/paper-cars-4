import type { TerrainPaint } from '../city/terrain.js';
import type { ToolbarIconLayer } from './types.js';

function tile(
  top: string, left: string, right: string, ...marks: ToolbarIconLayer[]
): readonly ToolbarIconLayer[] {
  return [
    { path: 'M1 11l11 6v5L1 16Z', fill: left },
    { path: 'M12 17l11-6v5l-11 6Z', fill: right },
    { path: 'M1 11l11-6 11 6-11 6Z', fill: top },
    ...marks,
  ];
}

export const TERRAIN_ICONS = {
  pavement: tile('#e4e6ed', '#a5b0c1', '#6f7b91',
    { path: 'M6.5 8l11 6M6.5 14l11-6', stroke: '#808ba0' }),
  asphalt: tile('#434e65', '#30384e', '#252b41',
    { path: 'M11 8h1m4 2h1m-9 1h1m3 2h1m-3 2h1', stroke: '#9299a9' }),
  rock: tile('#9292aa', '#666d85', '#474c67',
    { path: 'm9 7 3 3-2 2 4 2m-2-4 5-1m-7 3-5-1', stroke: '#3e465f' },
    { path: 'm13 11 3 2 3-2-2-1Z', fill: '#b7b2c3' }),
  dirt: tile('#a8674d', '#754c40', '#573833',
    { path: 'm6 11 3-2m-1 4 5-3m0 4 5-3', stroke: '#663f38' }),
  sand: tile('#e2bd78', '#b49057', '#8e7048',
    { path: 'M6 11q3-3 6-1t6 0m-9 3q2-1 4 0t4 0', stroke: '#9e693c' }),
  grass: tile('#71a477', '#497754', '#355b48',
    { path: 'm7 11 2 1 1-3m2 5 1-2 3-1m-4-3 1 1 2-1', stroke: '#355b48' }),
} as const satisfies Record<TerrainPaint, readonly ToolbarIconLayer[]>;
