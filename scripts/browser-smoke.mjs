// Build first with npm run build. Then, with Playwright and its Chromium installed:
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright node scripts/browser-smoke.mjs
// Optionally set CHROMIUM_PATH to a system Chrome/Chromium executable.
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  const open = (name) => nav.getByRole('button', { name }).click();
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const checkStep = async () => {
    const check = page.getByRole('button', { name: /완료 토글$/ }).first();
    const wasChecked = await check.locator('svg').count();
    await check.click();
    await check.locator('svg').waitFor({ state: wasChecked ? 'detached' : 'attached' });
  };

  await open(/^빌드/);
  await tab('전체 트리 · 주얼');
  await page.getByLabel('패시브 노드 검색').fill('생명력');
  await page.getByLabel('전체 패시브 스킬 트리 캔버스').locator('canvas').waitFor();
  await tab('.build 가이드');
  await page.getByRole('heading', { name: '공식 .build 한글 가이드 편집기' }).waitFor();
  console.log('PASS build: passive tree loads, node search accepts input, .build editor opens');

  await tab('보관함');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async code => { window.copiedBuildCode = code; } },
    });
  });
  await button('PoB2 / pobb.in 코드 복사').click();
  const copied = await page.waitForFunction(() => window.copiedBuildCode);
  const pob2Code = await copied.jsonValue();
  assert.match(inflateSync(Buffer.from(pob2Code, 'base64url')).toString(), /<PathOfBuilding2>/);
  console.log('PASS vault: PoB2 clipboard export completes and inflates to build XML');

  await page.evaluate(() => {
    window.copiedBuildCode = null;
    navigator.clipboard.writeText = async () => { throw new DOMException('denied', 'NotAllowedError'); };
  });
  await button('WLP2 코드 복사').click();
  await page.getByRole('status').getByText('클립보드 복사 실패', { exact: true }).waitFor();
  assert.match(await page.getByLabel('통합 빌드 코드 입력').inputValue(), /^WLP2:/);

  await page.evaluate(() => {
    navigator.clipboard.writeText = async code => { window.copiedBuildCode = code; };
  });
  await button('WLP2 코드 복사').click();
  await page.getByRole('status').getByText('WLP2 코드 복사 완료', { exact: true }).waitFor();
  const recoveredCopy = await page.waitForFunction(() => window.copiedBuildCode);
  assert.match(await recoveredCopy.jsonValue(), /^WLP2:/);
  console.log('PASS vault clipboard: denial shows manual-copy fallback and the next copy recovers');

  await page.getByLabel('통합 빌드 코드 입력').fill(pob2Code);
  await button('자동 인식 불러오기').click();
  const importedWarning = '이 빌드는 원본 PoB2 데이터를 포함합니다.';
  await page.getByText(importedWarning, { exact: false }).waitFor();
  await page.keyboard.press('Control+K');
  await page.getByLabel('빠른 검색어 입력').fill('현재 빌드 공유 코드');
  await page.getByText('주의: WLP2는 앱 편집 데이터만 포함합니다.', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await tab('전체 트리 · 주얼');
  await button('코드 공유 · PoB2').click();
  await page.getByText(importedWarning, { exact: false }).waitFor();
  console.log('PASS build sharing: imported PoB2 data-loss warning appears in vault, share panel, and command palette');

  await open('AI 빌드 코치');
  await button('인스펙터 숨김').click();
  await button('빌드 인스펙터').click();
  await page.getByLabel('실시간 빌드 및 AI 제안 인스펙터').waitFor();
  console.log('PASS AI coach: offline build inspector toggles');

  await open('정규식 퀵슬롯');
  await button('캠페인 상인 고속 체크').click();
  const output = await page.locator('.regex-output-box').innerText();
  assert.ok(output && output.length <= 250);
  await page.getByLabel('퀵슬롯명').fill('브라우저 검사');
  await button('슬롯 저장').click();
  const saved = page.getByLabel('저장된 개인 정규식 퀵슬롯');
  await saved.getByText('브라우저 검사', { exact: true }).waitFor();
  assert.ok((await saved.innerText()).includes(output));
  await page.reload();
  await open('정규식 퀵슬롯');
  await saved.getByText('브라우저 검사', { exact: true }).waitFor();
  console.log('PASS regex: vendor preset produces a quickslot that survives reload');

  await open('리그 콘텐츠 치트시트');
  const note = page.getByRole('textbox', { name: /내 메모$/ });
  await note.fill('브라우저 치트시트 메모');
  await open(/^캠페인/);
  await tab('캠페인 1~6막');
  await page.getByRole('tab', { name: /^2막/ }).click();
  await checkStep();
  await tab('맵핑 효율');
  await page.getByRole('heading', { name: '최근 아틀라스 기록' }).waitFor();
  await tab('사망 분석');
  await page.getByRole('heading', { name: /사망 분석/ }).first().waitFor();
  await open('리그 콘텐츠 치트시트');
  assert.equal(await note.inputValue(), '브라우저 치트시트 메모');
  console.log('PASS campaign, atlas, deaths and cheatsheet: Act 2 reward toggles, analytics open, note persists');

  await open(/시세$/);
  await tab('감정 · 재련');
  await button('샘플 아이템으로 체험').click();
  await page.getByLabel('재련 기댓값 판정').waitFor();
  await tab('이코노미 시세');
  await page.getByRole('heading', { name: '참고 시세 현황 (오프라인 스냅샷)' }).waitFor();
  console.log('PASS appraisal and market: sample item evaluation and offline prices render');

  await open(/^지휘관/);
  await tab('지휘관 파견');
  await page.getByLabel('지휘관 3슬롯 파견 현황').waitFor();
  await tab('비동기 거래');
  await page.getByLabel('포착된 저평가 비동기 매물').waitFor();
  console.log('PASS commander and trade: dispatch and asynchronous watchlist open');

  await open('오픈런 · 파티');
  await tab('파티 · 공유 보드');
  await page.getByRole('heading', { name: '파티원 스타터 및 진행 현황' }).waitFor();
  await tab('1.0 오픈런 · 스타터');
  await checkStep();
  console.log('PASS squad: local board opens and launch checklist toggles');

  await button('미니 오버레이').click();
  await button('전체 창으로 복귀').click();
  await nav.waitFor();
});
console.log('PASS HUD: mini window view opens and returns to the app; zero uncaught browser errors');
