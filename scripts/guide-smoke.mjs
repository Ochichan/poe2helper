// Build first. Uses the same Playwright and optional CHROMIUM_PATH as browser-smoke.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runOfflineBrowser } from './offline-browser.mjs';

const source = [
  '# Stormweaver progression',
  'Sorceress / Stormweaver',
  '## Leveling (Levels 1-60)',
  'Spark - Rapid Casting I',
  'Helmet: +35 to maximum Life',
  '## Endgame (Levels 61-100)',
  'Arc - Spell Echo',
].join('\n');

await runOfflineBrowser(async page => {
  const button = name => page.getByRole('button', { name, exact: true });
  const snapshot = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2'))
  );
  const openGuide = async () => {
    const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
    await nav.getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '.build 가이드', exact: true }).click();
  };

  await openGuide();
  const original = await snapshot();
  await page.getByLabel('해외 가이드 URL').fill('https://maxroll.gg/poe2/build-guides/test');
  await button('URL 가져오기').click();
  await page.getByText(/웹에서는 가이드 본문을 복사해 붙여넣으세요/).first().waitFor();
  await page.getByLabel('가이드 본문', { exact: true }).fill(source);
  await button('붙여넣은 가이드 분석').click();
  const spark = page.getByRole('checkbox', { name: /전기불꽃 장착/ });
  const rapid = page.getByRole('checkbox', { name: /빠른 시전 I 장착/ });
  await spark.check();
  await rapid.waitFor();
  assert.equal(await rapid.isChecked(), false);
  await page.getByRole('checkbox', { name: /연쇄 번개 장착/ }).waitFor();
  await page.getByRole('checkbox', { name: /주문 메아리 장착/ }).waitFor();
  await page.reload();
  await openGuide();
  await spark.waitFor();
  assert.equal(await spark.isChecked(), true);
  assert.equal(await rapid.isChecked(), false);
  console.log('PASS import: URL fallback, two stages, localized gems, support checks persist across reload');

  const star = page.getByRole('button', { name: /생명력.*별표/ }).first();
  await star.click();
  if (process.env.GUIDE_SMOKE_SCREENSHOT) {
    await page.locator('.guide-result').screenshot({ path: process.env.GUIDE_SMOKE_SCREENSHOT });
  }
  const saveSlot = button('정규식 퀵슬롯 저장');
  await saveSlot.click();
  await page.getByRole('radio', { name: '영어', exact: true }).check();
  await saveSlot.click();
  const vendorSlots = (await snapshot()).savedRegexSlots.slice(0, 2);
  assert.deepEqual(vendorSlots.map(s => s.clientLang), ['en', 'ko']);
  assert.ok(vendorSlots.every(s => s.mode === 'vendor' && s.regex.length <= 250 && s.regex.length > 2));
  for (const [index, item] of ['+72 to maximum Life', '생명력 최대치 +72'].entries()) {
    assert.match(item, new RegExp(vendorSlots[index].regex.replace(/^"|"$/g, ''), 'i'));
  }
  console.log('PASS vendor: both saved language variants match the selected life modifier');

  const downloadEvent = page.waitForEvent('download');
  await button('인게임 .build 저장').click();
  const download = await downloadEvent;
  assert.match(download.suggestedFilename(), /\.build$/);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(exported.class, 'Sorceress');
  assert.equal(exported.ascendancy, 'Stormweaver');
  assert.equal(exported.level_intervals.length, 2);
  const [leveling, endgame] = exported.level_intervals;
  assert.deepEqual(leveling.level_interval, [1, 60]);
  assert.deepEqual(endgame.level_interval, [61, 100]);
  assert.match(leveling.skills.additional_text, /전기불꽃/);
  assert.match(leveling.skills.additional_text, /빠른 시전/);
  assert.match(endgame.skills.additional_text, /연쇄 번개/);
  assert.match(endgame.skills.additional_text, /주문 메아리/);
  assert.deepEqual((await snapshot()).pob2State, original.pob2State);
  console.log('PASS export: .build download contains class, ascendancy and the two skill intervals');

  await button('새 PoB2 빌드로 열기').click();
  const updated = await snapshot();
  for (const saved of original.savedBuilds) {
    assert.deepEqual(updated.savedBuilds.find((item) => item.id === saved.id), saved);
  }
  assert.ok(updated.savedBuilds.some((item) => JSON.stringify(item.state) === JSON.stringify(original.pob2State)));
  assert.equal(updated.pob2State.classId, 'Sorceress');
  assert.equal(updated.pob2State.ascendancyId, 'Stormweaver');
  assert.notEqual(updated.pob2State.buildName, original.pob2State.buildName);
  const active = updated.pob2State.skills.find(skill => skill.activeSkillId === 'SparkPlayer');
  assert.ok(active?.supportIds.includes('SupportRapidCastingPlayer'));
  console.log('PASS workstation: imported class, ascendancy and linked support are present in active build');

  await openGuide();
  const copiedPage = ['Home', 'PoE 2 Spark starter guide', 'Stormweaver', 'Build Overview', 'Build Variants',
    '1-14 (A1)', '15-29 (A2)', 'VARIANT: 1-14 (Act 1)', 'Skill Gems', '1 - Spark (later: Arc)', '2 - Rapid Casting I'];
  await page.getByLabel('가이드 본문', { exact: true }).fill(copiedPage.join('\n'));
  await button('붙여넣은 가이드 분석').click();
  await page.getByRole('checkbox', { name: '1-14 (Act 1) 빠른 시전 I 장착' }).waitFor();
  const variantExport = page.waitForEvent('download');
  await button('인게임 .build 저장').click();
  const variant = JSON.parse(await readFile(await (await variantExport).path(), 'utf8'));
  assert.deepEqual(variant.level_intervals.map(s => s.level_interval), [[1, 14]]);
  assert.equal(await page.getByRole('checkbox', { name: /연쇄 번개 장착/ }).count(), 0);
  assert.match(variant.level_intervals[0].skills.additional_text, /전기불꽃 \+ 빠른 시전 I/);
  console.log('PASS guide variants: a whole-page paste exports the displayed 1–14 range and its linked gems');
});
