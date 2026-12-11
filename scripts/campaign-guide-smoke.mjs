// Exercises the built app with Tauri's event mock standing in for the read-only Client.txt tail.
// Use PLAYWRIGHT_MODULE/CHROMIUM_PATH as in browser-smoke.mjs; optional CAMPAIGN_HUD_SCREENSHOT.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runOfflineBrowser } from './offline-browser.mjs';

const require = createRequire(import.meta.url);
const mocks = await readFile(require.resolve('@tauri-apps/api/mocks'), 'utf8');

await runOfflineBrowser(async page => {
  // Use the package's own event listener registration and dispatch. Other native integrations
  // stay disconnected, just as when no log file or build-planner directory is configured.
  await page.addInitScript({ content: `(() => {
    const exports = {};
    ${mocks}
    exports.mockWindows('main');
    exports.mockIPC((cmd, args) => {
      if (cmd === 'set_compact_hud') return args.enabled;
      if (cmd.startsWith('detect_')) return null;
      throw new Error('Offline smoke: ' + cmd);
    }, { shouldMockEvents: true });
  })();` });
  await page.reload();
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  const campaign = async () => {
    await nav.getByRole('button', { name: /^캠페인/ }).click();
    await page.getByRole('tab', { name: '캠페인 1~6막' }).click();
  };
  const button = name => page.getByRole('button', { name, exact: true });
  const enter = message => page.evaluate(payload =>
    window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {
      event: 'client-log-line', payload: '2026/12/10 12:00:00 [INFO Client 1] : ' + payload,
    }), message
  );

  // Import a guide through the same panel players use and check only the first gem.
  await nav.getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('tab', { name: '.build 가이드', exact: true }).click();
  await page.getByLabel('가이드 본문', { exact: true })
    .fill('# Spark guide\nSorceress / Stormweaver\n## Leveling\nSpark - Rapid Casting I');
  await button('붙여넣은 가이드 분석').click();
  const hints = page.locator('details').filter({ has: page.locator('summary', { hasText: '전기불꽃 · 게임 추천 보조젬' }) }).last();
  await hints.locator('summary').click();
  assert.ok((await hints.locator('p').innerText()).split(' · ').length >= 14);
  assert.equal(await page.locator('.guide-stage input[type=checkbox]').count(), 2);
  console.log('PASS support suggestions: Spark recommendations are visible without adding authored checklist entries');
  await page.getByRole('checkbox', { name: /전기불꽃 장착/ }).check();

  await campaign();
  const live = page.getByLabel('현재 구역 자동 안내');
  const follow = button('현재 구역 자동 따라가기');
  const act = number => page.getByRole('tablist', { name: '액트 선택' })
    .getByRole('tab', { name: new RegExp('^' + number + '막') });
  if (await follow.getAttribute('aria-pressed') !== 'true') await follow.click();
  await enter('You have entered Clearfell.');
  const reward = live.getByRole('button', { name: /베이라.*보상 체크/ });
  await reward.waitFor();
  assert.equal(await act(1).getAttribute('aria-selected'), 'true');
  await live.getByText('구역 데이터 · 레벨 2 · 거점 있음', { exact: true }).click();
  await live.getByText('Beira · +10% to Cold Resistance', { exact: true }).waitFor();
  await live.getByText(/연결 구역.*진흙 토굴/).waitFor();
  console.log('PASS campaign source: Clearfell shows level, waypoint, exits and the pinned +10% cold resistance reward');
  const initial = await reward.getAttribute('aria-pressed');
  await reward.click();
  assert.notEqual(await reward.getAttribute('aria-pressed'), initial);
  await page.reload();
  await campaign();
  await enter('클리어펠에 입장했습니다.');
  await reward.waitFor();
  assert.notEqual(await reward.getAttribute('aria-pressed'), initial);
  if (process.env.CAMPAIGN_ROUTE_SCREENSHOT) {
    await live.screenshot({ path: process.env.CAMPAIGN_ROUTE_SCREENSHOT });
  }
  console.log('PASS campaign: English/Korean Clearfell entries select Act 1; Beira checklist survives reload');

  await act(2).click();
  const manual = page.getByLabel('살펴볼 구역');
  await manual.waitFor();
  assert.equal(await follow.getAttribute('aria-pressed'), 'false');
  const secondZone = await manual.locator('option').nth(1).getAttribute('value');
  assert.ok(secondZone, 'Act 2 has at least two browsable routes');
  await manual.selectOption(secondZone);
  await enter('You have entered Freythorn.');
  await live.getByRole('button', { name: /안개 속의 왕.*보상 체크/ }).waitFor();
  assert.equal(await act(2).getAttribute('aria-selected'), 'true');
  assert.equal(await manual.inputValue(), secondZone);
  await follow.click();
  assert.equal(await act(1).getAttribute('aria-selected'), 'true');
  await enter('You have entered Clearfell Annex.');
  await live.getByText(/등록된 구역 가이드가 없습니다/).waitFor();
  assert.equal(await act(1).getAttribute('aria-selected'), 'true');
  assert.equal(await reward.count(), 0);
  console.log('PASS route selection: manual browsing stays in Act 2, re-enabling follow jumps to Act 1, partial name stays unmatched');

  await act(3).click();
  const checklist = page.getByLabel('막별 보상 체크리스트');
  const legacyReward = checklist.getByRole('button', { name: /블랙조.*완료 토글/ });
  await legacyReward.waitFor();
  const wasDone = await legacyReward.getAttribute('aria-pressed');
  await legacyReward.click();
  await act(4).click();
  assert.equal(await legacyReward.count(), 0);
  await act(3).click();
  assert.notEqual(await legacyReward.getAttribute('aria-pressed'), wasDone);
  console.log('PASS legacy checklist: Blackjaw remains checkable in Act 3 when switching between acts');

  await act(5).click();
  await page.getByLabel('5막 미리보기').waitFor();
  assert.equal(await manual.locator('option').count(), 18);
  await manual.selectOption('blighted-crypt');
  await page.getByLabel('선택한 구역 안내').getByRole('button', { name: /역병.*보상 체크/ }).waitFor();
  await act(6).click();
  await page.getByLabel('6막 미리보기').waitFor();
  assert.equal(await manual.locator('option').count(), 8);
  console.log('PASS release campaign: 17+7 playable areas plus two towns, and the Blighted reward are browsable');
  await act(5).click();
  await button('오리아스 메모 추가').click();
  await page.getByPlaceholder(/구역명/).fill('오리아스 검증 지점');
  await page.getByPlaceholder('보상 또는 보스명').fill('지도 조각');
  await page.getByPlaceholder('2회차용 동선 팁 메모').fill('퀘스트 표식 앞에서 우회전');
  await act(6).click();
  await page.getByText('5막 메모', { exact: true }).waitFor();
  await button('저장').click();
  await act(5).click();
  const entry = manual.getByRole('option', { name: /오리아스 검증 지점/ });
  await entry.waitFor({ state: 'attached' });
  await manual.selectOption(await entry.getAttribute('value'));
  await page.getByLabel('선택한 구역 안내').getByText('퀘스트 표식 앞에서 우회전', { exact: true }).waitFor();
  await act(6).click();
  await page.getByLabel('6막 미리보기').waitFor();
  await follow.click();
  console.log('PASS preview: both late acts disclose source limits, a user-authored Act 5 route appears in manual browsing');

  await enter('You have entered Clearfell.');
  await reward.waitFor();
  await button('미니 오버레이').click();
  await page.setViewportSize({ width: 980, height: 96 });
  await button('액트·빌드 가이드').click();
  const guide = page.getByLabel('현재 구역 가이드');
  await guide.waitFor();
  assert.match(await guide.innerText(), /클리어펠|Clearfell/);
  const next = page.getByLabel('다음 장착 젬');
  await next.getByText(/빠른 시전 I/).waitFor();
  const fullWindow = await button('전체 창으로 복귀').boundingBox();
  assert.ok(fullWindow && fullWindow.x >= 0 && fullWindow.y >= 0);
  assert.ok(fullWindow.x + fullWindow.width <= 980 && fullWindow.y + fullWindow.height <= 96);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.CAMPAIGN_HUD_SCREENSHOT) {
    await page.screenshot({ path: process.env.CAMPAIGN_HUD_SCREENSHOT });
  }
  await button('운영').click();
  await page.getByText('현재 구역 · 체류', { exact: true }).waitFor();
  await button('전체 창으로 복귀').click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav.waitFor();
  console.log('PASS HUD: current route and next unchecked imported support appear; operations mode and full app return');
  await page.evaluate(async () => {
    const lines = [
      '2026/12/11 23:55:00 [INFO Client 1] : You have entered Shoreline Hideout.',
      '2026/12/11 23:55:45 [INFO Client 1] : You have entered Savannah.',
      '2026/12/11 23:56:10 [INFO Client 1] : Ranger has been slain.',
      '2026/12/12 00:01:04 [DEBUG Client 1] Generating level 80 area "Hideout" with seed 42',
      '2026/12/12 00:01:06 [INFO Client 1] : You have entered Shoreline Hideout.',
    ];
    for (const payload of lines) {
      await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'client-log-line', payload });
    }
  });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).mapRuns[0]?.zone === 'Savannah');
  const run = await page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).mapRuns[0]);
  assert.equal(run.startedAt, '23:55');
  assert.equal(run.durationSec, 321);
  assert.equal(run.hideoutBeforeSec, 45);
  assert.equal(run.deaths, 1);
  assert.equal(run.tier, 0);
  console.log('PASS Client.txt batch across midnight: one map return, 321s active, 45s hideout, one death, no inferred tier');

});
