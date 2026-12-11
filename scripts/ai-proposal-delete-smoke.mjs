// Build first. Uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

const APP_STATE_KEY = 'wraeclast_ledger_state_v2';
const PROPOSALS_KEY = 'wraeclast_ai_proposals_v1';
const THREADS_KEY = 'wraeclast_ai_threads_v1';
const prompt = '다음 패시브 포인트 DPS 효율이 가장 높은 경로를 제안해 줘.';

await runOfflineBrowser(async page => {
  const readState = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), APP_STATE_KEY);
  const readProposals = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), PROPOSALS_KEY);
  const openCoach = async () => {
    await page.getByRole('navigation', { name: '주요 기능 메뉴' })
      .getByRole('button', { name: 'AI 빌드 코치', exact: true })
      .click();
  };
  const createProposal = async () => {
    const beforeIds = new Set((await readProposals()).map(proposal => proposal.id));
    const composer = page.getByRole('textbox', { name: 'AI 빌드 코치에게 질문 입력' });
    await composer.fill(prompt);
    await page.getByRole('button', { name: '전송', exact: true }).click();
    await page.waitForFunction(([key, ids]) => {
      const proposals = JSON.parse(localStorage.getItem(key) || '[]');
      return proposals.some(proposal => !ids.includes(proposal.id));
    }, [PROPOSALS_KEY, [...beforeIds]]);
    const proposal = (await readProposals()).find(candidate => !beforeIds.has(candidate.id));
    assert.ok(proposal, 'AI coach did not persist a new proposal');
    const card = page.locator(`[data-proposal-id="${proposal.id}"]`).first();
    await card.waitFor({ state: 'visible' });
    return { proposal, card };
  };
  const waitDeleted = async proposalId => {
    await page.waitForFunction(([key, id]) =>
      !JSON.parse(localStorage.getItem(key) || '[]').some(proposal => proposal.id === id),
    [PROPOSALS_KEY, proposalId]);
    assert.equal(await page.locator(`[data-proposal-id="${proposalId}"]`).count(), 0);
  };

  await openCoach();
  const initialState = await readState();

  const applied = await createProposal();
  await applied.card.getByRole('button', { name: /^(?:변경 사항 )?적용$/ }).click();
  await applied.card.getByText('적용됨', { exact: true }).waitFor();
  const afterApplied = await readState();
  assert.notDeepEqual(afterApplied.pob2State, initialState.pob2State, 'applying the proposal did not change the build');
  assert.deepEqual(afterApplied.savedBuilds, initialState.savedBuilds, 'applying a proposal replaced saved builds');

  await applied.card.getByRole('button', { name: '트리 미리보기', exact: true }).first().click();
  await openCoach();
  await applied.card.waitFor({ state: 'visible' });
  await applied.card.getByRole('button', { name: '상세 비교', exact: true }).click();
  await page.getByRole('button', { name: `제안 삭제: ${applied.proposal.titleKo}`, exact: true }).first().click();
  await waitDeleted(applied.proposal.id);
  assert.deepEqual((await readState()).pob2State, afterApplied.pob2State, 'deleting an applied proposal undid its build changes');
  assert.deepEqual((await readState()).savedBuilds, initialState.savedBuilds, 'deleting an applied proposal changed saved builds');
  assert.equal(await page.getByText(applied.proposal.titleKo, { exact: true }).count(), 0, 'proposal comparison remained selected');

  await openCoach();
  const rejected = await createProposal();
  await rejected.card.getByRole('button', { name: '기각', exact: true }).click();
  await rejected.card.getByText('기각됨', { exact: true }).waitFor();
  assert.equal((await readProposals()).find(proposal => proposal.id === rejected.proposal.id)?.status, 'rejected');
  await rejected.card.getByRole('button', { name: `제안 삭제: ${rejected.proposal.titleKo}`, exact: true }).click();
  await waitDeleted(rejected.proposal.id);

  const pending = await createProposal();
  assert.equal((await readProposals()).find(proposal => proposal.id === pending.proposal.id)?.status, 'pending');
  await pending.card.getByRole('button', { name: `제안 삭제: ${pending.proposal.titleKo}`, exact: true }).click();
  await waitDeleted(pending.proposal.id);

  const deletedIds = [applied.proposal.id, rejected.proposal.id, pending.proposal.id];
  const persistedThreads = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), THREADS_KEY);
  for (const id of deletedIds) assert.equal(JSON.stringify(persistedThreads).includes(id), false, `chat retained ${id}`);

  await page.reload();
  assert.deepEqual((await readState()).pob2State, afterApplied.pob2State, 'applied changes did not survive reload');
  assert.deepEqual((await readState()).savedBuilds, initialState.savedBuilds, 'saved builds changed after reload');
  for (const id of deletedIds) {
    assert.equal((await readProposals()).some(proposal => proposal.id === id), false, `proposal ${id} returned after reload`);
  }
  console.log('PASS AI proposal delete: pending/rejected/applied records removed, references cleaned, applied build and saved builds preserved across reload');
});
