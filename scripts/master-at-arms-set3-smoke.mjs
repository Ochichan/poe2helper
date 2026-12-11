// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

const STORAGE_KEY = 'wraeclast_ledger_state_v2';

await runOfflineBrowser(async page => {
  const readState = () => page.evaluate(key => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).pob2State : null;
  }, STORAGE_KEY);
  const waitForState = condition => page.waitForFunction(
    ({ key, condition: expected }) => {
      const raw = localStorage.getItem(key);
      const state = raw ? JSON.parse(raw).pob2State : null;
      if (!state) return false;
      if (expected === 'patch-1.0') return state.patchMode === '1.0';
      if (expected === 'master') return state.classId === 'Duelist' && state.ascendancyId === 'Master at Arms';
      if (expected === 'manifold') return state.allocatedNodeIds?.includes('50042');
      if (expected === 'set3-passive') return state.weaponSetNodes?.set3?.includes('32805');
      if (expected === 'set3-gear') return state.weaponSet3?.weapon?.nameKo === 'Set III persistence proof';
      if (expected === 'knight') return state.ascendancyId === 'Knight';
      return false;
    },
    { key: STORAGE_KEY, condition },
  );
  const openBuildTab = async name => {
    const buildNav = page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ });
    if (await buildNav.getAttribute('aria-current') !== 'page') await buildNav.click({ force: true });
    await page.getByRole('tab', { name, exact: true }).click({ force: true });
  };
  const openTree = async () => {
    await openBuildTab('전체 트리 · 주얼');
    await page.getByLabel('스타팅 클래스 선택').waitFor();
  };
  const selectSearchNode = async name => {
    const search = page.getByLabel('패시브 노드 검색');
    await search.fill(name);
    await search.press('Enter');
  };

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await openBuildTab('보관함');
  await page.getByRole('group', { name: '패치 모드 선택' }).getByRole('button', { name: '1.0 부분 검증' }).click({ force: true });
  await waitForState('patch-1.0');
  await openTree();
  await page.getByLabel('스타팅 클래스 선택').selectOption('Duelist');
  await page.getByLabel('전직 클래스 선택').selectOption('Master at Arms');
  await waitForState('master');

  const rootOnly = await readState();
  assert.deepEqual(rootOnly.allocatedNodeIds, ['50986', '62386']);
  assert.ok(!rootOnly.allocatedNodeIds.includes('50042'));
  assert.equal(await page.getByRole('button', { name: /무기 세트 III/ }).count(), 0);

  await page.getByRole('group', { name: '트리 표시 모드' }).getByRole('button', { name: '전직 트리' }).click({ force: true });
  await selectSearchNode('Manifold Master');
  await page.getByRole('button', { name: '최단 경로로 배정하기', exact: true }).click({ force: true });
  await waitForState('manifold');
  const setThreeButton = page.getByRole('button', { name: /무기 세트 III/ });
  await setThreeButton.waitFor();
  await setThreeButton.click({ force: true });

  await selectSearchNode('Weapon Mastery: Ruin');
  await page.getByRole('button', { name: '무기 세트 III 배정', exact: true }).click({ force: true });
  await waitForState('set3-passive');

  await openBuildTab('장비 · 룬 · 호신부');
  await page.getByRole('group', { name: '활성 무기 세트 전환' }).getByRole('button', { name: '세트 III' }).click({ force: true });
  await page.getByLabel('아이템 이름').fill('Set III persistence proof');
  await waitForState('set3-gear');

  await page.reload();
  await openTree();
  await waitForState('set3-passive');
  await page.getByRole('button', { name: /무기 세트 III/ }).waitFor();

  await page.getByLabel('전직 클래스 선택').selectOption('Knight');
  await waitForState('knight');
  const knight = await readState();
  assert.deepEqual(knight.weaponSetNodes?.set3, []);
  assert.equal(knight.weaponSet3?.weapon?.nameKo, 'Set III persistence proof');
  assert.equal(await page.getByRole('button', { name: /무기 세트 III/ }).count(), 0);

  await page.getByLabel('전직 클래스 선택').selectOption('Master at Arms');
  await waitForState('master');
  const returned = await readState();
  assert.ok(!returned.allocatedNodeIds.includes('50042'));
  assert.deepEqual(returned.weaponSetNodes?.set3, []);
  assert.equal(returned.weaponSet3?.weapon?.nameKo, 'Set III persistence proof');
  assert.equal(await page.getByRole('button', { name: /무기 세트 III/ }).count(), 0);

  console.log(JSON.stringify({
    rootOnly: rootOnly.allocatedNodeIds,
    manifoldAllocated: true,
    set3PassivePersistedAcrossReload: true,
    knightSet3Disabled: true,
    incompatibleSet3Cleared: true,
    set3GearPreserved: returned.weaponSet3.weapon.nameKo,
    returnToMasterRequiresExplicitManifold: true,
  }));
});

console.log('PASS Master at Arms browser smoke: explicit unlock, Set III persistence, Knight invalidation, gear preservation');
