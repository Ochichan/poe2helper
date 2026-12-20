import type { SquadSharedItem, SquadUser } from '../types/poe2';
import type { Pob2BuildState, SkillLinkSetup } from '../types/pob2';

export interface SynergyOverlapItem {
  key: string;
  labelKo: string;
  members: string[];
  isPartyShared: boolean;
}

export interface SynergyDebuffOverlap {
  key: string;
  labelKo: string;
  members: string[];
}

export interface SynergyDamageBucket {
  type: 'physical' | 'fire' | 'cold' | 'lightning' | 'chaos' | 'minion';
  labelKo: string;
  count: number;
  members: string[];
}

export interface SynergyMissingUtility {
  key: string;
  labelKo: string;
  suggestionKo: string;
}

export interface SynergyRecommendation {
  severity: 'warning' | 'tip' | 'good';
  titleKo: string;
  detailKo: string;
}

export interface SquadSynergyReport {
  analyzedSnapshots: number;
  analyzedMembers: number;
  duplicateAuras: SynergyOverlapItem[];
  duplicateDebuffs: SynergyDebuffOverlap[];
  damageDistribution: SynergyDamageBucket[];
  missingUtilities: SynergyMissingUtility[];
  recommendations: SynergyRecommendation[];
}

interface MemberProfile {
  name: string;
  auras: Array<{ key: string; labelKo: string; isPartyShared: boolean }>;
  debuffs: Array<{ key: string; labelKo: string }>;
  damageTypes: Set<SynergyDamageBucket['type']>;
  utilities: Set<string>;
}

const AURA_MATCHERS: ReadonlyArray<{
  key: string;
  labelKo: string;
  isPartyShared: boolean;
  re: RegExp;
}> = [
  { key: 'overwhelming_presence', labelKo: '압도적인 존재 (상태이상·기절 한계치 감소)', isPartyShared: true, re: /OverwhelmingPresence|압도적인\s*존재/i },
  { key: 'withering_presence', labelKo: '위축의 존재 (카오스 위축 오라)', isPartyShared: true, re: /WitheringPresence|위축의\s*존재/i },
  { key: 'time_of_need', labelKo: '위기의 순간 (정기 회복·저주 해제)', isPartyShared: true, re: /TimeOfNeed|위기의\s*순간/i },
  { key: 'purity_elements', labelKo: '원소 정화 / 저항 오라', isPartyShared: true, re: /Purity|원소\s*정화/i },
  { key: 'banner', labelKo: '전쟁 깃발 (Banner)', isPartyShared: true, re: /Banner|Standard|깃발/i },
  { key: 'blasphemy', labelKo: '신성 모독 (오라 저주)', isPartyShared: true, re: /Blasphemy|신성\s*모독/i },
  { key: 'grim_feast', labelKo: '음산한 연회 (ES 잔영)', isPartyShared: false, re: /GrimFeast|음산한\s*연회/i },
  { key: 'wind_dancer', labelKo: '바람의 무희 (회피·굴절)', isPartyShared: false, re: /WindDancer|바람의\s*무희/i },
  { key: 'ghost_dance', labelKo: '유령 무용 (회피+ES)', isPartyShared: false, re: /GhostDance|유령\s*무용/i },
  { key: 'herald_ash', labelKo: '재의 전령', isPartyShared: false, re: /HeraldOfAsh|재의\s*전령/i },
  { key: 'herald_thunder', labelKo: '천둥의 전령', isPartyShared: false, re: /HeraldOfThunder|천둥의\s*전령/i },
  { key: 'herald_ice', labelKo: '얼음의 전령', isPartyShared: false, re: /HeraldOfIce|얼음의\s*전령/i },
  { key: 'scavenged_plating', labelKo: '폐품 장갑판', isPartyShared: false, re: /ScavengedPlating|폐품\s*장갑판/i },
];

const DEBUFF_MATCHERS: ReadonlyArray<{ key: string; labelKo: string; re: RegExp }> = [
  { key: 'despair', labelKo: '절망 저주 (카오스 저항 감소)', re: /\bDespair|절망/i },
  { key: 'elemental_weakness', labelKo: '원소 약화 저주', re: /ElementalWeakness|원소\s*약화/i },
  { key: 'flammability', labelKo: '인화성 저주 (화염 저항 감소)', re: /Flammability|인화성/i },
  { key: 'conductivity', labelKo: '전도성 저주 (번개 저항 감소)', re: /Conductivity|전도성/i },
  { key: 'hypothermia', labelKo: '동상 저주 (냉기 저항 감소)', re: /Hypothermia|동상/i },
  { key: 'vulnerability', labelKo: '취약 저주 (방어도·물리)', re: /Vulnerability|취약/i },
  { key: 'enfeeble', labelKo: '쇠약 / 시간의 사슬 (방어 저주)', re: /Enfeeble|TemporalChains|쇠약|시간의\s*사슬/i },
  { key: 'snipers_mark', labelKo: '저격수의 징표 (치명타 징표)', re: /Snipers?Mark|저격수의\s*징표/i },
  { key: 'exposure', labelKo: '원소 노출 (Exposure)', re: /Exposure|노출/i },
  { key: 'wither', labelKo: '위축 (Wither)', re: /Wither|위축/i },
];

const DAMAGE_LABELS: Record<SynergyDamageBucket['type'], string> = {
  physical: '물리',
  fire: '화염',
  cold: '냉기',
  lightning: '번개',
  chaos: '카오스',
  minion: '소환수 · 토템',
};

function collectTextsFromSnapshot(item: SquadSharedItem): string[] {
  const texts: string[] = [item.title, item.subtitle];
  const p = item.payload ?? {};
  const pob = p.pob2State as Partial<Pob2BuildState> | undefined;

  if (pob && Array.isArray(pob.skills)) {
    for (const s of pob.skills as SkillLinkSetup[]) {
      if (s.enabled === false) continue;
      texts.push(s.nameKo, s.activeSkillId, ...(s.supportIds ?? []));
    }
  }
  if (pob && Array.isArray(pob.allocatedNodeIds)) {
    texts.push(...pob.allocatedNodeIds);
  }
  if (Array.isArray(p.auras)) {
    for (const a of p.auras) {
      if (typeof a === 'string') texts.push(a);
      else if (a && typeof a === 'object') {
        const obj = a as { nameKo?: string; id?: string; active?: boolean };
        if (obj.active !== false) texts.push(String(obj.nameKo ?? obj.id ?? ''));
      }
    }
  }
  if (Array.isArray(p.skills)) {
    for (const s of p.skills) {
      if (typeof s === 'string') texts.push(s);
      else if (s && typeof s === 'object') {
        const obj = s as { nameKo?: string; activeSkillId?: string; id?: string; supportIds?: string[] };
        texts.push(String(obj.nameKo ?? ''), String(obj.activeSkillId ?? obj.id ?? ''), ...(obj.supportIds ?? []));
      }
    }
  }
  if (Array.isArray(p.curses)) texts.push(...p.curses.map((c) => String(c)));
  if (Array.isArray(p.debuffs)) texts.push(...p.debuffs.map((d) => String(d)));
  if (Array.isArray(p.damageTypes)) texts.push(...p.damageTypes.map((d) => String(d)));
  if (typeof p.mainSkill === 'string') texts.push(p.mainSkill);
  if (typeof p.ascendancyId === 'string') texts.push(p.ascendancyId);
  if (typeof p.classId === 'string') texts.push(p.classId);

  const buildCalc = p.buildCalc as { mainSkillKo?: string; auras?: Array<{ nameKo: string; active: boolean }> } | undefined;
  if (buildCalc) {
    if (buildCalc.mainSkillKo) texts.push(buildCalc.mainSkillKo);
    if (Array.isArray(buildCalc.auras)) {
      for (const a of buildCalc.auras) {
        if (a.active) texts.push(a.nameKo);
      }
    }
  }

  return texts.filter(Boolean);
}

function analyzeTextsToProfile(name: string, texts: string[]): MemberProfile {
  const joined = texts.join(' | ');
  const auras: MemberProfile['auras'] = [];
  const auraKeys = new Set<string>();
  for (const matcher of AURA_MATCHERS) {
    if (matcher.re.test(joined) && !auraKeys.has(matcher.key)) {
      auraKeys.add(matcher.key);
      auras.push({ key: matcher.key, labelKo: matcher.labelKo, isPartyShared: matcher.isPartyShared });
    }
  }

  const debuffs: MemberProfile['debuffs'] = [];
  const debuffKeys = new Set<string>();
  for (const matcher of DEBUFF_MATCHERS) {
    if (matcher.re.test(joined) && !debuffKeys.has(matcher.key)) {
      debuffKeys.add(matcher.key);
      debuffs.push({ key: matcher.key, labelKo: matcher.labelKo });
    }
  }

  const damageTypes = new Set<SynergyDamageBucket['type']>();
  if (/fire|flame|ignite|화염|불꽃|재의|루잔/i.test(joined)) damageTypes.add('fire');
  if (/cold|frost|eyeofwinter|freeze|냉기|서리|겨울/i.test(joined)) damageTypes.add('cold');
  if (/lightning|arc|spark|shock|storm|번개|아크|감전|폭풍/i.test(joined)) damageTypes.add('lightning');
  if (/chaos|despair|poison|blackflame|chayula|lich|wither|카오스|중독|절망|위축/i.test(joined)) damageTypes.add('chaos');
  if (/phys|slam|mace|spear|bow|bone|entangle|물리|강타|출혈|뼈/i.test(joined)) damageTypes.add('physical');
  if (/minion|totem|spectre|djinn|varashta|tactician|소환|토템|진\s*명령|지원\s*사격/i.test(joined)) damageTypes.add('minion');

  const utilities = new Set<string>();
  if (/cull|도살|처형/i.test(joined)) utilities.add('cull');
  if (/cold|frost|freeze|chill|동결|냉각/i.test(joined)) utilities.add('freeze');
  if (/lightning|shock|감전/i.test(joined)) utilities.add('shock');
  if (debuffs.some((d) => !['exposure', 'wither', 'snipers_mark'].includes(d.key)) || /curse|blasphemy|저주/i.test(joined)) {
    utilities.add('curse');
  }
  if (/exposure|노출|turning of the seasons/i.test(joined)) utilities.add('exposure');
  if (/totem|shield|warcry|taunt|warbringer|titan|토템|방패|함성|도발/i.test(joined)) utilities.add('frontline');

  return { name, auras, debuffs, damageTypes, utilities };
}

export function analyzeSquadSynergy(
  members: readonly SquadUser[],
  sharedItems: readonly SquadSharedItem[],
): SquadSynergyReport {
  const buildSnapshots = sharedItems.filter((item) => item.kind === 'snapshot' || item.kind === 'build');

  // Keep latest snapshot per authorName/authorId, and supplement with members who haven't shared a snapshot.
  const profileByMember = new Map<string, MemberProfile>();
  for (const snap of buildSnapshots) {
    const key = snap.authorId || snap.authorName;
    if (profileByMember.has(key)) continue;
    const texts = collectTextsFromSnapshot(snap);
    profileByMember.set(key, analyzeTextsToProfile(snap.authorName, texts));
  }

  for (const m of members) {
    const hasExisting = [...profileByMember.entries()].some(
      ([k, prof]) => k === m.id || prof.name === m.displayName,
    );
    if (!hasExisting && m.starterBuild) {
      profileByMember.set(m.id, analyzeTextsToProfile(m.displayName, [m.starterBuild]));
    }
  }

  const profiles = [...profileByMember.values()];

  const auraMap = new Map<string, { labelKo: string; isPartyShared: boolean; members: string[] }>();
  const debuffMap = new Map<string, { labelKo: string; members: string[] }>();
  const dmgMap = new Map<SynergyDamageBucket['type'], string[]>();
  const allUtilities = new Set<string>();

  for (const prof of profiles) {
    for (const aura of prof.auras) {
      const entry = auraMap.get(aura.key) ?? {
        labelKo: aura.labelKo,
        isPartyShared: aura.isPartyShared,
        members: [],
      };
      entry.members.push(prof.name);
      auraMap.set(aura.key, entry);
    }
    for (const debuff of prof.debuffs) {
      const entry = debuffMap.get(debuff.key) ?? { labelKo: debuff.labelKo, members: [] };
      entry.members.push(prof.name);
      debuffMap.set(debuff.key, entry);
    }
    for (const dt of prof.damageTypes) {
      const arr = dmgMap.get(dt) ?? [];
      arr.push(prof.name);
      dmgMap.set(dt, arr);
    }
    for (const u of prof.utilities) {
      allUtilities.add(u);
    }
  }

  const duplicateAuras: SynergyOverlapItem[] = [...auraMap.entries()]
    .filter(([, v]) => v.members.length >= 2)
    .map(([key, v]) => ({
      key,
      labelKo: v.labelKo,
      members: v.members,
      isPartyShared: v.isPartyShared,
    }))
    .sort((a, b) => Number(b.isPartyShared) - Number(a.isPartyShared) || b.members.length - a.members.length);

  const duplicateDebuffs: SynergyDebuffOverlap[] = [...debuffMap.entries()]
    .filter(([, v]) => v.members.length >= 2)
    .map(([key, v]) => ({
      key,
      labelKo: v.labelKo,
      members: v.members,
    }))
    .sort((a, b) => b.members.length - a.members.length);

  const damageDistribution: SynergyDamageBucket[] = (Object.keys(DAMAGE_LABELS) as SynergyDamageBucket['type'][])
    .map((type) => {
      const mems = dmgMap.get(type) ?? [];
      return {
        type,
        labelKo: DAMAGE_LABELS[type],
        count: mems.length,
        members: mems,
      };
    })
    .filter((b) => b.count > 0)
    .sort((a, b) => b.count - a.count);

  const missingUtilities: SynergyMissingUtility[] = [];
  if (profiles.length > 0) {
    if (!allUtilities.has('cull')) {
      missingUtilities.push({
        key: 'cull',
        labelKo: '보스 처형 (Culling Strike)',
        suggestionKo: '파티 중 1명이 서브 스킬이나 보조 젬에 도살(Culling Strike)을 넣으면 보스 막타 시간이 크게 단축됩니다.',
      });
    }
    if (!allUtilities.has('freeze')) {
      missingUtilities.push({
        key: 'freeze',
        labelKo: '동결 · 냉각 제어',
        suggestionKo: '냉기/동결 스킬이나 냉기 룬이 파티에 없습니다. 서리 폭탄 또는 냉각 지대로 보스 패턴을 늦출 수 있습니다.',
      });
    }
    if (!allUtilities.has('shock')) {
      missingUtilities.push({
        key: 'shock',
        labelKo: '감전 (피해 증폭 디버프)',
        suggestionKo: '감전(Shock)을 거는 인원이 부족합니다. 파티 전체 DPS 20%+ 증폭을 위해 번개 보조 스킬이나 감전 효과를 고려하세요.',
      });
    }
    if (!allUtilities.has('curse')) {
      missingUtilities.push({
        key: 'curse',
        labelKo: '저주 (Curse)',
        suggestionKo: '파티에 저주 담당이 감지되지 않았습니다. 주력 딜 속성에 맞춰 절망/원소 약화/취약 중 하나를 담당하세요.',
      });
    }
    if (!allUtilities.has('exposure')) {
      missingUtilities.push({
        key: 'exposure',
        labelKo: '원소 노출 (Exposure)',
        suggestionKo: '원소 딜러가 있다면 서리 폭탄·화염 노출 등 노출 디버프 1종을 추가하면 저항 관통 효율이 오릅니다.',
      });
    }
    if (!allUtilities.has('frontline')) {
      missingUtilities.push({
        key: 'frontline',
        labelKo: '전선 유지 (토템 · 함성 · 방패)',
        suggestionKo: '어그로 분산용 토템이나 함성/방패 전열이 부족합니다. 보스전에서 포지셔닝 안전에 유의하세요.',
      });
    }
  }

  const recommendations: SynergyRecommendation[] = [];
  if (profiles.length === 0) {
    recommendations.push({
      severity: 'tip',
      titleKo: '파티 빌드 스냅샷을 먼저 공유해 주세요',
      detailKo: '상단 [내 빌드 스냅샷 파티에 공유] 버튼을 누르거나 파티원이 빌드 스냅샷을 공유하면 오라·저주 중복과 시너지 공백을 자동 진단합니다.',
    });
  } else {
    for (const aura of duplicateAuras) {
      if (aura.isPartyShared) {
        recommendations.push({
          severity: 'warning',
          titleKo: `파티 오라 중복: ${aura.labelKo}`,
          detailKo: `${aura.members.join(', ')}님이 동일한 파티 오라를 점유 중입니다. 1명만 유지하고 나머지는 다른 방어/딜 정신력 버프로 교체하면 파티 정신력을 절약할 수 있습니다.`,
        });
      }
    }
    for (const debuff of duplicateDebuffs) {
      recommendations.push({
        severity: 'warning',
        titleKo: `디버프/저주 중복: ${debuff.labelKo}`,
        detailKo: `${debuff.members.join(', ')}님이 같은 디버프를 사용 중입니다. PoE 2 기본 저주 한도(1개)를 넘기지 않도록 저주·징표 역할을 분담하세요.`,
      });
    }
    if (damageDistribution.length === 1 && profiles.length >= 2) {
      recommendations.push({
        severity: 'tip',
        titleKo: `단일 속성 집중 (${damageDistribution[0].labelKo})`,
        detailKo: '파티원 전원이 같은 피해 속성에 집중되어 있습니다. 지도 "몬스터 원소/카오스 저항 증가" 옵션에 대비해 노출·관통 담당을 정해 두세요.',
      });
    }
    for (const gap of missingUtilities.slice(0, 3)) {
      recommendations.push({
        severity: 'tip',
        titleKo: `시너지 공백: ${gap.labelKo}`,
        detailKo: gap.suggestionKo,
      });
    }
    if (duplicateAuras.filter((a) => a.isPartyShared).length === 0 && duplicateDebuffs.length === 0 && profiles.length >= 2) {
      recommendations.push({
        severity: 'good',
        titleKo: '파티 오라 · 저주 충돌 없음',
        detailKo: `${profiles.length}명의 파티 구성에서 중복되는 파티 오라나 저주가 발견되지 않았습니다.`,
      });
    }
  }

  return {
    analyzedSnapshots: buildSnapshots.length,
    analyzedMembers: profiles.length,
    duplicateAuras,
    duplicateDebuffs,
    damageDistribution,
    missingUtilities,
    recommendations,
  };
}
