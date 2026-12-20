// Run after npm run build. PLAYWRIGHT_MODULE and CHROMIUM_PATH follow offline-browser.mjs.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const capture = async (locator, name) => {
    if (process.env.LAUNCH_EVIDENCE_DIR) {
      await locator.screenshot({ path: process.env.LAUNCH_EVIDENCE_DIR + '/' + name + '.png' });
    }
  };
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  const activeBuild = () => page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')).pob2State);
  await nav.getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('tab', { name: '전체 트리 · 주얼' }).click();
  // The startup build receives its actual path and jewel after the tree bundle resolves.
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2'))?.pob2State?.allocatedNodeIds?.length > 0);
  const initial = await activeBuild();
  await page.locator('details.patch-preview > summary').click();
  const tree = page.getByRole('region', { name: '공식 1.0 패시브 트리 탐색기' });
  await tree.getByLabel('노드 검색', { exact: true }).fill('duelist_class_start2');
  await tree.getByLabel('1.0 노드 검색 결과').selectOption('2455');
  await tree.getByText('duelist_class_start2', { exact: true }).waitFor();
  for (const [asc, start] of [['Knight', '39383'], ['Master at Arms', '62386']]) {
    await tree.getByRole('combobox', { name: '전직', exact: true }).selectOption(asc);
    await tree.getByText(start, { exact: true }).waitFor();
  }
  await tree.getByLabel('노드 검색', { exact: true }).fill('Lessons in War');
  await tree.getByLabel('1.0 노드 검색 결과').selectOption('635');
  await tree.getByText('AscendancyDuelist1StyleSelection2', { exact: true }).waitFor();
  await capture(tree, 'duelist-tree');
  const recipe = tree.getByRole('region', { name: '공식 1.0 성유 조합 검색' });
  await recipe.getByRole('textbox').fill('DeliriumAnoint_KaomsBlessing');
  const recipeText = await recipe.locator('article').innerText();
  assert.match(recipeText, /PotentLiquidFerocity.*ConcentratedLiquidFear.*ConcentratedLiquidIsolation/);
  assert.equal(await recipe.locator('article button').count(), 0);
  console.log('PASS offline tree: both Duelist starts, Lessons in War, and a recipe outside the displayed graph');

  const openConcoction = async () => {
    await tree.getByRole('combobox', { name: '클래스', exact: true }).selectOption('Ranger');
    await tree.getByRole('combobox', { name: '전직', exact: true }).selectOption('Pathfinder');
    await tree.getByLabel('노드 검색', { exact: true }).fill('혼합물 조제');
    await tree.getByLabel('1.0 노드 검색 결과').selectOption('57141');
  };
  await openConcoction();
  const choice = tree.getByRole('radio', { name: /Shattering Concoction/ });
  assert.equal(await tree.getByRole('radio').count(), 5);
  await tree.getByRole('radio', { name: /Explosive Concoction/ }).check();
  await choice.check();
  await page.reload();
  await nav.getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('tab', { name: '전체 트리 · 주얼' }).click();
  await page.locator('details.patch-preview > summary').click();
  await openConcoction();
  assert.equal(await choice.isChecked(), true);
  assert.equal(await tree.getByRole('radio', { name: /Explosive Concoction/ }).isChecked(), false);
  const selected = tree.getByRole('status');
  assert.match(await selected.innerText(), /18940/);
  await capture(tree.locator('.preview-choice-effects'), 'shattering-choice');
  const choicePlan = await page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_launch_tree_choices_v1')));
  assert.deepEqual(choicePlan, { schemaVersion: 1, selections: { '1_0:57141': '18940' } });
  if (process.env.LAUNCH_EVIDENCE_DIR) {
    await writeFile(process.env.LAUNCH_EVIDENCE_DIR + '/brew-selection.json', JSON.stringify(choicePlan, null, 2) + '\n');
  }
  assert.deepEqual(await activeBuild(), initial);
  console.log('PASS Brew Concoction 57141: switch from Explosive to Shattering 18940 and reload with only Shattering selected');

  await page.getByRole('tab', { name: '.build 가이드', exact: true }).click();
  const filePicker = page.getByText('PC 파일 열기', { exact: true }).locator('input[type=file]');
  const original = {
    name: 'Duelist guide', author: 'Launch QA', skills: [],
    passives: [{ id: 'strength89', weapon_set: 3, level_interval: [35, 50], additional_text: '세트 III' }],
    inventory_slots: [
      { inventory_id: 'Weapon3', additional_text: '세 번째 주무기' },
      { inventory_id: 'Offhand3', additional_text: '세 번째 보조 장비' },
    ],
  };
  await filePicker.setInputFiles({ name: 'duelist.build', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
  await page.getByRole('button', { name: '가이드 열기', exact: true }).click();
  const guideSave = async () => {
    const next = page.waitForEvent('download');
    await page.getByRole('button', { name: '.build 저장', exact: true }).click();
    return JSON.parse(await readFile(await (await next).path(), 'utf8'));
  };
  for (const [name, id, passive] of [
    ['나이트 · Knight', 'Duelist2', 'AscendancyDuelist2Notable7'],
    ['마스터 앳 암즈 · Master at Arms', 'Duelist1', 'AscendancyDuelist1StyleSelection2'],
  ]) {
    await filePicker.setInputFiles({ name: 'duelist.build', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
    await page.getByRole('button', { name: '가이드 열기', exact: true }).click();
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByLabel('가이드에 전직 패시브 추가').selectOption(passive);
    const gem = page.getByLabel('젬 선택', { exact: true });
    const active = 'Metadata/Items/Gems/SkillGemNullTrap';
    const support = 'Metadata/Items/Gem/SupportGemDeatheater';
    await gem.selectOption(active);
    await page.getByRole('button', { name: '스킬 젬 추가', exact: true }).click();
    await gem.selectOption(support);
    await page.getByRole('button', { name: '보조 젬 연결', exact: true }).click();
    if (id === 'Duelist1') await capture(page.getByRole('group', { name: '듀얼리스트 전직 가이드' }), 'duelist-guide');
    const exported = await guideSave();
    assert.equal(exported.ascendancy, id);
    assert.deepEqual(exported.passives, [...original.passives, passive]);
    assert.deepEqual(exported.inventory_slots, original.inventory_slots);
    assert.deepEqual(exported.skills, [{ id: active, support_skills: [support] }]);
    assert.equal(exported.author, original.author);
    await filePicker.setInputFiles({ name: 'empty.build', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
    await page.getByRole('button', { name: '가이드 열기', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('input[value="empty.build"]') !== null);
    await filePicker.setInputFiles({ name: 'roundtrip.build', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
    await page.getByRole('button', { name: '가이드 열기', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('input[value="roundtrip.build"]') !== null);
    await page.reload();
    await nav.getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '.build 가이드', exact: true }).click();
    assert.deepEqual(await guideSave(), exported);
    console.log('PASS .build file import, editing, download, re-import and reload:', id, passive, active, support);
  }
  await page.getByLabel('가이드 본문', { exact: true }).fill('Starter\nPassives\nResolute Technique\nSkills\nSpark');
  await page.getByRole('button', { name: '붙여넣은 가이드 분석' }).click();
  await page.getByRole('combobox', { name: '빌드 클래스' }).selectOption('Duelist');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '인게임 .build 저장', exact: true }).click();
  const manual = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.deepEqual(manual.passives, ['passive_keystone_resolute_technique']);
  assert.equal(await page.getByRole('button', { name: '새 PoB2 빌드로 열기' }).isDisabled(), true);
  assert.deepEqual(await activeBuild(), initial);
  console.log('PASS manual Duelist selection resolves an unclassified guide against 1.0 and preserves the active calculator build');

  await nav.getByRole('button', { name: /정규식/ }).click();
  const changes = page.getByRole('region', { name: '정식 출시 아이템 필터 변경사항' });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await changes.getByPlaceholder('영문 베이스 이름 검색').fill('Splintered Tower Shield');
  await changes.getByRole('button', { name: '클래스 조건 복사' }).click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'Class == "Tower Shields"');
  await changes.getByRole('button', { name: 'Splintered Tower Shield 정확 일치 조건 복사' }).click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'BaseType == "Splintered Tower Shield"');
  await changes.getByRole('tab', { name: /이름 변경/ }).click();
  await changes.getByPlaceholder('영문 베이스 이름 검색').fill('Ancient Greatblade');
  await changes.getByRole('button', { name: 'Chieftain Sword 정확 일치 조건 복사' }).click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'BaseType == "Chieftain Sword"');
  await capture(changes, 'filter-rename');
  await changes.getByRole('tab', { name: /삭제됨/ }).click();
  await changes.getByPlaceholder('영문 베이스 이름 검색').fill('Marching Mace');
  await changes.getByText('Marching Mace', { exact: false }).last().waitFor();
  assert.equal(await changes.getByRole('button', { name: /복사/ }).count(), 0);
  console.log('PASS filter clipboard: shield class, individual base, renamed target; retired base has no copy action');
});
