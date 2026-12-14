#!/usr/bin/env node
// Optional real-engine acceptance probe for roadmap item 09.
// One PoB2 host loads one synthetic-safe fixture and evaluates 30 three-candidate
// sets (attack/survival/balanced) without network access or game interaction.
// Usage: POB2_TIMEOUT_MS=300000 node scripts/roadmap-gear-pob-30.mjs
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { runSequence } from './pob2-run.mjs';

const fixture = readFileSync('tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml', 'utf8');

function wand(id, spellDamage) {
  return `Item Class: Wands
Rarity: RARE
Roadmap Attack ${id}
Attuned Wand
Item Level: 82
Implicits: 0
${spellDamage}% increased Spell Damage`;
}

function helmet(id, life, allRes = 0) {
  return `Item Class: Helmets
Rarity: RARE
Roadmap Defence ${id}
Runeforged Ancestral Tiara
Item Level: 82
Energy Shield: 400
Runic Ward: 300
Implicits: 0
+50 to Intelligence
+${life} to maximum Life${allRes ? `\n+${allRes}% to all Elemental Resistances` : ''}`;
}

const sets = [];
for (let i = 0; i < 10; i += 1) {
  sets.push({
    id: `attack-${i + 1}`,
    objective: 'dps',
    candidates: [600 + i, 800 + i, 1000 + i].map((value, index) => ({
      id: `a${i + 1}-${index + 1}`,
      raw: wand(`${i + 1}-${index + 1}`, value),
      slot: 'Weapon 1',
      heuristic: value,
    })),
  });
  sets.push({
    id: `survival-${i + 1}`,
    objective: 'ehp',
    candidates: [80 + i, 120 + i, 160 + i].map((value, index) => ({
      id: `s${i + 1}-${index + 1}`,
      raw: helmet(`${i + 1}-${index + 1}`, value, 30),
      slot: 'Helmet',
      heuristic: value,
    })),
  });
  sets.push({
    id: `balanced-${i + 1}`,
    objective: 'balanced',
    candidates: [
      { life: 80 + i, res: 10 },
      { life: 120 + i, res: 20 },
      { life: 160 + i, res: 30 },
    ].map((value, index) => ({
      id: `b${i + 1}-${index + 1}`,
      raw: helmet(`${i + 1}-${index + 1}`, value.life, value.res),
      slot: 'Helmet',
      heuristic: value.life + value.res * 2,
    })),
  });
}

const candidates = sets.flatMap((set) => set.candidates);
const sequence = [
  { method: 'loadBuild', args: { xml: fixture } },
  { method: 'outputs', args: {} },
  ...candidates.map((candidate) => ({
    method: 'itemSwapPower',
    args: { raw: candidate.raw, slot: candidate.slot },
  })),
];

const started = performance.now();
const { results, stderr } = runSequence(sequence);
const elapsedMs = Math.round((performance.now() - started) * 10) / 10;
const failedCall = results.findIndex((row) => !row.ok);
if (failedCall >= 0) throw new Error(`PoB2 call ${failedCall} failed: ${results[failedCall].error ?? 'unknown error'}`);
const baseline = results[1].result;
const powers = results.slice(2).map((row) => row.result);
let cursor = 0;
const rows = sets.map((set) => {
  const measured = set.candidates.map((candidate) => {
    const power = powers[cursor++];
    const dps = Number(power?.pct?.CombinedDPS ?? 0);
    const ehp = Number(power?.pct?.TotalEHP ?? 0);
    const score = set.objective === 'dps' ? dps : set.objective === 'ehp' ? ehp : dps + ehp;
    return { id: candidate.id, heuristic: candidate.heuristic, dpsPct: dps, ehpPct: ehp, score };
  });
  const predicted = [...measured].sort((a, b) => b.heuristic - a.heuristic || a.id.localeCompare(b.id))[0];
  const exact = [...measured].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))[0];
  const bestScore = exact.score;
  const lossPct = bestScore === 0 ? 0 : Math.max(0, (bestScore - predicted.score) / Math.abs(bestScore) * 100);
  return {
    id: set.id,
    objective: set.objective,
    predicted: predicted.id,
    exact: exact.id,
    matched: predicted.id === exact.id,
    beatsBaseline: exact.score > 0,
    lossPct: Math.round(lossPct * 10000) / 10000,
    candidates: measured,
  };
});

const matched = rows.filter((row) => row.matched).length;
const beatBaseline = rows.filter((row) => row.beatsBaseline).length;
const losses = rows.map((row) => row.lossPct).sort((a, b) => a - b);
const evidence = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  fixture: 'tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml',
  engine: 'scripts/pob2-run.mjs single VM / itemSwapPower',
  syntheticOnly: true,
  setCount: rows.length,
  candidatesPerSet: 3,
  callCount: sequence.length,
  matched,
  beatBaseline,
  matchRate: matched / rows.length,
  maxLossPct: losses.at(-1) ?? 0,
  medianLossPct: losses[Math.floor(losses.length / 2)] ?? 0,
  elapsedMs,
  baseline: {
    dps: baseline?.player?.CombinedDPS ?? baseline?.player?.TotalDPS ?? null,
    ehp: baseline?.player?.TotalEHP ?? null,
  },
  hostLogTail: String(stderr).trim().split('\n').slice(-5),
  rows,
};

console.log(JSON.stringify(evidence, null, 2));
if (matched !== rows.length || beatBaseline !== rows.length) process.exitCode = 1;
