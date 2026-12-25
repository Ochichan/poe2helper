/**
 * Real headless Chromium verification for Phase 2 Craft Guide Overlay (`?window=craft-overlay`)
 * and Settings Modal overlay controls against the built production `dist/` bundle.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'docs', 'evidence', 'craft-overlay');
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let filePath = path.join(DIST, decodeURIComponent(reqUrl.pathname));
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  const pwRaw = process.env.PLAYWRIGHT_MODULE || 'playwright';
  const pwTarget =
    pwRaw.startsWith('/') && fs.existsSync(pwRaw) && fs.statSync(pwRaw).isDirectory()
      ? path.join(pwRaw, 'index.js')
      : pwRaw;
  const pwMod = await import(pwTarget.startsWith('/') ? pathToFileURL(pwTarget).href : pwTarget);
  const { chromium } = pwMod.default ?? pwMod;
  const { server, baseUrl } = await startStaticServer();
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({ headless: true, executablePath });

  const consoleErrors = [];
  const pageErrors = [];
  const checks = [];

  try {
    const context = await browser.newContext({ viewport: { width: 480, height: 820 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('wl.onboarded.v1', '1');
      localStorage.setItem('wl.started.v1', '1');
    });
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }
      return route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: '' });
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 1. Open dedicated transparent overlay window (`?window=craft-overlay`) at 480x820
    await page.goto(`${baseUrl}/?window=craft-overlay`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.craft-overlay-shell');
    await page.waitForSelector('.craft-guide-root.is-compact');

    const rootMeta = await page.evaluate(() => ({
      overlayAttr: document.documentElement.dataset.craftOverlay,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    checks.push({
      name: 'overlay_window_boot_480x820',
      pass:
        rootMeta.overlayAttr === 'true' &&
        rootMeta.scrollWidth <= rootMeta.clientWidth &&
        (rootMeta.bodyBg === 'rgba(0, 0, 0, 0)' || rootMeta.bodyBg === 'transparent'),
      ...rootMeta,
    });

    // 2. Load Bow sample inside overlay & verify full Phase 1 craft diagnosis + ceiling
    await page.getByLabel('제작 가이드 체험 샘플').selectOption('sample-bow-ilvl78');
    await page.getByText('분열 고정').first().waitFor();
    const diagText = await page.getByLabel('현재 상태 진단 및 아이템 레벨 커트라인').innerText();
    const ilvl82Btn = page.getByRole('button', { name: /iLv 82로 천장 미리보기/ }).first();
    if (await ilvl82Btn.isVisible().catch(() => false)) {
      await ilvl82Btn.click();
    }
    await page.getByRole('button', { name: /순수 물리 종결/ }).first().click();
    const bowText = await page.locator('.craft-overlay-body').innerText();
    const hasBow = /Dualstring Bow|복합 활|이중시위 활|이중 시위 활/.test(bowText);
    const hasT1Lock = /잠겨 있는 T1 옵션/.test(diagText);
    checks.push({
      name: 'overlay_full_craft_guide_parity',
      pass: hasBow && hasT1Lock && bowText.includes('분열 고정') && bowText.includes('최대 총 DPS'),
      hasBow,
      hasT1Lock,
      hasFractured: bowText.includes('분열 고정'),
      hasMaxDps: bowText.includes('최대 총 DPS'),
    });
    await page.screenshot({ path: path.join(OUT_DIR, '01-overlay-480x820-interactive.png'), animations: 'disabled' });

    // 3. Test opacity slider live update and click-through banner toggle
    await page.getByLabel('오버레이 불투명도').fill('75');
    await page.getByLabel('오버레이 불투명도').dispatchEvent('change');
    const opacityVal = await page.evaluate(() =>
      getComputedStyle(document.querySelector('.craft-overlay-shell')).getPropertyValue('--overlay-alpha').trim(),
    );
    await page.getByRole('button', { name: /클릭 통과 켜기/ }).click();
    await page.waitForSelector('.craft-overlay-clickthrough-banner');
    const clickThroughActive = await page.locator('.craft-overlay-shell.is-click-through').count();
    await page.screenshot({ path: path.join(OUT_DIR, '02-overlay-clickthrough-banner.png') });
    await page.getByRole('button', { name: '미리보기 해제' }).click();
    const bannerAfterUnlock = await page.locator('.craft-overlay-clickthrough-banner').count();
    checks.push({
      name: 'overlay_opacity_and_clickthrough_toggle',
      pass: opacityVal === '0.75' && clickThroughActive === 1 && bannerAfterUnlock === 0,
      opacityVal,
      clickThroughActive,
      bannerAfterUnlock,
    });

    // 4. Shrink to minimum overlay width (380x720) and confirm zero horizontal overflow
    await page.setViewportSize({ width: 380, height: 720 });
    await page.waitForTimeout(150);
    const minWidthCheck = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    checks.push({
      name: 'overlay_min_width_380px_no_overflow',
      pass: minWidthCheck.scrollWidth <= minWidthCheck.clientWidth,
      ...minWidthCheck,
    });

    // 5. Verify main window Settings modal shows the new Craft Overlay section cleanly
    const mainPage = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    await mainPage.addInitScript(() => {
      localStorage.setItem('wl.onboarded.v1', '1');
      localStorage.setItem('wl.started.v1', '1');
    });
    await mainPage.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }
      return route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: '' });
    });
    mainPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    mainPage.on('pageerror', (err) => pageErrors.push(String(err)));

    await mainPage.goto(`${baseUrl}/?view=reforge&tab=guide`, { waitUntil: 'networkidle' });
    await mainPage.waitForSelector('.craft-guide-root');
    const hasLaunchBtn = (await mainPage.getByRole('button', { name: /오버레이로 띄우기/ }).count()) > 0;
    await mainPage.getByRole('button', { name: '설정 및 게임 연동' }).click();
    await mainPage.waitForSelector('.settings-modal');
    const settingsText = await mainPage.locator('.settings-modal').innerText();
    await mainPage.locator('.settings-modal').scrollIntoViewIfNeeded();
    await mainPage.evaluate(() => {
      const modal = document.querySelector('.settings-modal');
      if (modal) modal.scrollTop = modal.scrollHeight;
    });
    await mainPage.screenshot({ path: path.join(OUT_DIR, '03-settings-overlay-controls.png') });
    checks.push({
      name: 'main_window_launch_and_settings_overlay_section',
      pass: hasLaunchBtn && settingsText.includes('제작 가이드 투명 오버레이 (Windows · macOS)'),
      hasLaunchBtn,
      hasSettingsSection: settingsText.includes('제작 가이드 투명 오버레이 (Windows · macOS)'),
    });

    const summary = {
      checkedAt: new Date().toISOString(),
      checks,
      consoleErrors,
      pageErrors,
      screenshots: [
        'docs/evidence/craft-overlay/01-overlay-480x820-interactive.png',
        'docs/evidence/craft-overlay/02-overlay-clickthrough-banner.png',
        'docs/evidence/craft-overlay/03-settings-overlay-controls.png',
      ],
    };
    fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));

    const allPassed = checks.every((c) => c.pass) && consoleErrors.length === 0 && pageErrors.length === 0;
    if (!allPassed) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
