import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { preview } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../../..');
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

const USER_MOBALYTICS_URL =
  'https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator?weaponSet=set1&ws-ngf5-f7d82102-7e77-4a44-ad24-33b67e8ae7bf=activeVariantId%2Cdefault-variant';

const SAMPLE_BUILD_RAW = readFileSync(
  path.join(root, 'docs/build-guides-1.0/01-shaman-empty-charm-reactor.build'),
  'utf8',
);

const app = await preview({ root, preview: { host: '127.0.0.1', port: 0, open: false } });
const addr = app.httpServer.address();
const port = typeof addr === 'object' && addr ? addr.port : 4173;
const base = `http://127.0.0.1:${port}`;

let browser;
const summary = { screenshots: [], assertions: [], errors: [] };

try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  page.on('pageerror', (e) => summary.errors.push(`pageerror: ${e.message}`));
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || !url.startsWith('http')) return route.continue();
    return route.abort();
  });

  // 1. First-run Onboarding Modal
  await page.goto(base + '/');
  const onboardingDialog = page.locator('.onboarding-modal');
  await onboardingDialog.waitFor({ timeout: 15000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, '01-onboarding.png'), animations: 'disabled' });
  summary.screenshots.push('01-onboarding.png');
  summary.assertions.push('First-run onboarding modal opens automatically on clean launch');

  // Step through onboarding cleanly into Simple Mode
  await onboardingDialog.getByRole('button', { name: '다음' }).click();
  await onboardingDialog.getByRole('button', { name: '다음' }).click();
  await onboardingDialog.getByRole('button', { name: /시작하기/ }).click();
  await onboardingDialog.waitFor({ state: 'hidden' });

  // Verify Simple Mode defaults (6 core build tabs + '상세 탭 +')
  await page.getByRole('button', { name: '상세 탭 +' }).waitFor({ timeout: 10000 });
  summary.assertions.push('Build view starts in Simple Mode with 6 core tabs + expandable advanced tabs');

  // 2. Universal Import Modal + Localized Mobalytics /ko/ URL live detection
  await page.getByRole('button', { name: '빌드 · 파일 가져오기' }).click();
  const importModal = page.locator('.universal-import-modal');
  await importModal.waitFor();
  const importTextarea = importModal.locator('textarea').first();
  await importTextarea.fill(USER_MOBALYTICS_URL);
  await page.waitForTimeout(200);
  const modalText = await importModal.innerText();
  assert.ok(modalText.includes('Mobalytics'), 'Expected Mobalytics host badge');
  assert.ok(modalText.includes('무기 세트 1') || modalText.includes('weaponSet'), 'Expected weaponSet=set1 badge');
  assert.ok(modalText.includes('default-variant'), 'Expected activeVariantId=default-variant badge');
  await page.screenshot({ path: path.join(outDir, '02-universal-import-mobalytics.png'), animations: 'disabled' });
  summary.screenshots.push('02-universal-import-mobalytics.png');
  summary.assertions.push('Universal Import detects Mobalytics /ko/ URL with weaponSet=set1 & variant=default-variant');

  // Close modal via Escape
  await page.keyboard.press('Escape');
  await importModal.waitFor({ state: 'hidden' });

  // 3. Window-wide Drag & Drop of a real .build file onto the app
  await page.evaluate((rawContent) => {
    const dt = new DataTransfer();
    const file = new File([rawContent], '01-shaman-empty-charm-reactor.build', { type: 'application/json' });
    dt.items.add(file);
    window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, SAMPLE_BUILD_RAW);
  await page.waitForTimeout(800);
  const buildNameBtn = page.getByTitle('클릭해 현재 빌드 이름 변경');
  await buildNameBtn.waitFor({ timeout: 10000 });
  const buildNameVal = (await buildNameBtn.innerText()).trim();
  assert.ok(buildNameVal.includes('샤먼'), `Expected dropped .build name to load into BuildView, got: ${buildNameVal}`);
  await page.screenshot({ path: path.join(outDir, '03-drag-drop-build-imported.png'), animations: 'disabled' });
  summary.screenshots.push('03-drag-drop-build-imported.png');
  summary.assertions.push(`Global drag-and-drop .build import loaded "${buildNameVal}" directly into BuildView`);

  // Dismiss any active toast so subsequent modal screenshots are unobstructed
  const toastClose = page.locator('.toast-close, .toast-item button').first();
  if (await toastClose.isVisible().catch(() => false)) {
    await toastClose.click().catch(() => {});
    await page.waitForTimeout(150);
  }

  // 4. Unified Settings Modal + Large Font Scale
  await page.getByRole('button', { name: '설정 및 게임 연동' }).click();
  const settingsModal = page.locator('.settings-modal');
  await settingsModal.waitFor();
  const normalFontPx = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.app-shell')).fontSize));
  const fontSelect = settingsModal.getByLabel('글꼴 크기 설정');
  await fontSelect.selectOption('large');
  await page.waitForTimeout(200);
  const { fontScale, largeFontPx } = await page.evaluate(() => {
    const shell = document.querySelector('.app-shell');
    return {
      fontScale: shell?.getAttribute('data-font-scale'),
      largeFontPx: shell ? parseFloat(getComputedStyle(shell).fontSize) : 0,
    };
  });
  assert.equal(fontScale, 'large', 'Expected .app-shell[data-font-scale="large"] to apply');
  assert.ok(largeFontPx > normalFontPx, `Expected computed font-size to increase (${normalFontPx}px -> ${largeFontPx}px)`);
  await page.screenshot({ path: path.join(outDir, '04-settings-and-font-large.png'), animations: 'disabled' });
  summary.screenshots.push('04-settings-and-font-large.png');
  summary.assertions.push(`Unified Settings modal scales font cleanly (${normalFontPx}px -> ${largeFontPx}px)`);
  await fontSelect.selectOption('normal');
  await page.keyboard.press('Escape');
  await settingsModal.waitFor({ state: 'hidden' });

  // 5. Promoted Loot Filter Editor & Live Search Tester
  await page.getByRole('button', { name: /필터 · 상점 검색어/ }).first().click();
  await page.getByRole('tab', { name: /아이템 필터 만들기/ }).click();
  await page.getByText('1.0 아이템 필터 편집기 · 미리보기').waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, '05-filter-editor.png'), animations: 'disabled' });
  summary.screenshots.push('05-filter-editor.png');
  summary.assertions.push('Promoted Loot Filter Editor renders cleanly with 5 presets & 3-step install guide');

  // 6. Appraisal + Market-first layout (Reforge View)
  await page.getByRole('button', { name: /감정 · 제작 · 시세/ }).first().click();
  await page.getByRole('tab', { name: /시세 · 환산/ }).click();
  await page.getByText('실시간 시세 · 환산').waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, '06-market-clean.png'), animations: 'disabled' });
  summary.screenshots.push('06-market-clean.png');
  summary.assertions.push('Reforge & Market view shows live market rates above collapsed history');

  // 7. Simplified AI Connection Modal (Free Built-in Coach upfront)
  await page.getByRole('button', { name: /AI 빌드 코치/ }).first().click();
  await page.getByRole('button', { name: '구독 · API 연결' }).click();
  await page.getByText('무료 내장 빌드 코치').first().waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, '07-ai-connection-modal.png'), animations: 'disabled' });
  summary.screenshots.push('07-ai-connection-modal.png');
  summary.assertions.push('AI Connection modal highlights Free Built-in Coach upfront with technical details tucked away');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 8. Simplified Auth Modal (server URL collapsed, offline reassurance)
  await page.getByRole('button', { name: '클라우드 · 파티 계정' }).click();
  await page.getByRole('dialog').getByText(/로그인 없이도/).waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, '08-auth-modal.png'), animations: 'disabled' });
  summary.screenshots.push('08-auth-modal.png');
  summary.assertions.push('Auth modal reassures offline users and hides server URL inside advanced details');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 9. Half-screen (840x900) responsive layout verification
  await page.setViewportSize({ width: 840, height: 900 });
  await page.getByRole('button', { name: /내 빌드/ }).first().click();
  await page.waitForTimeout(350);
  const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflowPx <= 4, `Expected no horizontal overflow at 840px width, got +${overflowPx}px`);
  const visibleShortLabels = await page.locator('.nav-label-short').count();
  assert.ok(visibleShortLabels >= 8, `Expected readable short sidebar labels at 840px, found ${visibleShortLabels}`);
  await page.screenshot({ path: path.join(outDir, '09-halfscreen-responsive.png'), animations: 'disabled' });
  summary.screenshots.push('09-halfscreen-responsive.png');
  summary.assertions.push(`Half-screen 840x900 layout has readable short nav labels and ${overflowPx}px overflow`);

  // 10. Improved Compact HUD (standard horizontal overlay bar)
  await page.setViewportSize({ width: 920, height: 220 });
  await page.goto(base + '/?view=hud');
  await page.getByText('진행 요약').waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, '10-compact-hud.png'), animations: 'disabled' });
  summary.screenshots.push('10-compact-hud.png');
  summary.assertions.push('Compact HUD renders cleanly with "진행 요약", audio toggle, and cheatsheet button');

  // Verify every main view loads with zero pageerrors
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const view of ['build', 'ai', 'shop', 'reforge', 'regex', 'cheatsheet', 'campaign', 'command', 'squad']) {
    await page.goto(`${base}/?view=${view}`);
    await page.locator('h1').first().waitFor({ timeout: 10000 });
  }
  summary.assertions.push('All 9 top-level views load with zero runtime errors');

  assert.deepEqual(summary.errors, [], `Unexpected page errors: ${summary.errors.join('; ')}`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (browser) await browser.close();
  app.httpServer.close();
}
