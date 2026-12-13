// Run after npm run build. Uses the Playwright setup from scripts/offline-browser.mjs.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runOfflineBrowser } from './offline-browser.mjs';

const out = process.argv[2];
if (!out) throw new Error('Usage: node scripts/coach-simulation-evidence.mjs <output-directory>');
await mkdir(out, { recursive: true });

await runOfflineBrowser(async page => {
  const app = 'wraeclast_ledger_state_v2';
  const read = key => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  const build = async () => (await read(app)).pob2State;
  const chat = page.locator('.ai-main-panel');
  const last = chat.locator('.ai-msg-assistant').last();
  const button = (parent, name) => parent.getByRole('button', { name, exact: true });
  const shot = async (locator, name) => locator.screenshot({ path: join(out, name + '.png'), animations: 'disabled' });
  const transcript = { chromium: page.context().browser().version(), goals: [], proposals: [] };
  await page.setViewportSize({ width: 1440, height: 900 });
  await button(page.getByRole('navigation', { name: '주요 기능 메뉴' }), 'AI 빌드 코치').click();
  await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.pob2State?.allocatedNodeIds?.length, app);
  await page.evaluate(() => document.fonts.ready);
  await shot(chat, 'after');
  const base = await build();
  transcript.build = { name: base.buildName, level: base.level, nodes: base.allocatedNodeIds.length };
  await page.setViewportSize({ width: 1920, height: 1280 });
  await button(chat, '스타터 자동 비교').click();
  const results = chat.getByLabel('스타터 비교 결과');
  for (const [i, goal] of ['쉽게 시작하기', '덜 죽기', '보스 잡기', '빠른 사냥'].entries()) {
    if (i) await button(results.nth(i - 1), goal).click();
    const panel = results.nth(i);
    await panel.waitFor();
    assert.equal(await button(panel, goal).getAttribute('aria-pressed'), 'true');
    const sim = (await read('wraeclast_ai_threads_v1'))[0].messages.at(-1).starterSimulation;
    assert.equal(sim.attempted, 33);
    assert.equal(sim.candidates.length, 11);
    assert.equal(await panel.locator('button.starter-row').count(), 3);
    const top = sim.candidates[0];
    assert.ok((await panel.locator('.starter-detail strong').first().innerText()).includes(top.ascendancyKo));
    transcript.goals.push({ goal, first: top.id, ranking: sim.candidates.map(c => c.id) });
    if (!i) transcript.routes = sim.candidates;
    if (i === 3) {
      await panel.getByText(/패시브 경로 비교 ·/).click();
      await panel.getByText('레벨별로 따라 하기').click();
      await shot(panel, 'paths');
    }
    assert.deepEqual(await build(), base);
  }
  assert.equal(new Set(transcript.goals.map(x => x.first)).size, 4);

  await button(chat, '내 빌드 자동 비교').click();
  const cards = last.locator('.ai-prop-card');
  await cards.nth(1).waitFor();
  assert.deepEqual(await build(), base);
  transcript.comparison = await last.locator('.ai-msg-body').innerText();
  await shot(last, 'proposals');
  for (const card of await cards.all()) {
    const id = await card.getAttribute('data-proposal-id');
    const proposal = (await read('wraeclast_ai_proposals_v1')).find(p => p.id === id);
    const deltas = proposal.deltas.filter(d => ['effectiveDps', 'overallEhp'].includes(d.key));
    await button(card, '적용').click();
    await button(card, '실행 취소').waitFor();
    const applied = await build();
    const added = applied.allocatedNodeIds.filter(n => !base.allocatedNodeIds.includes(n));
    assert.ok(added.length > 0 && added.length <= 5);
    assert.ok(added.includes(proposal.operations[0].nodeId));
    assert.deepEqual(applied.gear, base.gear);
    assert.deepEqual(applied.skills, base.skills);
    await button(card, '실행 취소').click();
    await page.waitForFunction(({ k, count }) => JSON.parse(localStorage.getItem(k)).pob2State.allocatedNodeIds.length === count,
      { k: app, count: base.allocatedNodeIds.length });
    assert.deepEqual(await build(), base);
    transcript.proposals.push({ title: proposal.titleKo, added, deltas, undoRestoredOriginal: true });
  }
  await writeFile(join(out, 'results.json'), JSON.stringify(transcript, null, 2) + '\n');
  console.log('PASS four ranked goals, unchanged input, two independent applies, exact undo after each');
});
