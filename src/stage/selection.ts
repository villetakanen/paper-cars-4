import type { BlockRotation } from '../city/catalog.js';
import type { GridCoord } from '../city/grid.js';
import type { PlacedRaceMarker, RaceMarkerEditPlan, RaceMarkerEditProposal } from '../city/markers.js';

export type SelectionState = 'ready' | 'blocked' | 'incomplete' | 'unchanged';
export type SelectionModel = 'single-cell' | '2×2';

export interface Selection {
  readonly anchor: GridCoord;
  readonly cells: readonly GridCoord[];
}

export interface MarkerSelectionAssessment {
  readonly state: SelectionState;
  readonly feedback: string;
  readonly plan?: RaceMarkerEditPlan;
  readonly toolMark: 'plus' | 'x';
}

export function selectCells(model: SelectionModel, { x, z }: GridCoord, rotation: BlockRotation): Selection {
  const anchor = { x, z };
  if (model === 'single-cell') return { anchor, cells: [anchor] };

  const west = rotation === 90 || rotation === 180 ? x - 1 : x;
  const north = rotation === 180 || rotation === 270 ? z - 1 : z;
  return {
    anchor,
    cells: [
      { x: west, z: north }, { x: west + 1, z: north },
      { x: west, z: north + 1 }, { x: west + 1, z: north + 1 },
    ],
  };
}

export function describeRaceMarker(marker: PlacedRaceMarker): string {
  switch (marker.type) {
    case 'start-finish': return 'Start / Finish';
    case 'route-checkpoint': return `Route checkpoint ${marker.order}`;
    case 'repair-slot': return 'Repair slot';
  }
}

export function assessMarkerSelection(
  proposal: RaceMarkerEditProposal,
  touchConfirm = false,
): MarkerSelectionAssessment {
  if (proposal.state !== 'ready') {
    return {
      state: proposal.state,
      feedback: proposal.reason,
      toolMark: 'plus',
    };
  }

  if (proposal.operation === 'remove') {
    const removed = proposal.removed[0] ? describeRaceMarker(proposal.removed[0]) : 'marker';
    return {
      state: 'ready',
      feedback: touchConfirm ? `Tap again to remove ${removed}` : `Removes ${removed}`,
      plan: proposal,
      toolMark: 'x',
    };
  }

  const added = proposal.added ? describeRaceMarker(proposal.added) : 'marker';
  const relocatedFrom = proposal.type === 'start-finish'
    ? proposal.removed.find((marker) => marker.type === 'start-finish')
    : undefined;
  const moveSuffix = relocatedFrom
    ? ` · Removes Start / Finish at (${relocatedFrom.x}, ${relocatedFrom.z})`
    : '';

  if (proposal.operation === 'replace') {
    const replaced = proposal.removed.find((marker) => marker !== relocatedFrom);
    const replacedLabel = replaced ? describeRaceMarker(replaced) : 'marker';
    return {
      state: 'ready',
      feedback: (touchConfirm
        ? `Tap again to replace ${replacedLabel} with ${added}`
        : `Click to replace ${replacedLabel} with ${added}`) + moveSuffix,
      plan: proposal,
      toolMark: 'plus',
    };
  }

  return {
    state: 'ready',
    feedback: (touchConfirm ? `Tap again to place ${added}` : `Click to place ${added}`) + moveSuffix,
    plan: proposal,
    toolMark: 'plus',
  };
}
