// Build first; uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runOfflineBrowser } from './offline-browser.mjs';

const releaseCraft = JSON.parse(readFileSync('public/data/poe2-release-craft-db.json', 'utf8'));
const craftGameVersion = releaseCraft.source.gameVersion;

await runOfflineBrowser(async page => {
  const button = name => page.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true }).click();
  await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /시세$/ }).click();
  await tab('통합 DB');
  const search = page.getByLabel('통합 DB 검색', { exact: true });
  const kind = page.getByLabel('데이터 종류');
  const hits = page.getByLabel('통합 DB 검색 결과');
  for (const [category, query, expected] of [
    ['coin', '일반 방어도 접두', /10-16/], ['area', 'Chetza 신호기', /Lost Towers/],
    ['mod', '생명력 최대치', /생명력/], ['unique', 'Headhunter', /헤드헌터/],
    ['unique', '세스케의 숟가락', /Seske's Spoon/], ['unique', '영원한 시선', /영원한 응시/],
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
  console.log('PASS catalog: bilingual search and detail open for all nine data categories');

  await kind.selectOption('base');
  await search.fill('Gothic Sword');
  await hits.getByRole('button').first().click();
  await page.getByLabel('선택한 검색 결과').getByText(new RegExp(`${craftGameVersion.replaceAll('.', '\\.')}.*mods_by_base 확정 후보.*결과 가중치 · 미공개`, 's')).waitFor();
  const ilvl = page.getByRole('slider', { name: '아이템 레벨' });
  await ilvl.press('End');
  const swordMod = page.getByLabel('LocalIncreasedPhysicalDamagePercent8 목표 옵션', { exact: true });
  await page.locator('.craft-mod-group').filter({ has: swordMod }).locator('summary').click();
  await swordMod.check();
  await button('목표 옵션 계획으로 열기').click();
  const releasePlan = page.getByRole('region', { name: '1.0 목표 옵션 계획' });
  await releasePlan.getByText(/mods_by_base.*결과 가중치.*비활성화/).waitFor();
  const gothicText = await page.getByRole('textbox', { name: '1.0 목표 아이템 원문' }).inputValue();
  assert.match(gothicText, /Item Class: One Hand Sword[\s\S]*Gothic Sword[\s\S]*Physical Damage/);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await button('아이템 원문 복사').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), gothicText);
  assert.equal(await page.getByLabel('실험 횟수').count(), 0);
  await page.getByLabel('계산 지원 상태').getByText(/내장 엔진의 0\.5 데이터/).waitFor();

  await tab('통합 DB');
  await search.fill('Hexed Blade');
  await hits.getByRole('button').first().click();
  await ilvl.press('End');
  const daggerMod = page.getByLabel('LocalIncreasedPhysicalDamagePercent8 목표 옵션', { exact: true });
  await page.locator('.craft-mod-group').filter({ has: daggerMod }).locator('summary').click();
  await daggerMod.check();
  await button('목표 옵션 계획으로 열기').click();
  assert.match(await page.getByRole('textbox', { name: '1.0 목표 아이템 원문' }).inputValue(), /Item Class: Dagger[\s\S]*Hexed Blade/);
  console.log('PASS 1.0 planning: new sword and dagger select exact pools, target T1 and export deterministic item text without trials');

  await tab('통합 DB');
  await kind.selectOption('special');
  await search.fill('ConquerorsBowAttacksRepeat1');
  await hits.getByRole('button').first().click();
  const bloodDetail = page.getByLabel('선택한 검색 결과');
  await bloodDetail.getByText(new RegExp(`${craftGameVersion.replaceAll('.', '\\.')}.*bow=1.*default=0.*실제 등장 확률은 공개 데이터로 산정할 수 없음`, 's')).waitFor();
  console.log('PASS current catalog: new bow Bloodforged candidate exposes verified tags and no invented odds');

  await kind.selectOption('base');
  await search.fill('Crimson Amulet');
  await hits.getByRole('button').first().click();
  const life = page.locator('.craft-mod-group').filter({ has: page.getByLabel('IncreasedLife1 목표 옵션', { exact: true }) });
  await life.locator('summary').click();
  await life.getByText(/100 to maximum Life.*DPS.*EHP/).waitFor();
  console.log('PASS build impact: matching life probe shows both build deltas for the stated +100 sample');

  await search.fill('Attuned Wand');
  await hits.getByRole('button').first().click();
  const mod = page.getByLabel('IncreasedCastSpeed7 목표 옵션', { exact: true });
  const pool = page.locator('.craft-mod-group').filter({ has: mod });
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
  console.log('PASS modifiers: 1.0 ilvl filters tiers; checked target creates both league-specific market searches');

  await button('목표 옵션 계획으로 열기').click();
  const raw = await page.getByRole('textbox', { name: '1.0 목표 아이템 원문' }).inputValue();
  assert.match(raw, /Attuned Wand/);
  assert.match(raw, /Rarity: RARE/i);
  assert.equal(await button('PoB2 장착 비교').count(), 0);
  await page.getByLabel('계산 지원 상태').waitFor();
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  await nav.getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('navigation', { name: 'PoB2 빌드 시뮬레이터 탭' }).waitFor();
  await nav.getByRole('button', { name: /시세$/ }).click();
  assert.equal(await page.getByRole('textbox', { name: '1.0 목표 아이템 원문' }).inputValue(), raw);
  console.log('PASS previous base: Attuned Wand uses the 1.0 pool, blocks legacy calculator comparisons, and never exposes seed/trial odds');

  await tab('통합 DB');
  await kind.selectOption('base');
  await search.fill('Ethereal Blade');
  await hits.getByRole('button').first().click();
  await page.getByLabel('선택한 검색 결과').getByText(/카탈로그 전용/).waitFor();
  await page.getByLabel('제작 데이터 버전').selectOption('0_5');
  await page.getByText(/0.5 제작 시뮬레이션 · PoB2/).waitFor();
  let action, output;
  for (const [name, cap] of [['Thawing Charm', 2], ['Lesser Life Flask', 2], ['Waystone (Tier 1)', 6]]) {
    await tab('통합 DB');
    await kind.selectOption('base');
    await search.fill(name);
    const hit = hits.getByRole('button').filter({ has: page.getByText(name, { exact: true }) });
    await hit.click();
    await button('제작 시뮬레이터로 열기').click();
    action = page.getByLabel('제작 공정', { exact: true });
    output = page.getByRole('region', { name: '제작 결과', exact: true });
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
