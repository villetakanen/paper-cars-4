export type MarkerKind = 'start-finish' | 'checkpoint';
export type LightingId = 'refined' | 'baseline';
export type StudyView = 'builder' | 'chase';
export type CheckpointActivation = 'active' | 'inactive';
export type ApproachDistance = 'long' | 'far' | 'approach' | 'close';
export type CheckpointBlendMode = 'normal' | 'hard-light' | 'screen';

export interface StudyOption<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface LightingOption extends StudyOption<LightingId> {
  readonly summary: string;
}

export interface MarkerStudyState {
  readonly marker: MarkerKind;
  readonly lighting: LightingId;
  readonly view: StudyView;
  readonly checkpointActivation: CheckpointActivation;
  readonly approachDistance: ApproachDistance;
  readonly checkpointBlendMode: CheckpointBlendMode;
}

export const defaultState: MarkerStudyState = Object.freeze({
  marker: 'start-finish',
  lighting: 'refined',
  view: 'builder',
  checkpointActivation: 'active',
  approachDistance: 'approach',
  checkpointBlendMode: 'hard-light',
});

export const markerOptions: readonly StudyOption<MarkerKind>[] = Object.freeze([
  Object.freeze({ id: 'start-finish', label: 'Start / Finish' }),
  Object.freeze({ id: 'checkpoint', label: 'Checkpoint' }),
]);

export const lightingOptions: readonly LightingOption[] = Object.freeze([
  Object.freeze({
    id: 'refined',
    label: 'Refined Northern Dusk',
    summary: 'Clean neutral skylight, restrained low rose-gold highlights and detailed dark cobalt-indigo shadows keep Ceramic White neutral and Light Jade green.',
  }),
  Object.freeze({
    id: 'baseline',
    label: 'Production baseline',
    summary: 'Unchanged current Northern Dusk lighting from the game renderer for direct comparison.',
  }),
]);

export const studyViews: readonly StudyOption<StudyView>[] = Object.freeze([
  Object.freeze({ id: 'builder', label: 'Builder' }),
  Object.freeze({ id: 'chase', label: 'Chase' }),
]);

export const checkpointActivationOptions: readonly StudyOption<CheckpointActivation>[] = Object.freeze([
  Object.freeze({ id: 'active', label: 'Active' }),
  Object.freeze({ id: 'inactive', label: 'Inactive' }),
]);

export const approachDistanceOptions: readonly StudyOption<ApproachDistance>[] = Object.freeze([
  Object.freeze({ id: 'long', label: 'Long' }),
  Object.freeze({ id: 'far', label: 'Far' }),
  Object.freeze({ id: 'approach', label: 'Approach' }),
  Object.freeze({ id: 'close', label: 'Close' }),
]);

export const checkpointBlendModeOptions: readonly StudyOption<CheckpointBlendMode>[] = Object.freeze([
  Object.freeze({ id: 'normal', label: 'Normal' }),
  Object.freeze({ id: 'hard-light', label: 'Hard Light' }),
  Object.freeze({ id: 'screen', label: 'Screen' }),
]);

export const lightingById: Readonly<Record<LightingId, LightingOption>> = Object.freeze({
  refined: lightingOptions[0]!,
  baseline: lightingOptions[1]!,
});

export function isMarkerKind(value: string | undefined): value is MarkerKind {
  return value === 'start-finish' || value === 'checkpoint';
}

export function isLightingId(value: string | undefined): value is LightingId {
  return value === 'refined' || value === 'baseline';
}

export function isStudyView(value: string | undefined): value is StudyView {
  return value === 'builder' || value === 'chase';
}

export function isCheckpointActivation(value: string | undefined): value is CheckpointActivation {
  return value === 'active' || value === 'inactive';
}

export function isApproachDistance(value: string | undefined): value is ApproachDistance {
  return value === 'long' || value === 'far' || value === 'approach' || value === 'close';
}

export function isCheckpointBlendMode(value: string | undefined): value is CheckpointBlendMode {
  return value === 'normal' || value === 'hard-light' || value === 'screen';
}
