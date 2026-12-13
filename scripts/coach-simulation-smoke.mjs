// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const stateKey = 'wraeclast_ledger_state_v2';
  const state = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  const chat = page.locator('.ai-main-panel');
  const button = name => chat.getByRole('button', { name, exact: true });
  const openChat = () => page.getByRole('navigation', { name: '주요 기능 메뉴' })
    .getByRole('button', { name: 'AI 빌드 코치', exact: true }).click();
  await openChat();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.pob2State?.allocatedNodeIds?.length, stateKey);
  const before = await state();
  const draft = chat.getByRole('textbox', { name: 'AI 빌드 코치에게 질문 입력' });
  await draft.fill('나중에 물어볼 질문');
  await chat.getByLabel('스타터 추천 목표').selectOption('boss');
  await button('스타터 자동 비교').click();
  const result = chat.getByLabel('스타터 비교 결과');
  await result.waitFor();
  assert.equal(await draft.inputValue(), '나중에 물어볼 질문');
  assert.equal(await result.locator('button.starter-row').count(), 3);
  assert.equal(await button('보스 잡기').getAttribute('aria-pressed'), 'true');
  await result.getByText('레벨별로 따라 하기').click();
  await button('31~60레벨').click();
  await result.getByText('패시브 경로 비교', { exact: false }).last().click();
  await result.getByText(/먼저 찍을 목표/).waitFor();
  await result.getByLabel('추천 직업 필터').selectOption({ label: '워리어' });
  assert.equal(await result.locator('button.starter-row').count(), 2);
  await result.getByLabel('추천 직업 필터').selectOption('');
  await button('전체 11개 보기').click();
  await result.locator('button.starter-row').last().click();
  await result.getByText(/경로에서 빠진 목표/).waitFor();
  await button('상위 3개만 보기').click();
  assert.deepEqual((await state()).pob2State, before.pob2State);
  await page.setViewportSize({ width: 360, height: 680 });
  await page.locator('.ai-workspace[data-layout="single"]').waitFor();
  await button('쉽게 시작하기').click();
  await result.nth(1).waitFor();
  const scroll = chat.getByLabel('AI 대화 내용');
  const metrics = await scroll.evaluate(el => ({
    overflow: el.scrollWidth - el.clientWidth,
    replyTop: el.querySelector('.ai-msg-assistant:last-child').getBoundingClientRect().top - el.getBoundingClientRect().top,
  }));
  assert.equal(metrics.overflow, 0);
  assert.ok(metrics.replyTop >= -1 && metrics.replyTop < 24, JSON.stringify(metrics));
  console.log('PASS goal, path costs, missing nodes, level guide, small screen and unchanged draft/build');

  await button('내 빌드 자동 비교').click();
  const proposals = chat.locator('.ai-msg-assistant:last-child .ai-prop-card');
  await proposals.first().waitFor();
  assert.deepEqual((await state()).pob2State, before.pob2State);
  await proposals.first().getByRole('button', { name: '적용', exact: true }).click();
  await page.waitForFunction(({ key, count }) => JSON.parse(localStorage.getItem(key)).pob2State.allocatedNodeIds.length > count,
    { key: stateKey, count: before.pob2State.allocatedNodeIds.length });
  await button('실행 취소').click();
  await page.waitForFunction(({ key, count }) => JSON.parse(localStorage.getItem(key)).pob2State.allocatedNodeIds.length === count,
    { key: stateKey, count: before.pob2State.allocatedNodeIds.length });
  assert.deepEqual((await state()).pob2State, before.pob2State);
  console.log('PASS current build auto-simulation, explicit apply and undo');

  await page.reload();
  await openChat();
  await result.nth(1).getByRole('button', { name: /새 슬롯에서/ }).click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).pob2State.treeVersion === '1_0', stateKey);
  const after = await state();
  assert.equal(after.savedBuilds.length, before.savedBuilds.length + 2);
  assert.deepEqual(after.savedBuilds[1].state, before.pob2State);
  assert.deepEqual(after.savedBuilds[0].state, after.pob2State);
  assert.match(after.pob2State.notes, /1~30레벨/);
  assert.match(after.pob2State.notes, /먼저 찍을 목표/);
  assert.deepEqual(after.officialBuildGuide, before.officialBuildGuide);
  await openChat();
  await button('내 직업 스타터').click();
  await result.nth(2).waitFor();
  assert.equal(await result.nth(2).getByLabel('추천 직업 필터').inputValue(), '위치');
  assert.equal(await button('내 빌드 자동 비교').count(), 0);
  console.log('PASS restored comparison opens a 1.0 example separately and preserves both original build and guide');
});
