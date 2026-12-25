import type { Page } from 'playwright';

export function checkIndustrial(openPage: () => Promise<Page>, serverURL?: string): Promise<void>;
