import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { ascendancyPreviews } from '../../../src/data/ascendancyPreview.ts';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const app = await preview({ root, preview: { host: '127.0.0.1', port: 0, open: false } });
const base = 'http://127.0.0.1:' + app.httpServer.address().port;
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (r) =>
    r.request().url().startsWith(base) || !r.request().url().startsWith('http') ? r.continue() : r.abort(),
  );
  await page.goto(base + '/?view=build&tab=tree');
  const panel = page.locator('details.patch-preview');
  await panel.waitFor();
  assert.equal(await panel.getAttribute('open'), null);
  const saved = () =>
    page.evaluate(() =>
      JSON.stringify(JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).pob2State),
    );
  const state = await saved();
  assert.ok(state && JSON.parse(state).classId);
  await panel.locator(':scope > summary').click();
  const picker = panel.getByLabel('살펴볼 트리');
  let count = 0;
  for (const c of ascendancyPreviews) {
    await picker.selectOption(c.name);
    for (let i = 0; i < c.treeImages.length; i++) {
      await panel
        .getByRole('group', { name: '도판 선택', exact: true })
        .getByRole('button', { name: '도판 ' + (i + 1), exact: true })
        .click();
      const image = panel.locator('.preview-zoom img');
      assert.equal(await image.getAttribute('src'), c.treeImages[i]);
      assert.deepEqual(
        await image.evaluate(async (img) => {
          await img.decode();
          return [img.naturalWidth, img.naturalHeight];
        }),
        [3840, 2160],
      );
      const nodes = c.nodes.filter((n) => n.sheet === i + 1);
      assert.deepEqual(
        await panel.locator('.preview-node summary span').allTextContents(),
        nodes.map((n) => n.name),
      );
      for (const [index, node] of nodes.entries()) {
        const row = panel.locator('.preview-node').nth(index);
        if ((await row.getAttribute('open')) === null) await row.locator('summary').click();
        assert.equal(await row.locator('p').innerText(), node.effectKo);
      }
      await image.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      const scroll = dialog.locator('.preview-original');
      assert.ok(
        await scroll.evaluate((x) => {
          x.scrollLeft = 400;
          x.scrollTop = 500;
          return x.scrollLeft > 0 && x.scrollTop > 0;
        }),
      );
      const next = (i + 1) % c.treeImages.length;
      await dialog.getByRole('button', { name: '도판 ' + (next + 1), exact: true }).click();
      assert.equal(await dialog.locator('img').getAttribute('src'), c.treeImages[next]);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      count++;
    }
  }
  for (const section of ['passives', 'existing']) {
    await picker.selectOption(section);
    assert.ok((await panel.locator('dt').count()) >= 18);
  }
  assert.equal(await saved(), state);
  await picker.selectOption('Master at Arms');
  await panel.locator(':scope > summary').evaluate((x) => x.scrollIntoView({ block: 'start' }));
  await panel.locator('.preview-zoom img').evaluate((i) => i.decode());
  await page.screenshot({ path: root + '/docs/evidence/1.0-preview/desktop.png', animations: 'disabled' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.screenshot({ path: root + '/docs/evidence/1.0-preview/compact.png', animations: 'disabled' });
  await panel.locator(':scope > summary').click();
  await page.reload();
  await panel.waitFor();
  assert.equal(await panel.getAttribute('open'), null);
  assert.equal(await saved(), state);
  const headings = [];
  for (const tab of [
    'vault',
    'skills',
    'gear',
    'config',
    'calcs',
    'trade',
    'guide',
    'compare',
    'history',
    'tree',
  ]) {
    await page.goto(base + '/?view=build&tab=' + tab);
    const h = page.locator('h1').first();
    await h.waitFor();
    headings.push([tab, await h.innerText()]);
  }
  assert.equal(new Set(headings.map((r) => r[1])).size, headings.length);
  const appRoutes = [];
  for (const view of ['command', 'reforge', 'campaign', 'cheatsheet', 'ai', 'regex', 'squad', 'hud']) {
    await page.goto(base + '/?view=' + view);
    const heading = page.locator(view === 'hud' ? '.hud-label' : 'h1').first();
    await heading.waitFor();
    appRoutes.push([view, await heading.innerText()]);
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      {
        releaseBuild: true,
        viewportSizes: [
          [1440, 900],
          [1024, 768],
        ],
        decodedPlates: count,
        modalPaging: true,
        reloadPreservedBuild: true,
        externalNetwork: 'blocked',
        pageErrors: errors,
        buildRoutes: headings,
        appRoutes,
        displayedRows: ascendancyPreviews.reduce((n, c) => n + c.nodes.length, 0),
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await app.close();
}
