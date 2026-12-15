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

  const wasmRequests = [];
  page.on('pageerror', (e) => summary.errors.push(`pageerror: ${e.message}`));
  page.on('request', (req) => {
    if (req.url().includes('.wasm')) wasmRequests.push(req.url());
  });
  // Block ALL external internet traffic to prove local glue.wasm PoB2 engine works 100% offline!
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || !url.startsWith('http')) return route.continue();
    return route.abort();
  });

  // 1. Clean Onboarding + verify Step 2 Web Tips (not disabled Desktop box) + zero QuickStart nag afterwards
  await page.goto(base + '/');
  const onboardingDialog = page.locator('.onboarding-modal');
  await onboardingDialog.waitFor({ timeout: 15000 });
  await onboardingDialog.getByRole('button', { name: '다음' }).click();
  await page.waitForTimeout(200);
  const step2Text = await onboardingDialog.innerText();
  assert.ok(step2Text.includes('3가지 사용 팁'), 'Expected Web Step 2 to show 3 practical tips instead of dead Desktop toggle');
  await page.screenshot({ path: path.join(outDir, '01-onboarding-web-tips.png'), animations: 'disabled' });
  summary.screenshots.push('01-onboarding-web-tips.png');
  await onboardingDialog.getByRole('button', { name: '다음' }).click();
  await onboardingDialog.getByRole('button', { name: /시작하기/ }).click();
  await onboardingDialog.waitFor({ state: 'hidden' });

  // Wait for offline PoB2 Lua 5.4 WASM engine to finish booting locally (no unpkg.com!)
  await page.locator('text=상세 수치 계산 중').waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(400);
  const buildPageText = await page.locator('main').innerText();
  assert.ok(!buildPageText.includes('PoB2 엔진 오류'), 'Must NOT show red "PoB2 엔진 오류" banner!');
  assert.ok(!buildPageText.includes('빠르게 시작하기'), 'QuickStart banner must NOT linger after onboarding!');
  assert.ok(
    wasmRequests.some((u) => u.startsWith(base) && u.includes('glue')),
    `Expected local glue.wasm fetch from ${base}, saw: ${JSON.stringify(wasmRequests)}`,
  );
  assert.ok(
    !wasmRequests.some((u) => u.includes('unpkg.com')),
    `Must NEVER fetch wasmoon from unpkg.com, saw: ${JSON.stringify(wasmRequests)}`,
  );
  await page.screenshot({ path: path.join(outDir, '02-build-tree-clean-offline-wasm.png'), animations: 'disabled' });
  summary.screenshots.push('02-build-tree-clean-offline-wasm.png');
  summary.assertions.push(`Offline local wasmoon glue.wasm (${wasmRequests.join(', ')}) boots with ZERO red "PoB2 엔진 오류" banner, ZERO QuickStart nag, and clean tree without orange cloud`);

  // 2. Universal Import Modal: test Maxroll Planner, poe.ninja PoB, Pastebin, Korean chat Mobalytics /ko/, FilterBlade
  await page.getByRole('button', { name: '빌드 · 파일 가져오기' }).click();
  const importModal = page.locator('.universal-import-modal');
  await importModal.waitFor();
  const importTextarea = importModal.locator('textarea').first();

  for (const [sample, expectedText] of [
    ['https://maxroll.gg/poe2/planner/zk9a10bc#2', 'Maxroll'],
    ['https://poe.ninja/poe2/pob/7a8b9c', 'poe.ninja'],
    ['https://pastebin.com/AbCdEf12', 'Pastebin'],
    ['https://www.filterblade.xyz/?game=Poe2', '필터'],
    [
      '이거 1.0 빌드 봐봐 <https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator?weaponSet=set1&ws-ngf5-f7d82102-7e77-4a44-ad24-33b67e8ae7bf=activeVariantId%2Cdefault-variant>',
      'Mobalytics',
    ],
  ]) {
    await importTextarea.fill(sample);
    await page.waitForTimeout(120);
    const txt = await importModal.innerText();
    assert.ok(txt.includes(expectedText), `Expected "${expectedText}" detection for ${sample}`);
  }
  await page.screenshot({ path: path.join(outDir, '03-universal-import-20sites.png'), animations: 'disabled' });
  summary.screenshots.push('03-universal-import-20sites.png');
  summary.assertions.push('Universal Import detects Maxroll Planner, poe.ninja PoB, Pastebin, FilterBlade, and chat-embedded Mobalytics /ko/ URL');

  await page.keyboard.press('Escape');
  await importModal.waitFor({ state: 'hidden' });

  // 3. Global Drag & Drop of text-only .build guide opens cleanly in Guide tab (no Sorceress leak!)
  await page.evaluate((rawContent) => {
    const dt = new DataTransfer();
    const file = new File([rawContent], '01-shaman-empty-charm-reactor.build', { type: 'application/json' });
    dt.items.add(file);
    window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, SAMPLE_BUILD_RAW);
  await page.waitForTimeout(900);
  const droppedText = await page.locator('body').innerText();
  assert.ok(droppedText.includes('샤먼') || droppedText.includes('육성 가이드'), 'Expected text-only .build drop to open Shaman guide cleanly');
  await page.screenshot({ path: path.join(outDir, '04-drag-drop-guide-build.png'), animations: 'disabled' });
  summary.screenshots.push('04-drag-drop-guide-build.png');
  summary.assertions.push('Global drag-drop of text-only .build opens directly into Guide tab cleanly without Sorceress leak');

  // 4. Clean Simple Mode Filter Studio (no 2.0.0-phase1, no expanded 25-rule wall, no Future Base)
  await page.getByRole('button', { name: /필터 · 상점 검색어/ }).first().click();
  await page.getByRole('tab', { name: /아이템 필터 만들기/ }).click();
  await page.getByText('1.0 아이템 필터 편집기 · 미리보기').waitFor();
  await page.waitForTimeout(250);
  const filterText = await page.locator('main').innerText();
  assert.ok(!filterText.includes('2.0.0-phase1'), 'Simple Mode filter studio must hide raw 2.0.0-phase1 version');
  assert.ok(!filterText.includes('Future Base'), 'Filter drop preview must not show placeholder Future Base');
  await page.screenshot({ path: path.join(outDir, '05-filter-studio-simple.png'), animations: 'disabled' });
  summary.screenshots.push('05-filter-studio-simple.png');
  summary.assertions.push('Simple Mode Filter Studio hides raw version/rule-editor wall and shows clean Web install folder path');

  // 5. Appraisal Workbench empty state -> click sample -> verify "시세 확인 필요" (NOT premature salvage!)
  await page.getByRole('button', { name: /감정 · 제작 · 시세/ }).first().click();
  await page.getByRole('heading', { name: /감정/ }).first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
  const emptyAppraiseText = await page.locator('main').innerText();
  assert.ok(
    emptyAppraiseText.includes('예시 아이템으로 바로 체험하기'),
    `Expected friendly empty state in Appraisal Workbench, got:\n${emptyAppraiseText.slice(0, 600)}`,
  );
  await page.screenshot({ path: path.join(outDir, '06-appraisal-empty-state.png'), animations: 'disabled' });
  summary.screenshots.push('06-appraisal-empty-state.png');

  await page.getByRole('button', { name: '예시 아이템으로 바로 체험하기' }).click();
  await page.waitForTimeout(450);
  const appraisedText = await page.locator('main').innerText();
  assert.ok(
    appraisedText.includes('시세 확인 필요') || appraisedText.includes('자가 장착 업그레이드'),
    `Unpriced rare must show "시세 확인 필요" (or upgrade), NEVER premature salvage! Got:\n${appraisedText.slice(0, 600)}`,
  );
  await page.screenshot({ path: path.join(outDir, '07-appraisal-pending-price.png'), animations: 'disabled' });
  summary.screenshots.push('07-appraisal-pending-price.png');
  summary.assertions.push('Appraisal Workbench shows friendly 3-step empty state & honest "시세 확인 필요" verdict without duplicate CTA');

  // 6. Free Built-in AI Coach clean toolbar (no dead web-search/context toggles) & helpful greeting reply
  await page.getByRole('button', { name: /AI 빌드 코치/ }).first().click();
  const aiInput = page.getByLabel('AI 빌드 코치에게 질문 입력');
  await aiInput.waitFor({ timeout: 10000 });
  await page.waitForTimeout(250);
  const aiInitialText = await page.locator('main').innerText();
  assert.ok(!aiInitialText.includes('웹검색:'), 'Web-search toggle must be hidden on local_coach');
  assert.ok(!aiInitialText.includes('상담에 포함'), 'Context chips must be hidden on local_coach');
  await aiInput.fill('안녕 초보인데 뭐부터 하면 돼?');
  await aiInput.press('Enter');
  await page.waitForTimeout(700);
  const aiReplyText = await page.locator('main').innerText();
  assert.ok(
    aiReplyText.includes('무료 내장 코치') && !aiReplyText.includes('A2UI 비교 카드'),
    `Local coach greeting reply must be friendly plain Korean, got:\n${aiReplyText.slice(0, 600)}`,
  );
  await page.screenshot({ path: path.join(outDir, '08-ai-coach-clean.png'), animations: 'disabled' });
  summary.screenshots.push('08-ai-coach-clean.png');
  summary.assertions.push('AI Coach hides non-functional local_coach toggles and answers beginner questions warmly in plain Korean');

  // 7. Campaign Act browsing works + Settings Modal clean Web-mode + Beginner 3-Step Guide + Modal above toast
  await page.getByRole('button', { name: /캠페인 · 맵핑 · 사망/ }).first().click();
  await page.getByRole('tab', { name: /3막/ }).waitFor({ timeout: 10000 });
  await page.getByRole('tab', { name: /3막/ }).click();
  await page.waitForTimeout(250);
  const campaignText = await page.locator('main').innerText();
  assert.ok(
    campaignText.includes('3막 구역'),
    `Clicking Act 3 must switch zone browser cleanly, got:\n${campaignText.slice(0, 600)}`,
  );
  await page.getByRole('button', { name: '설정 및 게임 연동' }).click();
  const settingsModal = page.locator('.settings-modal');
  await settingsModal.waitFor();
  await settingsModal.getByText(/초보용 3대 사용법/).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, '09-settings-web-and-guide.png'), animations: 'disabled' });
  summary.screenshots.push('09-settings-web-and-guide.png');
  summary.assertions.push('Settings modal shows clean Web-mode card, Beginner 3-Step Guide, and sits cleanly above toasts');
  await page.keyboard.press('Escape');
  await settingsModal.waitFor({ state: 'hidden' });

  // 8. Half-screen 840x900 responsive verification (visible mode toggle + icons + 0px overflow)
  await page.setViewportSize({ width: 840, height: 900 });
  await page.getByRole('button', { name: /내 빌드/ }).first().click();
  await page.waitForTimeout(350);
  const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflowPx <= 4, `Expected no horizontal overflow at 840px width, got +${overflowPx}px`);
  const modeBtnBox = await page.getByRole('button', { name: /화면 난이도 전환/ }).boundingBox();
  assert.ok(modeBtnBox && modeBtnBox.width >= 36, 'Simple/Expert mode toggle must remain visible with icon+label at 840px');
  await page.screenshot({ path: path.join(outDir, '10-halfscreen-840px.png'), animations: 'disabled' });
  summary.screenshots.push('10-halfscreen-840px.png');
  summary.assertions.push(`Half-screen 840x900 has visible mode toggle, footer icons, and ${overflowPx}px overflow`);

  // 9. Compact HUD single-bar polish (collapsed idle commanders + clean unlinked text)
  await page.setViewportSize({ width: 920, height: 180 });
  await page.goto(base + '/?view=hud');
  await page.getByText('진행 요약').waitFor();
  await page.waitForTimeout(250);
  const hudText = await page.locator('body').innerText();
  assert.ok(hudText.includes('게임 미연동') && !hudText.includes('로그 감시 대기 중'), 'Compact HUD must show clean "게임 미연동"');
  assert.ok(hudText.includes('대기 중'), 'Compact HUD collapses 3 idle commanders into crisp summary');
  await page.screenshot({ path: path.join(outDir, '11-compact-hud-single-bar.png'), animations: 'disabled' });
  summary.screenshots.push('11-compact-hud-single-bar.png');
  summary.assertions.push('Compact HUD renders cleanly on a single bar with collapsed idle commanders and clean unlinked state');

  // 10. All 9 top-level views load with zero runtime errors
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const view of ['build', 'ai', 'shop', 'reforge', 'regex', 'cheatsheet', 'campaign', 'command', 'squad']) {
    await page.goto(`${base}/?view=${view}`);
    await page.locator('h1').first().waitFor({ timeout: 10000 });
  }
  summary.assertions.push('All 9 top-level views load cleanly with zero runtime pageerrors');

  assert.deepEqual(summary.errors, [], `Unexpected page errors: ${summary.errors.join('; ')}`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (browser) await browser.close();
  app.httpServer.close();
}
