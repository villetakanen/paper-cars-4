import { it } from 'vitest';
import { commands } from 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    checkIndustrialStudy(): Promise<void>;
  }
}

it('replays the industrial fixture controls on the Studio article',
  { tags: ['design-industrial'], timeout: 60_000 }, async () => {
    await commands.checkIndustrialStudy();
  });
