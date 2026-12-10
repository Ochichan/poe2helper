// Run against npm run build, with the same Playwright setup as browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const openVault = async () => {
    await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '보관함', exact: true }).click();
  };
  await openVault();
  const key = 'wraeclast_ledger_state_v2';
  // A failed first database write must leave the last local save readable.
  const previous = await page.evaluate(key => localStorage.getItem(key), key);
  await page.evaluate(key => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(name, value) {
      if (name === key) throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, name, value);
    };
    IDBObjectStore.prototype.put = () => { throw new DOMException('Unavailable', 'InvalidStateError'); };
  }, key);
  await page.getByRole('button', { name: '현재 빌드 저장', exact: true }).click();
  await page.getByText('기기에 저장하지 못했습니다', { exact: true }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), previous);
  await page.reload();
  await openVault();
  assert.match(await page.getByLabel('로컬 빌드 보관함').locator('h2').innerText(), /\(0개\)/);
  const build = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).pob2State, key);
  build.notes = '번개 저항과 생명력을 확인하고 다음 장비로 교체. '.repeat(650);
  build.itemStash = Array.from({ length: 100 }, (_, n) => ({
    id: 'boots-' + n, slotId: 'boots', item: {
      ...build.gear.boots, nameKo: '원정 장화 ' + n,
      modLines: ['+82 to maximum Life', '+34% to Fire Resistance', '+30% to Cold Resistance',
        '+27% to Chaos Resistance', '30% increased Movement Speed', '+34 to Dexterity'],
    },
  }));
  build.gearSets = Array.from({ length: 20 }, (_, n) => ({
    id: 'set-' + n, nameKo: '장비 조합 ' + n, gear: { ...build.gear, boots: build.itemStash[n].item },
  }));
  const code = 'WLP2:' + Buffer.from(JSON.stringify(build)).toString('base64url');
  const input = page.getByLabel('통합 빌드 코드 입력');
  await input.fill(code);
  await page.getByRole('button', { name: '자동 인식 불러오기' }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="통합 빌드 코드 입력"]').value === '');
  const name = page.getByLabel('보관함에 저장할 빌드 이름');
  for (let i = 1; i <= 50; i++) {
    await name.fill('원정 ' + i);
    await page.getByRole('button', { name: '현재 빌드 저장', exact: true }).click();
  }
  const vault = page.getByLabel('로컬 빌드 보관함');
  assert.match(await vault.innerText(), /내 빌드 보관함 \(50개\)/);
  await page.reload();
  await openVault();
  const actual = await vault.locator('h2').innerText();
  console.log('50 builds saved, ' + actual.trim() + ' after reload; input bytes ' + Buffer.byteLength(JSON.stringify(build)));
  assert.match(actual, /\(50개\)/);
  for (let i = 1; i <= 50; i++) assert.equal(await vault.getByText('원정 ' + i, { exact: true }).count(), 1);
  await vault.getByRole('button', { name: '불러오기', exact: true }).first().click();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async code => { window.copiedBuildCode = code; } },
  }));
  await page.getByRole('button', { name: 'WLP2 코드 복사', exact: true }).click();
  const savedCode = await (await page.waitForFunction(() => window.copiedBuildCode)).jsonValue();
  const saved = JSON.parse(Buffer.from(savedCode.slice(5), 'base64url').toString());
  assert.equal(saved.buildName, '원정 50');
  assert.equal(saved.notes, build.notes);
  assert.deepEqual(saved.gearSets, build.gearSets);
  assert.deepEqual(saved.itemStash.map(entry => entry.id), build.itemStash.map(entry => entry.id));

  // Simulate temporary loss of database access. The next successful boot must still load all 50 slots.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('failNextStorageRead')) {
      sessionStorage.removeItem('failNextStorageRead');
      indexedDB.open = () => { throw new DOMException('Temporarily unavailable', 'InvalidStateError'); };
    }
  });
  await page.evaluate(() => sessionStorage.setItem('failNextStorageRead', 'yes'));
  await page.reload();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: '다시 열기' }).click();
  await openVault();
  assert.match(await vault.locator('h2').innerText(), /\(50개\)/);
});
