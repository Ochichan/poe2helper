// Build first; uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const button = name => page.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true }).click();
  await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /시세$/ }).click();
  await tab('통합 DB');
  const search = page.getByLabel('통합 DB 검색', { exact: true });
  const kind = page.getByLabel('데이터 종류');
  const hits = page.getByLabel('통합 DB 검색 결과');
  for (const [category, query, expected] of [
    ['mod', '생명력 최대치', /생명력/], ['unique', 'Headhunter', /헤드헌터/],
    ['essence', 'Essence of the Body', /육신의 에센스/], ['gem', 'Spark', /전기불꽃/],
    ['rune', 'Rune', /룬|Rune/i], ['special', '경로석', /Monsters|Area|Waystone/], ['base', 'Attuned Wand', /조율된 마법봉/],
  ]) {
    await kind.selectOption(category);
    await search.fill(query);
    const first = hits.getByRole('button').first();
    await first.waitFor();
    assert.match(await first.innerText(), expected);
    await first.click();
    await page.getByLabel('선택한 검색 결과').waitFor();
  }
  await page.getByLabel('선택한 검색 결과').getByText(/드롭 레벨 · 2(?:\n|$)/).waitFor();
  console.log('PASS catalog: bilingual search and detail open for all seven data categories');

  await search.fill('Crimson Amulet');
  await hits.getByRole('button').first().click();
  const life = page.locator('.craft-mod-group').filter({ has: page.getByLabel('IncreasedLife1 목표 옵션', { exact: true }) });
  await life.locator('summary').click();
  await life.getByText(/100 to maximum Life.*DPS.*EHP/).waitFor();
  console.log('PASS build impact: matching life probe shows both build deltas for the stated +100 sample');

  await search.fill('Attuned Wand');
  await hits.getByRole('button').first().click();
  const mod = page.getByLabel('SpellDamageOnWeapon7 목표 옵션', { exact: true });
  const pool = page.locator('.craft-mod-group').filter({ has: mod });
  const ilvl = page.getByRole('slider', { name: '아이템 레벨' });
  await ilvl.focus();
  await ilvl.press('Home');
  assert.equal(await mod.count(), 0);
  await ilvl.press('End');
  await pool.locator('summary').click();
  await mod.check();
  await page.getByLabel('목표 옵션').getByText('목표 1개').waitFor();
  const globalLink = page.getByRole('link', { name: '글로벌 거래소', exact: true });
  const krLink = page.getByRole('link', { name: '카카오 거래소', exact: true });
  for (const [link, host] of [[globalLink, 'www.pathofexile.com'], [krLink, 'poe.kakaogames.com']]) {
    const url = new URL(await link.getAttribute('href'));
    assert.equal(url.hostname, host);
    assert.equal(decodeURIComponent(url.pathname), '/trade2/search/poe2/Conquerors of Wraeclast');
    const payload = JSON.parse(url.searchParams.get('q'));
    assert.ok(['Attuned Wand', '조율된 마법봉'].includes(payload.query.type));
    assert.equal(payload.query.filters.type_filters.filters.category.option, 'weapon.wand');
    assert.ok(payload.query.stats[0].filters.some(filter => filter.id.startsWith('explicit.stat_')));
  }
  if (process.env.CRAFT_DB_SCREENSHOT) {
    await page.getByLabel('베이스 옵션 필터').fill('WeaponSpellDamage');
    await page.getByLabel('베이스 옵션 필터').scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.CRAFT_DB_SCREENSHOT });
  }
  console.log('PASS modifiers: ilvl filters tiers; checked target creates both league-specific market searches');

  await button('제작 시뮬레이터로 열기').click();
  const output = page.getByRole('region', { name: '제작 결과', exact: true });
  const action = page.getByLabel('제작 공정', { exact: true });
  for (const [step, count] of [['transmute', 1], ['augment', 2], ['regal', 3], ['exalt', 4]]) {
    await action.selectOption(step);
    await button('1회 제작').click();
    await output.getByText('옵션 ' + count + '개', { exact: true }).waitFor();
  }
  await button('실행 취소').click();
  await output.getByText('옵션 3개', { exact: true }).waitFor();
  await button('이력으로 계획 만들기').click();
  await page.getByLabel('실험 횟수').selectOption('1000');
  await button('계획 실험 실행').click();
  const result = page.getByRole('region', { name: '실험 결과' });
  await result.getByText(/\/ 1,000회/).waitFor({ timeout: 45000 });
  assert.match(await result.innerText(), /예상 비용/);
  assert.doesNotMatch(await result.innerText(), /진행 조건 미충족/);
  if (process.env.CRAFT_SMOKE_SCREENSHOT) await result.screenshot({ path: process.env.CRAFT_SMOKE_SCREENSHOT });
  console.log('PASS simulator: four manual operations, undo, confirmed 1,000 worker trials of recorded plan');

  await output.locator('summary').click();
  const raw = await page.getByRole('textbox', { name: 'PoB2 아이템 원문' }).inputValue();
  assert.match(raw, /Attuned Wand/);
  assert.match(raw, /Rarity: RARE/i);
  assert.equal(await button('PoB2 장착 비교').isDisabled(), true);
  await page.getByText('데스크톱 앱에서 PoB2 장착 비교를 사용할 수 있습니다.').waitFor();
  const priorResult = await result.innerText();
  const plan = page.getByLabel('반복 제작 계획');
  const priorSteps = await plan.locator('ol li').allTextContents();
  const priorSpend = await output.innerText();
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  await nav.getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('navigation', { name: 'PoB2 빌드 시뮬레이터 탭' }).waitFor();
  await nav.getByRole('button', { name: /시세$/ }).click();
  await result.waitFor();
  assert.equal(await result.innerText(), priorResult);
  assert.deepEqual(await plan.locator('ol li').allTextContents(), priorSteps);
  await output.locator('summary').click();
  assert.equal(await page.getByRole('textbox', { name: 'PoB2 아이템 원문' }).inputValue(), raw);
  assert.equal(await output.innerText(), priorSpend);
  await button('실행 취소').click();
  await output.getByText('옵션 2개', { exact: true }).waitFor();
  console.log('PASS navigation: returning from Build retains selection, rolls, spend, plan, worker result, and undo history');
  await button('제작 초기화').click();
  await output.getByText('옵션 0개', { exact: true }).waitFor();
  console.log('PASS comparison and reset: valid rare item text, desktop availability shown, reset clears affixes');

  for (const [name, cap] of [['Thawing Charm', 2], ['Lesser Life Flask', 2], ['Ruby', 4], ['Waystone (Tier 1)', 6]]) {
    await tab('통합 DB');
    await kind.selectOption('base');
    await search.fill(name);
    const hit = hits.getByRole('button').filter({ has: page.getByText(name, { exact: true }) });
    await hit.click();
    await button('제작 시뮬레이터로 열기').click();
    const options = await action.locator('option').evaluateAll(nodes => nodes.map(n => n.value));
    assert.equal(options.includes('forgemark'), false);
    assert.equal(options.includes('regal'), cap > 2);
    assert.equal(await button('PoB2 장착 비교').count(), 0);
    const steps = ['transmute', 'augment', 'regal', 'exalt', 'exalt', 'exalt'].slice(0, cap);
    for (const [index, op] of steps.entries()) {
      await action.selectOption(op);
      await button('1회 제작').click();
      await output.getByText('옵션 ' + (index + 1) + '개', { exact: true }).waitFor();
    }
    if (cap === 6 && process.env.SPECIAL_CRAFT_SCREENSHOT) await output.screenshot({ path: process.env.SPECIAL_CRAFT_SCREENSHOT });
    console.log('PASS special crafting: ' + name + ' rolls ' + cap + ' legal affixes; unsupported actions hidden');
  }

});
