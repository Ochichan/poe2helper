// Run against npm run build. Only this isolated browser sees the local production bundle.
// Supply PLAYWRIGHT_MODULE and CHROMIUM_PATH when Playwright is installed outside the repo.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const dest = process.env.WL_EVIDENCE || 'output/onboarding';
const root = resolve('dist');
const origin = 'https://ledger.invalid';
const sample = 'docs/build-guides-1.0/ranger-deadeye-lightning-arrow-sample.build';
const checks = [], errors = [], posts = [];
const record = name => { checks.push(name); console.log('PASS', name); };
await mkdir(dest, { recursive: true });
const newPage = async (width = 1440, height = 900) => {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block', locale: 'ko-KR', reducedMotion: 'reduce' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST') posts.push(url.pathname);
    const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (url.origin !== origin || !path.startsWith(root + sep)) return route.abort();
    try { await route.fulfill({ path }); } catch { await route.abort().catch(() => {}); }
  });
  return page;
};
const shot = async (page, file) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: dest + '/' + file + '.png', animations: 'disabled', caret: 'hide' });
};
const button = (page, name) => page.getByRole('button', { name, exact: true });
const topNav = (page, name) => page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name });
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const stateKey = 'wraeclast_ledger_state_v2';
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
const input = '.ai-composer-input';
let p;
try {
  p = await newPage(1280, 720);
  await p.goto(origin);
  await button(p, '안내 닫기').waitFor();
  const firstMs = await p.evaluate(() => Math.round(performance.now()));
  await shot(p, '01-start');
  await button(p, '나중에 이어 하기').click();
  await button(p, '첫 안내 이어 보기').click();
  await p.getByText('게임이나 다른 프로그램에서 볼래요', { exact: true }).click();
  await p.locator('.onboarding-guide').waitFor();
  await shot(p, '02-pob2');
  await button(p, '안내 닫기').click();
  assert.equal(await p.evaluate(() => localStorage.getItem('wl.onboarded.v1')), null);
  await button(p, '첫 안내 이어 보기').click();
  await p.getByText('바닥 아이템 표시를 바꿀래요', { exact: true }).click();
  await button(p, '아이템 필터 만들기 열기').click();
  await p.locator('[aria-label="필터 및 검색어 전환"] [aria-selected=true]').filter({ hasText: '아이템 필터' }).waitFor();
  record('Dismissal is reversible and the filter opens on the requested tab');
  await p.close();

  p = await newPage(1540, 960);
  await p.goto(origin + '/?view=ai');
  const composer = p.locator(input);
  const draft = '장화를 바꾸면 번개 저항이 75%가 될까요?\n생명력도 얼마나 바뀌는지 알려 주세요.';
  await composer.fill(draft);
  await button(p, '새 AI 대화 시작').click();
  assert.equal(await composer.inputValue(), '');
  await composer.fill('두 번째 대화');
  await p.locator('.ai-thread-select').last().click();
  assert.equal(await composer.inputValue(), draft);
  await shot(p, '03-draft-before');
  await topNav(p, '캠페인').click();
  await composer.waitFor({ state: 'detached' });
  await shot(p, '04-away');
  await topNav(p, 'AI 빌드').click();
  assert.equal(await composer.inputValue(), draft);
  await shot(p, '05-draft-after');
  assert(!(await p.evaluate(() => JSON.stringify(localStorage))).includes('생명력도 얼마나'));
  await topNav(p, '캠페인').click();
  await composer.waitFor({ state: 'detached' });
  await p.keyboard.press('Alt+l');
  assert.equal(await composer.inputValue(), draft);
  await button(p, 'AI 전체 탭으로 열기').click();
  await p.locator('.ai-workspace textarea.ai-composer-input').waitFor();
  assert.equal(await composer.inputValue(), draft);
  const sendBox = await button(p, '전송').boundingBox();
  assert(sendBox && sendBox.y + sendBox.height <= p.viewportSize().height, 'Send button must stay on screen');
  await composer.press('End');
  await composer.press('Shift+Enter');
  assert.equal((await composer.inputValue()).split('\n').length, 3);
  await composer.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert((await composer.inputValue()).includes('장화를'));
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { readText: async () => 'Item Class: Boots\nRarity: Rare\nPath Stride\nIron Greaves', writeText: async () => { throw Error('denied'); } },
  }));
  await button(p, '복사 아이템 질문').click();
  await button(p, '현재 글에 추가').click();
  assert.match(await composer.inputValue(), /장화를[\s\S]*Iron Greaves/);
  await composer.fill('내 빌드를 설명해 줘');
  await button(p, '전송').click();
  await p.waitForFunction(selector => document.querySelector(selector)?.value === '', input);
  await p.locator('.ai-thread-select').first().click();
  assert.equal(await composer.inputValue(), '두 번째 대화');
  record('Sending clears only the accepted draft');
  record('Draft survives real unmount, drawer, IME, paste and thread switches without local persistence');
  await topNav(p, '내 빌드').click();
  await tab(p, '보관함').click();
  await button(p, '수첩 공유 코드 복사').click();
  await button(p.locator('dialog[open]'), '수첩 공유 코드 복사').click();
  const manual = p.getByLabel('직접 복사할 내용');
  assert.match(await manual.inputValue(), /^WLP2:/);
  await shot(p, '06-copy-recovery');
  await button(p.locator('dialog[open]'), '닫기').click();
  const postCount = posts.length;
  await button(p, '공개 링크 공유').click();
  await p.locator('dialog[open]').getByText(/누구나 로그인 없이/).waitFor();
  await shot(p, '07-share');
  await button(p.locator('dialog[open]'), '취소').click();
  assert.equal(posts.length, postCount);
  record('Denied clipboard exposes manual selection; public sharing can be cancelled');
  await p.close();

  p = await newPage();
  await p.goto(origin + '/?view=build&tab=vault');
  await tab(p, '보관함').click();
  const review = p.locator('dialog.import-review-dialog[open]');
  const choose = async () => {
    await p.getByText('빌드 가져오기', { exact: true }).first().click();
    await p.locator('[role=dialog] input[type=file][multiple]').setInputFiles(sample);
    await review.waitFor();
    if (await review.getByTestId('import-review-1_0').count()) await review.getByTestId('import-review-1_0').click();
    await review.getByTestId('import-review-build').waitFor();
    assert.match(await review.innerText(), /트리 1\.0/);
  };
  await choose();
  await shot(p, '08-import');
  const before = await saved(p);
  await review.getByTestId('import-review-cancel').click();
  await review.waitFor({ state: 'detached' });
  assert.deepEqual((await saved(p)).savedBuilds, before.savedBuilds);
  await button(p, '가져오기 창 닫기').click();
  await button(p, '가져오기 창 닫기').waitFor({ state: 'detached' });
  await choose();
  await review.getByTestId('import-review-build').click();
  await p.locator('[role=dialog] input[type=file][multiple]').waitFor({ state: 'detached' });
  await tab(p, '보관함').click();
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.savedBuilds?.length === 1, stateKey);
  const one = (await saved(p)).savedBuilds[0].state;
  assert.equal(one.treeVersion, '1_0');
  assert.equal(one.classId, 'Ranger');
  await shot(p, '09-vault');
  const [download] = await Promise.all([p.waitForEvent('download'), button(p, '내 빌드 파일(.wlp2) 저장').click()]);
  const content = await readFile(await download.path());
  assert.deepEqual(JSON.parse(Buffer.from(content.toString().slice(5), 'base64url').toString()), one);
  await button(p, '게임용 가이드로 내보내기').click();
  await button(p, '새 파일로 저장').waitFor();
  await shot(p, '10-export');
  const [game] = await Promise.all([p.waitForEvent('download'), button(p, '새 파일로 저장').click()]);
  const guide = JSON.parse(await readFile(await game.path(), 'utf8'));
  assert.equal(guide.name, one.buildName);
  assert(guide.skills.length > 0);
  await button(p.locator('dialog[open]'), '닫기').click();
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.pobCode = text; } },
  }));
  assert(one.notes?.length);
  for (const include of [false, true]) {
    await p.evaluate(() => { window.pobCode = ''; });
    await button(p, '수첩 공유 코드 복사').click();
    const transfer = p.locator('dialog[open]');
    const notes = transfer.getByRole('checkbox', { name: /개인 메모 포함/ });
    assert.equal(await notes.isChecked(), false);
    if (include) await notes.check();
    await button(transfer, '수첩 공유 코드 복사').click();
    await transfer.waitFor({ state: 'detached' });
    const code = await p.evaluate(() => window.pobCode);
    assert.match(code, /^WLP2:/);
    const payload = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString());
    assert.equal(payload.notes, include ? one.notes : undefined);
  }
  await p.evaluate(() => { window.pobCode = ''; });
  record('Decoded share payload excludes notes by default and includes them only on explicit request');
  await button(p, 'PoB2 / pobb.in 코드 복사').click();
  await button(p, 'PoB2 코드 복사').waitFor();
  await shot(p, '20-pob2-export');
  await button(p, 'PoB2 코드 복사').click();
  await p.waitForFunction(() => !!window.pobCode);
  const pobCode = await p.evaluate(() => window.pobCode);
  assert(!pobCode.startsWith('WLP2:'));
  await p.getByLabel('통합 빌드 코드 입력').fill(pobCode);
  await button(p, '자동 인식 불러오기').click();
  await button(review, '새 슬롯에서 열기').waitFor();
  await shot(p, '21-pob2-reimport');
  await button(review, '새 슬롯에서 열기').click();
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.savedBuilds?.length === 2, stateKey);
  const roundTrip = (await saved(p)).pob2State;
  assert.equal(roundTrip.classId, one.classId);
  assert.deepEqual(roundTrip.skills.map(s => s.activeSkillId), one.skills.map(s => s.activeSkillId));
  record('PoB2 export and re-import within Ledger preserve class and active skill IDs');
  await p.close();

  p = await newPage();
  await p.goto(origin + '/?view=build&tab=vault');
  await tab(p, '보관함').click();
  await p.locator('input[accept^=".wlp2"]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'text/plain', buffer: content });
  await button(p.locator('dialog[open]'), '새 슬롯에서 열기').waitFor();
  await shot(p, '11-restore');
  await button(p.locator('dialog[open]'), '새 슬롯에서 열기').click();
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.savedBuilds?.length === 1, stateKey);
  assert.deepEqual((await saved(p)).savedBuilds[0].state, one);
  await p.reload();
  await tab(p, '보관함').click();
  assert.deepEqual((await saved(p)).savedBuilds[0].state, one);
  record('Cancelled preview, explicit 1.0 import, .build export, .wlp2 round trip in fresh profile and reload');
  await p.close();

  p = await newPage(854, 480); // 1280 × 720 display at ~150% scaling in CSS pixels
  await p.goto(origin);
  await button(p, '안내 닫기').waitFor();
  await p.getByRole('button', { name: /아직 빌드가 없어요/ }).press('Enter');
  const sampleButton = button(p, '예제 빌드 열기');
  await sampleButton.waitFor();
  assert(await p.locator('.onboarding-v2').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await shot(p, '12-small');
  await sampleButton.press('Enter');
  await button(p, '연습 빌드만 내 보관함에 저장').waitFor();
  await button(p, '체험 종료하고 원래 상태 복원').click();
  await tab(p, '보관함').click();
  await p.getByText(/내 빌드 보관함 \(0개\)/).first().waitFor();
  record('Small viewport keyboard flow restores the original empty vault');
  await p.close();

  p = await newPage();
  await p.goto(origin + '/?view=build&tab=vault');
  await p.getByText('빌드 가져오기', { exact: true }).first().click();
  const passive = { name: '소서리스 패시브 연습', ascendancy: 'Sorceress1', passives: ['lightning14'] };
  await p.locator('[role=dialog] input[type=file][multiple]').setInputFiles({
    name: 'passive.build', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(passive)),
  });
  await p.getByTestId('import-review-1_0').click();
  await p.getByTestId('import-review-build').waitFor();
  assert.match(await p.locator('dialog[open]').innerText(), /스킬 0.*실제 장비 0/);
  await shot(p, '13-passive-only');
  await p.getByTestId('import-review-build').click();
  await tab(p, '스킬').click();
  await p.getByTestId('empty-imported-skills').waitFor();
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.savedBuilds?.length === 1, stateKey);
  await p.reload();
  await tab(p, '스킬').click();
  await p.getByTestId('empty-imported-skills').waitFor();
  assert.deepEqual((await saved(p)).pob2State.skills, []);
  await shot(p, '14-no-sample');
  record('A passive-only Sorceress retains zero imported skills and zero equipment across restart');
  await p.close();

  p = await newPage();
  await p.goto(origin + '/?view=build&tab=vault');
  await p.getByText('빌드 가져오기', { exact: true }).first().click();
  const fixture = await readFile(sample);
  await p.locator('[role=dialog] input[type=file][multiple]').setInputFiles(
    ['처음.build', '나중.build'].map(name => ({ name, mimeType: 'application/json', buffer: fixture })),
  );
  const acceptPreview = async () => {
    await p.getByTestId('import-review-cancel').waitFor();
    if (await p.getByTestId('import-review-1_0').count()) await p.getByTestId('import-review-1_0').click();
    await p.getByTestId('import-review-build').click();
  };
  await acceptPreview();
  await p.getByTestId('import-review-cancel').click();
  const retry = p.getByTestId('retry-failed-imports');
  await retry.waitFor();
  assert.match(await retry.innerText(), /1개만/);
  await retry.scrollIntoViewIfNeeded();
  await shot(p, '17-batch');
  await retry.click();
  await acceptPreview();
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.savedBuilds?.length === 2, stateKey);
  record('A cancelled batch retries just the remaining file without duplicating the first');
  await p.close();

  p = await newPage();
  await p.goto(origin);
  await p.getByRole('button', { name: /아직 빌드가 없어요/ }).click();
  const original = await saved(p);
  await button(p, '예제 빌드 열기').click();
  const leaveDemo = button(p, '체험 종료하고 원래 상태 복원');
  await leaveDemo.waitFor();
  const loadDemoGuide = async () => {
    await p.getByText('빌드 가져오기', { exact: true }).first().click();
    await p.locator('[role=dialog] input[type=file][multiple]').setInputFiles(sample);
    await p.getByTestId('import-review-1_0').click();
    await p.getByTestId('import-review-guide').waitFor();
  };
  await loadDemoGuide();
  await p.getByTestId('import-review-cancel').click();
  await leaveDemo.waitFor();
  await button(p, '가져오기 창 닫기').click();
  await button(p, '가져오기 창 닫기').waitFor({ state: 'detached' });
  await loadDemoGuide();
  await p.getByTestId('import-review-guide').click();
  await p.locator('dialog.import-review-dialog').waitFor({ state: 'detached' });
  await leaveDemo.waitFor({ state: 'detached' });
  const guideName = JSON.parse(await readFile(sample, 'utf8')).name;
  await p.waitForFunction(({ key, name }) => JSON.parse(localStorage.getItem(key))?.officialBuildGuide?.name === name, { key: stateKey, name: guideName });
  await p.reload();
  await tab(p, '가이드 · 가져오기').click();
  await p.getByLabel('빌드 가이드 제목').waitFor();
  assert.equal(await p.getByLabel('빌드 가이드 제목').inputValue(), guideName);
  assert.deepEqual((await saved(p)).pob2State, original.pob2State);
  assert.deepEqual((await saved(p)).savedBuilds, original.savedBuilds);
  await p.getByLabel('빌드 가이드 제목').scrollIntoViewIfNeeded();
  await shot(p, '22-demo-guide');
  record('Cancelling keeps the practice session; opening only a real guide restores the original build and persists the guide');
  await p.close();

  p = await newPage();
  await p.goto(origin);
  await p.getByText('바닥 아이템 표시를 바꿀래요', { exact: true }).click();
  await button(p, '아이템 필터 만들기 열기').click();
  const filterKey = 'wraeclast.filter-ast-draft.v2';
  const filter = () => p.evaluate(key => JSON.parse(localStorage.getItem(key)), filterKey);
  await p.waitForFunction(key => !!localStorage.getItem(key), filterKey);
  const initialFilter = await filter();
  const example = { name: '친구가 준 필터.filter', mimeType: 'text/plain', buffer: Buffer.from('Show\n  BaseType == "Divine Orb"\n  SetFontSize 45\nHide\n  Rarity Normal') };
  await p.locator('input[accept=".filter,.txt"]').setInputFiles(example);
  await p.getByTestId('import-review-filter').waitFor();
  await p.getByTestId('import-review-cancel').click();
  await p.locator('dialog.import-review-dialog').waitFor({ state: 'detached' });
  assert.deepEqual(await filter(), initialFilter);
  await p.getByText('빌드 가져오기', { exact: true }).first().click();
  await p.locator('[role=dialog] input[type=file][multiple]').setInputFiles(example);
  await p.getByTestId('import-review-filter').waitFor();
  assert.deepEqual(await filter(), initialFilter);
  await shot(p, '23-filter-review');
  await p.getByTestId('import-review-filter').click();
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.rules.length === 2, filterKey);
  assert.deepEqual((await filter()).rules.map(r => r.action), ['Show', 'Hide']);
  const [filterFile] = await Promise.all([p.waitForEvent('download'), button(p, '.filter 다운로드').click()]);
  assert.match(await readFile(await filterFile.path(), 'utf8'), /Show[\s\S]*Divine Orb[\s\S]*Hide/);
  record('Both filter import routes preview first; cancel keeps every saved rule and download contains the accepted rules');
  await p.close();

  // Real React update controller with simulated Tauri responses. No download or installer can run.
  p = await newPage();
  const mocks = await readFile(createRequire(import.meta.url).resolve('@tauri-apps/api/mocks'), 'utf8');
  const version = JSON.parse(await readFile('package.json', 'utf8')).version;
  await p.addInitScript({ content: `(() => {
    const exports = {};
    ${mocks}
    exports.mockWindows('main');
    window.attempts = 0;
    window.starts = 0;
    window.confirmations = 0;
    exports.mockIPC((cmd, args) => {
      if (cmd === 'detect_client_log') return 'C:/Games/PoE2/logs/Client.txt';
      if (cmd === 'detect_build_planner_dir') return 'C:/Documents/My Games/Path of Exile 2/BuildPlanner';
      if (cmd === 'build_planner_dir_exists') return true;
      if (cmd === 'start_log_watcher') {
        window.starts++;
        if (args.path.includes('missing')) throw Error('테스트용 경로 오류');
        window.watched = args.path;
        return args.path;
      }
      if (cmd === 'stop_log_watcher') { window.watched = ''; return null; }
      if (cmd === 'confirm_windows_update_started') {
        if (sessionStorage.getItem('startupChecked')) return null;
        if (++window.confirmations < 3) throw Error('테스트용 일시적인 파일 잠금');
        sessionStorage.setItem('startupChecked', '1');
        return { attemptId: 'mock-startup', targetVersion: '${version}', lastStage: 'startup_confirmed',
          errorCode: null, backupPending: false };
      }
      if (cmd.startsWith('detect_')) return null;
      if (cmd === 'list_build_files') return [];
      if (cmd === 'download_and_install_update') window.attempts++;
      if (cmd === 'check_app_update') {
        if (window.offlineProbe) throw Error('테스트용 오프라인 응답');
        const mode = args.preferredMode || 'windows_portable';
        return { currentVersion: '${version}', latestVersion: '9.9.9', updateAvailable: true,
          releaseUrl: 'https://github.com/Ochichan/poe2helper/releases', publishedAt: null,
          releaseNotes: '화면 검증용 모의 응답입니다. 실제 배포 버전이 아닙니다.',
          assetName: mode === 'windows_nsis' ? 'setup.exe' : 'portable.exe', assetSize: 1024,
          assetUrl: 'https://ledger.invalid/example', expectedSha256: 'a'.repeat(64), installMode: mode,
          canAutoInstall: true, isDevBuild: false, fallbackReason: null };
      }
      throw Error('Offline fixture: ' + cmd);
    }, { shouldMockEvents: true });
  })();` });
  await p.goto(origin + '/?view=build');
  await p.locator('.version-pill-row.has-update').click();
  await button(p, '지금 업데이트 및 재시작').waitFor();
  await p.getByText('v' + version + ' 시작을 확인했습니다.', { exact: false }).waitFor();
  assert.equal(await p.evaluate(() => window.confirmations), 3);
  assert.equal(await p.getByText(/테스트용 일시적인 파일 잠금/).count(), 0);
  assert.equal(await p.evaluate(() => window.attempts), 0);
  await shot(p, '28-startup-retry-mock');
  record('Simulated Windows startup retries two temporary locks without triggering installation');
  // Keep the mode and offline screenshots independent of the startup report.
  await p.reload();
  await p.locator('.version-pill-row.has-update').click();
  await button(p, '지금 업데이트 및 재시작').waitFor();
  await p.getByText('설치 파일 · 보안 무결성 정보 보기', { exact: true }).click();
  await button(p, '설치형').click();
  await p.getByText(/다른 설치 방식으로 전환하면/).waitFor();
  assert.equal(await button(p, '지금 업데이트 및 재시작').count(), 0);
  await shot(p, '15-windows-mode-mock');
  await p.reload();
  await p.locator('.version-pill-row.has-update').click();
  await button(p, '지금 업데이트 및 재시작').waitFor();
  await p.evaluate(() => { window.offlineProbe = true; });
  await button(p, '다시 확인').click();
  await p.getByText(/테스트용 오프라인 응답/).waitFor();
  assert.equal(await button(p, '지금 업데이트 및 재시작').count(), 0);
  assert.equal(await p.evaluate(() => window.attempts), 0);
  await shot(p, '16-windows-error-mock');
  record('Simulated Windows IPC: mismatched installer blocked, portable restored on reload, stale install hidden offline');
  await p.goto(origin + '/?view=ai');
  await p.locator(input).fill('재시작 전에 이 질문을 먼저 보내고 싶어요.');
  await p.locator('.version-pill-row.has-update').click();
  const install = button(p, '지금 업데이트 및 재시작');
  await install.waitFor();
  assert(await install.isDisabled());
  const consent = p.getByRole('checkbox', { name: /초안을 버리고/ });
  await consent.check();
  assert(await install.isEnabled());
  await consent.uncheck();
  await shot(p, '18-draft-warning-mock');
  await p.keyboard.press('Escape');
  assert.match(await p.locator(input).inputValue(), /재시작/);
  record('Simulated update requires explicit draft loss consent; cancelling keeps text');
  await button(p, '설정 및 게임 연동').click();
  const start = button(p, '게임 기록 읽기 시작');
  await start.waitFor();
  assert.equal(await p.evaluate(() => window.starts), 0);
  await start.click();
  const stop = button(p, '게임 기록 읽기 중지');
  await stop.waitFor();
  assert.equal(await p.evaluate(() => window.starts), 1);
  await stop.scrollIntoViewIfNeeded();
  await shot(p, '19-connection-mock');
  const logFile = 'C:/Games/PoE2/logs/Client.txt';
  await p.getByLabel('게임 로그 파일', { exact: true }).fill('C:/missing/Client.txt');
  await button(p, '새 경로로 재연결').click();
  await p.getByText('새 경로 연결 실패 · 기존 경로 유지', { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.watched), logFile);
  assert.equal(await p.evaluate(() => localStorage.getItem('wl.logWatchPath.v1')), logFile);
  await shot(p, '24-log-reconnect-mock');
  await p.reload();
  await p.waitForFunction(path => window.watched === path, logFile);
  await button(p, '설정 및 게임 연동').click();
  await stop.click();
  await start.waitFor();
  assert.equal(await p.evaluate(() => localStorage.getItem('wl.logWatchPath.v1')), null);
  record('Simulated path detection never auto-starts; failed switch keeps the old active path across reload until explicit stop');
  assert.deepEqual(errors, []);
  await writeFile(dest + '/results.json', JSON.stringify({ browser: browser.version(), externalNetwork: false, checks, errors, firstMs }, null, 2) + '\n');
} catch (e) {
  if (p && !p.isClosed()) await shot(p, 'failure');
  throw e;
} finally {
  await browser.close();
}
