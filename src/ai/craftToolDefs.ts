import type { AiToolDef } from '../types/ai';

export const actions = ['transmute', 'augment', 'regal', 'exalt', 'chaos', 'annul', 'divine', 'vaal', 'essence', 'forgemark', 'fracture'] as const;
export const tiers = ['normal', 'greater', 'perfect'] as const;
export const omens = ['prefix', 'suffix', 'whittling'] as const;
export const vials = ['none', 'komaki', 'eldra', 'rithva', 'sevira'] as const;
const itemLevel = { type: 'integer', minimum: 1, maximum: 100 };
export const craftToolDefs: AiToolDef[] = [
  {
    name: 'query_craft_db',
    description: '통합 DB에서 장비, 암살자 코인 옵션(coin), 엔드게임 구역의 목표와 보스(area)를 찾습니다. baseId를 지정하면 해당 베이스와 아이템 레벨에서 생성 가능한 옵션만 반환합니다.',
    parameters: { type: 'object', properties: {
      query: { type: 'string' }, kind: { type: 'string', enum: ['base', 'mod', 'essence', 'unique', 'gem', 'rune', 'special', 'coin', 'area'] },
      baseId: { type: 'string' }, ilvl: itemLevel, offset: { type: 'integer', minimum: 0 },
    } },
  },
  {
    name: 'simulate_craft_plan',
    description: '목표 모드 ID는 query_craft_db에서 확인하세요. 결과 가중치가 없는 출시 베이스는 공정 형식과 목표 후보·티어·아이템 레벨만 검증하며, 공정을 실행하거나 반복 확률을 만들지 않습니다.',
    parameters: { type: 'object', required: ['baseId', 'ilvl', 'steps', 'targetModIds'], properties: {
      baseId: { type: 'string' }, ilvl: itemLevel, trials: { type: 'integer', minimum: 1000, maximum: 5000 },
      seed: { type: 'integer' }, targetModIds: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string' } },
      steps: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object', required: ['action'], properties: {
        action: { type: 'string', enum: actions }, tier: { type: 'string', enum: tiers },
        omen: { type: 'string', enum: omens }, essenceId: { type: 'string' },
        vial: { type: 'string', enum: vials }, markedModId: { type: 'string' },
      } } },
    } },
  },
  {
    name: 'analyze_craft_guide',
    description: '베이스 ID 또는 붙여넣은 아이템 원문을 분석해 iLv 커트라인(잠긴 T1 옵션), 목표 옵션별 최대 스펙 천장(무기 DPS/방어구 ES 등), 확정 에센스·1.0 합금·단계별 초보자 제작 레시피를 반환합니다.',
    parameters: {
      type: 'object',
      properties: {
        rawText: { type: 'string', description: '사용자가 대화창에 붙여넣은 PoE 2 아이템 원문 (선택)' },
        baseId: { type: 'string', description: 'query_craft_db로 확인한 베이스 ID (rawText가 없을 때 사용)' },
        ilvl: itemLevel,
        targetModIds: { type: 'array', maxItems: 6, items: { type: 'string' }, description: '목표 옵션 ID 목록 (비워두면 슬롯 추천 프리셋 자동 적용)' },
      },
    },
  },
];
