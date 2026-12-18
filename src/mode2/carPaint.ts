import type { CarId } from './cars.js';

interface CarPaint {
  readonly name: string;
  readonly color: number;
}

// Primary (solo / Player 1) and secondary (Player 2), independent of HUD identity colors.
export const CAR_PAINTS: Readonly<Record<CarId, readonly [CarPaint, CarPaint]>> = {
  sports: [
    { name: 'Porcelain white', color: 0xe8e5dc },
    { name: 'Graphite black', color: 0x292b30 },
  ],
  family: [
    { name: 'Silver metallic', color: 0xa6a9a7 },
    { name: 'Deep navy', color: 0x293746 },
  ],
  jeep: [
    { name: 'Ochre yellow', color: 0xc39742 },
    { name: 'Petrol blue', color: 0x365b63 },
  ],
};
