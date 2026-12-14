// Runs the normal vault file-picker against the real sandboxed PoB2 dev bridge.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright node scripts/official-character-smoke.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const fixture = resolve(root, 'tests/fixtures/official-character/sorceress-stormweaver.json');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const freePort = () => new Promise((resolvePort, reject) => {
  const server = createNetServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    server.close(error => error ? reject(error) : resolvePort(port));
  });
});

const bridgePort = await freePort();
const bridgeUrl = `http://127.0.0.1:${bridgePort}`;
const bridge = spawn(process.execPath, ['scripts/pob2-dev-server.mjs', '--port', String(bridgePort)], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const bridgeReady = new Promise((resolveReady, reject) => {
  let output = '';
  const timeout = setTimeout(() => reject(new Error(`PoB2 bridge did not start: ${output}`)), 90000);
  bridge.stdout.on('data', chunk => {
    output += chunk;
    if (output.includes('engine ready')) {
      clearTimeout(timeout);
      resolveReady();
    }
  });
  bridge.stderr.on('data', chunk => { output += chunk; });
  bridge.once('exit', code => {
    clearTimeout(timeout);
    reject(new Error(`PoB2 bridge exited with ${code}: ${output}`));
  });
});

let vite;
let browser;
try {
  await bridgeReady;
  process.env.VITE_POB2_DEV_BRIDGE = bridgeUrl;
  const { createServer } = await import('vite');
  vite = await createServer({ root, server: { host: '127.0.0.1', port: 0 } });
  await vite.listen();
  const address = vite.httpServer.address();
  const appOrigin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(20000);
  const errors = [];
  let rejectLegacyCalls = false;
  let rejectedLegacyCalls = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const requestUrl = new URL(route.request().url());
    const origin = requestUrl.origin;
    if (rejectLegacyCalls && origin === bridgeUrl && requestUrl.pathname === '/call') {
      rejectedLegacyCalls++;
      return route.abort();
    }
    return origin === appOrigin || origin === bridgeUrl ? route.continue() : route.abort();
  });
  await page.goto(appOrigin);
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  await nav.getByRole('button', { name: /^빌드/ }).click();
  await page.getByRole('tab', { name: '보관함', exact: true }).click();
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')));
  const before = await snapshot();
  const pickerLabel = page.getByText('GGG 캐릭터 JSON 파일', { exact: true });
  const picker = pickerLabel.locator('input[type="file"]');
  await picker.waitFor({ state: 'attached' });
  await assert.doesNotReject(() => picker.setInputFiles(fixture));
  await page.getByRole('button', { name: '새 슬롯에서 열기', exact: true }).click();
  await page.getByText(/GGG 캐릭터 JSON 가져오기 완료/).waitFor();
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

  const broken = JSON.parse(await readFile(fixture, 'utf8'));
  broken.character.skills[0].properties[0].values = [];
  const beforeFailure = await snapshot();
  await picker.setInputFiles({
    name: 'broken-after-switch.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(broken)),
  });
  await page.getByText('캐릭터 JSON 가져오기 실패', { exact: true }).waitFor();
  const afterFailure = await snapshot();
  assert.deepEqual(afterFailure.pob2State, beforeFailure.pob2State);
  assert.equal(afterFailure.activeSavedBuildId, beforeFailure.activeSavedBuildId);
  assert.equal(afterFailure.savedBuilds.length, beforeFailure.savedBuilds.length);

  await page.getByRole('button', { name: /1\.0 (부분 검증|정밀 계산 지원)/ }).click();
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
  rejectLegacyCalls = true;
  const beforeRelease = await snapshot();
  await picker.setInputFiles({
    name: 'release-character.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(release)),
  });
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
  await page.getByText('캐릭터 JSON 가져오기 실패', { exact: true }).waitFor();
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
} finally {
  await browser?.close();
  await vite?.close();
  bridge.kill('SIGTERM');
}
