export const SURFACES = ['road', 'grass', 'dirt', 'sand', 'pavement', 'rock'] as const;
export type Surface = typeof SURFACES[number];
export interface GroundSample {
  readonly surface: Surface;
  readonly y: number;
}
export type SampleGround = (x: number, z: number, referenceY?: number) => GroundSample;
export type HeightOffset = (x: number, z: number, referenceY?: number) => number;
