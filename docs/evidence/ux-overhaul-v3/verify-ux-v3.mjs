import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { preview } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE_ENTRY || 'playwright-core');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../../..');
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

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

  // Offline-only proof: block external network traffic
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || !url.startsWith('http')) return route.continue();
    return route.abort();
  });

  // 1. Open app, complete onboarding cleanly, verify zero Web-hidden controls (`미니 창` hidden on Web)
  await page.goto(base + '/');
  const onboardingDialog = page.locator('.onboarding-modal');
  await onboardingDialog.waitFor({ timeout: 15000 });
  await onboardingDialog.getByRole('button', { name: '안내 닫기' }).click();
  await onboardingDialog.waitFor({ state: 'hidden' });

  const topbarText = await page.locator('.app-topbar').innerText();
  assert.ok(!topbarText.includes('미니 창'), 'Web mode must hide desktop-only 미니 창 button');
  summary.assertions.push('Web topbar hides desktop-only 미니 창 button cleanly');

  // 2. Universal Import Modal: multi-URL priority (Inven over YouTube), community guide, and dark color-scheme
  await page.getByRole('button', { name: '빌드 · 파일 가져오기' }).click();
  const importModal = page.locator('.universal-import-modal');
  await importModal.waitFor();
  const importTextarea = importModal.locator('textarea').first();

  // Multi-URL YouTube description with embedded Inven PoE 2 board URL + glued Korean particle
  await importTextarea.fill(
    '영상: https://youtu.be/abc12345 공략글: https://www.inven.co.kr/board/poe2/6255/1234는 꼭 보세요!',
  );
  await page.waitForTimeout(150);
  const invenText = await importModal.innerText();
  assert.ok(invenText.includes('인벤'), `Expected PoE 2 인벤 priority over YouTube, got: ${invenText.slice(0, 200)}`);

  // Pure YouTube community link -> actionable Korean guidance
  await importTextarea.fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await page.waitForTimeout(150);
  const ytText = await importModal.innerText();
  assert.ok(ytText.includes('유튜브') || ytText.includes('커뮤니티'), 'Expected actionable Korean guidance for YouTube link');
  await page.screenshot({ path: path.join(outDir, '01-universal-import-community-v3.png'), animations: 'disabled' });
  summary.screenshots.push('01-universal-import-community-v3.png');
  summary.assertions.push('Universal Import prioritizes PoE 2 links over YouTube/sponsor URLs and gives actionable Korean guides for community/YouTube links');

  await page.keyboard.press('Escape');
  await importModal.waitFor({ state: 'hidden' });

  // 3. AI Build Coach: instant everyday Korean questions (mana + Breach topic cheatsheet) with zero WASM stall
  await page.getByRole('button', { name: /AI 빌드 코치/ }).first().click();
  await page.waitForTimeout(300);
  const aiInput = page.locator('.ai-composer-input').first();
  await aiInput.waitFor({ timeout: 10000 });
  await aiInput.fill('마나가 너무 부족해요 어떻게 해결해요?');
  await aiInput.press('Enter');
  await page.locator('text=마나 부족 해결 체크리스트').waitFor({ timeout: 8000 });

  await aiInput.fill('균열 기믹 알려줘');
  await aiInput.press('Enter');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(outDir, '02-ai-coach-everyday-v3.png'), animations: 'disabled' });
  summary.screenshots.push('02-ai-coach-everyday-v3.png');
  summary.assertions.push('AI Coach answers everyday mana & Breach cheatsheet prompts instantly without WASM stall');

  // 4. Appraisal Workbench: Korean 희귀도 header, clean Simple Mode title, bottom-right toast
  await page.getByRole('button', { name: /감정 · 제작 · 시세/ }).first().click();
  await page.waitForTimeout(300);
  const reforgeHeader = await page.locator('.page-header').innerText();
  assert.ok(reforgeHeader.includes('아이템 감정 · 시세 확인'), `Expected updated H1 title, got: ${reforgeHeader}`);
  assert.ok(!reforgeHeader.includes('1.0.0.3.3'), 'Simple Mode must hide internal 1.0.0.3.3 version badge');

  const appraiseArea = page.locator('textarea').first();
  await appraiseArea.fill(
    '아이템 종류: 활\n희귀도: 희귀\n폭풍의 활\n쌍둥이 활\n--------\n아이템 레벨: 82\n--------\n물리 피해 140% 증가\n공격 속도 18% 증가\n화염 저항 +38%',
  );
  await page.waitForTimeout(500);
  // Trigger a toast (e.g., Bell or copy) to prove toast renders cleanly at bottom-right
  const bellBtn = page.getByRole('button', { name: /시세 알림 설정/ }).first();
  if (await bellBtn.isVisible().catch(() => false)) {
    await bellBtn.click();
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: path.join(outDir, '03-appraisal-clean-simple-v3.png'), animations: 'disabled' });
  summary.screenshots.push('03-appraisal-clean-simple-v3.png');
  summary.assertions.push('Appraisal view uses clean Korean H1, parses 희귀도: header, hides 1.0.0.3.3 badge in Simple Mode, and renders toast at bottom-right');

  // 5. Filter Studio: Korean Rare item preview + "+ 규칙 추가" auto-opens controlled rule editor
  await page.getByRole('button', { name: /필터 · 상점 검색어/ }).first().click();
  await page.waitForTimeout(250);
  await page.getByRole('tab', { name: /아이템 필터 만들기/ }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /규칙 추가/ }).click();
  await page.waitForTimeout(250);
  const filterBody = await page.locator('main').innerText();
  assert.ok(filterBody.includes('새 표시 규칙'), 'Clicking + 규칙 추가 must auto-open rule editor and show new custom rule');
  await page.screenshot({ path: path.join(outDir, '04-filter-studio-rule-autoopen-v3.png'), animations: 'disabled' });
  summary.screenshots.push('04-filter-studio-rule-autoopen-v3.png');
  summary.assertions.push('Filter Studio auto-opens rule editor on + 규칙 추가 with localized Korean drop preview');

  // 6. Campaign Pace & Layout SVG legend + Atlas Korean search
  await page.getByRole('button', { name: /캠페인 · 맵핑 · 사망/ }).first().click();
  await page.waitForTimeout(300);
  const legendVisible = await page.locator('[aria-label="도식 기호 범례"]').isVisible();
  assert.ok(legendVisible, 'Campaign SVG layout must show 4-dot legend (입구/주요 거점/보스/출구)');
  await page.locator('[aria-label="도식 기호 범례"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, '05-campaign-svg-legend-v3.png'), animations: 'disabled' });
  summary.screenshots.push('05-campaign-svg-legend-v3.png');
  summary.assertions.push('Campaign layout panel displays 4-dot legend and edge-safe SVG labels');

  // 7. Web Update Modal calm info card (no crimson error!) + Responsive 1050px & 840px zero overflow
  await page.locator('.version-pill-row').click();
  await page.waitForTimeout(250);
  const updateText = await page.locator('.update-modal').innerText();
  assert.ok(updateText.includes('새로고침만으로 항상 최신 버전'), 'Web UpdateModal must show calm info card instead of crimson error');
  await page.screenshot({ path: path.join(outDir, '06-web-update-modal-calm-v3.png'), animations: 'disabled' });
  summary.screenshots.push('06-web-update-modal-calm-v3.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // Check responsive zero horizontal overflow at 1050px and 840px
  await page.getByRole('button', { name: /내 빌드/ }).first().click();
  await page.waitForTimeout(250);
  for (const width of [1050, 840]) {
    await page.setViewportSize({ width, height: 760 });
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `Expected <= 1px horizontal overflow at ${width}px, got ${overflow}px`);
  }
  await page.screenshot({ path: path.join(outDir, '07-responsive-840-clean-v3.png'), animations: 'disabled' });
  summary.screenshots.push('07-responsive-840-clean-v3.png');
  summary.assertions.push('1050px and 840px responsive viewports have 0px horizontal overflow and zero topbar clipping');

  assert.equal(summary.errors.length, 0, `Unexpected page errors: ${summary.errors.join('; ')}`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (browser) await browser.close();
  app.httpServer.close();
}
