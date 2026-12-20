// Run after npm run build. Set WEAPON_TREE_SCREENSHOT to save the tested view.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runOfflineBrowser } from './offline-browser.mjs';

const key = 'wraeclast_ledger_state_v2';
const xml = await readFile('tests/fixtures/pob2-codec/warrior-titan-weapon-set-1.xml', 'utf8');
const ids = xml.match(/<Spec\b[^>]*?\bnodes="([^"]+)"/)[1].split(',');
const set1 = ['60230', '10192', '3823'];
const set2 = ['34058', '59376', '15969', '41129', '24338', '48581'];
const shared = ids.filter(id => !set1.includes(id) && !set2.includes(id));

await runOfflineBrowser(async page => {
  const openTree = async () => {
    await page.getByRole('navigation', {name: '주요 기능 메뉴'}).getByRole('button', {name: /^빌드/}).click();
    await page.getByRole('tab', {name: '전체 트리 · 주얼', exact: true}).click();
    await page.getByLabel('패시브 노드 검색').waitFor();
  };
  await openTree();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.pob2State, key);
  await page.evaluate(({ key, shared, set1, set2 }) => {
    const app = JSON.parse(localStorage.getItem(key));
    Object.assign(app.pob2State, {
      buildName: '타이탄 · 무기 세트 패시브', classId: 'Warrior', ascendancyId: 'Titan',
      socketedJewels: {}, anointedNodeId: null, allocatedNodeIds: shared, weaponSetNodes: { set1, set2 }, activeWeaponSet: 1,
    });
    localStorage.setItem(key, JSON.stringify(app));
  }, { key, shared, set1, set2 });
  await page.reload();
  await openTree();
  const search = page.getByLabel('패시브 노드 검색');
  await search.fill('Exploit the Elements');
  await search.press('Enter');
  const canvas = page.locator('canvas[aria-label^="패시브 트리"]');
  await canvas.scrollIntoViewIfNeeded();
  const filters = page.getByRole('group', {name: '패시브 소속 보기 필터'});
  const colors = async (first, second) => page.waitForFunction(({first, second}) => {
    const canvas = document.querySelector('canvas[aria-label^="패시브 트리"]');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let red = false, green = false;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 226 && pixels[i+1] === 109 && pixels[i+2] === 90) red = true;
      if (pixels[i] === 79 && pixels[i+1] === 209 && pixels[i+2] === 165) green = true;
      if (red && green) break;
    }
    return first === red && second === green;
  }, {first, second}, {timeout: 8000});
  await colors(true, true);
  await filters.getByRole('button', {name: 'I만', exact:true}).click();
  await colors(true, false);
  await filters.getByRole('button', {name: 'II만', exact:true}).click();
  await colors(false, true);
  await filters.getByRole('button', {name:'전체', exact:true}).click();
  await colors(true, true);
  const edit = page.getByRole('button', {name:/무기 세트 II \(/});
  await edit.click();
  assert.equal(await page.getByLabel('계산에 사용할 무기 세트').inputValue(), '1');
  if (process.env.WEAPON_TREE_SCREENSHOT) {
    // Frame the actual red/green branches inside the scrollable workspace.
    const frame = await canvas.evaluate(el => {
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
      let left = el.width, right = 0, top = el.height, bottom = 0;
      for (let y = 0; y < el.height; y++) for (let x = 0; x < el.width; x++) {
        const i = (y * el.width + x) * 4;
        const red = pixels[i] === 226 && pixels[i + 1] === 109 && pixels[i + 2] === 90;
        const green = pixels[i] === 79 && pixels[i + 1] === 209 && pixels[i + 2] === 165;
        if (red || green) {
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
      }
      const r = el.getBoundingClientRect();
      const scale = r.width / el.width;
      const x = Math.max(r.left, r.left + left * scale - 120);
      const y = Math.max(0, r.top + top * scale - 100);
      return { x, y, width: Math.min(r.right, r.left + right * scale + 120) - x,
        height: Math.min(innerHeight, r.top + bottom * scale + 100) - y };
    });
    await page.screenshot({path: process.env.WEAPON_TREE_SCREENSHOT, clip: frame});
  }
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', {name:'패시브 .build 저장'}).click();
  const file = JSON.parse(await readFile(await (await downloadEvent).path(), 'utf8'));
  assert.equal(file.passives.filter(p => p.weapon_set === 1).length, 3);
  assert.equal(file.passives.filter(p => p.weapon_set === 2).length, 6);
  await canvas.press('Enter');
  await page.waitForFunction(key => !JSON.parse(localStorage.getItem(key)).pob2State.weaponSetNodes.set2.includes('48581'), key);
  await page.reload();
  await openTree();
  const state = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).pob2State, key);
  assert.deepEqual([...state.weaponSetNodes.set1].sort(), [...set1].sort());
  assert.equal(state.weaponSetNodes.set2.length, 5);
  assert.equal(state.activeWeaponSet, 1);
  console.log('PASS red I / green II canvas pixels, both view filters, independent equipment selection, .build 3+6 ownership, keyboard refund and reload');
});
