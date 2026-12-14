import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyBuildProposal, createVerifiedProposal, previewProposalOnState } from '../src/ai/proposalEngine';
import { pathMetrics } from '../src/ai/verifiedPath';
import { createBlankWorkstationBuild } from '../src/engine/buildPresetEngine';
import { calculationEvidence, currentResults, preciseSummary } from '../src/engine/calculationEvidence';
import { evaluatePin, locateCell, type SheetTarget } from '../src/engine/pinnedCalculation';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { PobCalcsSheet, PobOutputs, PobPreciseView } from '../src/types/pobPrecise';

const load = (name: string) => JSON.parse(readFileSync('public/data/pob2/1_0/poe2-' + name + '.json', 'utf8'));
const bundle: LoadedPob2Bundle = { tree: load('tree'), gems: load('gems'), socketables: load('socketables') };
const base = createBlankWorkstationBuild(bundle.tree, 'Monk');
const out: PobOutputs = {
  mainSkill: { socketGroup: 1, name: 'Siphoning Strike', isMinion: false },
  player: { CombinedDPS: 13.3, TotalEHP: 1500, SpiritUnreserved: 0 },
  fullDps: null,
  socketGroups: [],
  minion: null,
  weaponSet: 3,
  warnings: [],
  notCounted: [],
};
const view: PobPreciseView = {
  engine: 'pob2',
  available: true,
  state: 'ready',
  outputs: out,
  stale: false,
  summary: null,
  loadWarnings: [],
  error: null,
  calcMs: 1,
  pobCommit: 'test',
  epoch: 3,
  revision: 'live',
  calculationTreeVersion: '1_0',
};
const improved = { ...out, player: { CombinedDPS: 26.6, TotalEHP: 1350 } };
const buildProposal = () =>
  createVerifiedProposal(
    bundle,
    base,
    'Test',
    'Measured',
    [{ kind: 'set_notes', notes: 'checked' }],
    pathMetrics(out, improved),
    'test',
  );
describe('1.0 measurement, proposal and stale-edit boundaries', () => {
  it.each(['calculating', 'error', 'idle', 'unavailable'] as const)('hides retained output during %s', (state) => {
    const pending = { ...view, state };
    expect(preciseSummary(pending)).toBeNull();
    expect(calculationEvidence(base, bundle.tree, pending).revision).toBeNull();
  });
  it('drops a stale revision even if the prior VM was ready', () => {
    expect(currentResults({ ...view, stale: true })).toBeNull();
    expect(calculationEvidence(base, bundle.tree, { ...view, stale: true }).status).toBe('stale');
  });
  it('keeps the engine, revision, mode, real zero and third set', () => {
    expect(calculationEvidence(base, bundle.tree, view)).toMatchObject({
      weaponSet: 3,
      revision: 'live',
      mode: 'EFFECTIVE',
      engineCommit: 'test',
    });
    expect(preciseSummary(view)).toMatchObject({ combinedDps: 13.3, freeSpirit: 0, fullDps: null });
  });
  it('uses the minion for DPS and the player for EHP', () => {
    const output = { ...out, mainSkill: { ...out.mainSkill, isMinion: true }, minion: { CombinedDPS: 17 } };
    expect(preciseSummary({ ...view, outputs: output })).toMatchObject({ combinedDps: 17, ehp: 1500 });
    expect(pathMetrics(output, { ...output, minion: { CombinedDPS: 34 } })[0].deltaPct).toBe(100);
  });
  it('never falls back to player DPS for an unknown minion', () => {
    expect(
      preciseSummary({ ...view, outputs: { ...out, mainSkill: { ...out.mainSkill, isMinion: true } } })
        ?.combinedDps,
    ).toBeNull();
  });
  it('retains a survival loss alongside the attack gain', () => {
    expect(pathMetrics(out, improved).map((d) => d.deltaPct)).toEqual([100, -10]);
  });
  it.each([
    { weaponSet: 1 as const },
    { mainSkill: { ...out.mainSkill, socketGroup: 2 } },
    { mainSkill: { ...out.mainSkill, isMinion: true } },
    { mainSkill: { ...out.mainSkill, name: 'other' } },
    { player: { CombinedDPS: 2, TotalEHP: null } },
    { player: { CombinedDPS: NaN, TotalEHP: 10 } },
  ])('rejects incomparable metrics %#', (patch) => {
    expect(() => pathMetrics(out, { ...out, ...patch })).toThrow();
  });
  it('previews and applies the measured change without mutating the original', () => {
    const copy = structuredClone(base);
    const p = buildProposal();
    expect(previewProposalOnState(bundle, base, p).deltas).toEqual(p.deltas);
    expect(applyBuildProposal(bundle, base, p).nextState).toEqual(p.simulatedState);
    expect(base).toEqual(copy);
  });
  it('rejects a deserialized measurement even if it claims a commit', () => {
    expect(applyBuildProposal(bundle, base, structuredClone(buildProposal())).ok).toBe(false);
  });
  it('rejects a changed item or build before apply', () => {
    expect(applyBuildProposal(bundle, { ...base, level: base.level + 1 }, buildProposal()).stale).toBe(true);
  });
  it('rejects a mutated measured result', () => {
    const p = buildProposal();
    p.simulatedState!.level++;
    expect(applyBuildProposal(bundle, base, p).ok).toBe(false);
  });
  it('rejects a mutated operation', () => {
    const p = buildProposal();
    p.operations = [];
    expect(applyBuildProposal(bundle, base, p).ok).toBe(false);
  });
  it('does not apply a rejected proposal', () => {
    expect(applyBuildProposal(bundle, base, { ...buildProposal(), status: 'rejected' }).ok).toBe(false);
  });
});

const skill = { socketGroup: 1, name: 'Siphoning Strike', part: null, statSet: null };
const target = {
  section: 'Damage',
  sub: 'Hit',
  row: 'Skill DPS',
  column: 0,
  skill,
  activeSkill: null,
} as SheetTarget;
function sheet(labels: string[]) {
  return {
    skill,
    buffMode: 'UNBUFFED',
    sections: [
      {
        id: 'Damage',
        subSections: [
          {
            label: 'Hit',
            rows: labels.map((label, i) => ({ label, cells: [{ text: '53.2', breakdownId: 100 + i }] })),
          },
        ],
      },
    ],
  } as unknown as PobCalcsSheet;
}
it('resolves each new breakdown ID by its unique field, never by a previous session ID', async () => {
  expect(locateCell(sheet(['Skill DPS', 'Skill DPS']), target)).toBeNull();
  expect(locateCell(sheet(['Other']), target)).toBeNull();
  const call = async <R>(name: string, args?: unknown) => {
    if (name === 'calcsBreakdown') expect(args).toEqual({ id: 101 });
    return (name === 'calcsSheet' ? sheet(['Other', 'Skill DPS']) : {}) as R;
  };
  expect(await evaluatePin({ target, title: 'Skill DPS', mode: 'UNBUFFED' })(call)).toMatchObject({
    value: '53.2',
  });
  await expect(evaluatePin({ target, title: 'Skill DPS', mode: 'EFFECTIVE' })(call)).rejects.toThrow('조건');
});

it('returns the same measured facts through wl and the coach, including minion and zero values', async () => {
  const { AGENT_COMMANDS } = await import('../src/agent/commands');
  const { executeAiTool } = await import('../src/ai/toolRegistry');
  const precise = AGENT_COMMANDS.find((cmd) => cmd.name === 'build.precise.get')!;
  expect(precise.mutates).toBe(false);
  for (const isMinion of [true, false]) {
    const measured = {
      ...view,
      outputs: { ...out, mainSkill: { ...out.mainSkill, isMinion }, minion: { CombinedDPS: 37 } },
    };
    const store = {
      pob2State: base,
      pob2Bundle: bundle,
      pobPrecise: { view: measured },
    } as unknown as import('../src/store/useAppStore').AppStore;
    const cli = await precise.run({}, { store: () => store } as import('../src/agent/protocol').AgentContext);
    const coach = executeAiTool('get_calcs_breakdown', {}, store);
    const expected = {
      evidence: calculationEvidence(base, bundle.tree, measured),
      metrics: preciseSummary(measured),
    };
    expect(cli).toMatchObject(expected);
    expect(coach.data).toMatchObject(expected);
  }
});

it('loads both full XML states before a 1.0 path proposal and refuses changes while measuring', async () => {
  const { setPob2Transport } = await import('../src/services/pob2Bridge');
  const { executeAiToolAsync } = await import('../src/ai/toolRegistry');
  const { parsePob2Xml } = await import('../src/engine/pob2XmlCodec');
  const xml = readFileSync('docs/evidence/1.0-readiness/pob025-siphoning-strike.xml', 'utf8');
  const state = parsePob2Xml(xml, bundle)!;
  const start = bundle.tree.classes.find((c) => c.id === state.classId)!.startNodeId;
  const nodeId = bundle.tree.nodes[start].adj.find((n) => bundle.tree.nodes[n].kind !== 'start')!;
  const operations = [{ kind: 'allocate_node_path', nodeId }];
  let live = state;
  const loads: string[] = [];
  setPob2Transport({
    status: async () => {
      throw new Error('unused');
    },
    call: async (method, args) => {
      if (method === 'loadBuild') {
        loads.push(JSON.parse(args).xml);
        return JSON.stringify({ ok: true, result: { warnings: [] } });
      }
      expect(method).toBe('outputs');
      if (loads.length === 4) live = { ...state, level: 1 };
      return JSON.stringify({ ok: true, result: loads.length % 2 ? out : improved });
    },
  });
  try {
    const store = {
      pob2State: state,
      pob2Bundle: bundle,
      pobPrecise: { view, withBuild: () => {} },
      getCurrentPob2State: () => live,
    } as unknown as import('../src/store/useAppStore').AppStore;
    const result = await executeAiToolAsync('propose_build_changes', { operations }, store);
    expect(result.ok, result.summaryKo).toBe(true);
    expect(loads).toHaveLength(2);
    expect(loads[1]).not.toEqual(loads[0]);
    const next = applyBuildProposal(bundle, state, result.createdProposal!).nextState!;
    expect(next.allocatedNodeIds).toContain(nodeId);
    const stale = await executeAiToolAsync('propose_build_changes', { operations }, store);
    expect(stale.ok).toBe(false);
    expect(stale.createdProposal).toBeUndefined();
  } finally {
    setPob2Transport(null);
  }
});
