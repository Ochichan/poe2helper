// Build first. Uses the same Playwright and optional CHROMIUM_PATH as browser-smoke.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
const titanPath = new URL('../tests/fixtures/official-build/titan-warrior.build', import.meta.url);
const titanSource = JSON.parse(await readFile(titanPath, 'utf8'));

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
  assert.equal(exported.author, 'Wraeclast Ledger');
  assert.equal(exported.ascendancy, 'Sorceress1');
  assert.equal('class' in exported, false);
  assert.equal('version' in exported, false);
  assert.equal('level_intervals' in exported, false);
  const sparkGuide = exported.skills.find(skill => skill.id === 'Metadata/Items/Gems/SkillGemSpark');
  const arcGuide = exported.skills.find(skill => skill.id === 'Metadata/Items/Gems/SkillGemArc');
  assert.deepEqual(sparkGuide.level_interval, [1, 60]);
  assert.deepEqual(arcGuide.level_interval, [61, 100]);
  assert.match(sparkGuide.additional_text, /전기불꽃/);
  assert.match(arcGuide.additional_text, /연쇄 번개/);
  assert.ok(sparkGuide.support_skills.some(support => support.id === 'Metadata/Items/Gems/SupportGemArcaneTempo'));
  assert.ok(arcGuide.support_skills.some(support => support.id === 'Metadata/Items/Gems/SupportGemSpellEcho'));
  const helmetGuide = exported.inventory_slots.find(slot => slot.inventory_id === 'Helm1');
  assert.deepEqual(helmetGuide.level_interval, [1, 60]);
  assert.match(helmetGuide.additional_text, /생명력/);
  assert.deepEqual((await snapshot()).pob2State, original.pob2State);
  console.log('PASS export: official v1 .build contains author, ascendancy, skill/support links, ranges and inventory ids');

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
  assert.deepEqual(variant.skills.map(s => s.level_interval), [[1, 14]]);
  assert.equal(await page.getByRole('checkbox', { name: /연쇄 번개 장착/ }).count(), 0);
  assert.match(variant.skills[0].additional_text, /전기불꽃/);
  assert.ok(variant.skills[0].support_skills.some(s => s.id === 'Metadata/Items/Gems/SupportGemArcaneTempo'));
  console.log('PASS guide variants: a whole-page paste exports the displayed 1–14 range and its linked gems');

  const filePicker = page.getByText('PC 파일 열기', { exact: true }).locator('input[type="file"]');
  await filePicker.setInputFiles(titanPath.pathname);
  await page.getByRole('button', { name: '가이드 열기', exact: true }).click();
  await page.getByLabel('저자').waitFor();
  assert.equal(await page.getByLabel('저자').inputValue(), 'Grinding Gear Games');
  assert.equal(await page.getByLabel('전직 ID').inputValue(), 'Warrior1');
  assert.equal(JSON.parse(await page.getByLabel('패시브 ID JSON').inputValue()).length, 34);
  assert.equal(JSON.parse(await page.getByLabel('스킬 · 보조젬 연결 JSON').inputValue()).length, 4);
  assert.equal(JSON.parse(await page.getByLabel('장비 슬롯 ID JSON').inputValue()).length, 9);
  const titanDownload = page.waitForEvent('download');
  await button('.build 저장').click();
  const titanRoundTrip = JSON.parse(await readFile(await (await titanDownload).path(), 'utf8'));
  assert.deepEqual(titanRoundTrip, titanSource);
  assert.deepEqual(titanRoundTrip.passives.map(p => typeof p === 'string' ? p : p.id),
    titanSource.passives.map(p => typeof p === 'string' ? p : p.id));
  assert.deepEqual(titanRoundTrip.skills.map(skill => skill.id), titanSource.skills.map(skill => skill.id));
  assert.deepEqual(titanRoundTrip.inventory_slots.map(slot => slot.inventory_id), titanSource.inventory_slots.map(slot => slot.inventory_id));
  console.log('PASS Titan: UI file import, v1 editor and download preserve all 34 passives, 4 skill groups and 9 inventory slots');

  const modifiedSlots = structuredClone(titanSource.inventory_slots);
  modifiedSlots[0].additional_text = '<gold>{테스트 철퇴 메모}';
  const editor = page.getByLabel('장비 슬롯 ID JSON', { exact: false });
  await editor.fill(JSON.stringify(modifiedSlots, null, 2));
  await editor.locator('..').getByRole('button', { name: 'JSON 적용' }).click();
  await page.getByText('테스트 철퇴 메모', { exact: false }).last().waitFor();
  await page.reload();
  await openGuide();
  const editedDownload = page.waitForEvent('download');
  await button('.build 저장').click();
  const edited = JSON.parse(await readFile(await (await editedDownload).path(), 'utf8'));
  assert.deepEqual(edited, { ...titanSource, inventory_slots: modifiedSlots });
  console.log('PASS Titan edit: change one slot hint, reload and export; every other official field remains identical');

  await page.getByLabel('가이드 본문', { exact: true }).fill('Duelist / Knight\nSkills\n회오리바람 - Brutality I');
  await button('붙여넣은 가이드 분석').click();
  await page.getByRole('checkbox', { name: /회오리바람 장착/ }).waitFor();
  const suggestions = page.locator('details.guide-recommended').filter({ hasText: '회오리바람' });
  await suggestions.locator('summary').click();
  const labels = (await suggestions.locator('p').innerText()).split(' · ');
  assert.equal(labels.length, 12);
  assert.equal(labels[0], '범위 확대 I');
  assert.ok(!labels.includes('포악함 I'));
  await button('새 PoB2 빌드로 열기').click();
  await page.getByLabel('1.0 계산 검증 범위').first().waitFor();
  await page.reload();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).pob2State.classId === 'Duelist');
  const releaseBuild = (await snapshot()).pob2State;
  assert.equal(releaseBuild.patchMode, '1.0');
  assert.equal(releaseBuild.ascendancyId, 'Knight');
  assert.equal(releaseBuild.skills[0].activeSkillId, 'CyclonePlayer');
  assert.deepEqual(releaseBuild.skills[0].supportIds, ['SupportBrutalityPlayer']);
  await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('tab', { name: '보관함', exact: true }).click();
  await button('새 빈 빌드').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).pob2State.level === 1);
  const fresh = (await snapshot()).pob2State;
  assert.equal(fresh.patchMode, '1.0');
  assert.equal(fresh.classId, 'Duelist');
  assert.equal(fresh.allocatedNodeIds.length, 1);
  assert.equal(fresh.skills[0].activeSkillId, '');
  assert.ok(Object.values(fresh.gear).every(slot => !slot.modLines.length && !slot.physMax));
  console.log('PASS release guide: Korean launch skill, linked support, reload and blank vault build use the release data');

  await page.evaluate(() => {
    const key = 'wraeclast_ledger_state_v2';
    const state = JSON.parse(localStorage.getItem(key));
    const template = state.savedBuilds[0];
    state.savedBuilds = Array.from({ length: 50 }, (_, i) => ({ ...template, id: 'saved-' + i, nameKo: '보관함 ' + i }));
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('tab', { name: '보관함', exact: true }).click();
  const fullVault = await snapshot();
  await button('새 빈 빌드').click();
  await page.getByText('보관함 공간이 부족합니다', { exact: true }).waitFor();
  await page.getByLabel('보관함에 저장할 빌드 이름').fill('보존 검사');
  await button('현재 빌드 저장').click();
  await page.getByRole('button', { name: '보관함 0 복제', exact: true }).click();
  const afterFull = await snapshot();
  assert.deepEqual(afterFull.savedBuilds, fullVault.savedBuilds);
  assert.deepEqual(afterFull.pob2State, fullVault.pob2State);
  console.log('PASS full vault: save, duplicate and new preserve all 50 builds and the current workstation');

  const mocks = await readFile(createRequire(import.meta.url).resolve('@tauri-apps/api/mocks'), 'utf8');
  await page.addInitScript({ content: `(() => {
    const exports = {};
    ${mocks}
    exports.mockWindows('main');
    exports.mockIPC((cmd, args) => {
      if (cmd.startsWith('detect_')) return null;
      if (cmd === 'list_build_files') {
        if (args.dir === '/old-planner') return new Promise(resolve => {
          window.finishOldGuideScan = () => resolve(['/old-planner/old.build']);
        });
        return args.dir === '/new-planner' ? ['/new-planner/current.build'] : [];
      }
      if (cmd === 'read_build_file' && args.path === '/new-planner/current.build')
        return String.fromCharCode(0xfeff) + JSON.stringify({ name: 'BOM guide' });
      throw new Error('Offline smoke: ' + cmd);
    }, { shouldMockEvents: true });
  })();` });
  await page.reload();
  await openGuide();
  await button('연동').click();
  const planner = page.getByLabel('공식 빌드 플래너 폴더 (BuildPlanner)');
  await planner.fill('/old-planner');
  await page.waitForFunction(() => typeof window.finishOldGuideScan === 'function');
  await planner.fill('/new-planner');
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await button('current.build').waitFor();
  await page.evaluate(() => window.finishOldGuideScan());
  await button('current.build').click();
  await button('가이드 열기').click();
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).officialBuildGuide.name === 'BOM guide'
  );
  assert.equal(await button('old.build').count(), 0);
  console.log('PASS native guide import: late previous folder scan is ignored; BOM guide opens from the selected folder');
});
