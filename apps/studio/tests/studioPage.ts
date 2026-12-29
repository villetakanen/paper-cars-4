import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import { inject } from 'vitest';

interface StudioPage {
  page: Page;
  baseURL: string;
  // Open a path and fail unless the server answers with a success status.
  open(path: string): Promise<void>;
}

// Run a check in Chromium against Studio. Page errors and failed same-origin requests fail it.
export async function withStudioPage(
  viewport: { width: number; height: number },
  check: (studio: StudioPage) => Promise<void>,
): Promise<void> {
  const baseURL = inject('studioURL');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL, viewport });
    page.setDefaultTimeout(10_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
      if (new URL(response.url()).origin === baseURL && response.status() >= 400) {
        errors.push(`${response.status()} ${response.url()}`);
      }
    });
    page.on('requestfailed', (request) => {
      if (new URL(request.url()).origin === baseURL) {
        errors.push(`${request.failure()?.errorText} ${request.url()}`);
      }
    });
    const open = async (path: string) => {
      const response = await page.goto(path);
      assert(response?.ok(), `Failed to open ${path} (HTTP ${response?.status()})`);
    };
    await check({ page, baseURL, open });
    assert.deepEqual(errors, [], 'Browser errors or failed requests');
  } finally {
    await browser.close();
  }
}
