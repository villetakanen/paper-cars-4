export const METRES_PER_WORLD_UNIT = 16;

export function metres(units: number): number {
  return units * METRES_PER_WORLD_UNIT;
}

export function worldUnits(metres: number): number {
  return metres / METRES_PER_WORLD_UNIT;
}
