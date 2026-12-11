// Run after npm run build. Uses PLAYWRIGHT_MODULE and CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const button = name => page.getByRole('button', { name, exact: true });
  const openTrade = async () => {
    await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '거래 · 매물', exact: true }).click();
  };
  const basket = page.getByRole('region', { name: '저장 매물 비교함' });
  async function stage(price) {
    await basket.getByLabel('저장할 매물 가격', { exact: true }).fill(String(price));
    await basket.getByRole('button', { name: '현재 매물 비교함에 추가' }).click();
  }

  await openTrade();
  await button('예시 매물 넣기').click();
  const wand = await page.getByLabel('비교할 매물 원문 입력').inputValue();
  await stage(20);
  await basket.getByText('Storm Sovereign', { exact: true }).waitFor();
  const helmet = [
    'Item Class: Helmets', 'Rarity: Unique', 'Goldrim', 'Felt Cap', '--------',
    '+40 to Evasion Rating', '10% increased Rarity of Items found', '+30% to all Elemental Resistances',
  ].join('\n');
  await basket.getByLabel('여러 매물 가격 포함 일괄 입력').fill(`@18 Ex\n${wand}\n\n@28 Ex\n${helmet}`);
  await basket.getByRole('button', { name: '전체 미리보기', exact: true }).click();
  await basket.getByRole('button', { name: '2개 모두 저장', exact: true }).click();
  await basket.getByText('Goldrim', { exact: true }).waitFor();
  await page.reload();
  await openTrade();
  assert.equal(await basket.locator('tbody tr').count(), 2);
  await page.getByLabel('거래소 최대 예산 엑잘').fill('18');
  await button('DPS 우선').click();
  await basket.getByRole('button', { name: /조합 비교/ }).click();
  const chat = page.getByRole('dialog', { name: /AI 빌드 코치/ });
  await chat.getByText(/총 호가 18 Ex/).first().waitFor();
  const report = await chat.innerText();
  assert.match(report, /전체 탐색 2조합/);
  assert.match(report, /PoB2 검증 0\/0조합/);
  assert.match(report, /Storm Sovereign/);
  console.log('PASS offline: two quoted listings survived reload. Baseline and wand fit 18 Ex; 28 Ex helmet excluded.');

  const gearName = () => page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).pob2State.gear.weapon.nameKo);
  const before = await gearName();
  await chat.getByRole('button', { name: '변경 사항 적용', exact: true }).first().click();
  await chat.getByRole('button', { name: '실행 취소', exact: true }).first().waitFor();
  assert.equal(await gearName(), 'Storm Sovereign');
  await chat.getByRole('button', { name: '실행 취소', exact: true }).first().click();
  assert.equal(await gearName(), before);
  console.log('PASS proposal: applying equipped the quoted wand. Undo restored the original weapon.');
});
