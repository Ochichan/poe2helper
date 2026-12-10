// Compare local PoB2 share-code files with a real browser import, reload and export.
// Example: PLAYWRIGHT_MODULE=... node scripts/pob2-roundtrip-smoke.mjs /path/to/build.txt
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { inflateSync } from 'node:zlib';
import { runOfflineBrowser } from './offline-browser.mjs';
import { runSequence } from './pob2-run.mjs';

const files = process.argv.slice(2);
assert.ok(files.length, 'Pass one or more local files containing a PoB2 share code');
const inflate = code => inflateSync(Buffer.from(code.trim(), 'base64url')).toString('utf8');
const failures = [];

await runOfflineBrowser(async page => {
  const vault = async () => {
    await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '보관함', exact: true }).click();
  };
  for (const file of files) {
    const code = readFileSync(file, 'utf8').trim();
    await vault();
    const input = page.getByLabel('통합 빌드 코드 입력');
    await input.fill(code);
    await page.getByRole('button', { name: '자동 인식 불러오기' }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="통합 빌드 코드 입력"]').value === '');
    await page.reload();
    await vault();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => { window.copiedBuildCode = text; } },
      });
    });
    await page.getByRole('button', { name: 'PoB2 / pobb.in 코드 복사', exact: true }).click();
    const copied = await page.waitForFunction(() => window.copiedBuildCode);
    const xml = inflate(await copied.jsonValue());
    const { results } = runSequence([inflate(code), xml].flatMap(xml => [
      { method: 'loadBuild', args: { xml } }, { method: 'outputs' },
    ]));
    for (const call of results) assert.ok(call.ok, call.error);
    const source = results[1].result;
    const restored = results[3].result;
    const name = basename(file);
    const mismatches = [];
    for (const group of ['player', 'minion']) {
      const a = source[group] ?? {}, b = restored[group] ?? {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const x = a[key], y = b[key];
        if (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x))) continue;
        if (x !== y) mismatches.push(group + '.' + key);
      }
    }
    if (source.mainSkill.name !== restored.mainSkill.name) mismatches.push('mainSkill.name');
    if (source.fullDps?.combinedDPS !== restored.fullDps?.combinedDPS) mismatches.push('fullDps.combinedDPS');
    console.log(JSON.stringify({ name, original: source.mainSkill.name, restored: restored.mainSkill.name,
      originalDPS: source.player.CombinedDPS, restoredDPS: restored.player.CombinedDPS,
      playerFields: Object.keys(source.player).length, mismatches }));
    if (mismatches.length) failures.push(name);
  }
});
assert.deepEqual(failures, [], 'These builds changed after import, reload and re-export');
