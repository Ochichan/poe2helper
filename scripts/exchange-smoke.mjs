// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runOfflineBrowser } from './offline-browser.mjs';

const require = createRequire(import.meta.url);
const mocks = await readFile(require.resolve('@tauri-apps/api/mocks'), 'utf8');
const chosenHour = Math.floor(Date.now() / 3_600_000 - 72) * 3_600;
const inputHour = new Date(chosenHour * 1_000).toISOString().slice(0, 16);

await runOfflineBrowser(async page => {
  await page.addInitScript({ content: `(() => {
    const exports = {};
    ${mocks}
    exports.mockWindows('main');
    window.__EXCHANGE_FAIL__ = false;
    exports.mockIPC((cmd, args) => {
      if (cmd === 'set_compact_hud') return args.enabled;
      if (cmd.startsWith('detect_')) return null;
      if (cmd === 'fetch_trade_api') {
        if (!args.url.includes('/api/currency-exchange/poe2/')) return { status: 503, body: '', headers: {} };
        if (window.__EXCHANGE_FAIL__) return { status: 500, body: '', headers: {} };
        const hour = Number(args.url.split('/').pop());
        const exalted = 'Metadata/Items/Currency/CurrencyAddModToRare';
        const divine = 'Metadata/Items/Currency/CurrencyModValues';
        const chaos = 'Metadata/Items/Currency/CurrencyRerollRare';
        const pair = (currency, exVolume, volume, min, max) => ({
          league: 'Conquerors of Wraeclast',
          market_id: exalted + '|' + currency,
          volume_traded: { [exalted]: exVolume, [currency]: volume },
          lowest_ratio: { [exalted]: min, [currency]: 1 },
          highest_ratio: { [exalted]: max, [currency]: 1 },
        });
        return { status: 200, headers: {}, body: JSON.stringify({
          next_change_id: hour + 3600,
          markets: [pair(divine, 840, 6, 130, 150), pair(chaos, 290, 20, 13, 16),
            pair('Metadata/Items/Currency/CurrencyAddSkillGemSocket4', 12, 3, 3, 5),
            pair('Metadata/Items/Currency/CurrencyUpgradeToMagic', 35, 5, 6, 8)],
        }) };
      }
      throw new Error('Offline exchange smoke: ' + cmd);
    }, { shouldMockEvents: true });
  })();` });
  await page.reload();

  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  await nav.getByRole('button', { name: /시세$/ }).click();
  await page.getByRole('tab', { name: '이코노미 시세', exact: true }).click();
  const hourInput = page.getByLabel('GGG 거래 이력 시간');
  await hourInput.fill(inputHour);

  const table = page.getByRole('table', { name: 'GGG 시간별 화폐 직접 환산' });
  await table.getByText('Divine Orb', { exact: true }).waitFor();
  const divineRow = table.getByRole('row').filter({ hasText: 'Divine Orb' });
  assert.match(await divineRow.innerText(), /140 엑잘 \/ 1개/);
  assert.match(await divineRow.innerText(), /130–150 엑잘/);
  assert.match(await divineRow.innerText(), /6/);
  assert.match(await divineRow.innerText(), /840 엑잘/);
  const search = page.getByLabel('거래 이력 품목 검색');
  await search.fill('상위 쥬얼러');
  await table.getByText("Greater Jeweller's Orb", { exact: true }).waitFor();
  assert.equal(await table.getByText('제작 원가', { exact: true }).count(), 0);
  assert.equal(await divineRow.count(), 0);
  await search.fill('divine');
  await divineRow.getByText('제작 원가', { exact: true }).waitFor();
  await search.fill('');

  await page.getByRole('button', { name: '이 시간대를 제작 원가에 적용' }).click();
  await page.getByText(/UTC 제작 원가 적용 중/).waitFor();
  assert.equal(await page.getByRole('button', { name: '제작 원가에 적용됨' }).isDisabled(), true);
  console.log('PASS exchange apply: user-selected historical UTC hour renders weighted range and becomes the craft source');

  await page.evaluate(() => { window.__EXCHANGE_FAIL__ = true; });
  await hourInput.fill(new Date((chosenHour - 3_600) * 1_000).toISOString().slice(0, 16));
  const retained = page.getByRole('alert');
  await retained.waitFor();
  assert.match(await retained.innerText(), /적용 중인 .* UTC 제작 원가를 유지합니다/);
  await page.getByText(/UTC 제작 원가 적용 중/).waitFor();
  console.log('PASS exchange failure: a failed later hour keeps and identifies the previously applied source');

  await page.getByRole('button', { name: '기존 시세 제공자로 복원' }).click();
  await page.getByText('기존 시세 제공자 사용 중', { exact: true }).waitFor();
  assert.match(await retained.innerText(), /기존 시세 제공자를 유지합니다/);
  assert.equal(await page.getByRole('button', { name: '이 시간대를 제작 원가에 적용' }).isDisabled(), true);
  console.log('PASS exchange restore: existing market provider is restored explicitly');

  await page.evaluate(() => { window.__EXCHANGE_FAIL__ = false; });
  await hourInput.fill(inputHour);
  await page.getByRole('button', { name: '이 시간대를 제작 원가에 적용' }).click();
  await page.getByRole('tab', { name: '통합 DB', exact: true }).click();
  await page.getByLabel('제작 데이터 버전').selectOption('0_5');
  await page.getByText(/0.5 제작 시뮬레이션 · PoB2/).waitFor();
  await page.getByLabel('데이터 종류').selectOption('base');
  await page.getByLabel('통합 DB 검색', { exact: true }).fill('Attuned Wand');
  await page.getByLabel('통합 DB 검색 결과').getByRole('button').first().click();
  await page.getByRole('button', { name: '제작 시뮬레이터로 열기' }).click();
  await page.getByLabel('제작 공정', { exact: true }).selectOption('transmute');
  await page.getByRole('button', { name: '1회 제작' }).click();
  const output = page.getByRole('region', { name: '제작 결과', exact: true });
  await output.getByText('합계 7 엑잘').waitFor();
  assert.match(await output.innerText(), /GGG 시간별 거래 이력/);
  console.log('PASS historical craft cost: the actual manual roll costs 7 Exalted at the chosen GGG hour');
});

console.log('PASS exchange browser smoke: zero uncaught browser errors');
