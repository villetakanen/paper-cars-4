import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [server, mode, ...extra] = process.argv.slice(2);
assert(server && (!mode || mode === '--public') && !extra.length,
  'Usage: node scripts/check-studio.mjs <server-url> [--public]');
const baseURL = new URL(server).origin;
const landing = '/studio/';
const colours = '/studio/art-direction/colours/';
const reference = '/studio/_assets/apps/studio/content/art-direction/references/shirow-ghibli-street.jpg';
const content = new URL('../apps/studio/content/', import.meta.url);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (new URL(response.url()).origin === baseURL && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).origin === baseURL) {
      errors.push(`${request.failure().errorText} ${request.url()}`);
    }
  });
  const open = async (path) => {
    const response = await page.goto(path);
    assert(response?.ok(), `Failed to open ${path} (HTTP ${response?.status()})`);
  };

  const gameRequests = [];
  const recordRequest = (request) => gameRequests.push(new URL(request.url()).pathname);
  page.on('request', recordRequest);
  await open('/');
  await page.getByRole('heading', { level: 1, name: 'Paper Cars', exact: true }).waitFor();
  // Some game assets load after the heading appears. Keep the audit active until
  // those requests finish so navigation does not cancel them on a hosted preview.
  await page.waitForLoadState('networkidle');
  page.off('request', recordRequest);
  assert.deepEqual(gameRequests.filter((path) =>
    /\/studio(?:\/|\.|$)|\/(?:colours|DistrictStudy|IndustrialStudy|BuilderColourControls)[._]/i.test(path)), [],
  'The game requested Studio resources');

  const chapters = (await readdir(content, { recursive: true }))
    .filter((file) => file.endsWith('.mdx'))
    .map((file) => `/studio/${file.slice(0, -4)}/`);
  if (mode === '--public') {
    for (const path of [landing, ...chapters, reference]) {
      const response = await page.request.get(path);
      assert.equal(response.status(), 404, `Public build exposes ${path}`);
    }
  } else {
    const image = await page.request.get(reference);
    assert(image.ok(), `Failed to load ${reference} (HTTP ${image.status()})`);
    await open(landing);
    const design = await readFile(new URL('../DESIGN.md', import.meta.url), 'utf8');
    const heading = design.match(/^# (.+)$/m)?.[1];
    assert(heading, 'DESIGN.md has no level-one heading');
    const main = page.getByRole('main');
    await main.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor();

    const sidebar = page.getByRole('navigation', { name: 'Studio topics' });
    const openTopics = async () => {
      if (!(await sidebar.isVisible())) {
        await page.locator('summary').filter({ hasText: /^(Studio )?Contents$/i }).click();
      }
      await sidebar.waitFor();
    };
    await openTopics();
    const topicLinks = () => sidebar.getByRole('link').evaluateAll((links) =>
      links.map((link) => [link.textContent.trim(), link.getAttribute('href')]));
    const topics = await topicLinks();
    assert.deepEqual(topics.map(([, href]) => href).sort(), [landing, ...chapters].sort());
    assert.equal(await sidebar.locator('[aria-current="page"]').getAttribute('href'), landing);

    await sidebar.getByRole('link', { name: 'Colours', exact: true }).click();
    await page.waitForURL(colours);
    const response = await page.reload();
    assert(response?.ok(), `Failed to reload ${colours} (HTTP ${response?.status()})`);
    await main.getByRole('heading', { level: 1, name: 'Colours', exact: true }).waitFor();
    await page.getByRole('group', { name: 'Pale paving' }).getByRole('button', { name: 'Race', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Race activated in the preview.' }).waitFor();

    for (const path of [colours, ...chapters.filter((chapter) => chapter !== colours)]) {
      if (path !== colours) await open(path);
      // The district loads its renderer after the viewport becomes visible.
      if (path === "/studio/world/industrial/") {
        await page.locator("district-study[data-state=ready] canvas").waitFor();
      }
      await openTopics();
      assert.deepEqual(await topicLinks(), topics, `Studio topics differ at ${path}`);
      assert.equal(await sidebar.locator('[aria-current="page"]').getAttribute('href'), path);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await open(landing);
    await openTopics();
    await sidebar.getByRole('link', { name: 'Colours', exact: true }).click();
    await page.waitForURL(colours);
    await openTopics();
    assert.equal(await sidebar.locator('[aria-current="page"]').getAttribute('href'), colours);
  }

  assert.deepEqual(errors, [], 'Browser errors or failed requests');
  console.log(mode === '--public' ? 'Public build isolation passed' : 'Studio integration passed');
} finally {
  await browser.close();
}
