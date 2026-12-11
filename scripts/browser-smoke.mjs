// Build first with npm run build. Then, with Playwright and its Chromium installed:
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright node scripts/browser-smoke.mjs
// Optionally set CHROMIUM_PATH to a system Chrome/Chromium executable.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  const open = (name) => nav.getByRole('button', { name }).click();
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const readBuildCore = () => page.evaluate(() => {
    const raw = window.localStorage.getItem('wraeclast_ledger_state_v2');
    const state = raw ? JSON.parse(raw).pob2State : null;
    if (!state) return null;
    return {
      skills: state.skills,
      gear: state.gear,
      allocatedNodeIds: state.allocatedNodeIds,
      activeSkillSetupId: state.activeSkillSetupId,
    };
  });
  const checkStep = async () => {
    const check = page.getByRole('button', { name: /완료 토글$/ }).first();
    const wasChecked = await check.locator('svg').count();
    await check.click();
    await check.locator('svg').waitFor({ state: wasChecked ? 'detached' : 'attached' });
  };

  await open(/^빌드/);
  await tab('보관함');
  await page.getByRole('group', { name: '패치 모드 선택' }).waitFor();
  await page.getByLabel('보관함에 저장할 빌드 이름').fill('혼합 버전 검사');
  await button('현재 빌드 저장').click();
  const saved05Card = page.getByLabel('보관함 빌드 혼합 버전 검사');
  await saved05Card.waitFor();
  const coreBeforePatchToggle = await readBuildCore();
  assert.ok(coreBeforePatchToggle, 'default build state should be persisted before switching calculation data');
  await button('1.0 부분 검증').click();
  await page.getByLabel('1.0 계산 검증 범위').first().waitFor();
  const saved05Summary = await saved05Card.locator('.num').filter({ hasText: /^DPS / }).innerText();
  assert.ok(!saved05Summary.includes('검증 불가') && !saved05Summary.includes('계산 대기'), 'saved 0.5 preview must keep its 0.5 runtime while 1.0 is active');
  await saved05Card.getByRole('button', { name: '혼합 버전 검사 비교 기준으로 지정' }).click();
  await page.getByRole('heading', { name: '전체 수치 비교 · 검증 범위 외' }).waitFor();
  await tab('보관함');
  await page.waitForFunction(() => {
    const raw = window.localStorage.getItem('wraeclast_ledger_state_v2');
    return raw && JSON.parse(raw).pob2State?.patchMode === '1.0';
  });
  const releaseCore = await readBuildCore();
  assert.deepEqual(releaseCore.skills, coreBeforePatchToggle.skills);
  assert.deepEqual(releaseCore.gear, coreBeforePatchToggle.gear);
  assert.equal(releaseCore.activeSkillSetupId, coreBeforePatchToggle.activeSkillSetupId);
  const releaseTree = await page.evaluate(async () => {
    const state = JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).pob2State;
    const tree = await (await fetch('/data/pob2/1_0/poe2-tree.json')).json();
    const cls = tree.classes.find(entry => entry.id === state.classId);
    const asc = cls.ascendancies.find(entry => entry.id === state.ascendancyId);
    return { roots: [cls.startNodeId, asc?.startNodeId].filter(Boolean), jewels: state.socketedJewels };
  });
  assert.deepEqual(releaseCore.allocatedNodeIds, releaseTree.roots);
  assert.deepEqual(releaseTree.jewels, {});
  await tab('전체 트리 · 주얼');
  await page.getByLabel('패시브 노드 검색').fill('맹신자의 서약');
  await page.locator('.meta-chip.num').filter({ hasText: /^1\/\d+$/ }).first().waitFor();
  await tab('스킬 · 링크');
  await page.getByText('전체 캐릭터 DPS 검증 불가', { exact: true }).first().waitFor();
  const fullDpsToggle = page.getByRole('button', { name: /Full DPS 포함/ }).first();
  await fullDpsToggle.waitFor();
  assert.equal(await fullDpsToggle.isDisabled(), true, '1.0 Full DPS action must be disabled');
  await tab('장비 · 룬 · 호신부');
  await page.getByText('PoB2 아이템 편집기 · 1.0 미지원', { exact: true }).waitFor();
  await tab('계산');
  await button('공격 · 자원 (범위 제한)').click();
  const scopedOffense = page.getByLabel('1.0 범위 제한 DPS');
  await scopedOffense.waitFor();
  assert.match(await scopedOffense.innerText(), /[\d,.]+ DPS/);
  await button('생명력 · 방어 (장비 표시값)').click();
  const displayedDefences = page.getByLabel('1.0 장착 장비 표시 방어 수치');
  await displayedDefences.waitFor();
  assert.match(await displayedDefences.innerText(), /장착 장비 표시 방어 소계[\s\S]*표시값 소계/);
  assert.match(await displayedDefences.innerText(), /최종 캐릭터 방어도·에너지 보호막·유효 체력 수치가 아닙니다/);
  assert.equal(await button('최대 피격 · EHP (검증 불가)').isDisabled(), true);
  await tab('거래 · 매물');
  await page.getByLabel('1.0 거래 계산 비활성').waitFor();
  await tab('보관함');
  await button('0.5 번들 기준 (안정)').click();
  await page.waitForFunction(() => {
    const raw = window.localStorage.getItem('wraeclast_ledger_state_v2');
    return raw && JSON.parse(raw).pob2State?.patchMode === '0.5';
  });
  assert.deepEqual(await readBuildCore(), coreBeforePatchToggle, 'returning to 0.5 must restore without replacing saved build inputs');
  await button('1.0 부분 검증').click();
  await page.getByLabel('1.0 계산 검증 범위').first().waitFor();
  await page.evaluate(() => {
    const key = 'wraeclast_ledger_state_v2';
    const raw = window.localStorage.getItem(key);
    if (!raw) throw new Error('missing persisted app state for measured-rate smoke fixture');
    const persisted = JSON.parse(raw);
    const state = persisted.pob2State;
    if (!state?.skills?.length || !state.gear?.weapon) {
      throw new Error('missing persisted build inputs for measured-rate smoke fixture');
    }
    for (const item of Object.values(state.gear)) {
      item.modLines = [];
      item.socketedIds = [];
    }
    Object.assign(state.gear.offhand, { baseType: '', nameKo: '비움', rawText: undefined });
    Object.assign(state.gear.weapon, {
      baseType: 'Bastard Sword',
      itemClass: 'Two Hand Sword',
      runeSlotKeys: ['sword', 'weapon'],
      physMin: 100,
      physMax: 200,
      eleMin: 0,
      eleMax: 0,
      attacksPerSec: 1,
      modLines: [],
      socketedIds: [],
    });
    const setup = state.skills.find(({ id }) => id === state.activeSkillSetupId) ?? state.skills[0];
    Object.assign(setup, {
      activeSkillId: 'CyclonePlayer',
      gemLevel: 20,
      corruptLevel: 0,
      supportIds: [],
      supportLevels: [],
      supportQualities: [],
      supportCorruptLevels: [],
      disabledSupportIndices: [],
      enabled: true,
    });
    state.activeSkillSetupId = setup.id;
    window.localStorage.setItem(key, JSON.stringify(persisted));
  });
  await page.reload();
  await open(/^빌드/);
  await tab('스킬 · 링크');
  const measuredRateChip = page.getByText(/주 무기 물리 기본 DPS/).first();
  await measuredRateChip.waitFor();
  assert.ok((await measuredRateChip.innerText()).includes('277.2'), 'Cyclone measured rate must match the analytical weapon oracle');
  await open('AI 빌드 코치');
  const coachInspector = page.getByLabel('실시간 빌드 및 AI 제안 인스펙터');
  await coachInspector.getByText('현재 링크 범위 주무기 물리 기본률', { exact: true }).waitFor();
  await coachInspector.getByText('277.2 DPS', { exact: true }).waitFor();
  assert.ok((await coachInspector.innerText()).includes('검증 범위 외'), 'AI coach must not expose unverified full-character defense values');
  await open(/^빌드/);
  await tab('보관함');
  await button('0.5 번들 기준 (안정)').click();
  await page.waitForFunction(() => {
    const raw = window.localStorage.getItem('wraeclast_ledger_state_v2');
    return raw && JSON.parse(raw).pob2State?.patchMode === '0.5';
  });
  console.log('PASS build runtime: version-routes saved/compare reports, preserves inputs, shows verified Cyclone weapon rate in AI, and hides unverified full-character metrics');

  await tab('전체 트리 · 주얼');
  await page.getByLabel('패시브 노드 검색').fill('생명력');
  await page.getByLabel('전체 패시브 스킬 트리 캔버스').locator('canvas').waitFor();
  await tab('.build 가이드');
  await page.getByRole('heading', { name: '공식 .build 한글 가이드 편집기' }).waitFor();
  console.log('PASS build: passive tree loads, node search accepts input, .build editor opens');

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
  const appraisal = page.getByLabel('재련 후보 검토');
  await appraisal.waitFor();
  await button('원문 편집').click();
  const pastedItem = page.getByRole('textbox', { name: '아이템 텍스트 원문' });
  const sceptre = ['Item Class: Sceptres', 'Rarity: Rare', 'QA Rare', 'Rattling Sceptre',
    '--------', 'Item Level: 65', '--------', '+35% to Fire Resistance'].join('\n');
  await pastedItem.fill(sceptre);
  await appraisal.getByRole('button', { name: '코마키의 피 약병', exact: true }).click();
  await appraisal.getByText('판정 보류', { exact: true }).waitFor();
  await appraisal.getByText(/약병의 장비 종류·레벨 조건을 충족/).waitFor();
  await pastedItem.fill(sceptre.replace('Item Level: 65', 'Item Level: 64'));
  await appraisal.getByText('적용 불가', { exact: true }).waitFor();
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
