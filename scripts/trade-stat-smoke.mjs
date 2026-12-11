// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const buildNav = page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ });
  if (await buildNav.getAttribute('aria-current') !== 'page') await buildNav.click();
  await page.getByRole('tab', { name: '거래 · 매물', exact: true }).click();
  const panel = page.getByRole('region', { name: '공식 Trade2 옵션 사전 검색' });
  await panel.getByText(/최신 8,359개 · 레거시 118개/).waitFor();
  const search = panel.getByRole('textbox', { name: '거래 옵션 검색', exact: true });

  await search.fill('4029077262');
  const openingBlow = panel.getByLabel('거래 옵션 검색 결과', { exact: true }).getByText('최초 일격 시 대상 동결', { exact: true });
  await openingBlow.waitFor();
  assert.equal(await panel.getByText('Freezes targets with Opening Blows', { exact: true }).count(), 1);
  const kakao = panel.getByRole('link', { name: '카카오 검색', exact: true });
  const href = await kakao.getAttribute('href');
  assert.ok(href?.includes('poe.kakaogames.com/trade2/search/poe2/'));
  assert.ok(decodeURIComponent(href ?? '').includes('explicit.stat_4029077262'));
  const global = panel.getByRole('link', { name: 'Global', exact: true });
  const globalHref = await global.getAttribute('href');
  assert.ok(globalHref?.includes('pathofexile.com/trade2/search/poe2/'));
  assert.ok(decodeURIComponent(globalHref ?? '').includes('explicit.stat_4029077262'));

  await search.fill('마무리 타격 한계치 25% 증가');
  await panel.getByText('explicit.stat_2830644599', { exact: true }).waitFor();
  assert.ok(await panel.getByText('#% increased Culling Strike Threshold', { exact: true }).count() >= 1);

  for (const query of ['Fissures Branch an additional time', '균열이 100%의 초과 확률로 1회 추가 파생']) {
    await search.fill(query);
    await panel.getByText('implicit.stat_2439995214', { exact: true }).waitFor();
    await panel.getByText('균열이 #%의 초과 확률로 1회 추가 파생', { exact: true }).waitFor();
    await panel.getByText('Fissures Branch an additional time', { exact: true }).waitFor();
    for (const link of [kakao, global]) {
      const url = new URL(await link.getAttribute('href'));
      const filter = JSON.parse(url.searchParams.get('q')).query.stats[0].filters[0];
      assert.deepEqual(filter, { id: 'implicit.stat_2439995214', value: {}, disabled: false });
    }
  }

  for (const query of ['Grants Skill: Level 20 Storm Caster', '스킬 부여: 20레벨 폭풍 시전자']) {
    await search.fill(query);
    const rows = panel.locator('.flat-list-row');
    for (const id of ['skill.byrnabas_tornado_cold', 'skill.byrnabas_tornado_lightning']) {
      const row = rows.filter({ has: page.getByText(id, { exact: true }) });
      await row.getByText('스킬 부여: #레벨 폭풍 시전자', { exact: true }).waitFor();
      for (const name of ['카카오 검색', 'Global']) {
        const href = await row.getByRole('link', { name, exact: true }).getAttribute('href');
        const filter = JSON.parse(new URL(href).searchParams.get('q')).query.stats[0].filters[0];
        assert.equal(filter.id, id);
      }
    }
  }

  await search.fill('fractured.stat_316295639');
  await panel.getByText('반경 내 소형 패시브 스킬이 에너지 보호막 최대치의 #%를 상태 이상 한계치에 추가도 부여', { exact: true }).waitFor();

  await search.fill('rune.stat_4185805262');
  await panel.getByText('마나를 200 사용한 후 다음 식물 스킬이 과성장', { exact: true }).waitFor();
  assert.equal(await panel.getByText('After spending 200 mana your next Plant skill will be Overgrown', { exact: true }).count(), 1);

  await search.fill('rune.stat_4267287107');
  await panel.getByText('결속됨: 격노 효과 #% 증가', { exact: true }).waitFor();
  assert.equal(await panel.getByText('Bonded: #% increased effects of Rage', { exact: true }).count(), 1);

  for (const [id, korean] of [
    ['fractured.stat_2954116742|27290', '할당 묵직한 검'],
    ['fractured.stat_2954116742|62001', '할당 날카로운 폭풍'],
    ['fractured.stat_2954116742|63659', '할당 교묘한 구조물'],
    ['rune.stat_1993713050', '처치한 적의 2미터 내에 있는 적들에게 과잉살상 피해의 #%를 줌'],
    ['implicit.stat_1964837119', '이 무기로 매복 명중 시 방어구 # 파괴'],
    ['rune.stat_2881298780', '#~# 물리 가시 피해'],
    ['explicit.stat_2886964002', '주문 피해 #% 증폭'],
    ['fractured.stat_2886964002', '주문 피해 #% 증폭'],
    ['crafted.stat_2886964002', '주문 피해 #% 증폭'],
    ['explicit.stat_3217704906', '주문 피해 #% 증폭'],
    ['explicit.stat_586295982', '주문 피해 #% 증폭'],
    ['crafted.stat_586295982', '주문 피해 #% 증폭'],
    ['explicit.stat_239953100', '모든 덫 스킬 레벨 #'],
    ['explicit.stat_1538237135', '혼백 없음'],
    ['skill.trap_lightning_beam', '스킬 부여: #레벨 도관'],
    ['explicit.stat_3868419741', '접근해 있는 동료들이 플레이어의\n주 무기 피해의 #%와 동일한 추가 공격 피해 획득'],
    ['fractured.stat_3217704906', '주문 피해 #% 증폭'],
    ['explicit.stat_4228756144', '물리 피해의 #%를 카오스 피해로 획득'],
    ['desecrated.stat_239953100', '모든 덫 스킬 레벨 #'],
    ['fractured.stat_239953100', '모든 덫 스킬 레벨 #'],
    ['skill.poison_coating', '스킬 부여: #레벨 DNT Poison Coating'],
    ['desecrated.stat_586295982', '주문 피해 #% 증폭'],
    ['skill.radiance', '스킬 부여: #레벨 광휘'],
    ['skill.shadowstep', '스킬 부여: #레벨 그림자걸음'],
    ['explicit.forgemarked|16', '제련의 징표 업그레이드'],
    ['explicit.forgemarked|17', '제련의 징표 업그레이드 (무기)'],
    ['explicit.forgemarked|18', '제련의 징표 업그레이드 (방어구)'],
    ['skill.fungal_terrain', '스킬 부여: #레벨 곰팡이 지형'],
    ['implicit.stat_2177210146', '고유 적에게 마무리 타격 가능'],
    ['skill.shadow_illusion', '스킬 부여: #레벨 그림자 환상'],
  ]) {
    await search.fill(id);
    await panel.getByText(korean, { exact: true }).waitFor();
    for (const link of [kakao, global]) {
      const url = new URL(await link.getAttribute('href'));
      const filter = JSON.parse(url.searchParams.get('q')).query.stats[0].filters[0];
      assert.equal(filter.id, id);
    }
  }

  await search.fill('crafted.stat_2954116742|13407');
  await panel.getByText('할당 심장 분쇄', { exact: true }).waitFor();
  await panel.getByText('레거시', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('link').count(), 0);

  console.log(JSON.stringify({
    currentDictionaryCount: 8359,
    historicalOnlyCount: 118,
    exactId: 'explicit.stat_4029077262',
    exactKorean: '최초 일격 시 대상 동결',
    exactEnglish: 'Freezes targets with Opening Blows',
    concreteRangeResolvedId: 'explicit.stat_2830644599',
    bilingualExactIdLinks: true,
    legacyLinksSuppressed: true,
  }));
});

console.log('PASS Trade2 stat UI smoke: current-first text, bilingual exact-ID links, numeric template, and legacy link suppression');
