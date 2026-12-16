/**
 * Structured PoE 2 1.0 Party Aura/Curse/Mark/Banner Catalog &
 * Solo vs Party Buff-Injection Simulation Engine (WP-25).
 */

export type PartyRoleId = 'carry' | 'aurabot' | 'cursebot' | 'tank_banner' | 'culler' | 'boss_killer';
export type PartyBuffCategory = 'aura' | 'curse' | 'mark' | 'banner' | 'debuff';

export interface PartyBuffDef {
  id: string;
  nameKo: string;
  nameEn: string;
  category: PartyBuffCategory;
  spiritCost: number;
  /** Approximate multiplicative DPS impact on a matched carry when active (1.0 = neutral). */
  dpsMultiplier: number;
  /** Approximate EHP / MaxHit survival multiplier (1.0 = neutral). */
  ehpMultiplier: number;
  /** Additional flat elemental/chaos resist granted to allies. */
  allyEleResPct?: number;
  allyMaxEleResPct?: number;
  /** Ready-to-inject PoB2 custom modifier line for exact VM config evaluation. */
  pob2CustomModLine: string;
  damageScope: 'all' | 'elemental' | 'physical' | 'chaos' | 'attack' | 'spell';
}

export interface PartyMemberSetup {
  id: string;
  name: string;
  role: PartyRoleId;
  buffIds: string[];
  curseLimit?: number;
  auraEffectPct?: number;
  spiritBudget?: number;
}

export interface PartySynergyConflict {
  severity: 'error' | 'warning';
  kind: 'duplicate_aura' | 'curse_limit_exceeded' | 'duplicate_mark' | 'missing_role' | 'spirit_overflow';
  messageKo: string;
}

export interface PartyMemberSpiritSummary {
  memberId: string;
  name: string;
  spiritReserved: number;
  spiritBudget: number | null;
  overflow: boolean;
}

export interface PartySimulationResult {
  soloDps: number;
  partyDps: number;
  dpsGainPct: number;
  soloEhp: number;
  partyEhp: number;
  ehpGainPct: number;
  soloMaxHit: number;
  partyMaxHit: number;
  maxHitGainPct: number;
  allyEleResBonusPct: number;
  allyFireResBonusPct: number;
  allyColdResBonusPct: number;
  allyLightningResBonusPct: number;
  allyMaxResBonusPct: number;
  allyFireMaxResBonusPct: number;
  allyColdMaxResBonusPct: number;
  allyLightningMaxResBonusPct: number;
  totalSpiritReserved: number;
  memberSpiritSummaries: PartyMemberSpiritSummary[];
  activeBuffs: PartyBuffDef[];
  conflicts: PartySynergyConflict[];
  pob2CustomModLines: string[];
}

export const PARTY_ROLE_LABELS_KO: Record<PartyRoleId, string> = {
  carry: '메인 딜러 (Carry)',
  aurabot: '오라 서포터 (Aurabot)',
  cursebot: '저주·디버프 서포터 (Cursebot)',
  tank_banner: '탱커 · 깃발 (Banner/Tank)',
  culler: '희귀도 마무리기 (MF Culler)',
  boss_killer: '보스 전담 (Boss Killer)',
};

export const PARTY_BUFF_CATALOG_10: readonly PartyBuffDef[] = [
  {
    id: 'sceptre-malice',
    nameKo: '악의 (셉터 오라)',
    nameEn: 'Malice (Sceptre Presence)',
    category: 'aura',
    spiritCost: 0,
    dpsMultiplier: 1.18,
    ehpMultiplier: 1.0,
    pob2CustomModLine: '18% more Critical Hit Chance',
    damageScope: 'all',
  },
  {
    id: 'sceptre-discipline',
    nameKo: '단련 (셉터 보호막 오라)',
    nameEn: 'Discipline (Sceptre Presence)',
    category: 'aura',
    spiritCost: 0,
    dpsMultiplier: 1.0,
    ehpMultiplier: 1.24,
    pob2CustomModLine: '+350 to maximum Energy Shield',
    damageScope: 'all',
  },
  {
    id: 'sceptre-purity-fire',
    nameKo: '화염의 순수함 (셉터)',
    nameEn: 'Purity of Fire',
    category: 'aura',
    spiritCost: 0,
    dpsMultiplier: 1.0,
    ehpMultiplier: 1.15,
    allyEleResPct: 28,
    allyMaxEleResPct: 3,
    pob2CustomModLine: '+28% to Fire Resistance\n+3% to maximum Fire Resistance',
    damageScope: 'all',
  },
  {
    id: 'sceptre-purity-ice',
    nameKo: '냉기의 순수함 (셉터)',
    nameEn: 'Purity of Ice',
    category: 'aura',
    spiritCost: 0,
    dpsMultiplier: 1.0,
    ehpMultiplier: 1.15,
    allyEleResPct: 28,
    allyMaxEleResPct: 3,
    pob2CustomModLine: '+28% to Cold Resistance\n+3% to maximum Cold Resistance',
    damageScope: 'all',
  },
  {
    id: 'sceptre-purity-lightning',
    nameKo: '번개의 순수함 (셉터)',
    nameEn: 'Purity of Lightning',
    category: 'aura',
    spiritCost: 0,
    dpsMultiplier: 1.0,
    ehpMultiplier: 1.15,
    allyEleResPct: 28,
    allyMaxEleResPct: 3,
    pob2CustomModLine: '+28% to Lightning Resistance\n+3% to maximum Lightning Resistance',
    damageScope: 'all',
  },
  {
    id: 'ally-damage-presence',
    nameKo: '전방 아군 피해/공속 증폭 (셉터)',
    nameEn: 'Allies in Presence Deal Increased Damage & Speed',
    category: 'aura',
    spiritCost: 0,
    dpsMultiplier: 1.25,
    ehpMultiplier: 1.0,
    pob2CustomModLine: '50% increased Damage\n15% increased Attack and Cast Speed',
    damageScope: 'all',
  },
  {
    id: 'curse-flammability',
    nameKo: '인화성 저주',
    nameEn: 'Flammability',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.28,
    ehpMultiplier: 1.0,
    pob2CustomModLine: 'Nearby Enemies have -32% to Fire Resistance',
    damageScope: 'elemental',
  },
  {
    id: 'curse-conductivity',
    nameKo: '전도성 저주',
    nameEn: 'Conductivity',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.28,
    ehpMultiplier: 1.0,
    pob2CustomModLine: 'Nearby Enemies have -32% to Lightning Resistance',
    damageScope: 'elemental',
  },
  {
    id: 'curse-hypothermia',
    nameKo: '동상 저주',
    nameEn: 'Hypothermia',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.28,
    ehpMultiplier: 1.0,
    pob2CustomModLine: 'Nearby Enemies have -32% to Cold Resistance',
    damageScope: 'elemental',
  },
  {
    id: 'curse-despair',
    nameKo: '절망 저주',
    nameEn: 'Despair',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.3,
    ehpMultiplier: 1.0,
    pob2CustomModLine: 'Nearby Enemies have -28% to Chaos Resistance',
    damageScope: 'chaos',
  },
  {
    id: 'curse-vulnerability',
    nameKo: '취약성 저주',
    nameEn: 'Vulnerability',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.22,
    ehpMultiplier: 1.0,
    pob2CustomModLine: 'Nearby Enemies have 20% reduced Armour',
    damageScope: 'physical',
  },
  {
    id: 'curse-enfeeble',
    nameKo: '쇠약화 저주 (방어)',
    nameEn: 'Enfeeble',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.0,
    ehpMultiplier: 1.22,
    pob2CustomModLine: 'Nearby Enemies deal 18% less Damage',
    damageScope: 'all',
  },
  {
    id: 'curse-tempchains',
    nameKo: '시간의 사슬 저주 (방어)',
    nameEn: 'Temporal Chains',
    category: 'curse',
    spiritCost: 60,
    dpsMultiplier: 1.05,
    ehpMultiplier: 1.2,
    pob2CustomModLine: 'Nearby Enemies have 20% less Action Speed',
    damageScope: 'all',
  },
  {
    id: 'mark-snipers',
    nameKo: '저격수의 징표',
    nameEn: "Sniper's Mark",
    category: 'mark',
    spiritCost: 0,
    dpsMultiplier: 1.16,
    ehpMultiplier: 1.0,
    pob2CustomModLine: '+30% to Critical Damage Bonus',
    damageScope: 'all',
  },
  {
    id: 'mark-voltaic',
    nameKo: '전압 징표',
    nameEn: 'Voltaic Mark',
    category: 'mark',
    spiritCost: 0,
    dpsMultiplier: 1.15,
    ehpMultiplier: 1.0,
    pob2CustomModLine: '15% more Damage with Hits against Shocked Enemies',
    damageScope: 'elemental',
  },
  {
    id: 'banner-war',
    nameKo: '전쟁 깃발',
    nameEn: 'War Banner',
    category: 'banner',
    spiritCost: 30,
    dpsMultiplier: 1.18,
    ehpMultiplier: 1.0,
    pob2CustomModLine: '18% more Attack Damage',
    damageScope: 'attack',
  },
  {
    id: 'banner-defiance',
    nameKo: '저항의 깃발',
    nameEn: 'Defiance Banner',
    category: 'banner',
    spiritCost: 30,
    dpsMultiplier: 1.0,
    ehpMultiplier: 1.25,
    allyEleResPct: 15,
    pob2CustomModLine: '30% more Armour and Evasion Rating\n+15% to all Elemental Resistances',
    damageScope: 'all',
  },
  {
    id: 'debuff-shock-exposure',
    nameKo: '감전(20%) + 원소 노출(-20%)',
    nameEn: 'Shock 20% + Elemental Exposure -20%',
    category: 'debuff',
    spiritCost: 0,
    dpsMultiplier: 1.38,
    ehpMultiplier: 1.0,
    pob2CustomModLine: 'Enemies take 20% increased Damage\nNearby Enemies have -20% to all Elemental Resistances',
    damageScope: 'elemental',
  },
];

function scaleCustomModLine(line: string, scale: number): string {
  if (Math.abs(scale - 1) < 1e-6) return line;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (_match, sign: string, numStr: string) => {
    const scaled = Math.round(Number(numStr) * scale);
    return `${sign}${scaled}`;
  });
}

const BUFF_BY_ID = new Map(PARTY_BUFF_CATALOG_10.map((b) => [b.id, b]));

export function simulatePartySynergy(input: {
  soloDps: number;
  soloEhp: number;
  soloMaxHit: number;
  members: readonly PartyMemberSetup[];
}): PartySimulationResult {
  const { soloDps, soloEhp, soloMaxHit, members } = input;
  const conflicts: PartySynergyConflict[] = [];
  const seenBuffs = new Map<string, string[]>();
  const auraEffectByBuffId = new Map<string, number>();
  const activeUniqueIds = new Set<string>();
  const activeCurses = new Set<string>();
  const activeMarks = new Set<string>();
  let maxCurseLimit = 1;
  const memberSpiritSummaries: PartyMemberSpiritSummary[] = [];
  let totalSpiritReserved = 0;

  for (const m of members) {
    if (typeof m.curseLimit === 'number' && m.curseLimit > maxCurseLimit) {
      maxCurseLimit = m.curseLimit;
    }
    const memberAuraPct = typeof m.auraEffectPct === 'number' ? Math.max(0, Math.min(200, m.auraEffectPct)) : 0;
    let memberSpirit = 0;
    const seenOnMember = new Set<string>();
    for (const id of m.buffIds) {
      const def = BUFF_BY_ID.get(id);
      if (!def) continue;
      if (!seenOnMember.has(id)) {
        seenOnMember.add(id);
        memberSpirit += def.spiritCost;
      }
      const owners = seenBuffs.get(id) ?? [];
      owners.push(m.name);
      seenBuffs.set(id, owners);
      if (def.category === 'aura') {
        const prev = auraEffectByBuffId.get(id) ?? 0;
        if (memberAuraPct > prev) auraEffectByBuffId.set(id, memberAuraPct);
      }
      activeUniqueIds.add(id);
      if (def.category === 'curse') activeCurses.add(id);
      if (def.category === 'mark') activeMarks.add(id);
    }
    totalSpiritReserved += memberSpirit;
    const budget = typeof m.spiritBudget === 'number' && Number.isFinite(m.spiritBudget) && m.spiritBudget >= 0 ? m.spiritBudget : null;
    const overflow = budget !== null && memberSpirit > budget;
    memberSpiritSummaries.push({
      memberId: m.id,
      name: m.name,
      spiritReserved: memberSpirit,
      spiritBudget: budget,
      overflow,
    });
    if (overflow && budget !== null) {
      conflicts.push({
        severity: 'error',
        kind: 'spirit_overflow',
        messageKo: `${m.name}의 정신력 예약(${memberSpirit})이 가용 정신력(${budget})을 ${memberSpirit - budget} 초과했습니다.`,
      });
    }
  }

  for (const [id, owners] of seenBuffs) {
    if (owners.length > 1) {
      const def = BUFF_BY_ID.get(id)!;
      const dupDetail = def.spiritCost > 0 ? '1회만 적용 · 정신력 절약 가능' : '1회만 적용 · 셉터/스킬 슬롯 중복';
      conflicts.push({
        severity: 'warning',
        kind: 'duplicate_aura',
        messageKo: `"${def.nameKo}" 버프가 ${owners.join(', ')} 간 중복 적용됩니다 (${dupDetail}).`,
      });
    }
  }
  if (activeCurses.size > maxCurseLimit) {
    conflicts.push({
      severity: 'error',
      kind: 'curse_limit_exceeded',
      messageKo: `파티 저주 ${activeCurses.size}개가 최대 저주 한도(${maxCurseLimit}개)를 초과해 서로 덮어씁니다.`,
    });
  }
  if (activeMarks.size > 1) {
    conflicts.push({
      severity: 'warning',
      kind: 'duplicate_mark',
      messageKo: `징표 ${activeMarks.size}개가 동시 설정되어 있습니다 (대상당 징표 1개만 유지).`,
    });
  }

  let dpsMult = 1;
  let ehpMult = 1;
  let fireResBonus = 0;
  let coldResBonus = 0;
  let lightningResBonus = 0;
  let fireMaxResBonus = 0;
  let coldMaxResBonus = 0;
  let lightningMaxResBonus = 0;
  const activeBuffs: PartyBuffDef[] = [];
  const pob2CustomModLines: string[] = [];

  let cursesApplied = 0;
  let marksApplied = 0;

  for (const id of activeUniqueIds) {
    const def = BUFF_BY_ID.get(id)!;
    if (def.category === 'curse') {
      if (cursesApplied >= maxCurseLimit) continue;
      cursesApplied += 1;
    }
    if (def.category === 'mark') {
      if (marksApplied >= 1) continue;
      marksApplied += 1;
    }
    activeBuffs.push(def);

    const auraPct = def.category === 'aura' ? (auraEffectByBuffId.get(id) ?? 0) : 0;
    const scale = def.category === 'aura' ? 1 + auraPct / 100 : 1;
    pob2CustomModLines.push(
      ...def.pob2CustomModLine.split('\n').map((line) => scaleCustomModLine(line, scale)),
    );
    dpsMult *= 1 + (def.dpsMultiplier - 1) * scale;
    ehpMult *= 1 + (def.ehpMultiplier - 1) * scale;
    const isFireOnly = /Fire Resistance/i.test(def.pob2CustomModLine) && !/all Elemental/i.test(def.pob2CustomModLine);
    const isColdOnly = /Cold Resistance/i.test(def.pob2CustomModLine) && !/all Elemental/i.test(def.pob2CustomModLine);
    const isLightOnly = /Lightning Resistance/i.test(def.pob2CustomModLine) && !/all Elemental/i.test(def.pob2CustomModLine);
    if (def.allyEleResPct) {
      const scaled = Math.round(def.allyEleResPct * scale);
      if (isFireOnly) fireResBonus += scaled;
      else if (isColdOnly) coldResBonus += scaled;
      else if (isLightOnly) lightningResBonus += scaled;
      else {
        fireResBonus += scaled;
        coldResBonus += scaled;
        lightningResBonus += scaled;
      }
    }
    if (def.allyMaxEleResPct) {
      const scaledMax = Math.round(def.allyMaxEleResPct * scale);
      if (isFireOnly) fireMaxResBonus += scaledMax;
      else if (isColdOnly) coldMaxResBonus += scaledMax;
      else if (isLightOnly) lightningMaxResBonus += scaledMax;
      else {
        fireMaxResBonus += scaledMax;
        coldMaxResBonus += scaledMax;
        lightningMaxResBonus += scaledMax;
      }
    }
  }

  const resBonus = Math.min(fireResBonus, coldResBonus, lightningResBonus);
  const maxResBonus = Math.min(fireMaxResBonus, coldMaxResBonus, lightningMaxResBonus);

  const partyDps = Math.round(soloDps * dpsMult);
  const partyEhp = Math.round(soloEhp * ehpMult);
  const maxHitScale = 1 + (ehpMult - 1) * 0.85 + maxResBonus * 0.035;
  const partyMaxHit = Math.round(soloMaxHit * maxHitScale);

  return {
    soloDps,
    partyDps,
    dpsGainPct: soloDps > 0 ? Number((((partyDps - soloDps) / soloDps) * 100).toFixed(1)) : 0,
    soloEhp,
    partyEhp,
    ehpGainPct: soloEhp > 0 ? Number((((partyEhp - soloEhp) / soloEhp) * 100).toFixed(1)) : 0,
    soloMaxHit,
    partyMaxHit,
    maxHitGainPct: soloMaxHit > 0 ? Number((((partyMaxHit - soloMaxHit) / soloMaxHit) * 100).toFixed(1)) : 0,
    allyEleResBonusPct: resBonus,
    allyFireResBonusPct: fireResBonus,
    allyColdResBonusPct: coldResBonus,
    allyLightningResBonusPct: lightningResBonus,
    allyMaxResBonusPct: maxResBonus,
    allyFireMaxResBonusPct: fireMaxResBonus,
    allyColdMaxResBonusPct: coldMaxResBonus,
    allyLightningMaxResBonusPct: lightningMaxResBonus,
    totalSpiritReserved,
    memberSpiritSummaries,
    activeBuffs,
    conflicts,
    pob2CustomModLines,
  };
}
