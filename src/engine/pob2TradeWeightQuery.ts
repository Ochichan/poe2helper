/**
 * Official PoE 2 Trade2 Weighted-Sum Query Builder (WP-16).
 * Derives stat weights from the active PoB2 build state & report/precise outputs
 * and builds an official PoE 2 Trade2 `weight` query JSON + clickable search URLs
 * for both Global (`pathofexile.com/trade2`) and Kakao Korean (`poe2.kakaogames.com/trade`).
 */
import type { GearSlotId, Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import { inferSlotTradeCategory } from './shopPlan';

export interface TradeStatWeightTerm {
  statId: string;
  labelKo: string;
  weight: number;
}

export interface GeneratedTradeQuery {
  slotId: GearSlotId;
  league: string;
  minWeightedSum: number;
  maxExaltPrice: number;
  weights: TradeStatWeightTerm[];
  queryJson: Record<string, unknown>;
  globalUrl: string;
  kakaoUrl: string;
}

const SLOT_TO_TRADE_CATEGORY: Record<GearSlotId, string> = {
  weapon: 'weapon',
  offhand: 'armour.shield',
  helmet: 'armour.helmet',
  body_armour: 'armour.chest',
  gloves: 'armour.gloves',
  boots: 'armour.boots',
  amulet: 'accessory.amulet',
  ring_1: 'accessory.ring',
  ring_2: 'accessory.ring',
  belt: 'accessory.belt',
};

const STAT_IDS = {
  life: 'explicit.stat_3299347043',
  esFlatLocal: 'explicit.stat_4052037485',
  esFlatGlobal: 'explicit.stat_3489782002',
  esPct: 'explicit.stat_4015621042',
  fireRes: 'explicit.stat_3372524247',
  coldRes: 'explicit.stat_4220027924',
  lightRes: 'explicit.stat_1671376347',
  chaosRes: 'explicit.stat_2923486259',
  moveSpeed: 'explicit.stat_2250533757',
  spirit: 'explicit.stat_3981240776',
  atkSpeed: 'explicit.stat_210067635',
  castSpeed: 'explicit.stat_2891184298',
  spellDmg: 'explicit.stat_2974417149',
  critChance: 'explicit.stat_587431675',
  allSpellLvl: 'explicit.stat_124131830',
  allProjLvl: 'explicit.stat_1202301673',
  allMeleeLvl: 'explicit.stat_9187492',
  allMinionLvl: 'explicit.stat_2162097452',
  minionDmg: 'explicit.stat_1589917703',
  minionSpeed: 'explicit.stat_3091578504',
} as const;

export function buildPob2WeightedTradeQuery(input: {
  slotId: GearSlotId;
  league: string;
  state: Pob2BuildState;
  report?: Pob2CalcReport | null;
  preciseOutputs?: PobOutputs | null;
  maxExaltPrice?: number;
  instantBuyoutOnly?: boolean;
}): GeneratedTradeQuery {
  const { slotId, league, state, report, preciseOutputs } = input;
  const maxExaltPrice = Math.max(1, Math.round(input.maxExaltPrice ?? 120));
  const p = preciseOutputs?.player;
  const life = typeof p?.Life === 'number' ? p.Life : report?.totalLife ?? 2000;
  const es = typeof p?.EnergyShield === 'number' ? p.EnergyShield : report?.totalEs ?? 0;
  const fireRes = typeof p?.FireResist === 'number' ? p.FireResist : report?.fireResPct ?? 75;
  const coldRes = typeof p?.ColdResist === 'number' ? p.ColdResist : report?.coldResPct ?? 75;
  const lightRes = typeof p?.LightningResist === 'number' ? p.LightningResist : report?.lightningResPct ?? 75;
  const chaosRes = typeof p?.ChaosResist === 'number' ? p.ChaosResist : report?.chaosResPct ?? 0;
  const esFocus = es >= life * 0.7;

  const skillText = [
    report?.activeSkill?.name ?? '',
    report?.activeSkill?.nameKo ?? '',
    report?.activeSkill?.tagString ?? '',
    ...(report?.activeSkill?.tags ?? []),
    ...state.skills
      .filter((s) => s.enabled !== false)
      .map((s) => `${s.nameKo} ${s.activeSkillId}`),
  ]
    .join(' ')
    .toLowerCase();
  const isMinion = Boolean(
    preciseOutputs?.mainSkill?.isMinion ||
      report?.activeSkill?.tags?.some((t) => t.toLowerCase() === 'minion') ||
      /\bminion\b|skeleton|skeletal|zombie|spectre|arsonist|reaver|raging\s*spirit|소환수|해골|스켈레톤|좀비|망령|사냥개/.test(skillText),
  );
  const isAttackExcludedFromSpell = /arrow|shot|bow|spear|crossbow|grenade|화살|창|석궁|활|수류탄/.test(skillText);
  const isSpell =
    !isMinion &&
    report?.activeSkill?.isAttack !== true &&
    /spark|arc|fireball|comet|frost|essence|spell|주문|번개|화염|냉기/.test(skillText) &&
    !isAttackExcludedFromSpell;
  const isProj = /arrow|shot|bow|crossbow|spear|grenade|활|석궁|화살|투사체|창|수류탄/.test(skillText);
  const category = slotId === 'offhand' ? inferSlotTradeCategory('offhand', state) : SLOT_TO_TRADE_CATEGORY[slotId];

  const weights: TradeStatWeightTerm[] = [];

  if (slotId === 'weapon') {
    if (isMinion) {
      weights.push({ statId: STAT_IDS.allMinionLvl, labelKo: '+소환수 스킬 레벨', weight: 40 });
      weights.push({ statId: STAT_IDS.minionDmg, labelKo: '소환수 피해 %', weight: 1.2 });
      weights.push({ statId: STAT_IDS.minionSpeed, labelKo: '소환수 공격/시전 속도 %', weight: 2.5 });
      weights.push({ statId: STAT_IDS.spirit, labelKo: '정신력 +', weight: 2.0 });
    } else if (isSpell) {
      weights.push({ statId: STAT_IDS.allSpellLvl, labelKo: '+주문 스킬 레벨', weight: 40 });
      weights.push({ statId: STAT_IDS.spellDmg, labelKo: '주문 피해 %', weight: 1.0 });
      weights.push({ statId: STAT_IDS.castSpeed, labelKo: '시전 속도 %', weight: 2.5 });
      weights.push({ statId: STAT_IDS.critChance, labelKo: '치명타 확률 %', weight: 1.5 });
    } else if (isProj) {
      weights.push({ statId: STAT_IDS.allProjLvl, labelKo: '+투사체 스킬 레벨', weight: 38 });
      weights.push({ statId: STAT_IDS.atkSpeed, labelKo: '공격 속도 %', weight: 3.0 });
      weights.push({ statId: STAT_IDS.critChance, labelKo: '치명타 확률 %', weight: 1.8 });
    } else {
      weights.push({ statId: STAT_IDS.allMeleeLvl, labelKo: '+근접 스킬 레벨', weight: 36 });
      weights.push({ statId: STAT_IDS.atkSpeed, labelKo: '공격 속도 %', weight: 2.8 });
      weights.push({ statId: STAT_IDS.critChance, labelKo: '치명타 확률 %', weight: 1.5 });
    }
  } else {
    const isArmourSlot =
      slotId === 'body_armour' ||
      slotId === 'helmet' ||
      slotId === 'gloves' ||
      slotId === 'boots' ||
      slotId === 'offhand';
    if (esFocus) {
      weights.push({
        statId: isArmourSlot ? STAT_IDS.esFlatLocal : STAT_IDS.esFlatGlobal,
        labelKo: isArmourSlot ? '에너지 보호막 + (방어구)' : '에너지 보호막 +',
        weight: 1.4,
      });
      if (isArmourSlot) {
        weights.push({ statId: STAT_IDS.esPct, labelKo: '에너지 보호막 %', weight: 1.2 });
      }
    } else {
      weights.push({ statId: STAT_IDS.life, labelKo: '최대 생명력 +', weight: 1.2 });
    }
    if (fireRes < 75) weights.push({ statId: STAT_IDS.fireRes, labelKo: '화염 저항 (부족 보완)', weight: 2.8 });
    else weights.push({ statId: STAT_IDS.fireRes, labelKo: '화염 저항', weight: 1.1 });

    if (coldRes < 75) weights.push({ statId: STAT_IDS.coldRes, labelKo: '냉기 저항 (부족 보완)', weight: 2.8 });
    else weights.push({ statId: STAT_IDS.coldRes, labelKo: '냉기 저항', weight: 1.1 });

    if (lightRes < 75) weights.push({ statId: STAT_IDS.lightRes, labelKo: '번개 저항 (부족 보완)', weight: 2.8 });
    else weights.push({ statId: STAT_IDS.lightRes, labelKo: '번개 저항', weight: 1.1 });

    if (chaosRes < 40) weights.push({ statId: STAT_IDS.chaosRes, labelKo: '카오스 저항 (부족 보완)', weight: 3.2 });

    if (slotId === 'boots') {
      weights.push({ statId: STAT_IDS.moveSpeed, labelKo: '이동 속도 %', weight: 4.5 });
    }
    if (slotId === 'amulet' || slotId === 'body_armour') {
      weights.push({ statId: STAT_IDS.spirit, labelKo: '정신력 +', weight: 2.4 });
    }
  }

  const minWeightedSum = slotId === 'weapon' ? 120 : slotId === 'boots' ? 180 : 140;
  const queryJson = {
    query: {
      status: { option: input.instantBuyoutOnly ? 'securable' : 'online' },
      stats: [
        {
          type: 'weight',
          value: { min: minWeightedSum },
          filters: weights.map((w) => ({ id: w.statId, value: { weight: w.weight } })),
        },
      ],
      filters: {
        type_filters: {
          filters: {
            category: { option: category },
          },
        },
        trade_filters: {
          filters: {
            price: { max: maxExaltPrice, option: 'exalted' },
          },
        },
      },
    },
    sort: { 'statgroup.0': 'desc' },
  };

  const encodedLeague = encodeURIComponent(league || 'Standard');
  const encodedQuery = encodeURIComponent(JSON.stringify(queryJson));
  return {
    slotId,
    league: league || 'Standard',
    minWeightedSum,
    maxExaltPrice,
    weights,
    queryJson,
    globalUrl: `https://www.pathofexile.com/trade2/search/poe2/${encodedLeague}?q=${encodedQuery}`,
    kakaoUrl: `https://poe2.kakaogames.com/trade/search/poe2/${encodedLeague}?q=${encodedQuery}`,
  };
}
