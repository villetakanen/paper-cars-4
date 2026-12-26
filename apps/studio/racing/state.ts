export type LightingId = 'refined' | 'baseline';
export type StudyView = 'builder' | 'chase';

export interface LightingOption {
  readonly id: LightingId;
  readonly label: string;
  readonly summary: string;
}

export interface MarkerStudyState {
  readonly lighting: LightingId;
  readonly view: StudyView;
}

export const defaultState: MarkerStudyState = Object.freeze({
  lighting: 'refined',
  view: 'builder',
});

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

export const studyViews: readonly { readonly id: StudyView; readonly label: string }[] = Object.freeze([
  Object.freeze({ id: 'builder', label: 'Builder' }),
  Object.freeze({ id: 'chase', label: 'Chase' }),
]);

export const lightingById: Readonly<Record<LightingId, LightingOption>> = Object.freeze({
  refined: lightingOptions[0]!,
  baseline: lightingOptions[1]!,
});

export function isLightingId(value: string | undefined): value is LightingId {
  return value === 'refined' || value === 'baseline';
}

export function isStudyView(value: string | undefined): value is StudyView {
  return value === 'builder' || value === 'chase';
}
