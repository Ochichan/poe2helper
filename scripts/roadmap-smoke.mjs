// Use a fresh profile and serve only local dist files inside the test browser.
import { globSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dest = process.env.ROADMAP_EVIDENCE || 'output/roadmap/browser';
await mkdir(dest, { recursive: true });
const root = resolve('dist');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const origin = 'https://ledger.invalid';
const steps = [],
  errors = [];
const record = (name, data = {}) => {
  steps.push({ name, ...data });
  console.log(name, JSON.stringify(data));
};
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    serviceWorkers: 'block',
    locale: 'ko-KR',
  });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (url.origin !== origin || !path.startsWith(root + sep)) return route.abort();
    const contentType =
      {
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.html': 'text/html',
        '.svg': 'image/svg+xml',
        '.woff2': 'font/woff2',
        '.json': 'application/json',
      }[extname(path)] ?? 'application/octet-stream';
    try {
      await route.fulfill({ contentType, body: await readFile(path) });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  const role = (kind, name) => page.getByRole(kind, { name, exact: true });
  const button = (name) => role('button', name);
  const tab = (name) => role('tab', name).click();
  const nav = (name) => role('navigation', '주요 기능 메뉴').getByRole('button', { name }).click();
  const shot = async (el, name) => {
    await el.scrollIntoViewIfNeeded();
    await el.screenshot({ path: dest + '/' + name + '.png', animations: 'disabled' });
  };
  const download = async (el) => {
    const [file] = await Promise.all([page.waitForEvent('download'), el.click()]);
    return readFile(await file.path(), 'utf8');
  };
  const storage = () => page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')));
  await page.goto(origin);
  const welcome = role('navigation', '처음 시작하기');
  await welcome.waitFor();
  for (const zoom of [1, 1.5]) {
    await page.evaluate((z) => {
      document.body.style.zoom = String(z);
    }, zoom);
    const actions = welcome.getByRole('button');
    assert.equal(await actions.count(), 4);
    for (const action of await actions.all()) {
      await action.focus();
      await action.scrollIntoViewIfNeeded();
      const box = await action.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= 1281, await action.textContent());
    }
    record('keyboard', { zoom, actions: 4 });
  }
  await page.evaluate(() => {
    document.body.style.zoom = '1';
  });
  for (const [label, view] of [['새 캐릭터 · 스타터 비교','ai'],['내 장비 개선','shop']]) {
    await button(label).press('Enter');
    await page.locator('.app-shell[data-view="'+view+'"]').waitFor();
    await page.evaluate(()=>localStorage.removeItem('wl.started.v1'));
    await page.reload();
    await welcome.waitFor();
  }
  await button('가이드 따라가기').press('Enter');
  record('Three first-run destinations');
  await role('tab', '.build 가이드').waitFor();
  await tab('보관함');
  await button('1.0 부분 검증').click();
  await page.getByText('현재 1.0 모드', { exact: true }).waitFor();
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2'))?.pob2State?.patchMode === '1.0',
  );
  const code = await download(button('데스크톱에서 이어 열기 · .wlp2 저장'));
  assert.match(code, /^WLP2:/);
  const before = await storage();
  const file = page.locator('input[accept=".wlp2,.xml"]');
  const open = async () => {
    await file.setInputFiles({ name: 'demo.wlp2', mimeType: 'text/plain', buffer: Buffer.from(code) });
    await role('dialog', '가져오기 미리보기').waitFor();
  };
  await open();
  await shot(role('dialog', '가져오기 미리보기'), 'import');
  await button('취소').click();
  await role('dialog', '가져오기 미리보기').waitFor({ state: 'hidden' });
  assert.deepEqual((await storage())?.savedBuilds, before?.savedBuilds);
  await open();
  await button('새 슬롯에서 열기').click();
  await page.waitForFunction(
    (n) => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2'))?.savedBuilds?.length > n,
    before?.savedBuilds?.length ?? 0,
  );
  await page.reload();
  await nav(/^빌드/);
  await tab('보관함');
  const again = await download(button('데스크톱에서 이어 열기 · .wlp2 저장'));
  assert.equal(again === code, true, 'WLP2 changed after reopening');
  record('WLP2 cancel, accept, reload and re-export', { bytes: code.length });
  await nav(/^오픈런/);
  await tab('파티 · 시너지');
  const party = role('region', '파티 정신력 편성');
  await party.getByLabel('1번 이름').fill('몽크');
  await party.getByLabel('총량').first().fill('100');
  await party.getByLabel('예약').first().fill('80');
  await party.getByLabel('1번 효과').fill('쇠약화');
  await button('멤버 추가').click();
  await party.getByLabel('2번 이름').fill('위치');
  await party.getByLabel('2번 효과').fill('쇠약화');
  await party.getByLabel('총량').last().fill('60');
  await party.getByLabel('예약').last().fill('70');
  await button('편성 저장').click();
  assert.match(await party.innerText(), /중복 확인/);
  assert.match(await party.innerText(), /예약 초과/);
  await shot(party, 'party');
  record('Party warnings and save');
  await tab('커뮤니티 허브');
  await page.getByLabel('목표별 티어').selectOption('boss');
  await page
    .getByText(/보스 5 → 생존/)
    .first()
    .waitFor();
  record('Goal ranking');
  await tab('메타 · 수요 분석');
  const meta = role('region', '캐릭터 표본 비교');
  await meta.waitFor();
  const data = JSON.parse(await download(meta.getByText('양식 받기')));
  const { nodes } = JSON.parse(await readFile('public/data/pob2/1_0/poe2-tree.json', 'utf8'));
  const ids = Object.keys(nodes)
    .filter((k) => nodes[k].kind === 'notable' && !nodes[k].asc)
    .slice(0, 45);
  data.rows = Array.from({ length: 100 }, (_, i) => ({
    ...data.rows[0],
    id: 'demo' + i,
    skill: i < 65 ? '번개 화살' : '충격 화살',
    items: { ring_1: i < 35 ? '금 반지' : '철제 반지' },
    nodes: { shared: ids.filter((_, k) => i < (k * 3 + 7) % 99) },
  }));
  await meta
    .locator('input[type=file]')
    .setInputFiles({
      name: 'example.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await meta
    .getByText(/65건 · 65.0%/)
    .first()
    .waitFor();
  await meta.getByRole('img', { name: '표본 패시브 채택률 지도' }).waitFor();
  await page.setViewportSize({ width: 1360, height: 1300 });
  await shot(meta, 'sample');
  await page.setViewportSize({ width: 1280, height: 720 });
  record('100-character adoption', { skillPct: 65 });
  await nav(/^정규식/);
  await tab('유물');
  const editor = role('region', '완성 아이템 필터 편집기');
  const versions = [];
  for (const preset of ['입문', '일반', '엄격']) {
    await button(preset + ' 프리셋').click();
    const text = await download(editor.getByRole('button', { name: /검증된 .filter/ }));
    assert.match(text, /^Show/m);
    versions.push(text);
  }
  assert.equal(new Set(versions).size, 3);
  record('Three filter exports', { lengths: versions.map((v) => v.length) });
  await nav(/^캠페인/);
  await tab('맵핑 효율');
  const ledger = role('region', '회차별 투자비와 전리품 장부');
  await ledger.getByPlaceholder('수동 회차 지도명').fill('검증용 지도');
  await button('수동 회차').click();
  await ledger.getByPlaceholder(/일괄 붙여넣기/).fill('판매분, 1, 7, 20\n미판매분, 2, 4');
  await ledger.getByRole('button',{name:'전리품 일괄 추가'}).click();
  await ledger.getByText('28 Ex',{exact:true}).first().waitFor();
  await ledger.getByText('20 Ex',{exact:true}).first().waitFor();
  const raw = await download(ledger.getByRole('button', { name: 'JSON' }));
  const run=JSON.parse(raw).runs.find(row=>row.zone==='검증용 지도');
  assert.equal(run.loot.length,2);
  assert.equal(run.loot.filter(item=>item.soldTotalEx!==null).length,1);
  assert.match(raw, /검증용 지도/);
  record('Manual map, bulk loot and JSON',{estimatedEx:28,realizedEx:20});
  if (process.env.GUIDE_CORPUS_DIR) {
    const root = resolve(process.env.GUIDE_CORPUS_DIR);
    const inputs = globSync('**/*.build', { cwd: root }).sort();
    const expected = JSON.parse(await readFile('docs/evidence/roadmap/proof.json', 'utf8')).guides;
    assert.equal(inputs.length, 23);
    const digests = [];
    await nav(/^빌드/);
    await tab('.build 가이드');
    const prior = await storage();
    const start = performance.now();
    const picker = page.getByText('PC 파일 열기', {exact:true}).locator('input[type=file]');
    for (const [i, path] of inputs.entries()) {
      const buffer = await readFile(resolve(root,path));
      const digest = createHash('sha256').update(buffer).digest('hex');
      assert.ok(expected.sha256.includes(digest), 'Guide does not match the recorded corpus');
      const source = JSON.parse(buffer.toString('utf8'));
      await picker.setInputFiles({name: 'sample-'+i+'.build', mimeType:'application/json', buffer});
      await button('가이드 열기').click();
      assert.equal(await page.getByLabel('빌드 가이드 제목').inputValue(), source.name);
      const saved = JSON.parse(await download(button('.build 저장')));
      assert.deepEqual(saved,source,'Changed guide at position '+i);
      digests.push(digest);
    }
    assert.deepEqual(digests.sort(),expected.sha256);
    const after = await storage();
    assert.deepEqual(after.savedBuilds, prior.savedBuilds);
    assert.deepEqual(after.pob2State, prior.pob2State);
    const audit={browser:browser.version(),elapsedMs:Math.round(performance.now()-start),
      files:inputs.length,changed:0,activeBuildUnchanged:true,vaultUnchanged:true};
    await writeFile(dest+'/guide-ui.json',JSON.stringify(audit,null,2)+'\n');
    console.log('Guide dialog and download',audit);
  }
  assert.deepEqual(errors, []);
  await writeFile(
    dest + '/browser.json',
    JSON.stringify(
      { browser: browser.version(), viewport: page.viewportSize(), externalNetwork: false, steps, errors },
      null,
      2,
    ) + '\n',
  );
} finally {
  await browser.close();
}
