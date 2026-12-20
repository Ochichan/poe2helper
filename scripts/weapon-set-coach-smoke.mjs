// Run after npm run build. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

const APP_STATE_KEY = 'wraeclast_ledger_state_v2';
const PROPOSALS_KEY = 'wraeclast_ai_proposals_v1';

await runOfflineBrowser(async page => {
  const readBuild = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)).pob2State, APP_STATE_KEY);
  const readProposals = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), PROPOSALS_KEY);

  await page.getByRole('navigation', { name: '주요 기능 메뉴' })
    .getByRole('button', { name: 'AI 빌드 코치', exact: true })
    .click();
  const composer = page.getByRole('textbox', { name: 'AI 빌드 코치에게 질문 입력' });
  // The first-run example receives its starting path after the tree bundle has loaded.
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.pob2State?.allocatedNodeIds?.length > 0, APP_STATE_KEY);
  const before = await readBuild();
  const beforeShared = [...before.allocatedNodeIds].sort();
  const beforeSet1 = [...(before.weaponSetNodes?.set1 ?? [])].sort();
  const beforeSet2 = [...(before.weaponSetNodes?.set2 ?? [])].sort();

  await composer.fill('무기 I는 그대로 두고 무기 II만 DPS 우선으로 24포인트 이내에서 강화해 줘. 환불 0포인트.');
  await page.getByRole('button', { name: '전송', exact: true }).click();

  const proposalCard = page.locator('[data-proposal-id]').filter({ hasText: '무기 II 패시브 최적화' }).first();
  try {
    await proposalCard.waitFor({ state: 'visible', timeout: 20_000 });
  } catch (error) {
    const transcript = await page.getByLabel('AI 대화 내용').innerText();
    throw new Error(`offline coach produced no concrete Set II proposal:\n${transcript}`, { cause: error });
  }
  const proposalText = await proposalCard.innerText();
  assert.match(proposalText, /일반 추가 지출 \d+P/);
  assert.match(proposalText, /무기 I/);
  assert.match(proposalText, /무기 II/);
  assert.match(proposalText, /DPS 전 → 후/);

  const proposals = await readProposals();
  const proposal = proposals.find(candidate => candidate.titleKo === '무기 II 패시브 최적화');
  assert.ok(proposal, 'offline coach did not persist a Set II proposal');
  assert.ok(proposal.operations.length > 0, 'Set II proposal has no concrete operations');
  assert.ok(
    proposal.operations.every(operation =>
      operation.kind !== 'allocate_node_path' && operation.kind !== 'unallocate_node'
        ? true
        : operation.scope === 'set2'),
    'scoped planner emitted a passive operation outside Set II',
  );
  assert.equal(proposal.weaponSetComparison.scope, 'set2');
  assert.equal(proposal.weaponSetComparison.set1.before.dps, proposal.weaponSetComparison.set1.after.dps);

  const apply = proposalCard.getByRole('button', { name: /^(?:변경 사항 )?적용$/ }).first();
  await apply.click();
  await proposalCard.getByText('적용됨', { exact: true }).waitFor();

  const after = await readBuild();
  assert.deepEqual([...after.allocatedNodeIds].sort(), beforeShared, 'shared passive ownership changed');
  assert.deepEqual([...(after.weaponSetNodes?.set1 ?? [])].sort(), beforeSet1, 'Set I branch changed');
  assert.notDeepEqual([...(after.weaponSetNodes?.set2 ?? [])].sort(), beforeSet2, 'Set II branch did not change');

  const afterSet2 = [...(after.weaponSetNodes?.set2 ?? [])].sort();
  await page.reload();
  const persisted = await readBuild();
  assert.deepEqual([...(persisted.weaponSetNodes?.set1 ?? [])].sort(), beforeSet1);
  assert.deepEqual([...(persisted.weaponSetNodes?.set2 ?? [])].sort(), afterSet2);

  console.log(
    `PASS weapon-set coach: ${proposal.operations.length} scoped operations; shared ${beforeShared.length} unchanged; ` +
    `Set I ${beforeSet1.length} unchanged; Set II ${beforeSet2.length} -> ${afterSet2.length}; approval survived reload.`,
  );
});
