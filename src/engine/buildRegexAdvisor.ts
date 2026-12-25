import { formatClassKo } from '../data/curatedCommunityCatalog';
import type { RegexMode } from '../data/regexData';
import { activeGearSet, gearInWeaponSet } from './activeGear';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';

export interface RegexAdviceItem {
  optionId: string;
  reasonKo: string;
}

export interface BuildRegexAdvice {
  mode: RegexMode;
  recommendedIds: string[];
  reasons: RegexAdviceItem[];
  summaryKo: string;
}

/**
 * Derives mode-specific PoE 2 1.0 regex recommendations directly from the active build's
 * defences, resistances, skills, and weapon bases (using precise PoB2 outputs when available).
 */
export function adviseRegexForBuild(input: {
  mode: RegexMode;
  state: Pob2BuildState;
  report?: Pob2CalcReport | null;
  preciseOutputs?: PobOutputs | null;
}): BuildRegexAdvice {
  const { mode, state, report, preciseOutputs } = input;
  const p = preciseOutputs?.player;
  const life = typeof p?.Life === 'number' ? p.Life : report?.totalLife ?? 0;
  const es = typeof p?.EnergyShield === 'number' ? p.EnergyShield : report?.totalEs ?? 0;
  const armour = typeof p?.Armour === 'number' ? p.Armour : report?.totalArmour ?? 0;
  const evasion = typeof p?.Evasion === 'number' ? p.Evasion : report?.totalEvasion ?? 0;
  const uncappedRes = (baseKey: string, overCapKey: string, fallback: number): number => {
    const base = typeof p?.[baseKey] === 'number' && Number.isFinite(p[baseKey]) ? p[baseKey] : null;
    if (base === null) return fallback;
    const overCap = typeof p?.[overCapKey] === 'number' && Number.isFinite(p[overCapKey]) ? p[overCapKey] : 0;
    return base + Math.max(0, overCap);
  };
  const fireRes = uncappedRes('FireResist', 'FireResistOverCap', report?.fireResPct ?? 0);
  const coldRes = uncappedRes('ColdResist', 'ColdResistOverCap', report?.coldResPct ?? 0);
  const lightRes = uncappedRes('LightningResist', 'LightningResistOverCap', report?.lightningResPct ?? 0);
  const chaosRes = typeof p?.ChaosResist === 'number' && Number.isFinite(p.ChaosResist) ? p.ChaosResist : report?.chaosResPct ?? 0;
  const minEleRes = Math.min(fireRes, coldRes, lightRes);
  const esDominant = es > 0 && es >= life * 0.8;
  const ciLike = life > 0 && life <= 5 && es >= 1000;
  const armourDominant = armour >= 3000 && armour >= evasion;
  const evasionDominant = evasion >= 3000 && evasion > armour;

  const skillText = state.skills
    .filter((s) => s.enabled !== false)
    .map((s) => `${s.nameKo} ${s.activeSkillId} ${(s.supportIds ?? []).join(' ')}`)
    .join(' ')
    .toLowerCase();
  const activeWeapon = gearInWeaponSet(state, activeGearSet(state)).weapon;
  const mainWeaponText = `${activeWeapon?.baseType ?? ''} ${activeWeapon?.nameKo ?? ''} ${activeWeapon?.rawText ?? ''}`.toLowerCase();

  const reasons: RegexAdviceItem[] = [];
  const add = (optionId: string, reasonKo: string) => {
    if (!reasons.some((r) => r.optionId === optionId)) {
      reasons.push({ optionId, reasonKo });
    }
  };

  if (mode === 'waystone') {
    add('ws-pen', '원소 저항 관통은 저항 상한 빌드의 최대 피격량을 급격히 낮춥니다.');
    add('ws-maxres', '최대 저항 감소는 원소 피해량 급증의 핵심 원인입니다.');
    if (esDominant || life > 0) {
      add('ws-recov', esDominant ? '에너지 보호막 비중이 높아 회복 속도 감폭이 치명적입니다.' : '생명력 회복 속도 감폭은 보스·지속 피해전에서 위험합니다.');
    }
    if (minEleRes < 90) {
      add('ws-ew', `최소 원소 저항(${Math.round(minEleRes)}%) 여유가 15%p 미만이라 원소 약화 저주에 취약합니다.`);
    }
    if (!ciLike && chaosRes < 45) {
      add('ws-extra-chaos', `카오스 저항(${Math.round(chaosRes)}%)이 45% 미만이라 추가 카오스 피해가 위험합니다.`);
      add('ws-bleed', '카오스 저항이 낮거나 지속 피해 대책이 부족하면 중독·출혈이 위험합니다.');
    }
    if (armourDominant) {
      add('ws-armour-break', `방어도 중심(${Math.round(armour)}) 빌드이므로 방어도 감폭을 제외합니다.`);
    }
    if (evasionDominant) {
      add('ws-evasion-less', `회피 중심(${Math.round(evasion)}) 빌드이므로 회피 감폭을 제외합니다.`);
    }
    if (esDominant) {
      add('ws-burn', '에너지 보호막 재충전을 끊는 불타는 지대를 제외합니다.');
    }
    if (/poison|bleed|ignite|freeze|shock|독|출혈|점화|동결|감전/.test(skillText)) {
      add('ws-ailment', '상태이상 의존 스킬 구성이므로 몬스터 상태이상 한계치 증가를 제외합니다.');
    }
    add('ws-inc-rare', '효율적인 파밍을 위해 희귀 몬스터 증가 옵션을 우선 포함합니다.');
    return {
      mode,
      recommendedIds: reasons.map((r) => r.optionId),
      reasons,
      summaryKo: `${state.buildName || formatClassKo(state.classId)} 방어 구조(${esDominant ? 'ES 중심' : armourDominant ? '방어 중심' : evasionDominant ? '회피 중심' : '균형'}) 기반 ${reasons.length}개 자동 선별`,
    };
  }

  if (mode === 'vendor') {
    add('vd-ms', '캠페인·맵핑 기동성을 위해 이동 속도 신발을 최우선 확인합니다.');
    add('vd-sock', '분해 작업대용 홈 장비를 체크합니다.');
    add('vd-qual', '분해 작업대용 퀄리티 장비를 체크합니다.');
    add('vd-skills', '핵심 피해 스케일링인 +스킬 레벨 옵션을 포함합니다.');
    if (/minion|skeleton|zombie|totem|소환|해골|토템/.test(skillText)) {
      add('vd-minion-lvl', '소환수·토템 스킬 구성에 맞춰 +소환수 스킬 레벨을 강조합니다.');
      add('vd-spirit', '소환수·오라 점유에 필요한 +정신력 장비를 강조합니다.');
    } else if (/spark|arc|fireball|comet|frost|ice|lightning|spell|주문|번개|화염|냉기/.test(skillText) && !/arrow|shot|bow|화살|활/.test(skillText)) {
      add('vd-spell-lvl', '주문 주력 빌드에 맞춰 +주문 스킬 레벨을 강조합니다.');
      add('vd-wand-staff', '주문용 마법봉·지팡이·집중구·셉터 베이스를 강조합니다.');
      add('vd-cast-spd', '주문 시전 속도 옵션을 강조합니다.');
    } else if (/bow|crossbow|spear|arrow|활|석궁|창|화살/.test(mainWeaponText + ' ' + skillText)) {
      add('vd-bow', '활·석궁·창 베이스를 강조합니다.');
      add('vd-proj-lvl', '투사체 스킬 레벨 옵션을 강조합니다.');
      add('vd-atk-spd', '공격 속도 옵션을 강조합니다.');
    } else if (/sword|dagger|검|단검/.test(mainWeaponText) || state.classId === 'Duelist' || state.classId === 'Shadow') {
      add('vd-sword-dagger', '1.0 듀얼리스트·쉐도우 주력 검·단검 베이스를 강조합니다.');
      add('vd-melee-lvl', '근접 스킬 레벨 옵션을 강조합니다.');
    } else {
      add('vd-mace-axe', '철퇴·망치·도끼·육척봉 베이스를 강조합니다.');
      add('vd-phys-dmg', '무기 물리 피해 옵션을 강조합니다.');
    }
    if (minEleRes < 75) add('vd-res', '원소 저항이 75% 미만이므로 저항 장비를 포함합니다.');
    return {
      mode,
      recommendedIds: reasons.map((r) => r.optionId),
      reasons,
      summaryKo: `${formatClassKo(state.classId)} 주력 스킬·무기 기반 상인 탐색 ${reasons.length}개 자동 선별`,
    };
  }

  if (mode === 'relic') {
    add('rl-honour-res', '세케마 생존의 핵심인 명예 저항 75% 확보를 최우선 포함합니다.');
    add('rl-max-honour', '최대 명예 증가로 보스 패턴 허용 오차를 확보합니다.');
    add('rl-merchant-choice', '상인 선택지 추가로 핵심 은혜 확보 확률을 높입니다.');
    add('rl-boss-taken', '자로크·층 보스 처치 시간을 단축해 명예 손실을 줄입니다.');
    add('rl-no-restore', '명예 회복 불가 패널티 유물을 제외합니다.');
    add('rl-no-boons', '은혜 획득 불가 패널티 유물을 제외합니다.');
    if (esDominant || armourDominant || evasionDominant) {
      add('rl-zero-def', '방어도·회피·에너지 보호막 0 패널티 유물을 제외합니다.');
    }
    return {
      mode,
      recommendedIds: reasons.map((r) => r.optionId),
      reasons,
      summaryKo: `세케마 안전 클리어 + 보상 극대화 유물 ${reasons.length}개 자동 선별`,
    };
  }

  if (mode === 'tablet') {
    add('tb-quant', '모든 파밍 전략의 기본 배율인 아이템 수량을 포함합니다.');
    add('tb-rare', '희귀 몬스터 추가를 포함합니다.');
    add('tb-pack', '무리 규모 증가를 포함합니다.');
    add('tb-boss', '방사능·지도 보스 보너스를 포함합니다.');
    add('tb-no-low-uses', '가성비가 낮은 1~2회 잔여 석판을 제외합니다.');
    return {
      mode,
      recommendedIds: reasons.map((r) => r.optionId),
      reasons,
      summaryKo: `고효율 엔드게임 석판 ${reasons.length}개 자동 선별`,
    };
  }

  // stash mode
  add('st-ilvl82', '최고 티어 모드가 열리는 iLv 82+ 제작 베이스를 우선 선별합니다.');
  add('st-fractured', '제작 가치가 높은 분열된 아이템을 선별합니다.');
  add('st-skills', '고가 핵심 옵션인 +스킬 레벨 보유 아이템을 선별합니다.');
  add('st-no-corrupt', '제작이 불가능한 타락 아이템을 제외합니다.');
  return {
    mode,
    recommendedIds: reasons.map((r) => r.optionId),
    reasons,
    summaryKo: `보관함 고가 제작 후보 ${reasons.length}개 자동 선별`,
  };
}
