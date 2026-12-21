import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = path.resolve(process.argv[2] || 'dist');
const browser = await chromium.launch();
try {
  const p = await browser.newPage({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  const errors = [];
  p.on('pageerror', (error) => errors.push(error.message));
  p.setDefaultTimeout(8000);
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = path.join(dir, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.origin !== 'https://ledger.test' || !file.startsWith(dir + path.sep) || !fs.existsSync(file))
      return route.abort();
    return route.fulfill({ path: file });
  });
  await p.goto('https://ledger.test');
  const press = (key) => p.keyboard.press(key);
  const visible = (selector) => p.locator(selector).first().waitFor({ state: 'visible' });
  await p.locator('.onboarding-purpose').last().tap();
  await visible('.onboarding-guide h3:focus');
  assert.equal(await p.locator('.onboarding-body').evaluate((e) => e.scrollTop), 0);
  await p.locator('.onboarding-checklist button').first().tap();
  await visible('.onboarding-guide [role=status]:text("1 / 3")');
  await p.locator('.onboarding-footer-actions .btn-primary').tap();
  await visible('main [aria-selected=true]:text("검색어")');
  console.log('PASS touch onboarding, scroll reset, heading focus, progress, search destination');
  await p.locator('.topbar-import-btn').tap();
  await visible('#universal-import-input:focus');
  const input = p.locator('#universal-import-input');
  await input.fill('이 빌드 어떻게 써요?');
  await press('Control+Enter');
  await visible('#import-feedback');
  assert.equal(await input.inputValue(), '이 빌드 어떻게 써요?');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  await p.locator('#import-feedback button').last().tap();
  await visible('#universal-import-input:focus');
  assert.equal(await input.inputValue(), '');
  await press('Escape');
  await visible('.topbar-import-btn:focus');
  console.log('PASS failed import, draft retention, clear, refocus, Escape');
  const search = async (text) => {
    await press('Control+k');
    await visible('[role=combobox]:focus');
    await p.locator('[role=combobox]:focus').fill(text);
  };
  await search('없는검색어000');
  await visible('.palette-hint:text("검색 결과가 없습니다")');
  await p.getByRole('button', { name: '지우기', exact: true }).tap();
  await visible('[role=combobox]:focus');
  const combo = p.locator('[role=combobox]:focus');
  const old = await combo.getAttribute('aria-activedescendant');
  for (const key of ['ArrowDown', 'Enter', 'Escape']) {
    await combo.dispatchEvent('keydown', { key, isComposing: true, bubbles: true });
    assert.equal(await combo.getAttribute('aria-activedescendant'), old);
  }
  await press('Escape');
  console.log('PASS no results recovery and Korean IME');
  for (const [query, label] of [
    ['사망분석', '사망 분석'],
    ['맵핑 수익', '맵핑 효율'],
    ['캠페인', '캠페인'],
    ['실시간 시세', '시세'],
    ['아이템 감정', '감정'],
    ['아이템필터', '아이템 필터'],
    ['창고 검색', '창고 검색어'],
    ['패시브 시뮬레이터', '시뮬레이터'],
    ['전투설정', '전투 설정'],
  ]) {
    await search(query);
    await press('Enter');
    await visible('main .page-tabbar button[aria-selected=true]:text("' + label + '")');
    console.log('PASS', query, '→', label);
  }
  const config = p.locator('.pobx-config-grid');
  await p.locator('details:has(.pobx-config-grid):not([open]) > summary').tap();
  await visible('.pobx-config-row');
  const widest = await config
    .locator('.pobx-config-row')
    .evaluateAll((rows) => Math.max(...rows.map((e) => e.scrollWidth - e.clientWidth)));
  assert.ok(widest <= 1, 'configuration overflow ' + widest);
  const toggle = config.locator('[role=switch]').first();
  await toggle.tap();
  const value = await toggle.getAttribute('aria-checked');
  await p.getByRole('button', { name: '바꾼 값 모두 되돌리기' }).tap();
  await visible('button:text("초기화 확인")');
  await p.getByRole('button', { name: '취소', exact: true }).first().tap();
  assert.equal(await toggle.getAttribute('aria-checked'), value);
  console.log('PASS config fits, reset needs confirmation and cancel preserves choice');
  const tabs = p.locator('nav[aria-label="빌드 메뉴 탭"]');
  await tabs.getByRole('button', { name: '상세 탭 +' }).click();
  await tabs.locator('[role=tab][aria-selected=true]').focus();
  for (const [key, expected] of [
    ['ArrowRight', '상세 계산'],
    ['Home', '보관함'],
    ['ArrowLeft', '기록'],
    ['ArrowRight', '보관함'],
    ['End', '기록'],
  ]) {
    await press(key);
    await visible('main .page-tabbar button[aria-selected=true]:focus:text("' + expected + '")');
  }
  console.log('PASS arrows, Home, End, wrap, selected tab focus');
  await p.context().clearPermissions();
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
  );
  await search('빌드 공유 코드 복사');
  await press('Enter');
  await visible('dialog[open] textarea[readonly]');
  assert.ok((await p.locator('dialog[open] textarea[readonly]').inputValue()).length > 20);
  await press('Escape');
  console.log('PASS manual copy fallback');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
