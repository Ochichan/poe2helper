// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const buildNav = page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ });
  if (await buildNav.getAttribute('aria-current') !== 'page') await buildNav.click({ force: true });
  await page.getByRole('tab', { name: '거래 · 매물', exact: true }).click({ force: true });
  const panel = page.getByRole('region', { name: '공식 Trade2 옵션 사전 검색' });
  await panel.getByText(/8,165개/).waitFor();
  const search = panel.getByRole('textbox', { name: '거래 옵션 검색', exact: true });

  await search.fill('4029077262');
  const openingBlow = panel.getByLabel('거래 옵션 검색 결과', { exact: true }).getByText('최초 일격 시 대상 동결', { exact: true });
  await openingBlow.waitFor();
  assert.equal(await panel.getByText('Freezes targets with Opening Blows', { exact: true }).count(), 1);
  const kakao = panel.getByRole('link', { name: '카카오 검색', exact: true });
  const href = await kakao.getAttribute('href');
  assert.ok(href?.includes('poe.kakaogames.com/trade2/search/poe2/'));
  assert.ok(decodeURIComponent(href ?? '').includes('explicit.stat_4029077262'));

  await search.fill('마무리 타격 한계치 25% 증가');
  await panel.getByText('explicit.stat_2830644599', { exact: true }).waitFor();
  assert.ok(await panel.getByText('#% increased Culling Strike Threshold', { exact: true }).count() >= 1);

  console.log(JSON.stringify({
    canonicalDictionaryCount: 8165,
    exactId: 'explicit.stat_4029077262',
    exactKorean: '최초 일격 시 대상 동결',
    exactEnglish: 'Freezes targets with Opening Blows',
    concreteRangeResolvedId: 'explicit.stat_2830644599',
    kakaoExactIdLink: true,
  }));
});

console.log('PASS Trade2 stat UI smoke: exact ID, bilingual text, numeric template, and Kakao link');
