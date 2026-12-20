// Build first. Uses the same Playwright setup as guide-smoke.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runOfflineBrowser } from './offline-browser.mjs';
import { EXTERNAL_BUILD_CORPUS } from '../tests/fixtures/official-build/external-corpus.ts';

const includeSynthetic = process.env.EXTERNAL_GUIDE_CORPUS_INCLUDE_SYNTHETIC === '1';
const corpus = EXTERNAL_BUILD_CORPUS.filter(entry => includeSynthetic || entry.kind === 'published-build');
const downloads = await Promise.all(corpus.map(async entry => {
  const response = await fetch(entry.url);
  assert.equal(response.status, 200, `${entry.id}: ${entry.url}`);
  const raw = await response.text();
  assert.equal(createHash('sha256').update(raw).digest('hex'), entry.sha256, `${entry.id}: SHA-256`);
  return { entry, raw, source: JSON.parse(raw) };
}));

for (let offset = 0; offset < downloads.length; offset += 8) {
  const batch = downloads.slice(offset, offset + 8);
  await runOfflineBrowser(async page => {
    const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
    await nav.getByRole('button', { name: /^빌드/ }).click();
    await page.getByRole('tab', { name: '.build 가이드', exact: true }).click();

    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('wraeclast_ledger_state_v2')));
    const before = await state();
    const preservedKeys = ['pob2State', 'savedBuilds', 'aiSettings', 'clientLanguage', 'savedRegexSlots', 'buildPlannerDir'];
    const filePicker = page.getByText('PC 파일 열기', { exact: true }).locator('input[type="file"]');

    for (const { entry, raw, source } of batch) {
      console.log(`CHECK ${entry.id}`);
      await filePicker.setInputFiles({
        name: `${entry.id}.build`,
        mimeType: 'application/json',
        buffer: Buffer.from(raw),
      });
      await page.getByRole('button', { name: '가이드 열기', exact: true }).click();
      await page.waitForFunction(expected => [...document.querySelectorAll('input')].some(input => input.value === expected), source.name);
      assert.equal(await page.getByLabel('빌드 가이드 제목').inputValue(), source.name, `${entry.id}: imported name`);
      assert.equal(await page.getByLabel('저자').inputValue(), source.author ?? '', `${entry.id}: imported author`);
      assert.equal(await page.getByLabel('전직 ID').inputValue(), source.ascendancy ?? '', `${entry.id}: imported ascendancy`);

      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: '.build 저장', exact: true }).click();
      const exported = JSON.parse(await readFile(await (await downloadEvent).path(), 'utf8'));
      assert.deepEqual(exported, source, `${entry.id}: UI import/export changed the JSON value`);
    }

    const after = await state();
    for (const key of preservedKeys) assert.deepEqual(after[key], before[key], `app setting changed: ${key}`);
  });
}

console.log(`PASS external .build UI corpus: ${downloads.length} files round-trip losslessly; user settings preserved`);
