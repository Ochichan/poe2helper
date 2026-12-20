// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

const STORAGE_KEY = 'wraeclast_ledger_state_v2';

await runOfflineBrowser(async page => {
  const snapshot = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
  const waitForAtlasIds = ids => page.waitForFunction(
    ({ key, expected }) => {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      const actual = saved.pob2State?.atlasNodeIds ?? [];
      return expected.every(({ id, present }) => actual.includes(id) === present);
    },
    { key: STORAGE_KEY, expected: ids },
  );
  const openAtlas = async () => {
    const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
    await nav.getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '전체 트리 · 주얼', exact: true }).click();
    await page.getByRole('group', { name: '트리 표시 모드' }).getByRole('button', { name: '아틀라스 트리' }).click();
    await page.getByRole('heading', { name: 'PoE 2 아틀라스 패시브 트리' }).waitFor();
  };
  const atlasNode = id => page.getByRole('button').filter({ hasText: `#${id}` });

  await openAtlas();
  const rootAdjacent = atlasNode('9153'); // Treasured Caches -> source root 25703
  const connected = atlasNode('58856'); // Bribed Officials -> 9153
  await rootAdjacent.click();
  await waitForAtlasIds([{ id: '9153', present: true }]);
  await connected.click();
  await waitForAtlasIds([{ id: '9153', present: true }, { id: '58856', present: true }]);
  await connected.click();
  await waitForAtlasIds([{ id: '9153', present: true }, { id: '58856', present: false }]);

  await page.reload();
  await openAtlas();
  assert.equal(await atlasNode('9153').getAttribute('aria-pressed'), 'true');
  assert.equal(await atlasNode('58856').getAttribute('aria-pressed'), 'false');
  console.log('PASS Atlas graph: root-adjacent allocation, connected allocation, removal and reload persistence');

  await page.evaluate(key => {
    const saved = JSON.parse(localStorage.getItem(key));
    saved.pob2State.atlasNodeIds = [
      ...(saved.pob2State.atlasNodeIds ?? []),
      'at-ritual-reroll', // exact-name legacy mapping -> Tempting Offers (62548)
      'at-boss-pinnacle', // retired synthetic node with no verified source mapping
    ];
    localStorage.setItem(key, JSON.stringify(saved));
  }, STORAGE_KEY);
  await page.reload();
  await openAtlas();
  await page.getByText(/이전 트리 선택 1개는 1\.0\.0\.1 노드와 검증된 대응이 없어 보존만 했습니다/).waitFor();
  await page.getByRole('button', { name: /^의식 \(/ }).click();
  assert.equal(await atlasNode('62548').getAttribute('aria-pressed'), 'true');
  const legacyState = await snapshot();
  assert.ok(legacyState.pob2State.atlasNodeIds.includes('at-ritual-reroll'));
  assert.ok(legacyState.pob2State.atlasNodeIds.includes('at-boss-pinnacle'));
  console.log('PASS Atlas legacy: exact mapping renders allocated; unsupported saved ID is preserved with a visible notice');

  await page.getByRole('group', { name: '트리 표시 모드' }).getByRole('button', { name: '전체 트리' }).click();
  const search = page.getByLabel('패시브 노드 검색');
  await search.fill('Self Immolation');
  await search.press('Enter');
  const anointText = page.getByText(/GGG 0\.5\.5 성유 조합:/);
  await anointText.waitFor();
  const renderedRecipe = await anointText.innerText();
  assert.match(renderedRecipe, /ConcentratedLiquidSuffering/);
  assert.match(renderedRecipe, /LiquidDespair/);
  assert.match(renderedRecipe, /ConcentratedLiquidFear/);
  assert.ok(
    renderedRecipe.indexOf('ConcentratedLiquidSuffering')
      < renderedRecipe.indexOf('LiquidDespair')
      && renderedRecipe.indexOf('LiquidDespair')
      < renderedRecipe.indexOf('ConcentratedLiquidFear'),
  );
  console.log('PASS anoint UI: Self Immolation renders the exact ordered GGG ingredient IDs');
});

console.log('PASS tree data browser smoke: zero uncaught browser errors');
