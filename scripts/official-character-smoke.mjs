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
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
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
  assert.deepEqual(errors, []);
  console.log('PASS official character: native PoB2 bridge converted file input into a separate validated vault build and a mid-import failure preserved the active vault build');
} finally {
  await browser?.close();
  await vite?.close();
  bridge.kill('SIGTERM');
}
