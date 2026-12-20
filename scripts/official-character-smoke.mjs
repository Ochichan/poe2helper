// Build first. Route the production web server request to the real pinned LuaJIT
// importer in this process. The test browser cannot reach any external service.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { runSequence } from './pob2-run.mjs';

const fixture = resolve('tests/fixtures/official-character/sorceress-stormweaver.json');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dest = process.env.WL_EVIDENCE || 'output/onboarding';
await mkdir(dest, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const root = resolve('dist');
const appOrigin = 'https://ledger.invalid';
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', locale: 'ko-KR', reducedMotion: 'reduce' });
const shot = async name => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(dest, name + '.png'), animations: 'disabled', caret: 'hide' });
};
try {
  page.setDefaultTimeout(15000);
  const errors = [];
  let rejectLegacyCalls = false;
  let rejectedLegacyCalls = 0;
  const uploads = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('wl.pob2.webMode.v1', 'server'));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== appOrigin) return route.abort();
    if (url.pathname === '/api/pob2/calc') {
      const { method, args, xml } = route.request().postDataJSON();
      if (rejectLegacyCalls) {
        rejectedLegacyCalls++;
        return route.abort();
      }
      if (method !== 'importCharacter') return route.fulfill({ status: 503 });
      if (xml !== undefined) errors.push('Unrelated build sent with character');
      const request = JSON.parse(args);
      uploads.push(request);
      const { results } = runSequence([{ method, args: request }]);
      return route.fulfill({ json: results[0] });
    }
    const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(root + sep)) return route.abort();
    try { await route.fulfill({ path }); } catch { await route.abort().catch(() => {}); }
  });
  await page.goto(appOrigin + '/?view=build&tab=vault');
  await page.getByRole('tab', { name: '보관함', exact: true }).click();
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')));
  // A genuinely edited build must be backed up. Pristine samples need no additional slot.
  await page.waitForFunction(() => !!localStorage.getItem('wraeclast_ledger_state_v2'));
  await page.evaluate(() => {
    const key = 'wraeclast_ledger_state_v2';
    const state = JSON.parse(localStorage.getItem(key));
    state.pob2State.notes = '내 빌드 미저장 편집';
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await page.getByRole('tab', { name: '보관함', exact: true }).click();
  const before = await snapshot();
  assert.equal(before.pob2State.notes, '내 빌드 미저장 편집');
  const pickerLabel = page.getByText('공식 캐릭터 파일 열기 (.json)', { exact: true });
  const picker = pickerLabel.locator('input[type="file"]');
  const upload = page.getByTestId('import-review-upload');
  const cancel = page.getByTestId('import-review-cancel');
  const dialog = page.locator('dialog.import-review-dialog');
  await picker.setInputFiles(fixture);
  await upload.waitFor();
  assert.match(await dialog.innerText(), /ledger\.invalid/);
  await shot('25-character-consent');
  await cancel.click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(uploads.length, 0);
  assert.deepEqual((await snapshot()).pob2State, before.pob2State);
  const broken = JSON.parse(await readFile(fixture, 'utf8'));
  broken.character.skills[0].properties[0].values = [];
  const beforeFailure = await snapshot();
  await picker.setInputFiles({
    name: 'broken-after-switch.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(broken)),
  });
  await upload.click();
  await page.getByText('캐릭터 파일 가져오기 실패', { exact: true }).waitFor();
  const afterFailure = await snapshot();
  assert.deepEqual(afterFailure.pob2State, beforeFailure.pob2State);
  assert.equal(afterFailure.activeSavedBuildId, beforeFailure.activeSavedBuildId);
  assert.equal(afterFailure.savedBuilds.length, beforeFailure.savedBuilds.length);
  await page.getByText('캐릭터 파일 가져오기 실패', { exact: true }).waitFor({ state: 'hidden' });

  await picker.setInputFiles(fixture);
  await upload.click();
  await page.getByRole('button', { name: '새 슬롯에서 열기', exact: true }).waitFor();
  assert.equal(uploads.length, 2);
  assert.equal(uploads[1].character.id, undefined);
  assert.equal(uploads[1].character.league, undefined);
  assert(!JSON.stringify(uploads[1]).includes('내 빌드 미저장 편집'));
  await shot('26-character-preview');
  await page.getByRole('button', { name: '새 슬롯에서 열기', exact: true }).click();
  await page.getByText(/공식 캐릭터 불러오기 완료/).waitFor();
  await page.getByText('LocalJsonStormweaver', { exact: true }).first().waitFor();
  const after = await snapshot();
  assert.equal(after.pob2State.buildName, 'LocalJsonStormweaver');
  assert.equal(after.pob2State.classId, 'Sorceress');
  assert.equal(after.pob2State.ascendancyId, 'Stormweaver');
  assert.equal(after.pob2State.level, 42);
  assert.match(after.pob2State.gear.weapon.rawText, /Ashen Staff/);
  assert.ok(after.pob2State.allocatedNodeIds.includes('64789'));
  assert.ok(after.pob2State.weaponSetNodes.set1.includes('44871'));
  const spark = after.pob2State.skills.find(skill => skill.activeSkillId === 'SparkPlayer');
  assert.ok(spark?.supportIds.includes('SupportRapidCastingPlayer'));
  assert.ok(after.savedBuilds.length >= before.savedBuilds.length + 1);
  assert.ok(after.savedBuilds.some(build => JSON.stringify(build.state) === JSON.stringify(before.pob2State)));
  assert.match(await page.getByText(/계정 로그인이나 API 연결 기능이 아닙니다/).innerText(), /계정 로그인/);
  await page.getByText(/가져오기 제한 사항/).click();
  await page.getByText(/API 표시 전용 아이템 필드는 저장하지 않습니다/).waitFor();

  if (!(await page.getByText('현재 1.0 모드', { exact: true }).count())) {
    await page.locator('details[aria-label="패치 데이터 모드 설정"]:not([open]) summary').click();
    await page.getByRole('button', { name: /1\.0 (부분 검증|정밀 계산 지원)/ }).click();
  }
  await page.getByText(/1.0은 내장 0.5 엔진 없이 현재 로컬 데이터로 가져옵니다/).waitFor();
  const release = JSON.parse(await readFile(fixture, 'utf8'));
  release.character.name = 'LocalJsonRelease';
  release.character.class = 'Master at Arms';
  release.character.level = 77;
  delete release.character.passives;
  const releaseGem = release.character.skills[0];
  Object.assign(releaseGem, {
    typeLine: '회오리바람',
    baseType: '회오리바람',
    corrupted: true,
    gemSockets: ['W', 'W', 'W', 'W'],
    properties: [
      { name: '레벨', values: [['22', 1]] },
      { name: '', values: [['20 레벨 (젬, 최대)', 0]] },
      { name: '', values: [['타락으로 인한 레벨 +1', 1]] },
      { name: '', values: [['+1 레벨 (아이템)', 1]] },
      { name: '[Quality|퀄리티]', values: [['+7%', 1]] },
    ],
  });
  releaseGem.socketedItems.unshift({ typeLine: 'Brutality I', support: true });
  release.character.skills.push({ typeLine: 'Arc', properties: [] });
  const releaseWeapon = release.character.equipment[0];
  delete releaseWeapon.frameType;
  Object.assign(releaseWeapon, { rarity: 'Magic', frameTypeId: 'Magic', typeLine: 'Heavy Ashen Staff' });
  // Let the previous build's automatic precision calculation finish before measuring
  // the separate 1.0 file. Reject every compute call during this second import.
  await page.getByText(/공식 캐릭터 불러오기 완료/).waitFor({ state: 'hidden' });
  rejectLegacyCalls = true;
  const beforeRelease = await snapshot();
  await picker.setInputFiles({
    name: 'release-character.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(release)),
  });
  await page.getByRole('button', { name: '새 슬롯에서 열기', exact: true }).waitFor();
  await shot('27-character-local');
  await page.getByRole('button', { name: '새 슬롯에서 열기', exact: true }).click();
  await page.waitForFunction(() => {
    const state = JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2'));
    return state?.pob2State?.buildName === 'LocalJsonRelease';
  });
  const afterRelease = await snapshot();
  assert.equal(afterRelease.pob2State.patchMode, '1.0');
  assert.equal(afterRelease.pob2State.treeVersion, '1_0');
  assert.equal(afterRelease.pob2State.classId, 'Duelist');
  assert.equal(afterRelease.pob2State.ascendancyId, 'Master at Arms');
  assert.equal(afterRelease.pob2State.level, 77);
  assert.deepEqual(afterRelease.pob2State.allocatedNodeIds, []);
  assert.equal(afterRelease.pob2State.weaponSetNodes, undefined);
  assert.match(afterRelease.pob2State.formatDiagnostics.verificationBlockedReasons.join(' '), /passives/u);
  assert.match(afterRelease.pob2State.formatDiagnostics.verificationBlockedReasons.join(' '), /레벨이 없는 젬 2개/u);
  assert.equal(afterRelease.pob2State.skills.length, 1);
  assert.equal(afterRelease.pob2State.gear.weapon.rarity, 'magic');
  const cyclone = afterRelease.pob2State.skills.find(skill => skill.activeSkillId === 'CyclonePlayer');
  assert.ok(cyclone);
  assert.deepEqual([cyclone.gemLevel, cyclone.corruptLevel, cyclone.quality, cyclone.linkSockets], [20, 1, 7, 5]);
  assert.deepEqual(cyclone.supportIds, ['SupportRapidCastingPlayer']);
  assert.deepEqual(cyclone.supportLevels, [1]);
  assert.ok(afterRelease.savedBuilds.length >= beforeRelease.savedBuilds.length + 1);
  releaseGem.properties[0].values = [['1 + 2', 0]];
  await picker.setInputFiles({ name: 'invalid-release.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(release)) });
  await page.getByText('캐릭터 파일 가져오기 실패', { exact: true }).waitFor();
  const failedRelease = await snapshot();
  assert.deepEqual(failedRelease.pob2State, afterRelease.pob2State);
  assert.deepEqual(failedRelease.savedBuilds, afterRelease.savedBuilds);
  assert.equal(failedRelease.activeSavedBuildId, afterRelease.activeSavedBuildId);
  await page.reload();
  await page.getByRole('navigation', { name: '주요 기능 메뉴' }).waitFor();
  assert.deepEqual((await snapshot()).pob2State, afterRelease.pob2State);
  assert.equal(rejectedLegacyCalls, 0);
  assert.deepEqual(errors, []);
  console.log('PASS official character: 0.5 native conversion, Korean 1.0 gems and gear, missing levels and passives, vault rollback/reload');
  await writeFile(resolve(dest, 'character.json'), JSON.stringify({
    browser: browser.version(), externalNetwork: false, cancelledUploads: 0, approvedUploads: uploads.length,
    releaseLegacyCalls: rejectedLegacyCalls, previousBuildPreserved: true, invalidFileRollback: true, errors,
  }, null, 2) + '\n');
} catch (e) {
  await shot('character-failure');
  throw e;
} finally {
  await browser.close();
}
