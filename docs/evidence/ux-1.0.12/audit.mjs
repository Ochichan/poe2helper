import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const dir = path.resolve(process.argv[2] || 'dist'),
  out = process.argv[3] || 'output/ux-check';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const results = [];
try {
  const pageErrors = [];
  for (const [width, height] of [
    [1440, 900],
    [360, 640],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height },
      hasTouch: width === 360,
      reducedMotion: 'reduce',
    });
    p.setDefaultTimeout(10000);
    await p.route('**/*', (r) => {
      const url = new URL(r.request().url()),
        file = path.join(dir, url.pathname === '/' ? 'index.html' : url.pathname);
      if (url.origin !== 'https://ledger.test' || !file.startsWith(dir + path.sep) || !fs.existsSync(file))
        return r.abort();
      return r.fulfill({ path: file });
    });
    p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.goto('https://ledger.test/');
    await p.locator('.onboarding-modal').waitFor();
    await p.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const sleep = () => p.waitForTimeout(320);
    const inspect = async (name, selector = 'main') => {
      await sleep();
      await p.evaluate(() => document.fonts.ready);
      const data = await p.evaluate(
        async ({ selector, width }) => {
          const root = document.querySelector(selector);
          const visible = (e) => !!e.getClientRects().length;
          const buttons = [...root.querySelectorAll('button,input,textarea,select')].filter(visible);
          const tiny = buttons.filter((b) => b.offsetHeight < 24 || b.offsetWidth < 24);
          const short = (e) => [
            e.tagName,
            e.className?.toString().slice(0, 65),
            e.innerText?.slice(0, 27) || e.placeholder || e.title || e.outerHTML.slice(0, 80),
          ];
          const overflow = [...root.querySelectorAll('*'), root]
            .filter(
              (e) =>
                e.clientWidth > 1 &&
                e.scrollWidth > e.clientWidth + 3 &&
                visible(e) &&
                !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) &&
                !['auto', 'scroll'].includes(getComputedStyle(e).overflowX),
            )
            .map((e) => [...short(e), e.scrollWidth - e.clientWidth]);
          const axe =
            width === 1440
              ? await window.axe.run(selector === 'main' ? 'body' : root, {
                  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
                })
              : { violations: [] };
          return {
            focus: short(document.activeElement),
            buttons: buttons.length,
            tiny: tiny.map(short),
            over: overflow,
            rootWidth: root.scrollWidth - root.clientWidth,
            bodyWidth: document.documentElement.scrollWidth - innerWidth,
            issues: axe.violations.map((v) => [
              v.id,
              v.nodes.map((n) => [n.target, n.html.slice(0, 160), n.failureSummary?.slice(0, 170)]),
            ]),
            intro: root.innerText.slice(0, 300),
          };
        },
        { selector, width },
      );
      results.push({ name, width, ...data });
      fs.writeFileSync(out + '/audit.json', JSON.stringify(results, null, 2));
      console.log(
        width,
        name,
        data.rootWidth,
        data.over.length,
        data.issues.map(([id, n]) => id + '=' + n.length).join(' '),
      );
      await p.screenshot({ path: out + '/' + width + '-' + name + '.png' });
    };
    await inspect('start', '.onboarding-modal');
    await p.keyboard.press('Escape');
    await inspect('home');
    await p.locator('.topbar-import-btn').click();
    await inspect('import', '.modal-card');
    const input = p.locator('.modal-card textarea').first();
    await input.fill('이 빌드 어떻게 써요?');
    await input.press('Control+Enter');
    await inspect('badImport', '.modal-card');
    await p.keyboard.press('Escape');
    await p.keyboard.press('Control+k');
    await inspect('palette', '[role=dialog]');
    await p.keyboard.press('Escape');
    await p.locator('.nav-item').first().click();
    await sleep();
    const more = p.getByRole('button', { name: '상세 탭 +', exact: true });
    if (await more.isVisible()) await more.click();
    const tabs = p.locator('nav[aria-label="빌드 메뉴 탭"] [role="tab"]');
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      if (i === 3) {
        // The starter's alternate damage selection arrives after the calculation engine initializes.
        await p.locator('main select option').filter({ hasText: /Cold-Infused|냉기 주입/i }).first().waitFor({ state: 'attached', timeout: 20000 });
      }
      if (i === 7) {
        await p.locator('details:has(.pobx-config-grid):not([open]) > summary').click();
        await p.locator('.pobx-config-row').first().waitFor({ timeout: 12000 });
      }
      await inspect('tab' + i);
    }
    for (let i = 1; i < 9; i++) {
      await p.locator('.nav-item').nth(i).click();
      await inspect('view' + i);
    }
    await p.close();
  }
  if (pageErrors.length) throw new Error(pageErrors.join('\n'));
  if (results.length !== 48) throw new Error('Expected 24 screens at each width');
  if (process.argv.includes('--check') && results.some(r => r.over.length || r.issues.length || r.tiny.length || r.bodyWidth > 0)) {
    throw new Error('Review the flagged elements in audit.json');
  }
} finally {
  await browser.close();
}
