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
  truck: [
    { name: 'Silver white', color: 0xdde2e6 },
    { name: 'Dark clay grey', color: 0x797675 },
  ],
  family: [
    { name: 'Alpina Blue', color: 0x21498b },
    { name: 'Alpina Green', color: 0x14604b },
  ],
  rally: [
    { name: 'Red and white', color: 0xe84535 },
    { name: 'Blue and white', color: 0x3067da },
  ],
  jeep: [
    { name: 'Olive green', color: 0x75804b },
    { name: 'Ochre yellow', color: 0xc39742 },
  ],
};
