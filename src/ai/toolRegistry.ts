import { verifyPath } from './verifiedPath';
import { calculationEvidence, currentResults, preciseSummary } from '../engine/calculationEvidence';
import { runShopTool } from './shopTool';
import { buildAuthoringTools, executeBuildAuthoringTool } from './buildAuthoringTools';
import { craftToolDefs } from './craftToolDefs';
import { BUILD_PRESETS } from '../data/buildPresets';
import { CHEAT_SHEETS } from '../data/cheatsheetData';
import { POE2_ATLAS_NODES, summarizeAtlasBonuses } from '../data/poe2AtlasTree';
import { activeGearSet } from '../engine/activeGear';
import { GEAR_SLOT_LABELS_KO, guessGearSlotFromItemText, POE2_ITEM_BASES, POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';
import { computePob2SlotStatWeights } from '../engine/pob2TradeWeights';
import { toPob2EnglishItemText } from '../engine/trade2ItemToPob';
import { buildTrade2BrowserUrl } from '../services/trade2Client';
import { buildWeightedSumTrade2Query } from '../engine/tradeQueryBuilder';
import { inferSlotTradeCategory } from '../engine/shopPlan';
import { GEAR_SLOT_TO_POB_SLOT } from '../engine/pob2SynergyBridge';
import { calculatePob2Breakdown } from '../engine/buildCalcBreakdown';
import { displayedEquipmentDefences } from '../engine/displayedEquipmentDefences';
import { formatSpellIntrinsicHit, selectedSpellIntrinsic } from '../engine/spellIntrinsics';
import { evaluateAllSkillSetups } from '../engine/buildSkillsEngine';
import {
  buildVendorRegexFromBuild,
  comparePastedItemAgainstSlot,
  computeSlotStatWeights,
  type TradeWeightObjective,
} from '../engine/buildTradeEngine';
import {
  computeOptimalSupportLinks,
  computeTopNodePower,
  resolveEffectiveGear,
} from '../engine/pob2Engine';
import {
  runBuildOptimization,
  type BuildOptimizationResult,
  type BuildOptimizerRequest,
  type OptimizerObjective,
} from '../engine/buildOptimizer';
import { runBuildOptimizationInWorker } from '../engine/buildOptimizerWorker';
import {
  runPob2UniqueSynergyScan,
  scanUniqueSynergiesTs,
  verifyCandidatesWithPob2,
  type Pob2BatchVerificationReport,
} from '../engine/pob2SynergyBridge';
import {
  auditBuildProposal,
  auditBuildProposalAsync,
  evaluatePlayability,
} from '../engine/buildWhyAudit';
import {
  buildBossBaselineState,
  buildVerificationCertificate,
  defaultBossPresetForLevel,
  evaluateHardFloors,
  floorInputFromTsReport,
  type BossBaselinePresetId,
  type HardFloorSpec,
} from '../engine/buildFloors';
import { calculatePob2Build } from '../engine/pob2Engine';
import { fetchUniqueMarketSnapshot } from '../services/marketRates';
import { hasPob2Engine } from '../services/pob2Bridge';
import { isPobEngineCompatible } from '../store/usePobPrecise';
import { optimizeWeaponSetPassives, type WeaponSetPlanOptions } from '../engine/weaponSetPlanner';
import { optimizeWeaponSetPassivesAsync } from '../engine/weaponSetPlannerWorker';
import { verifyWeaponSetTransition } from '../engine/weaponSetVerification';
import { calculatePassivePointUsage, effectivePassiveNodeIds, passiveNodeOwner, planPassiveAllocation } from '../engine/buildTreeExtras';
import { weaponSetScenario } from '../engine/weaponSetScenario';
import type { PobItemSwapPower, PobNodePowerResult, PobOutputs } from '../types/pobPrecise';
import { buildPoe2Regex } from '../engine/regexEngine';
import { REGEX_OPTIONS } from '../data/regexData';
import { adviseRegexForBuild } from '../engine/buildRegexAdvisor';
import { evaluateFilterAst, validateFilterAst, type FilterStrictnessId } from '../engine/filterAst';
import { createFilterTestCorpus200, createPoe2FilterPreset } from '../engine/filterPresets10';
import { injectBuildAwareFilterRules } from '../engine/filterBuildRules';
import { calibrateAffixWeightFromTrials, evaluateCraftVsBuyDecision } from '../engine/craftWeightCalibration';
import { PARTY_BUFF_CATALOG_10, simulatePartySynergy, type PartyMemberSetup } from '../engine/partyPobSim';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import type { AppStore } from '../store/useAppStore';
import { inspectA2uiEnvelopeBatch } from './a2ui/processor';
import type { A2uiEnvelope } from './a2ui/types';
import { fingerprintBuildState, simulateBuildProposal } from './proposalEngine';
import type { AiToolDef, BuildProposal, ProposalOp } from '../types/ai';
import type { GearSlotId } from '../types/pob2';

export interface AiToolExecutionResult {
  ok: boolean;
  labelKo: string;
  summaryKo: string;
  data: unknown;
  createdProposal?: BuildProposal;
  a2uiEnvelopes?: A2uiEnvelope[];
}

export const AI_TOOL_DEFS: AiToolDef[] = [
  ...buildAuthoringTools,
  ...craftToolDefs,
  {
    name: 'get_calcs_breakdown',
    description: '현재 빌드의 생명력·ES·저항·방어·공격 Base/Inc/More 내역과 5종 최대 피격을 계산합니다.',
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          enum: ['all', 'offense', 'defense', 'life', 'es', 'resists'],
        },
      },
    },
  },
  {
    name: 'rank_passive_nodes',
    description: '공용 또는 지정 무기 세트의 현재 유효 트리에서 가장 효율이 높은 미할당 노드 순위와 실측 DPS/EHP 상승률을 계산합니다.',
    parameters: {
      type: 'object',
      properties: {
        metric: { type: 'string', enum: ['dps', 'ehp', 'life', 'es'] },
        limit: { type: 'number', minimum: 1, maximum: 15 },
        scope: { type: 'string', enum: ['shared', 'set1', 'set2'] },
        setupId: { type: 'string', description: '해당 세트에서 평가할 스킬 세팅 ID' },
      },
    },
  },
  {
    name: 'search_passive_nodes',
    description: '패시브 트리 4,892노드를 이름·스탯으로 검색하고 지정 소속에서의 실제 경로와 비용을 반환합니다.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number', minimum: 1, maximum: 15 },
        scope: { type: 'string', enum: ['shared', 'set1', 'set2'] },
        setupId: { type: 'string', description: '해당 세트에서 평가할 스킬 세팅 ID' },
      },
      required: ['query'],
    },
  },
  {
    name: 'optimize_weapon_set_passives',
    description:
      '기존 공용 줄기와 보호한 반대쪽 가지를 유지하며 무기 I/II 또는 양쪽 패시브를 제한된 추가 일반 지출·환불·평가 수 안에서 탐색합니다. 각 세트의 선택 스킬과 DPS/EHP를 따로 검증하며 둘을 합산하지 않습니다.',
    parameters: {
      type: 'object',
      required: ['scope', 'maxAdditionalPoints'],
      properties: {
        scope: { type: 'string', enum: ['set1', 'set2', 'both'] },
        maxAdditionalPoints: { type: 'number', minimum: 0, maximum: 30 },
        maxRespecPoints: { type: 'number', minimum: 0, maximum: 150 },
        maxEvaluations: { type: 'number', minimum: 1, maximum: 4096 },
        budgetMs: { type: 'number', minimum: 100, maximum: 10000 },
        objective: { type: 'string', enum: ['balanced', 'dps', 'ehp'] },
        set1Objective: { type: 'string', enum: ['balanced', 'dps', 'ehp'] },
        set2Objective: { type: 'string', enum: ['balanced', 'dps', 'ehp'] },
        set1SetupId: { type: 'string' },
        set2SetupId: { type: 'string' },
        set1BossPreset: { type: 'string', enum: ['pinnacle', 'map_boss', 'campaign_boss'] },
        set2BossPreset: { type: 'string', enum: ['pinnacle', 'map_boss', 'campaign_boss'] },
        minEleResPct: { type: 'number' },
        engine: { type: 'string', enum: ['auto', 'fast', 'pob2'] },
      },
    },
  },
  {
    name: 'search_gems_and_gear',
    description: 'PoE 2 액티브/서포트 젬, 룬/영혼핵, 고유 아이템, 제작 베이스, 1.0 스타터 프리셋을 검색합니다.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['active', 'support', 'unique', 'base', 'rune', 'preset'] },
        query: { type: 'string' },
        limit: { type: 'number', minimum: 1, maximum: 15 },
      },
      required: ['kind'],
    },
  },
  {
    name: 'evaluate_all_skills',
    description: '모든 스킬 세팅의 유효 DPS, Full DPS 합산, 도트 미리보기, 장비 부여 스킬을 평가합니다.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'optimize_support_links',
    description:
      '현재 주력 스킬의 호환 보조 젬 전체를 Pareto 지배 가지치기 + Branch-and-Bound로 탐색해 2L~6L 구간별 최적 서포트 젬 조합과 마나 비용을 산출합니다.',
    parameters: {
      type: 'object',
      properties: {
        setupId: { type: 'string', description: '최적화할 스킬 세팅 ID (생략 시 현재 주력 스킬)' },
        maxLinks: { type: 'number', minimum: 2, maximum: 6, description: '반환할 최대 링크 수 (기본 6)' },
      },
    },
  },
  {
    name: 'optimize_build_search',
    description:
      '인간 편향 없이 2단계 탐색(거시 앵커 GA/SA + 근사 슈타이너 트리 → 미시 1~2P 가지치기 + 반(反)메타 탭부 패스)으로 피너클 보스 고정·플라스크 OFF·8대 하드 Floor(물리/원소/카오스 Max Hit, 저항 75%, 순수 자원 수지 ≥ 0, 정신력/능력치 100%, 최소 이속/공시속)를 통과한 4계층 예산 파레토(맨땅/20Ex/1Div/5Div) 및 시간축 임시 임대→철거 빌드를 발굴합니다.',
    parameters: {
      type: 'object',
      properties: {
        objective: { type: 'string', enum: ['balanced', 'dps', 'ehp', 'max_hit'] },
        bossPreset: { type: 'string', enum: ['pinnacle', 'map_boss', 'campaign_boss'] },
        maxAdditionalPoints: { type: 'number', minimum: 0, maximum: 30 },
        maxRespecPoints: {
          oneOf: [{ type: 'number', minimum: 0, maximum: 150 }, { type: 'string', enum: ['unlimited'] }],
        },
        budgetEx: { type: 'number', minimum: 0, maximum: 100000 },
        minPhysMaxHit: { type: 'number', minimum: 0 },
        minEleMaxHit: { type: 'number', minimum: 0 },
        minChaosMaxHit: { type: 'number', minimum: 0 },
        minMoveSpeedMod: { type: 'number', minimum: 0.5, maximum: 2.0 },
        allowSelfAppliedDebuffs: { type: 'boolean' },
        includeUnknownPriceUniques: { type: 'boolean' },
        runAntiMetaPass: { type: 'boolean' },
        temporalEnabled: { type: 'boolean' },
        tempRespecAllowance: { type: 'number', minimum: 5, maximum: 30 },
        budgetMs: { type: 'number', minimum: 250, maximum: 10000 },
      },
    },
  },
  {
    name: 'discover_unique_synergies',
    description:
      '실시간 시세 예산 내에서 저평가 고유 아이템과 패시브 키스톤 간의 2-Way 비선형 시너지(Δ(A+B) - Δ(A) - Δ(B))를 피너클 보스·플라스크 OFF 기준으로 탐색합니다. 데스크톱 임베디드 PoB2 엔진에서는 전체 유니크 DB를 단일 패스 + 반(反)메타 탭부 필터로 스캔합니다.',
    parameters: {
      type: 'object',
      properties: {
        objective: { type: 'string', enum: ['balanced', 'dps', 'ehp', 'max_hit'] },
        bossPreset: { type: 'string', enum: ['pinnacle', 'map_boss', 'campaign_boss'] },
        maxBudgetEx: { type: 'number', minimum: 0, maximum: 100000 },
        slots: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt'],
          },
        },
        includeUnknownPrice: { type: 'boolean' },
        runAntiMeta: { type: 'boolean' },
        budgetMs: { type: 'number', minimum: 250, maximum: 10000 },
      },
    },
  },
  {
    name: 'audit_build_why',
    description:
      '생성된 빌드 제안(또는 현재 빌드)을 피너클 보스 고정·플라스크 OFF 기준으로 Leave-One-Out 어블레이션 및 2-Way 시너지 분해(Δ(A+B) - Δ(A) - Δ(B))하여 "왜 이 고유/키스톤/패시브가 시너지를 내는지"의 수학적 근거, PoB2 statBreakdown 모디파이어 차분, 8대 Floor 통과표, 그리고 실전 조작감 경고를 산출합니다.',
    parameters: {
      type: 'object',
      properties: {
        proposalId: { type: 'string', description: '감사할 빌드 제안 ID (생략 시 가장 최근 제안 또는 현재 빌드 감사)' },
        bossPreset: { type: 'string', enum: ['pinnacle', 'map_boss', 'campaign_boss'] },
        allowSelfAppliedDebuffs: { type: 'boolean' },
        budgetMs: { type: 'number', minimum: 250, maximum: 10000 },
      },
    },
  },
  {
    name: 'plan_equipment_shopping',
    description: '현재 장비와 예산으로 부위별 최소 검색 조건과 공식 거래소 버튼을 만듭니다. 개별 매물이나 시세를 수집하지 않습니다. 1.0은 표시 옵션만 비교합니다.',
    parameters: { type: 'object', required: ['amount', 'currency'], properties: {
      amount: { type: 'number', exclusiveMinimum: 0 },
      currency: { type: 'string', enum: ['Ex', 'Div'] },
      objective: { type: 'string', enum: ['balanced', 'dps', 'ehp'] },
      minEleResPct: { type: 'number', minimum: 0, maximum: 90 },
      minChaosResPct: { type: 'number', minimum: -60, maximum: 90 },
      slot: { type: 'string', enum: ['weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt'] },
    } },
  },
  {
    name: 'compute_trade_weights',
    description: '특정 장비 부위의 스탯별 DPS/EHP 기여도 가중치와 공식 PoE 2 거래소 검색 URL을 계산합니다.',
    parameters: {
      type: 'object',
      properties: {
        slotId: {
          type: 'string',
          enum: ['weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt'],
        },
        objective: { type: 'string', enum: ['balanced', 'dps', 'ehp'] },
        maxExalt: { type: 'number', minimum: 1, maximum: 5000 },
      },
      required: ['slotId'],
    },
  },
  {
    name: 'optimize_listing_combinations',
    description: '현재 리그에 사용자가 저장한 매물과 현재 장비를 조합해 총 호가 예산·최저 원소 저항에 맞는 빌드를 로컬로 비교합니다. 가장 유리한 교체안을 미리보기·승인 가능한 제안으로 반환합니다.',
    parameters: { type: 'object', required: ['budgetEx'], properties: {
      budgetEx: { type: 'number', minimum: 0 },
      divineRate: { type: 'number', exclusiveMinimum: 0, description: '사용자가 직접 지정한 1 Divine당 Ex 수치. 지정하지 않으면 현재 리그의 최신 공개 환율을 사용합니다.' },
      objective: { type: 'string', enum: ['balanced', 'dps', 'ehp'] },
      minEleResPct: { type: 'number' },
      minChaosResPct: { type: 'number', minimum: -60, maximum: 90 },
      requireSpiritNonNegative: { type: 'boolean' },
    } },
  },
  {
    name: 'compare_item_text',
    description: '붙여넣은 PoE 2 Ctrl+C 아이템 원문을 현재 장착 장비와 비교해 업그레이드 판정과 수치 변화를 계산합니다.',
    parameters: {
      type: 'object',
      properties: {
        rawText: { type: 'string' },
        slotId: { type: 'string' },
      },
      required: ['rawText'],
    },
  },
  {
    name: 'generate_vendor_regex',
    description: '현재 빌드 결손(저항·생명력·방어)에 맞춘 상점 정규식 또는 사망 로그 기반 경로석 제외 정규식(250자 이하)을 생성합니다.',
    parameters: {
      type: 'object',
      properties: {
        lang: { type: 'string', enum: ['ko', 'en'] },
        mode: { type: 'string', enum: ['vendor', 'waystone_exclude'] },
        excludeModIds: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'generate_build_filter_preview',
    description: '현재 PoB2 빌드의 핵심 베이스·주력 무기·제작 목표를 주입한 5단계 PoE 2 1.0 AST 필터를 생성하고 200종 드롭 미리보기 통계를 반환합니다 (읽기 전용).',
    parameters: {
      type: 'object',
      properties: {
        strictness: { type: 'string', enum: ['soft', 'regular', 'semi-strict', 'strict', 'uber-strict'] },
        craftTargetBase: { type: 'string' },
        craftMinIlvl: { type: 'number' },
      },
    },
  },
  {
    name: 'advise_waystone_regex',
    description: '현재 빌드의 방어 구조(ES/방어/회피)·저항·스킬 기반으로 경로석/석판/유물/상점/보관함 150종 카탈로그 추천 및 250자 압축 정규식을 생성합니다 (읽기 전용).',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['waystone', 'vendor', 'tablet', 'relic', 'stash'] },
        lang: { type: 'string', enum: ['ko', 'en'] },
        compact: { type: 'boolean' },
      },
    },
  },
  {
    name: 'evaluate_craft_program',
    description: '제작 기대/P50/P90 비용과 거래소 매물가 손익 판정 및 선택적 베이지안 시행 로그 가중치 보정을 계산합니다 (읽기 전용).',
    parameters: {
      type: 'object',
      properties: {
        craftExpectedEx: { type: 'number' },
        craftP50Ex: { type: 'number' },
        craftP90Ex: { type: 'number' },
        buyMarketEx: { type: 'number' },
        pobDpsGainPct: { type: 'number' },
        priorWeight: { type: 'number' },
        totalPoolWeight: { type: 'number' },
        observedHits: { type: 'number' },
        observedTrials: { type: 'number' },
      },
    },
  },
  {
    name: 'simulate_party_synergy',
    description: '파티원 오라·저주·징표·깃발 구성으로 솔로 대비 파티 DPS/EHP/최대피격 상승과 중복·저주 상한 충돌을 시뮬레이션합니다 (읽기 전용).',
    parameters: {
      type: 'object',
      properties: {
        members: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              role: { type: 'string', enum: ['carry', 'aurabot', 'cursebot', 'tank_banner', 'culler', 'boss_killer'] },
              buffIds: { type: 'array', items: { type: 'string' } },
              curseLimit: { type: 'number' },
              auraEffectPct: { type: 'number' },
            },
          },
        },
      },
    },
  },
  {
    name: 'search_poe2_knowledge',
    description: 'PoE 2 1.0 리그 치트시트(11종), 아틀라스 패시브 요약, 사망 로그 분석, 시세 정보를 조회합니다.',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', enum: ['cheatsheets', 'deaths', 'atlas', 'market'] },
        query: { type: 'string' },
      },
      required: ['topic'],
    },
  },
  {
    name: 'propose_build_changes',
    description:
      '빌드 변경 오퍼레이션을 메모리 클론에서 시뮬레이션해 실측 Before/After 제안을 생성합니다. 실제 앱 상태는 바꾸지 않으며 유저가 A2UI BuildDiffCard에서 승인해야 적용됩니다.',
    parameters: {
      type: 'object',
      properties: {
        titleKo: { type: 'string' },
        summaryKo: { type: 'string' },
        operations: {
          type: 'array',
          items: { type: 'object' },
          description:
            'ProposalOp 배열. 패시브 allocate_node_path/unallocate_node/respec_tree는 scope(shared/set1/set2, 생략 시 shared), 무기·보조장비 op는 weaponSet(1/2), 스킬 역할은 update_skill_weapon_set을 명시: allocate_node_path, unallocate_node, respec_tree, set_anoint, socket_jewel, equip_unique, equip_pob_item, craft_base, update_gear_mods, update_skill_supports, toggle_skill, update_skill_weapon_set, add_skill_setup, update_config, toggle_flask, toggle_charm, toggle_atlas_node, switch_patch_mode, set_notes',
        },
      },
      required: ['titleKo', 'operations'],
    },
  },
  {
    name: 'render_a2ui_surface',
    description:
      'A2UI v1.0 선언적 위젯을 채팅 버블 안에 렌더링합니다. 권장 단일 엔벨로프 형식: { protocolVersion: "1.0", agent_to_renderer: { type: "createSurface", surfaceId: "unique-id", rootId: "root", dataModel: { key: "초기값" }, components: [{ id: "root", componentType: "Card", properties: { title: "제목", subtitle: "설명", badge: "A2UI" }, children: ["col"] }, { id: "col", componentType: "Column", properties: { gap: 10 }, children: ["chips", "btn"] }, { id: "chips", componentType: "ChoiceChips", properties: { label: "선택", value: "@path:/key", options: ["옵션1", "옵션2"] } }, { id: "btn", componentType: "Button", properties: { label: "제출", variant: "primary", "@call": { function: "submitFormReply", arguments: { key: "@path:/key" } } } }] } }. 지원 컴포넌트: basic(Column, Row, Card, Text, Badge, Divider, MetricGrid, Table, Alert, Button, ChoiceChips, Slider, Select, TextField, Toggle) 및 wraeclast-poe2(BuildDiffCard, BuildAuditCard, PassiveNodeCard, SkillLinkCard, TradeSearchCard, RegexCopyCard, CheatsheetAlertCard).',
    parameters: {
      type: 'object',
      properties: {
        envelopes: {
          type: 'array',
          description: 'A2UI v1.0 createSurface(또는 updateComponents/updateDataModel) 엔벨로프 배열. 모든 컴포넌트는 id와 componentType, properties, children(자식 id 문자열 배열)을 가집니다.',
          items: {
            type: 'object',
            properties: {
              protocolVersion: { type: 'string' },
              agent_to_renderer: {
                type: 'object',
                properties: {
                  type: { type: 'string', enum: ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'] },
                  surfaceId: { type: 'string' },
                  rootId: { type: 'string' },
                  supportedCatalogIds: { type: 'array', items: { type: 'string' } },
                  dataModel: { type: 'object' },
                  components: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        '@catalogId': { type: 'string' },
                        componentType: { type: 'string' },
                        children: { type: 'array', items: { type: 'string' } },
                        properties: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      required: ['envelopes'],
    },
  },
];

const TOOL_LABELS_KO: Record<string, string> = {
  list_build_actions: '빌드 편집 명령 조회',
  run_build_action: '빌드 편집',
  export_build_guides: '.build 내보내기',
  get_calcs_breakdown: '상세 계산 내역 분석',
  query_craft_db: '제작 DB 검색',
  simulate_craft_plan: '제작 계획 시뮬레이션',
  rank_passive_nodes: '패시브 노드 효율 순위',
  search_passive_nodes: '패시브 노드 검색',
  search_gems_and_gear: '젬·장비·고유 검색',
  evaluate_all_skills: '전체 스킬 DPS 평가',
  optimize_support_links: '보조 젬 2L~6L 최적 조합 탐색',
  optimize_build_search: '비편향 외계인 빌드 2단계 탐색',
  optimize_weapon_set_passives: '무기 세트 패시브 최적화',
  discover_unique_synergies: '고유 × 키스톤 2-Way 시너지 발굴',
  audit_build_why: '빌드 "왜?" 시너지·실전성 감사',
  plan_equipment_shopping: 'AI 상점 구매 계획',
  compute_trade_weights: '거래 가중치 계산',
  optimize_listing_combinations: '저장한 매물 조합 비교',
  compare_item_text: '붙여넣기 매물 비교',
  generate_vendor_regex: '맞춤 정규식 생성',
  generate_build_filter_preview: '빌드 연동 1.0 필터 미리보기',
  advise_waystone_regex: '빌드 맞춤 경로석·150종 정규식 추천',
  evaluate_craft_program: '제작 vs 구매 · 베이지안 보정 평가',
  simulate_party_synergy: '파티 오라·저주 시너지 시뮬레이션',
  search_poe2_knowledge: '1.0 지식·사망·시세 조회',
  propose_build_changes: '빌드 변경 시뮬레이션 제안',
  render_a2ui_surface: 'A2UI 위젯 렌더링',
};

export function getAiToolLabelKo(name: string): string {
  return TOOL_LABELS_KO[name] ?? name;
}

function parseWeaponSetOptimizerArgs(args: Record<string, unknown>): WeaponSetPlanOptions {
  const scope = args.scope === 'set1' || args.scope === 'set2' || args.scope === 'both' ? args.scope : null;
  if (!scope) throw new Error('scope는 set1, set2, both 중 하나여야 합니다. 세트 III는 아직 지원하지 않습니다.');
  if (typeof args.maxAdditionalPoints !== 'number' || !Number.isFinite(args.maxAdditionalPoints)) {
    throw new Error('maxAdditionalPoints를 숫자로 명시해야 합니다.');
  }
  const objective = (value: unknown) =>
    value === 'dps' || value === 'ehp' || value === 'balanced' ? value : undefined;
  const setupId = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
  const bossPreset = (value: unknown) =>
    value === 'pinnacle' || value === 'map_boss' || value === 'campaign_boss' ? value : undefined;
  return {
    scope,
    maxAdditionalPoints: Math.max(0, Math.min(30, Math.round(args.maxAdditionalPoints))),
    ...(typeof args.maxRespecPoints === 'number' && Number.isFinite(args.maxRespecPoints)
      ? { maxRespecPoints: Math.max(0, Math.min(150, Math.round(args.maxRespecPoints))) }
      : {}),
    ...(typeof args.maxEvaluations === 'number' && Number.isFinite(args.maxEvaluations)
      ? { maxEvaluations: Math.max(1, Math.min(4096, Math.round(args.maxEvaluations))) }
      : {}),
    ...(typeof args.budgetMs === 'number' && Number.isFinite(args.budgetMs)
      ? { budgetMs: Math.max(100, Math.min(10_000, Math.round(args.budgetMs))) }
      : {}),
    ...(objective(args.objective) ? { objective: objective(args.objective) } : {}),
    ...(objective(args.set1Objective) ? { set1Objective: objective(args.set1Objective) } : {}),
    ...(objective(args.set2Objective) ? { set2Objective: objective(args.set2Objective) } : {}),
    ...(setupId(args.set1SetupId) ? { set1SetupId: setupId(args.set1SetupId) } : {}),
    ...(setupId(args.set2SetupId) ? { set2SetupId: setupId(args.set2SetupId) } : {}),
    ...(bossPreset(args.set1BossPreset) ? { set1BossPreset: bossPreset(args.set1BossPreset) } : {}),
    ...(bossPreset(args.set2BossPreset) ? { set2BossPreset: bossPreset(args.set2BossPreset) } : {}),
    ...(typeof args.minEleResPct === 'number' && Number.isFinite(args.minEleResPct)
      ? { minEleResPct: args.minEleResPct }
      : {}),
  } as WeaponSetPlanOptions;
}

function fastWeaponSetMetric(report: ReturnType<typeof calculatePob2Build>) {
  const warnings: string[] = [];
  if (report.freeSpirit < 0) warnings.push(`정신력 ${Math.abs(report.freeSpirit)} 부족`);
  if (report.str < report.reqStr || report.dex < report.reqDex || report.int < report.reqInt) {
    warnings.push('장비 또는 스킬 요구 능력치 부족');
  }
  return {
    dps: report.effectiveDps,
    ehp: report.overallEhp,
    skill: report.activeSetup?.nameKo ?? report.activeSkill?.nameKo ?? '배정된 스킬 없음',
    str: report.str,
    dex: report.dex,
    int: report.int,
    eleResPct: report.eleResPct,
    warnings,
  };
}

function formatWeaponSetOptimizationResult(
  labelKo: string,
  bundle: NonNullable<AppStore['pob2Bundle']>,
  base: AppStore['pob2State'],
  options: WeaponSetPlanOptions,
  result: ReturnType<typeof optimizeWeaponSetPassives>,
): AiToolExecutionResult {
  const best = result.candidates[0];
  const searchStatus = result.partial ? ' · 탐색 제한 도달 (부분 결과)' : '';
  if (!best) {
    return {
      ok: true,
      labelKo,
      summaryKo: `요청 범위(${options.scope})와 예산 안에서 양 세트 조건을 만족하는 개선 후보를 찾지 못했습니다.${searchStatus}`,
      data: { scope: options.scope, candidates: [], evaluations: result.evaluations, partial: result.partial, evaluationLimitReached: result.evaluationLimitReached, timedOut: result.timedOut },
    };
  }
  const sim = simulateBuildProposal(
    bundle,
    base,
    options.scope === 'set1' ? '무기 I 패시브 최적화' : options.scope === 'set2' ? '무기 II 패시브 최적화' : '무기 I/II 역할별 패시브 최적화',
    `일반 추가 지출 ${best.paidDelta}P · 환불 ${best.refunds}P · ${result.evaluations}회 평가${searchStatus}`,
    best.operations,
    options,
  );
  if (!sim.ok || !sim.proposal) {
    return { ok: false, labelKo, summaryKo: sim.errorKo ?? '후보 제안 변환 실패', data: { error: sim.errorKo } };
  }
  const before = result.baselineReports;
  const proposal: BuildProposal = {
    ...sim.proposal,
    weaponSetPlanOptions: structuredClone(options),
    weaponSetComparison: {
      ...(sim.proposal.weaponSetComparison ?? {}),
      scope: options.scope,
      engineVerified: 'ts_fast',
      paidDelta: best.paidDelta,
      refundNodeCount: best.refunds,
      set1: { before: fastWeaponSetMetric(before.set1), after: fastWeaponSetMetric(best.reports.set1) },
      set2: { before: fastWeaponSetMetric(before.set2), after: fastWeaponSetMetric(best.reports.set2) },
    },
  };
  return {
    ok: true,
    labelKo,
    summaryKo: `후보 ${result.candidates.length}건 · 일반 추가 지출 ${best.paidDelta}P · 환불 ${best.refunds}P · ${result.evaluations}회 평가${searchStatus}`,
    data: {
      scope: options.scope,
      evaluations: result.evaluations,
      partial: result.partial, evaluationLimitReached: result.evaluationLimitReached, timedOut: result.timedOut,
      proposalId: proposal.id,
      candidates: result.candidates.map((candidate) => ({
        engineVerified: 'ts_fast',
        paidDelta: candidate.paidDelta,
        refundNodeCount: candidate.refunds,
        score: candidate.score,
        operations: candidate.operations,
        set1: fastWeaponSetMetric(candidate.reports.set1),
        set2: fastWeaponSetMetric(candidate.reports.set2),
      })),
    },
    createdProposal: proposal,
  };
}

function proposalHasWeaponSetIntent(proposal: BuildProposal): boolean {
  return proposal.operations.some((op) =>
    (('scope' in op) && (op.scope === 'set1' || op.scope === 'set2')) ||
    (('weaponSet' in op) && (op.weaponSet === 1 || op.weaponSet === 2)) ||
    op.kind === 'update_skill_weapon_set',
  );
}

function inferWeaponSetScope(proposal: BuildProposal): 'set1' | 'set2' | 'both' {
  let set1 = false;
  let set2 = false;
  for (const op of proposal.operations) {
    if ('scope' in op && op.scope === 'set1') set1 = true;
    if ('scope' in op && op.scope === 'set2') set2 = true;
    if ('weaponSet' in op && (op.weaponSet === 1 || op.weaponSet === 'both')) set1 = true;
    if ('weaponSet' in op && (op.weaponSet === 2 || op.weaponSet === 'both')) set2 = true;
  }
  return set1 && set2 ? 'both' : set1 ? 'set1' : 'set2';
}

export async function preciselyVerifyWeaponSetProposal(
  bundle: NonNullable<AppStore['pob2Bundle']>,
  before: AppStore['pob2State'],
  proposal: BuildProposal,
  options: Partial<WeaponSetPlanOptions>,
  signal?: AbortSignal,
): Promise<BuildProposal> {
  if (!proposal.simulatedState) throw new Error('검산할 제안 상태가 없습니다.');
  const verified = await verifyWeaponSetTransition(bundle, before, proposal.simulatedState, { ...options, signal });
  const scopes = options.scope === 'both' || options.scope === undefined
    ? (['set1', 'set2'] as const)
    : ([options.scope] as const);
  for (const scope of scopes) {
    const objective = options[scope === 'set1' ? 'set1Objective' : 'set2Objective'] ?? options.objective;
    if (!objective) continue;
    const role = verified[scope];
    const dpsGain = (role.after.dps - role.before.dps) / Math.max(1, role.before.dps);
    const ehpGain = (role.after.ehp - role.before.ehp) / Math.max(1, role.before.ehp);
    const passed = objective === 'dps' ? dpsGain >= 0 : objective === 'ehp' ? ehpGain >= 0 : dpsGain + ehpGain >= 0;
    if (!passed) throw new Error(`${scope === 'set1' ? '무기 I' : '무기 II'} 정밀 검산에서 ${objective.toUpperCase()} 목표가 악화되어 후보를 폐기했습니다.`);
  }
  return {
    ...proposal,
    weaponSetComparison: {
      ...(proposal.weaponSetComparison ?? {}),
      scope: proposal.weaponSetComparison?.scope ?? options.scope ?? inferWeaponSetScope(proposal),
      engineVerified: 'pob2',
      paidDelta: proposal.weaponSetComparison?.paidDelta ?? 0,
      refundNodeCount: proposal.weaponSetComparison?.refundNodeCount ?? 0,
      ...verified,
    },
  };
}


export function executeAiTool(
  toolName: string,
  args: Record<string, unknown>,
  store: AppStore,
): AiToolExecutionResult {
  const labelKo = getAiToolLabelKo(toolName);
  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const calculation = store.pob2Report?.calculation;
  const needsCompleteDps = new Set([
    'optimize_support_links', 'optimize_build_search', 'optimize_weapon_set_passives',
    'discover_unique_synergies', 'audit_build_why', 'compute_trade_weights', 'optimize_listing_combinations',
    'compare_item_text', 'propose_build_changes',
  ]);
  if (calculation && !calculation.completeDpsAvailable &&
      (needsCompleteDps.has(toolName) || toolName === 'rank_passive_nodes')) {
    return {
      ok: false,
      labelKo,
      summaryKo: `선택된 ${calculation.gameVersion ?? calculation.dataVersion} 런타임은 전체 DPS 계산을 제공하지 않습니다.`,
      data: { error: 'calculation_coverage', calculation },
    };
  }

  try {
    switch (toolName) {
      case 'get_calcs_breakdown': {
        if (!bundle) {
          return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        }
        const section = typeof args.section === 'string' ? args.section : 'all';
        const out = currentResults(store.pobPrecise?.view);
        if (out) {
          const metrics = preciseSummary(store.pobPrecise.view)!;
          const isTsCompleteMode = calculation?.completeDpsAvailable !== false;
          const fallbackBd = isTsCompleteMode
            ? calculatePob2Breakdown(bundle.tree, bundle.gems, bundle.socketables, pob)
            : null;
          const spiritTotalRaw = readNum(out.player, 'Spirit') ?? fallbackBd?.spirit.pool.final ?? null;
          const spiritUnresRaw = readNum(out.player, 'SpiritUnreserved') ?? fallbackBd?.spirit.free ?? null;
          const spiritReserved =
            spiritTotalRaw !== null && spiritUnresRaw !== null
              ? Math.max(0, Math.round(spiritTotalRaw - spiritUnresRaw))
              : null;
          const normalizedSpirit = fallbackBd
            ? {
                ...fallbackBd.spirit,
                pool: { ...fallbackBd.spirit.pool, final: Math.round(spiritTotalRaw ?? fallbackBd.spirit.pool.final) },
                reserved: spiritReserved ?? fallbackBd.spirit.reserved,
                free: Math.round(spiritUnresRaw ?? fallbackBd.spirit.free),
              }
            : {
                pool: { final: spiritTotalRaw !== null ? Math.round(spiritTotalRaw) : null },
                reserved: spiritReserved,
                free: spiritUnresRaw !== null ? Math.round(spiritUnresRaw) : null,
              };
          const buildResist = (
            key: 'FireResist' | 'ColdResist' | 'LightningResist' | 'ChaosResist',
            fallbackEntry: { rawPct: number; capPct: number; effectivePct: number; immune?: boolean } | null,
          ) => {
            const val = readNum(out.player, key);
            if (val === null) return fallbackEntry;
            const maxVal = readNum(out.player, `${key}Max`);
            const overCap = readNum(out.player, `${key}OverCap`);
            const capPct = Math.round(maxVal ?? fallbackEntry?.capPct ?? 75);
            const effectivePct = Math.min(capPct, Math.round(val));
            const rawPct = Math.round(val + (overCap !== null && overCap > 0 ? overCap : 0));
            return {
              ...(fallbackEntry ?? {}),
              rawPct,
              capPct,
              effectivePct,
              ...(key === 'ChaosResist' ? { immune: effectivePct >= 100 && (readNum(out.player, 'Life') ?? 2) <= 1 } : {}),
            };
          };
          const normalizedResistances = {
            ...(fallbackBd?.resistances ?? {}),
            fire: buildResist('FireResist', fallbackBd?.resistances.fire ?? null),
            cold: buildResist('ColdResist', fallbackBd?.resistances.cold ?? null),
            lightning: buildResist('LightningResist', fallbackBd?.resistances.lightning ?? null),
            chaos: buildResist('ChaosResist', fallbackBd?.resistances.chaos ?? null),
          };
          const roundOrNull = (v: number | null) => (v !== null ? Math.round(v) : null);
          const normalizedPools = {
            life: roundOrNull(readNum(out.player, 'Life') ?? fallbackBd?.pools.life.final ?? null),
            es: roundOrNull(readNum(out.player, 'EnergyShield') ?? fallbackBd?.pools.es.final ?? null),
            armour: roundOrNull(readNum(out.player, 'Armour') ?? fallbackBd?.pools.armour.final ?? null),
            evasion: roundOrNull(readNum(out.player, 'Evasion') ?? fallbackBd?.pools.evasion.final ?? null),
          };
          return {
            ok: true,
            labelKo,
            summaryKo: `PoB2 ${bundle.tree.version.replace('_', '.')} 정밀 계산 · CombinedDPS ${metrics.combinedDps?.toLocaleString() ?? '미확인'} · EHP ${metrics.ehp?.toLocaleString() ?? '미확인'}`,
            data: {
              engine: 'pob2_native',
              evidence: calculationEvidence(pob, bundle.tree, store.pobPrecise.view),
              metrics, section,
              player: out.player,
              minion: out.minion,
              mainSkill: out.mainSkill,
              fullDps: out.fullDps,
              notCounted: out.notCounted,
              pools: normalizedPools,
              spirit: normalizedSpirit,
              resistances: normalizedResistances,
              fullCharacterMetricsAvailable: true,
            },
          };
        }
        if (calculation?.completeDpsAvailable === false) {
          const defences = displayedEquipmentDefences(pob);
          const spell = selectedSpellIntrinsic(pob, calculation.gameVersion);
          if (section === 'defense') {
            const { armour, evasion, energyShield, runicWard } = defences.totals;
            return { ok: true, labelKo, summaryKo: defences.confirmedSlotCount
              ? `표시된 장비 방어 소계 · 방어도 ${armour}, 회피 ${evasion}, 에너지 보호막 ${energyShield}, 룬 수호 ${runicWard}`
              : '현재 장착한 아이템에서 확인된 방어 수치가 없습니다.',
            data: { displayedEquipmentDefences: defences, fullCharacterMetricsAvailable: false } };
          }
          if (section !== 'all' && section !== 'offense') {
            return {
              ok: false, labelKo, summaryKo: '캐릭터 생명력·보호막·저항은 1.0에서 검증되지 않았습니다.',
              data: { error: 'calculation_coverage', section, fullCharacterMetricsAvailable: false },
            };
          }
          const metric = calculation.scopedDps;
          const projectilePrimary = calculation.weaponPhysicalRateModel === 'projectile_primary';
          const scopeKo = metric.scope === 'verified_linked_primary_weapon_origin_rate'
            ? projectilePrimary ? '현재 링크 범위 주 투사체 무기 기원 기본률' : '현재 링크 범위 주무기 기원 기본률'
            : metric.scope === 'verified_unlinked_primary_weapon_origin_rate'
              ? projectilePrimary ? '무보조 주 투사체 무기 기원 기본률' : '무보조 주무기 기원 기본률'
              : metric.scope === 'verified_linked_primary_physical_rate'
                ? projectilePrimary ? '현재 링크 범위 주 투사체 잔여 물리 기본률' : '현재 링크 범위 주무기 물리 기본률'
                : metric.scope === 'verified_unlinked_primary_physical_rate'
                  ? projectilePrimary ? '무보조 주 투사체 잔여 물리 기본률' : '무보조 주무기 물리 기본률'
                  : metric.scope === 'raw_weapon_physical_dps'
                    ? '무기 자체 물리 DPS'
                    : '범위 제한 DPS';
          return {
            ok: true,
            labelKo,
            summaryKo: spell ? `${spell.name} 젬 Lv.${spell.level} 기본 적중 · ${formatSpellIntrinsicHit(spell)}` : metric.value !== null
              ? `${scopeKo} ${metric.value.toLocaleString()} DPS`
              : '주무기의 물리 피해 범위와 초당 공격 횟수를 확인해 주세요.',
            data: { calculation, scopedDps: metric, spellIntrinsic: spell,
              ...(section === 'all' ? { displayedEquipmentDefences: defences } : {}), fullCharacterMetricsAvailable: false },
          };
        }
        const bd = calculatePob2Breakdown(bundle.tree, bundle.gems, bundle.socketables, pob);
        const data =
          section === 'offense'
            ? bd.offense
            : section === 'defense'
              ? { maxHits: bd.maxHits, ehp: bd.ehp, pools: bd.pools, deflect: bd.deflect, block: bd.block }
              : section === 'life'
                ? bd.pools.life
                : section === 'es'
                  ? bd.pools.es
                  : section === 'resists'
                    ? bd.resistances
                    : {
                        offense: bd.offense
                          ? {
                              effectiveDps: bd.offense.effectiveDps,
                              avgHit: bd.offense.avgHit,
                              effectiveCritChancePct: bd.offense.effectiveCritChancePct,
                            }
                          : null,
                        pools: {
                          life: bd.pools.life.final,
                          es: bd.pools.es.final,
                          armour: bd.pools.armour.final,
                          evasion: bd.pools.evasion.final,
                        },
                        spirit: bd.spirit,
                        resistances: bd.resistances,
                        maxHits: bd.maxHits,
                        ehp: bd.ehp,
                      };
        const versionedData = data && typeof data === 'object'
          ? { calculation: store.pob2Report?.calculation ?? null, ...data }
          : { calculation: store.pob2Report?.calculation ?? null, value: data };
        return {
          ok: true,
          labelKo,
          summaryKo: `DPS ${(bd.offense?.effectiveDps ?? store.pob2Report?.effectiveDps ?? 0).toLocaleString()} · EHP ${bd.ehp.overallEhp.toLocaleString()}`,
          data: versionedData,
        };
      }

      case 'rank_passive_nodes': {
        if (!bundle) {
          return { ok: false, labelKo, summaryKo: '트리 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        }
        const metric = (['dps', 'ehp', 'life', 'es'].includes(String(args.metric))
          ? String(args.metric)
          : 'dps') as 'dps' | 'ehp' | 'life' | 'es';
        const limit = Math.max(1, Math.min(15, Number(args.limit) || 6));
        const scope = (args.scope === 'set1' || args.scope === 'set2' || args.scope === 'shared' ? args.scope : 'shared') as 'shared' | 'set1' | 'set2';
        const setupId = typeof args.setupId === 'string' && args.setupId.trim() ? args.setupId.trim() : undefined;
        const evalState = scope === 'shared' ? pob : weaponSetScenario(pob, scope === 'set1' ? 1 : 2, setupId);
        const ranked = computeTopNodePower(bundle.tree, bundle.gems, bundle.socketables, evalState, limit, metric);
        const enriched = ranked.map((r) => {
          const node = bundle.tree.nodes[r.nodeId];
          const plan = planPassiveAllocation(bundle.tree, pob, { scope, targetNodeId: r.nodeId });
          return {
            nodeId: r.nodeId,
            nameKo: node ? localizePoe2NodeNameKo(node) : r.name,
            nameEn: node?.name ?? r.name,
            kind: node?.kind ?? r.kind,
            dpsGainPct: r.dpsGainPct,
            ehpGainPct: r.ehpGainPct,
            owner: passiveNodeOwner(pob, r.nodeId),
            scope,
            path: plan.ok ? plan.path : [],
            pathCost: plan.ok ? plan.usageAfter.ordinarySpent - plan.usageBefore.ordinarySpent : r.pathLen || 1,
            setPointCost: plan.ok ? plan.setAdded.length : null,
            promotions: plan.ok ? plan.promotions : [],
            blockedReasonKo: plan.ok ? null : plan.errorKo,
            stats: (node?.stats ?? []).slice(0, 4).map(localizePoe2StatKo),
          };
        });
        return {
          ok: true,
          labelKo,
          summaryKo: `${metric.toUpperCase()} 기준 상위 ${enriched.length}개 노드 산출`,
          data: { metric, scope, setupId: setupId ?? null, engineVerified: 'ts_fast', nodes: enriched },
        };
      }

      case 'search_passive_nodes': {
        if (!bundle) {
          return { ok: false, labelKo, summaryKo: '트리 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        }
        const q = String(args.query ?? '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
        const scope = (args.scope === 'set1' || args.scope === 'set2' || args.scope === 'shared' ? args.scope : 'shared') as 'shared' | 'set1' | 'set2';
        const setupId = typeof args.setupId === 'string' && args.setupId.trim() ? args.setupId.trim() : undefined;
        if (scope !== 'shared') weaponSetScenario(pob, scope === 'set1' ? 1 : 2, setupId);
        const allocSet = scope === 'shared'
          ? new Set(pob.allocatedNodeIds)
          : effectivePassiveNodeIds(pob, scope === 'set1' ? 1 : 2);
        const cls = bundle.tree.classes.find((c) => c.id === pob.classId) ?? bundle.tree.classes[0];
        const asc = cls?.ascendancies.find((a) => a.id === pob.ascendancyId);
        const matches = Object.values(bundle.tree.nodes)
          .filter((n) => {
            // Never return illegal nodes from other classes' start positions or other ascendancies.
            if (n.kind === 'start' && n.id !== cls?.startNodeId) return false;
            if (n.asc && n.asc !== asc?.name) return false;
            const ko = localizePoe2NodeNameKo(n).toLowerCase();
            return (
              ko.includes(q) ||
              n.name.toLowerCase().includes(q) ||
              n.stats.some((s) => s.toLowerCase().includes(q))
            );
          })
          .sort((a, b) => {
            const w = (k: string) => (k === 'keystone' ? 3 : k === 'notable' || k === 'ascNotable' ? 2 : 1);
            return w(b.kind) - w(a.kind);
          })
          .slice(0, limit)
          .map((n) => {
            const plan = allocSet.has(n.id) ? null : planPassiveAllocation(bundle.tree, pob, { scope, targetNodeId: n.id });
            return {
              nodeId: n.id,
              nameKo: localizePoe2NodeNameKo(n),
              nameEn: n.name,
              kind: n.kind,
              owner: passiveNodeOwner(pob, n.id),
              scope,
              allocated: allocSet.has(n.id),
              path: plan?.ok ? plan.path : [],
              pathCost: allocSet.has(n.id) ? 0 : plan?.ok ? plan.usageAfter.ordinarySpent - plan.usageBefore.ordinarySpent : null,
              setPointCost: plan?.ok ? plan.setAdded.length : null,
              promotions: plan?.ok ? plan.promotions : [],
              blockedReasonKo: plan && !plan.ok ? plan.errorKo : null,
              stats: n.stats.slice(0, 4).map(localizePoe2StatKo),
            };
          });
        return {
          ok: true,
          labelKo,
          summaryKo: `"${q}" 매칭 노드 ${matches.length}건`,
          data: { query: q, scope, setupId: setupId ?? null, nodes: matches },
        };
      }

      case 'search_gems_and_gear': {
        const kind = String(args.kind ?? 'support');
        const q = String(args.query ?? '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
        if (kind === 'unique') {
          const hits = POE2_UNIQUE_ITEMS.filter(
            (u) => !q || `${u.nameKo} ${u.nameEn} ${u.summaryKo} ${u.slotId} ${u.tagsKo.join(' ')}`.toLowerCase().includes(q),
          ).slice(0, limit);
          return { ok: true, labelKo, summaryKo: `고유 아이템 ${hits.length}건`, data: hits };
        }
        if (kind === 'base') {
          const hits = POE2_ITEM_BASES.filter(
            (b) => !q || `${b.nameKo} ${b.nameEn} ${b.slotId}`.toLowerCase().includes(q),
          ).slice(0, limit);
          return { ok: true, labelKo, summaryKo: `제작 베이스 ${hits.length}건`, data: hits };
        }
        if (kind === 'preset') {
          const hits = BUILD_PRESETS.filter(
            (p) => !q || `${p.nameKo} ${p.classId} ${p.ascendancyId} ${p.taglineKo}`.toLowerCase().includes(q),
          )
            .slice(0, limit)
            .map((p) => ({ id: p.id, nameKo: p.nameKo, classId: p.classId, ascendancyId: p.ascendancyId, taglineKo: p.taglineKo }));
          return { ok: true, labelKo, summaryKo: `스타터 프리셋 ${hits.length}건`, data: hits };
        }
        if (!bundle) return { ok: false, labelKo, summaryKo: '데이터 로딩 중', data: { error: 'bundle not loaded' } };
        if (kind === 'active') {
          const hits = bundle.gems.activeSkills
            .filter((g) => !q || `${g.name} ${g.nameKo} ${g.tagString}`.toLowerCase().includes(q))
            .slice(0, limit)
            .map((g) => ({
              id: g.id, nameKo: g.nameKo, name: g.name, tags: g.tags, spiritCost: g.spiritCost,
              calculationAvailable: g.calculationAvailable !== false,
              unavailableReason: g.unavailableReason ?? null,
              weaponPhysicalRateModel: g.weaponPhysicalRateModel ?? null,
            }));
          return { ok: true, labelKo, summaryKo: `액티브 스킬 ${hits.length}건`, data: hits };
        }
        if (kind === 'support') {
          const hits = bundle.gems.supportGems
            .filter((g) => !q || `${g.name} ${g.nameKo} ${g.tagString}`.toLowerCase().includes(q))
            .slice(0, limit)
            .map((g) => ({
              id: g.id,
              nameKo: g.nameKo,
              name: g.name,
              calculationAvailable: g.calculationAvailable !== false,
              unavailableReason: g.unavailableReason ?? null,
              moreDmgPct: g.calculationAvailable === false ? null : g.moreDmgPct,
              incDmgPct: g.calculationAvailable === false ? null : g.incDmgPct,
              moreSpeedPct: g.calculationAvailable === false ? null : g.moreSpeedPct,
              critMultiPct: g.calculationAvailable === false ? null : g.critMultiPct,
              penPct: g.calculationAvailable === false ? null : g.penPct,
              extraDmgPct: g.calculationAvailable === false ? null : g.extraDmgPct,
              verifiedEffects: g.verifiedEffects ?? null,
            }));
          return { ok: true, labelKo, summaryKo: `서포트 젬 ${hits.length}건`, data: hits };
        }
        const runes = bundle.socketables.socketables
          .filter((r) => !q || `${r.name} ${r.nameKo} ${r.kind}`.toLowerCase().includes(q))
          .slice(0, limit);
        return { ok: true, labelKo, summaryKo: `룬/영혼핵 ${runes.length}건`, data: runes };
      }

      case 'evaluate_all_skills': {
        if (!bundle) return { ok: false, labelKo, summaryKo: '데이터 로딩 중', data: { error: 'bundle not loaded' } };
        if (calculation?.completeDpsAvailable === false) {
          const summary = evaluateAllSkillSetups(bundle.tree, bundle.gems, bundle.socketables, pob);
          const rows = summary.rows.map((row) => {
            const setup = pob.skills.find((entry) => entry.id === row.setupId);
            if (!setup || row.castSet === null) return {
              setupId: row.setupId,
              nameKo: row.nameKo,
              activeSkillId: row.activeSkillId,
              enabled: row.enabled,
              scopedDps: { value: null, scope: 'unavailable', includesSupports: false, wholeCharacter: false, reason: 'skill is unavailable in every equipped weapon set' },
              limitations: ['skill is unavailable in every equipped weapon set'],
            };
            const selected = { ...pob, activeSkillSetupId: setup.id, activeWeaponSet: row.castSet };
            const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, selected);
            return {
              setupId: row.setupId,
              nameKo: row.nameKo,
              activeSkillId: row.activeSkillId,
              enabled: row.enabled,
              scopedDps: report.calculation.scopedDps,
              spellIntrinsic: selectedSpellIntrinsic(selected, report.calculation.gameVersion),
              limitations: report.calculation.limitations,
            };
          });
          const available = rows.filter((row) => row.scopedDps.value !== null).length;
          return {
            ok: true,
            labelKo,
            summaryKo: `스킬 ${rows.length}개 · 범위 제한 DPS ${available}개 · 주문 기본 적중 ${rows.filter(row => row.spellIntrinsic).length}개`,
            data: { rows, fullDps: null, fullDpsAvailable: false },
          };
        }
        const summary = evaluateAllSkillSetups(bundle.tree, bundle.gems, bundle.socketables, pob);
        return {
          ok: true,
          labelKo,
          summaryKo: `스킬 ${summary.rows.length}개 · Full DPS ${summary.fullDps.toLocaleString()}`,
          data: summary,
        };
      }

      case 'optimize_support_links': {
        if (!bundle) return { ok: false, labelKo, summaryKo: '데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const setupId = typeof args.setupId === 'string' && args.setupId.trim() ? args.setupId.trim() : pob.activeSkillSetupId;
        const maxLinks = Math.max(2, Math.min(6, Math.round(Number(args.maxLinks) || 6)));
        const targetState =
          setupId !== pob.activeSkillSetupId && pob.skills.some((s) => s.id === setupId)
            ? { ...pob, activeSkillSetupId: setupId }
            : pob;
        const opt = computeOptimalSupportLinks(bundle.tree, bundle.gems, bundle.socketables, targetState);
        const steps = opt.steps
          .filter((st) => st.links <= maxLinks)
          .map((st) => ({
            links: st.links,
            supportCount: st.supportCount,
            dps: st.dps,
            gainFromBasePct: st.gainFromBasePct,
            gainFromPrevPct: st.gainFromPrevPct,
            manaCostPerCast: st.manaCostPerCast,
            supports: st.supports.map((g) => ({ id: g.id, nameKo: g.nameKo, name: g.name, manaMult: g.manaMult })),
          }));
        const best = steps[steps.length - 1];
        return {
          ok: true,
          labelKo,
          summaryKo: best
            ? `${best.links}L 최적 DPS ${best.dps.toLocaleString()} (+${best.gainFromBasePct}%, 후보 ${opt.compatibleCandidateCount}종)`
            : `호환 보조 젬 ${opt.compatibleCandidateCount}종 분석 완료`,
          data: {
            activeSkillId: opt.activeSkillId,
            baseUnlinkedDps: opt.baseUnlinkedDps,
            compatibleCandidateCount: opt.compatibleCandidateCount,
            steps,
          },
        };
      }

      case 'optimize_build_search': {
        if (!bundle) return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const req = parseOptimizerRequestArgs(args, store);
        const result = runBuildOptimization(bundle, pob, req);
        return formatOptimizationToolResult(labelKo, bundle, pob, result);
      }

      case 'optimize_weapon_set_passives': {
        if (!bundle) return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const options = parseWeaponSetOptimizerArgs(args);
        const result = optimizeWeaponSetPassives(bundle, pob, options);
        return formatWeaponSetOptimizationResult(labelKo, bundle, pob, options, result);
      }

      case 'discover_unique_synergies': {
        if (!bundle) return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const parsed = parseSynergyScanArgs(args, store);
        const scan = scanUniqueSynergiesTs(bundle, pob, {
          objective: parsed.objective,
          bossPreset: parsed.bossPreset,
          maxBudgetEx: parsed.maxBudgetEx,
          slots: parsed.slots,
          includeUnknownPrice: parsed.includeUnknownPrice,
        });
        return {
          ok: true,
          labelKo,
          summaryKo: `고유 ${scan.uniqueScanned}종 × 키스톤 분석 · 2-Way 시너지 ${scan.synergies.length}건 (${scan.ms}ms)`,
          data: {
            ...scan,
            marketSource: '내장 카탈로그 (동기 모드)',
            isMarketLive: false,
          },
        };
      }

      case 'audit_build_why': {
        if (!bundle) return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const bossPreset = ['pinnacle', 'map_boss', 'campaign_boss'].includes(String(args.bossPreset))
          ? (String(args.bossPreset) as BossBaselinePresetId)
          : undefined;
        const allowSelfAppliedDebuffs =
          typeof args.allowSelfAppliedDebuffs === 'boolean' ? args.allowSelfAppliedDebuffs : false;
        const proposalId = typeof args.proposalId === 'string' && args.proposalId.trim() ? args.proposalId.trim() : null;
        if (proposalId) {
          const matched = (store.aiProposals ?? []).find((p) => p.id === proposalId);
          if (!matched) {
            return {
              ok: false,
              labelKo,
              summaryKo: `요청한 빌드 제안 ID(${proposalId})를 찾지 못했습니다.`,
              data: { error: 'proposal not found', proposalId },
            };
          }
          const why = auditBuildProposal(bundle, pob, matched, {
            bossPreset,
            allowSelfAppliedDebuffs,
          });
          return {
            ok: true,
            labelKo,
            summaryKo: `${matched.titleKo} · 8대 Floor ${why.audit.certificate.floors.filter((f) => f.passed).length}/8 · ${why.audit.playability.grade}`,
            data: {
              target: 'proposal',
              proposalId: matched.id,
              titleKo: matched.titleKo,
              audit: why.audit,
              groupAblations: why.groupAblations,
              breakdownDiffs: why.breakdownDiffs,
              explanationFactsKo: why.explanationFactsKo,
            },
          };
        }
        const targetProposal = (store.aiProposals ?? []).find((p) => p.status === 'pending') ?? (store.aiProposals ?? [])[0];

        if (targetProposal) {
          const why = auditBuildProposal(bundle, pob, targetProposal, {
            bossPreset,
            allowSelfAppliedDebuffs,
          });
          return {
            ok: true,
            labelKo,
            summaryKo: `${targetProposal.titleKo} · 8대 Floor ${why.audit.certificate.floors.filter((f) => f.passed).length}/8 · ${why.audit.playability.grade}`,
            data: {
              target: 'proposal',
              proposalId: targetProposal.id,
              titleKo: targetProposal.titleKo,
              audit: why.audit,
              groupAblations: why.groupAblations,
              breakdownDiffs: why.breakdownDiffs,
              explanationFactsKo: why.explanationFactsKo,
            },
          };
        }

        const preset = bossPreset ?? defaultBossPresetForLevel(pob.level);
        const { evalState, configLock, floorSpec } = buildBossBaselineState(pob, {
          preset,
          gemsData: bundle.gems,
          allowSelfAppliedDebuffs,
        });
        const rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, evalState);
        const floorEval = evaluateHardFloors(floorInputFromTsReport(rep, evalState), floorSpec);
        const cert = buildVerificationCertificate(configLock, floorEval);
        const playability = evaluatePlayability(rep);
        const audit = {
          niche: 'playable' as const,
          engineVerified: 'ts_fast' as const,
          estimatedCostEx: null,
          respecPointsUsed: 0,
          certificate: cert,
          synergyInteractions: [],
          playability,
        };
        return {
          ok: true,
          labelKo,
          summaryKo: `현재 빌드 8대 Floor ${cert.floors.filter((f) => f.passed).length}/8 통과 · ${playability.grade}`,
          data: {
            target: 'current_build',
            proposalId: null,
            audit,
            bottlenecksKo: floorEval.bottlenecksKo,
            explanationFactsKo: [
              `[검증 전제] ${configLock.bossPresetLabelKo} 고정 · 충전/플라스크 OFF · 8대 Floor ${cert.floors.filter((f) => f.passed).length}/8 통과`,
              ...(floorEval.bottlenecksKo.length > 0 ? [`[미달 병목] ${floorEval.bottlenecksKo.join(' · ')}`] : []),
              `[실전 조작감] ${playability.grade} · 순수 마나 ${playability.netManaPerSec >= 0 ? '+' : ''}${playability.netManaPerSec}/s`,
            ],
          },
        };
      }

      case 'plan_equipment_shopping': return runShopTool(args, store);
      case 'compute_trade_weights': {
        if (!bundle) return { ok: false, labelKo, summaryKo: '데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const slotId = String(args.slotId ?? 'weapon') as GearSlotId;
        const objective = (['balanced', 'dps', 'ehp'].includes(String(args.objective))
          ? String(args.objective)
          : 'balanced') as TradeWeightObjective;
        const maxExalt = Math.max(1, Math.min(5000, Number(args.maxExalt) || 80));
        const report = computeSlotStatWeights(
          bundle.tree,
          bundle.gems,
          bundle.socketables,
          pob,
          slotId,
          objective,
          maxExalt,
          store.selectedLeague,
        );
        return {
          ok: true,
          labelKo,
          summaryKo: `${report.slotKo} 상위 가중치 ${report.weights.slice(0, 3).map((w) => w.labelKo).join(', ')}`,
          data: report,
        };
      }

      case 'compare_item_text': {
        if (!bundle) return { ok: false, labelKo, summaryKo: '데이터 로딩 중', data: { error: 'bundle not loaded' } };
        const rawText = String(args.rawText ?? '');
        const slotOverride = typeof args.slotId === 'string' ? (args.slotId as GearSlotId) : undefined;
        const cmp = comparePastedItemAgainstSlot(
          bundle.tree,
          bundle.gems,
          bundle.socketables,
          pob,
          rawText,
          slotOverride,
        );
        if (!cmp) {
          return { ok: false, labelKo, summaryKo: '아이템 파싱 실패', data: { error: '유효한 PoE 2 Ctrl+C 텍스트가 아닙니다.' } };
        }
        return {
          ok: true,
          labelKo,
          summaryKo: `${cmp.verdictLabelKo} (DPS ${cmp.dpsDeltaPct >= 0 ? '+' : ''}${cmp.dpsDeltaPct}%, EHP ${cmp.ehpDeltaPct >= 0 ? '+' : ''}${cmp.ehpDeltaPct}%)`,
          data: cmp,
        };
      }

      case 'generate_vendor_regex': {
        const lang = args.lang === 'en' ? 'en' : 'ko';
        const mode = args.mode === 'waystone_exclude' ? 'waystone_exclude' : 'vendor';
        if (mode === 'waystone_exclude') {
          const validWaystoneExcludes = new Set(
            REGEX_OPTIONS.filter((o) => o.mode === 'waystone' && o.kind === 'exclude').map((o) => o.id),
          );
          const explicitIds = Array.isArray(args.excludeModIds)
            ? args.excludeModIds.filter((id): id is string => typeof id === 'string' && validWaystoneExcludes.has(id))
            : [];
          const deathModIds = (store.deathLogs ?? [])
            .flatMap((d) => d.modIds ?? [])
            .filter((id) => validWaystoneExcludes.has(id));
          const damageFallbackIds: string[] = [];
          for (const d of store.deathLogs ?? []) {
            if (d.damageType === '지속피해(DoT)') damageFallbackIds.push('ws-burn', 'ws-recov');
            else if (d.damageType === '화염' || d.damageType === '냉기' || d.damageType === '번개') {
              damageFallbackIds.push('ws-pen', 'ws-maxres', 'ws-ew');
            } else if (d.damageType === '물리') {
              damageFallbackIds.push('ws-crit', 'ws-bleed');
            } else if (d.damageType === '카오스') {
              damageFallbackIds.push('ws-bleed', 'ws-recov');
            }
          }
          const chosen = [...new Set(
            explicitIds.length > 0
              ? explicitIds
              : deathModIds.length > 0
                ? deathModIds
                : damageFallbackIds.length > 0
                  ? damageFallbackIds
                  : ['ws-pen', 'ws-maxres', 'ws-burn'],
          )];
          const built = buildPoe2Regex({
            mode: 'waystone',
            clientLang: lang,
            selectedIds: chosen,
            minPackSize: 0,
            minRarity: 0,
            minWaystoneDrop: 0,
            customInclude: '',
            customExclude: '',
          });
          return {
            ok: true,
            labelKo,
            summaryKo: `경로석 제외 정규식 ${built.charCount}/250자 생성 완료`,
            data: {
              regex: built.regex,
              charCount: built.charCount,
              mode: 'waystone',
              selectedIds: chosen,
              reasonsKo: chosen.map((id) => REGEX_OPTIONS.find((o) => o.id === id)?.labelKo ?? id),
            },
          };
        }
        if (!store.pob2Report) {
          return { ok: false, labelKo, summaryKo: '계산 결과 없음', data: { error: 'no report' } };
        }
        if (!store.pob2Report.calculation.completeDpsAvailable) {
          return {
            ok: false,
            labelKo,
            summaryKo: '1.0 전체 캐릭터 방어·자원 계산이 검증되기 전에는 빌드 기반 상인 정규식을 만들지 않습니다.',
            data: { error: 'calculation_coverage', calculation: store.pob2Report.calculation },
          };
        }
        const res = buildVendorRegexFromBuild(pob, store.pob2Report, lang);
        return {
          ok: true,
          labelKo,
          summaryKo: `${res.charCount}/250자 정규식 생성 완료`,
          data: res,
        };
      }

      case 'generate_build_filter_preview': {
        const strictnessRaw = String(args.strictness ?? 'regular');
        const strictness: FilterStrictnessId = (['soft', 'regular', 'semi-strict', 'strict', 'uber-strict'] as const).includes(
          strictnessRaw as FilterStrictnessId,
        )
          ? (strictnessRaw as FilterStrictnessId)
          : 'regular';
        const baseDoc = createPoe2FilterPreset(strictness, []);
        const injected = injectBuildAwareFilterRules(baseDoc, {
          state: pob,
          craftTargetBase: typeof args.craftTargetBase === 'string' ? args.craftTargetBase : null,
          craftMinIlvl: typeof args.craftMinIlvl === 'number' ? args.craftMinIlvl : null,
        });
        const validation = validateFilterAst(injected);
        const corpus = createFilterTestCorpus200();
        const shownCount = corpus.filter((item) => evaluateFilterAst(injected, item).action === 'Show').length;
        return {
          ok: true,
          labelKo,
          summaryKo: `${strictness} 필터 생성 (200종 중 ${shownCount}종 표시 · 핵심 베이스 ${injected.coreBaseTypes.length}종)`,
          data: {
            strictness,
            valid: validation.valid,
            ruleCount: injected.rules.length,
            coreBaseTypes: injected.coreBaseTypes,
            corpusTotal: corpus.length,
            corpusShown: shownCount,
            corpusHidden: corpus.length - shownCount,
            warnings: validation.warnings,
          },
        };
      }

      case 'advise_waystone_regex': {
        const modeRaw = String(args.mode ?? 'waystone');
        const mode = (['waystone', 'vendor', 'tablet', 'relic', 'stash'] as const).includes(
          modeRaw as 'waystone' | 'vendor' | 'tablet' | 'relic' | 'stash',
        )
          ? (modeRaw as 'waystone' | 'vendor' | 'tablet' | 'relic' | 'stash')
          : 'waystone';
        const lang = args.lang === 'en' ? 'en' : 'ko';
        const compact = args.compact !== false;
        const advice = adviseRegexForBuild({
          mode,
          state: pob,
          report: store.pob2Report,
          preciseOutputs: store.pobPrecise?.view?.outputs ?? null,
        });
        const built = buildPoe2Regex({
          mode,
          clientLang: lang,
          selectedIds: advice.recommendedIds,
          minPackSize: 0,
          minRarity: 0,
          minWaystoneDrop: 0,
          customInclude: '',
          customExclude: '',
          compact,
        });
        return {
          ok: true,
          labelKo,
          summaryKo: `${advice.summaryKo} (${built.charCount}/250자${built.savedChars ? `, ${built.savedChars}자 압축` : ''})`,
          data: {
            mode,
            lang,
            compact,
            regex: built.regex,
            charCount: built.charCount,
            savedChars: built.savedChars ?? 0,
            summaryKo: advice.summaryKo,
            reasons: advice.reasons,
          },
        };
      }

      case 'evaluate_craft_program': {
        const decision = evaluateCraftVsBuyDecision({
          craftExpectedEx: typeof args.craftExpectedEx === 'number' ? args.craftExpectedEx : null,
          craftP50Ex: typeof args.craftP50Ex === 'number' ? args.craftP50Ex : null,
          craftP90Ex: typeof args.craftP90Ex === 'number' ? args.craftP90Ex : null,
          buyMarketEx: typeof args.buyMarketEx === 'number' ? args.buyMarketEx : null,
          pobDpsGainPct: typeof args.pobDpsGainPct === 'number' ? args.pobDpsGainPct : null,
        });
        const calibration =
          typeof args.priorWeight === 'number' && typeof args.totalPoolWeight === 'number'
            ? calibrateAffixWeightFromTrials({
                modId: 'ai-eval-mod',
                priorWeight: args.priorWeight,
                totalPoolWeight: args.totalPoolWeight,
                observedHits: typeof args.observedHits === 'number' ? args.observedHits : 0,
                observedTrials: typeof args.observedTrials === 'number' ? args.observedTrials : 0,
              })
            : null;
        return {
          ok: true,
          labelKo,
          summaryKo: decision.headlineKo,
          data: { decision, calibration },
        };
      }

      case 'simulate_party_synergy': {
        const outputs = store.pobPrecise?.view?.outputs;
        const pOut = outputs?.player;
        const offOut = outputs?.mainSkill?.isMinion && outputs.minion ? outputs.minion : pOut;
        const rep = store.pob2Report;
        const nativeDps = typeof offOut?.CombinedDPS === 'number' && offOut.CombinedDPS > 0 ? offOut.CombinedDPS : null;
        const nativeEhp = typeof pOut?.TotalEHP === 'number' && pOut.TotalEHP > 0 ? pOut.TotalEHP : null;
        const nativeMaxHit =
          typeof pOut?.PhysicalMaximumHitTaken === 'number' && pOut.PhysicalMaximumHitTaken > 0
            ? pOut.PhysicalMaximumHitTaken
            : null;
        const tsComplete = rep?.calculation?.completeDpsAvailable !== false;
        const tsDps = tsComplete && rep?.effectiveDps && rep.effectiveDps > 0 ? rep.effectiveDps : null;
        const tsEhp = tsComplete && rep?.overallEhp && rep.overallEhp > 0 ? rep.overallEhp : null;
        const tsMaxHit = tsComplete && rep?.physMaxHit && rep.physMaxHit > 0 ? rep.physMaxHit : null;
        const usingHypotheticalBaseline = (nativeDps ?? tsDps) === null || (nativeEhp ?? tsEhp) === null;
        const soloDps = nativeDps ?? tsDps ?? 100_000;
        const soloEhp = nativeEhp ?? tsEhp ?? 25_000;
        const soloMaxHit = nativeMaxHit ?? tsMaxHit ?? 10_000;
        const rawMembers = Array.isArray(args.members) ? args.members : [];
        const members: PartyMemberSetup[] =
          rawMembers.length > 0
            ? rawMembers.map((m, idx) => {
                const row = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
                return {
                  id: `m-${idx + 1}`,
                  name: typeof row.name === 'string' ? row.name : `파티원 ${idx + 1}`,
                  role: (['carry', 'aurabot', 'cursebot', 'tank_banner', 'culler', 'boss_killer'].includes(String(row.role))
                    ? row.role
                    : 'aurabot') as PartyMemberSetup['role'],
                  buffIds: Array.isArray(row.buffIds) ? row.buffIds.filter((x): x is string => typeof x === 'string') : [],
                  curseLimit: typeof row.curseLimit === 'number' ? row.curseLimit : undefined,
                  auraEffectPct: typeof row.auraEffectPct === 'number' ? row.auraEffectPct : undefined,
                };
              })
            : [
                { id: 'm-1', name: '오라 서포터', role: 'aurabot', buffIds: ['sceptre-malice', 'sceptre-discipline', 'ally-damage-presence'], auraEffectPct: 25 },
                { id: 'm-2', name: '저주 서포터', role: 'cursebot', buffIds: ['curse-conductivity', 'debuff-shock-exposure'], curseLimit: 2 },
              ];
        const sim = simulatePartySynergy({ soloDps, soloEhp, soloMaxHit, members });
        const baselineNoticeKo = usingHypotheticalBaseline
          ? '가상 기준치(10만 DPS / 2.5만 EHP) 적용 — 내 빌드 실측은 데스크톱 PoB2 필요'
          : null;
        return {
          ok: true,
          labelKo,
          summaryKo: `파티 시너지 DPS +${sim.dpsGainPct}% · EHP +${sim.ehpGainPct}% · 충돌 ${sim.conflicts.length}건${baselineNoticeKo ? ` (${baselineNoticeKo})` : ''}`,
          data: {
            ...sim,
            baselineSource: usingHypotheticalBaseline ? 'hypothetical_reference' : nativeDps !== null ? 'pob2' : 'ts_fast',
            baselineNoticeKo,
            availableBuffCatalogCount: PARTY_BUFF_CATALOG_10.length,
          },
        };
      }

      case 'search_poe2_knowledge': {
        const topic = String(args.topic ?? 'cheatsheets');
        const q = String(args.query ?? '').trim().toLowerCase();
        if (topic === 'deaths') {
          return {
            ok: true,
            labelKo,
            summaryKo: `사망 기록 ${store.deathLogs.length}건 분석`,
            data: {
              totalDeaths: store.deathLogs.length,
              analysis: store.deathAnalysis,
              recent: store.deathLogs.slice(0, 8),
            },
          };
        }
        if (topic === 'atlas') {
          const selected = pob.atlasNodeIds ?? [];
          return {
            ok: true,
            labelKo,
            summaryKo: `아틀라스 ${selected.length}개 노드 할당`,
            data: {
              summary: summarizeAtlasBonuses(selected),
              allocatedIds: selected,
              availableNodes: POE2_ATLAS_NODES.filter((n) => !q || `${n.nameKo} ${n.nameEn} ${n.branch}`.toLowerCase().includes(q)).slice(0, 12),
            },
          };
        }
        if (topic === 'market') {
          const allItems = store.marketRates.items;
          const items = allItems
            .filter((i) => !q || `${i.nameKo} ${i.nameEn ?? ''} ${i.category}`.toLowerCase().includes(q))
            .slice(0, 12);
          const findRate = (keys: string[]) =>
            allItems.find((entry) => {
              const hay = `${entry.id} ${entry.nameKo} ${entry.nameEn ?? ''}`.toLowerCase();
              return keys.some((k) => hay.includes(k));
            });
          const fmtEx = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : Number(n.toFixed(1)).toLocaleString());
          const keyQuotes: string[] = [];
          const divine = findRate(['divine', '신성한 오브']);
          const chaos = findRate(['chaos', '카오스 오브']);
          const annul = findRate(['annul', '소멸의 오브']);
          if (divine && Number.isFinite(divine.priceEx) && divine.priceEx > 0) {
            keyQuotes.push(`신성한 오브(디바인) ${fmtEx(divine.priceEx)} 엑잘`);
          }
          if (chaos && Number.isFinite(chaos.priceEx) && chaos.priceEx > 0) {
            keyQuotes.push(`카오스 오브 ${fmtEx(chaos.priceEx)} 엑잘`);
          }
          if (annul && Number.isFinite(annul.priceEx) && annul.priceEx > 0) {
            keyQuotes.push(`소멸의 오브 ${fmtEx(annul.priceEx)} 엑잘`);
          }
          const live = Boolean(store.marketRates.isLive) && !store.marketRates.awaitingQuotes;
          const leagueLabel = store.marketRates.league || store.selectedLeague;
          const summaryKo =
            live && keyQuotes.length > 0
              ? `${leagueLabel} 실시간 시세: ${keyQuotes.join(' · ')} (총 ${items.length}건)`
              : keyQuotes.length > 0
                ? `${leagueLabel} 참고 시세(실시간 시세 미연동): ${keyQuotes.join(' · ')}`
                : `${leagueLabel} 시세 데이터 없음 (실시간 시세 미연동)`;
          return {
            ok: true,
            labelKo,
            summaryKo,
            data: { league: leagueLabel, isLive: live, items },
          };
        }
        const matchedSheets = CHEAT_SHEETS.filter((s) => {
          if (!q) return true;
          const entriesText = s.sections
            .flatMap((sec) => sec.entries ?? [])
            .map((e) => `${e.nameKo} ${e.text} ${e.note ?? ''}`)
            .join(' ');
          return `${s.nameKo} ${s.nameEn} ${s.summaryKo} ${s.id} ${entriesText}`.toLowerCase().includes(q);
        }).slice(0, 4);
        const compact = matchedSheets.map((s) => {
          const flatEntries = s.sections.flatMap((sec) => sec.entries ?? []);
          return {
            id: s.id,
            titleKo: s.nameKo,
            subtitleKo: s.summaryKo,
            entries: flatEntries.slice(0, 5).map((e) => ({
              titleKo: e.nameKo,
              summaryKo: e.text,
              counterplayKo: e.note ?? e.text,
            })),
          };
        });
        return {
          ok: true,
          labelKo,
          summaryKo: `1.0 치트시트 ${compact.length}종 조회`,
          data: { sheets: compact, gearCount: Object.keys(resolveEffectiveGear(pob)).length },
        };
      }

      case 'propose_build_changes': {
        if (!bundle) {
          return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
        }
        const titleKo = String(args.titleKo ?? 'AI 빌드 변경 제안');
        const summaryKo = String(args.summaryKo ?? '');
        const operations = Array.isArray(args.operations) ? (args.operations as ProposalOp[]) : [];
        const sim = simulateBuildProposal(bundle, pob, titleKo, summaryKo, operations);
        if (!sim.ok || !sim.proposal) {
          return {
            ok: false,
            labelKo,
            summaryKo: sim.errorKo ?? '제안 시뮬레이션 실패',
            data: { error: sim.errorKo, warnings: sim.warningsKo },
          };
        }
        return {
          ok: true,
          labelKo,
          summaryKo: `${sim.proposal.changesKo.length}건 검증 완료 (${sim.proposal.deltas[0]?.labelKo ?? '계산 완료'})`,
          data: {
            proposalId: sim.proposal.id,
            titleKo: sim.proposal.titleKo,
            changesKo: sim.proposal.changesKo,
            deltas: sim.proposal.deltas,
            warningsKo: sim.warningsKo,
          },
          createdProposal: sim.proposal,
        };
      }

      case 'render_a2ui_surface': {
        const rawEnvs = Array.isArray(args.envelopes) ? (args.envelopes as A2uiEnvelope[]) : [];
        if (rawEnvs.length === 0) {
          return {
            ok: false,
            labelKo,
            summaryKo: 'A2UI 엔벨로프가 비어 있음',
            data: { rendered: 0, error: 'envelopes 배열에 최소 1개의 A2UI 엔벨로프가 필요합니다.' },
          };
        }
        const inspected = inspectA2uiEnvelopeBatch(rawEnvs);
        const invalidRenderBatch =
          inspected.recognizedCount === 0 || inspected.failedRenderSurfaceIds.length > 0;
        if (invalidRenderBatch) {
          const error =
            inspected.failedRenderSurfaceIds.length > 0
              ? `배치 내 서피스(${inspected.failedRenderSurfaceIds.join(', ')})가 렌더링 가능한 루트 컴포넌트를 만들지 못해 전체 배치가 적용되지 않았습니다(rendered: 0). 해당 서피스를 수정해 전체 envelopes를 다시 호출해 주세요. ` +
                '예시: { protocolVersion: "1.0", agent_to_renderer: { type: "createSurface", surfaceId: "form-1", rootId: "root", dataModel: {...}, components: [{ id: "root", componentType: "Card", properties: { title: "..." }, children: ["col"] }, ...] } }'
              : '전달된 envelopes에서 유효한 A2UI 연산을 찾지 못해 아무것도 적용되지 않았습니다(rendered: 0). ' +
                '{ protocolVersion: "1.0", agent_to_renderer: { type: "createSurface", surfaceId: "form-1", rootId: "root", dataModel: {...}, components: [{ id: "root", componentType: "Card", properties: { title: "..." }, children: ["col"] }, ...] } } 형식으로 다시 호출해 주세요.';
          return {
            ok: false,
            labelKo,
            summaryKo: 'A2UI 서피스 형식 오류 (렌더링 불가)',
            data: {
              rendered: 0,
              failedSurfaceIds: inspected.failedRenderSurfaceIds,
              error,
            },
          };
        }
        const mountedCount = inspected.mountedSurfaces.length;
        return {
          ok: true,
          labelKo,
          summaryKo:
            mountedCount > 0
              ? `A2UI 서피스 ${mountedCount}건 마운트`
              : `A2UI 서피스 업데이트 ${inspected.recognizedCount}건 적용`,
          data: {
            rendered: mountedCount,
            appliedOps: inspected.recognizedCount,
            surfaceIds:
              mountedCount > 0
                ? inspected.mountedSurfaces.map((s) => s.surfaceId)
                : inspected.targetSurfaceIds,
          },
          a2uiEnvelopes: rawEnvs,
        };
      }

      default:
        return {
          ok: false,
          labelKo,
          summaryKo: `알 수 없는 도구: ${toolName}`,
          data: { error: `unknown tool ${toolName}` },
        };
    }
  } catch (err) {
    return {
      ok: false,
      labelKo,
      summaryKo: err instanceof Error ? err.message : String(err),
      data: { error: err instanceof Error ? err.message : String(err) },
    };
  }
}

export interface ExecuteAiToolAsyncOptions {
  getStore?: () => AppStore;
  signal?: AbortSignal;
  onProgress?: (note: string) => void;
}

function readNum(obj: Record<string, unknown> | null | undefined, key: string): number | null {
  const v = obj?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function parseOptimizerRequestArgs(args: Record<string, unknown>, store: AppStore): BuildOptimizerRequest {
  const objective = (['balanced', 'dps', 'ehp', 'max_hit'].includes(String(args.objective))
    ? String(args.objective)
    : 'balanced') as OptimizerObjective;
  const bossPreset = ['pinnacle', 'map_boss', 'campaign_boss'].includes(String(args.bossPreset))
    ? (String(args.bossPreset) as BossBaselinePresetId)
    : undefined;
  const floorOverrides: Partial<HardFloorSpec> = {};
  if (typeof args.minPhysMaxHit === 'number' && Number.isFinite(args.minPhysMaxHit)) {
    floorOverrides.minPhysMaxHit = Math.max(0, args.minPhysMaxHit);
  }
  if (typeof args.minEleMaxHit === 'number' && Number.isFinite(args.minEleMaxHit)) {
    floorOverrides.minEleMaxHit = Math.max(0, args.minEleMaxHit);
  }
  if (typeof args.minChaosMaxHit === 'number' && Number.isFinite(args.minChaosMaxHit)) {
    floorOverrides.minChaosMaxHit = Math.max(0, args.minChaosMaxHit);
  }
  if (typeof args.minMoveSpeedMod === 'number' && Number.isFinite(args.minMoveSpeedMod)) {
    floorOverrides.minMoveSpeedMod = Math.max(0.5, Math.min(2.0, args.minMoveSpeedMod));
  }

  const divineItem = store.marketRates?.items?.find(
    (i) => i.id.toLowerCase() === 'divine' || i.nameEn?.toLowerCase() === 'divine orb',
  );
  const divineExRate = divineItem && divineItem.priceEx > 0 ? divineItem.priceEx : 110;
  const customBudgetEx =
    typeof args.budgetEx === 'number' && Number.isFinite(args.budgetEx) && args.budgetEx >= 0
      ? args.budgetEx
      : undefined;

  return {
    objective,
    ...(bossPreset ? { bossPreset } : {}),
    ...(Object.keys(floorOverrides).length > 0 ? { floorOverrides } : {}),
    ...(typeof args.allowSelfAppliedDebuffs === 'boolean' ? { allowSelfAppliedDebuffs: args.allowSelfAppliedDebuffs } : {}),
    ...(typeof args.maxAdditionalPoints === 'number' && Number.isFinite(args.maxAdditionalPoints)
      ? { maxAdditionalPoints: Math.max(0, Math.min(30, Math.round(args.maxAdditionalPoints))) }
      : {}),
    ...(args.maxRespecPoints === 'unlimited'
      ? { maxRespecPoints: 'unlimited' as const }
      : typeof args.maxRespecPoints === 'number' && Number.isFinite(args.maxRespecPoints)
        ? { maxRespecPoints: Math.max(0, Math.min(150, Math.round(args.maxRespecPoints))) }
        : {}),
    divineExRate,
    ...(customBudgetEx !== undefined
      ? {
          budgetTiers: [
            { tier: 'ssf_0ex' as const, labelKo: '맨땅 (0 Ex)', maxEx: 0 },
            { tier: 'custom' as const, labelKo: `지정 예산 (${Math.round(customBudgetEx)} Ex)`, maxEx: customBudgetEx },
          ],
        }
      : {}),
    ...(typeof args.includeUnknownPriceUniques === 'boolean'
      ? { includeUnknownPriceUniques: args.includeUnknownPriceUniques }
      : {}),
    ...(typeof args.runAntiMetaPass === 'boolean' ? { runAntiMetaPass: args.runAntiMetaPass } : {}),
    ...(typeof args.temporalEnabled === 'boolean'
      ? {
          temporalPlan: {
            enabled: args.temporalEnabled,
            ...(typeof args.tempRespecAllowance === 'number' && Number.isFinite(args.tempRespecAllowance)
              ? { tempRespecAllowance: Math.max(5, Math.min(30, Math.round(args.tempRespecAllowance))) }
              : {}),
          },
        }
      : {}),
    budgetMs:
      typeof args.budgetMs === 'number' && Number.isFinite(args.budgetMs)
        ? Math.max(250, Math.min(10_000, Math.round(args.budgetMs)))
        : 2200,
  };
}

const VALID_GEAR_SLOTS = new Set<GearSlotId>([
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
]);

function parseSynergyScanArgs(args: Record<string, unknown>, store: AppStore) {
  const objective = (['balanced', 'dps', 'ehp', 'max_hit'].includes(String(args.objective))
    ? String(args.objective)
    : 'balanced') as OptimizerObjective;
  const bossPreset = ['pinnacle', 'map_boss', 'campaign_boss'].includes(String(args.bossPreset))
    ? (String(args.bossPreset) as BossBaselinePresetId)
    : undefined;
  const maxBudgetEx =
    typeof args.maxBudgetEx === 'number' && Number.isFinite(args.maxBudgetEx) && args.maxBudgetEx >= 0
      ? args.maxBudgetEx
      : undefined;
  const slots = Array.isArray(args.slots)
    ? args.slots.filter((s): s is GearSlotId => typeof s === 'string' && VALID_GEAR_SLOTS.has(s as GearSlotId))
    : undefined;
  const divineItem = store.marketRates?.items?.find(
    (i) => i.id.toLowerCase() === 'divine' || i.nameEn?.toLowerCase() === 'divine orb',
  );
  const divineExRate = divineItem && divineItem.priceEx > 0 ? divineItem.priceEx : 110;
  return {
    objective,
    bossPreset,
    maxBudgetEx,
    slots,
    divineExRate,
    includeUnknownPrice: typeof args.includeUnknownPrice === 'boolean' ? args.includeUnknownPrice : undefined,
    runAntiMeta: typeof args.runAntiMeta === 'boolean' ? args.runAntiMeta : true,
    budgetMs:
      typeof args.budgetMs === 'number' && Number.isFinite(args.budgetMs)
        ? Math.max(250, Math.min(10_000, Math.round(args.budgetMs)))
        : 4000,
  };
}

function formatOptimizationToolResult(
  labelKo: string,
  bundle: NonNullable<AppStore['pob2Bundle']>,
  pob: AppStore['pob2State'],
  result: BuildOptimizationResult,
  meta?: {
    pobVerification?: Pob2BatchVerificationReport;
    marketSource?: string;
    isMarketLive?: boolean;
  },
): AiToolExecutionResult {
  const pobById = new Map((meta?.pobVerification?.verified ?? []).map((v) => [v.candidate.id, v]));
  const usePobGate = Boolean(meta?.pobVerification);
  const activeCandidates = usePobGate
    ? result.candidates
        .filter((c) => pobById.has(c.id))
        .map((c) => {
          const v = pobById.get(c.id)!;
          return { ...c, certificate: v.certificate, floorEval: v.pobFloorEval };
        })
    : result.candidates;
  const feasibleFound = activeCandidates.length > 0;
  const mergedBottlenecks = Array.from(
    new Set([
      ...result.bottlenecksKo,
      ...(meta?.pobVerification?.rejectedBottlenecksKo ?? []),
    ]),
  );

  const best = activeCandidates[0] ?? null;
  const bestPob = best ? pobById.get(best.id) : undefined;
  let createdProposal: BuildProposal | undefined;

  if (best && best.operations.length > 0) {
    const sim = simulateBuildProposal(bundle, pob, best.titleKo, best.summaryKo, best.operations);
    if (sim.ok && sim.proposal) {
      const physRatio =
        best.report.overallEhp > 0
          ? Math.round((best.report.physMaxHit / best.report.overallEhp) * 1000) / 1000
          : 0;
      const unbuffedRatioPct = bestPob?.unbuffedRatioPct ?? null;
      const flags: BuildProposal['audit'] extends infer A
        ? A extends { playability: { flags: infer F } }
          ? F
          : never
        : never = [];
      if (physRatio > 0 && physRatio < 0.15) {
        flags.push({
          severity: 'warn',
          code: 'oneshot_skew',
          detailKo: `EHP 대비 물리 최대 피격 비율이 낮습니다(${Math.round(physRatio * 100)}%).`,
        });
      }
      if (unbuffedRatioPct !== null && unbuffedRatioPct < 55) {
        flags.push({
          severity: 'warn',
          code: 'conditional_gap',
          detailKo: `비버프(UNBUFFED) DPS 비율이 ${unbuffedRatioPct}%로 조건부 버프 의존도가 높습니다.`,
        });
      }
      if (best.report.baseSkillSpeed > 0 && best.report.actionsPerSec < best.report.baseSkillSpeed * 0.9) {
        flags.push({
          severity: 'warn',
          code: 'clunky_speed',
          detailKo: `공격/시전 속도가 기본 속도 대비 다소 느립니다(${best.report.actionsPerSec.toFixed(2)}/s).`,
        });
      }
      if (best.equippedUniques.some((u) => u.priceEx === null)) {
        flags.push({
          severity: 'info',
          code: 'price_unknown',
          detailKo: '일부 고유 아이템의 실시간 시세가 미확인 상태입니다.',
        });
      }

      const initialAudit: NonNullable<BuildProposal['audit']> = {
        niche: best.niche,
        engineVerified: bestPob ? 'pob2' : 'ts_fast',
        ...(bestPob ? { verificationScope: 'active_set' as const } : {}),
        estimatedCostEx: best.estimatedCostEx,
        respecPointsUsed: best.respecPointsUsed,
        certificate: best.certificate,
        synergyInteractions: [],
        playability: {
          grade: flags.some((f) => f.severity === 'warn') ? '조작감 주의' : '실전 권장',
          netManaPerSec: best.report.netManaPerSec,
          unbuffedRatioPct,
          physMaxHitRatio: physRatio,
          actionsPerSec: best.report.actionsPerSec,
          flags,
        },
        ...(best.temporalPlan ? { temporalPlan: best.temporalPlan } : {}),
      };

      const whyAudit = auditBuildProposal(bundle, pob, sim.proposal, {
        bossPreset: result.bossPreset,
        existingAudit: initialAudit,
        unbuffedRatioPct,
      });

      createdProposal = {
        ...sim.proposal,
        audit: {
          ...initialAudit,
          synergyInteractions: whyAudit.audit.synergyInteractions,
        },
      };
    }
  }

  const compactCandidates = activeCandidates.slice(0, 6).map((c) => {
    const pv = pobById.get(c.id);
    return {
      id: c.id,
      niche: c.niche,
      engineVerified: pv ? 'pob2' : 'ts_fast',
      budgetTier: c.budgetTier,
      budgetTierLabelKo: c.budgetTierLabelKo,
      titleKo: c.titleKo,
      summaryKo: c.summaryKo,
      estimatedCostEx: c.estimatedCostEx,
      respecPointsUsed: c.respecPointsUsed,
      addedNodeCount: c.addedNodeIds.length,
      removedNodeCount: c.removedNodeIds.length,
      anointNodeId: c.anointNodeId,
      equippedUniques: c.equippedUniques.map((u) => ({ slotId: u.slotId, nameKo: u.nameKo, nameEn: u.nameEn, priceEx: u.priceEx })),
      antiMetaBlockedKo: c.antiMetaBlockedKo ?? [],
      temporalPlan: c.temporalPlan ?? null,
      certificate: c.certificate,
      metrics: pv
        ? {
            dps: Math.round(pv.pobStats.FullDPS || pv.pobStats.CombinedDPS || pv.pobStats.TotalDPS || c.report.effectiveDps),
            physMaxHit: Math.round(pv.pobStats.PhysicalMaximumHitTaken ?? c.report.physMaxHit),
            eleMaxHit: Math.round(
              Math.min(
                pv.pobStats.FireMaximumHitTaken ?? c.report.eleMaxHit,
                pv.pobStats.ColdMaximumHitTaken ?? c.report.eleMaxHit,
                pv.pobStats.LightningMaximumHitTaken ?? c.report.eleMaxHit,
              ),
            ),
            chaosMaxHit: Math.round(pv.pobStats.ChaosMaximumHitTaken ?? c.report.chaosMaxHit),
            eleResPct: Math.round(
              Math.min(
                pv.pobStats.FireResist ?? c.report.eleResPct,
                pv.pobStats.ColdResist ?? c.report.eleResPct,
                pv.pobStats.LightningResist ?? c.report.eleResPct,
              ),
            ),
            netManaPerSec: Math.round((pv.pobStats.NetManaRegen ?? c.report.netManaPerSec) * 100) / 100,
            moveSpeedMod: Math.round((pv.pobStats.EffectiveMovementSpeedMod ?? c.report.effectiveMoveSpeedMod) * 100) / 100,
            actionsPerSec: Math.round((pv.pobStats.Speed ?? c.report.actionsPerSec) * 100) / 100,
            freeSpirit: Math.round(pv.pobStats.SpiritUnreserved ?? c.report.freeSpirit),
            unbuffedRatioPct: pv.unbuffedRatioPct,
          }
        : {
            dps: c.report.effectiveDps,
            physMaxHit: c.report.physMaxHit,
            eleMaxHit: c.report.eleMaxHit,
            chaosMaxHit: c.report.chaosMaxHit,
            eleResPct: c.report.eleResPct,
            netManaPerSec: c.report.netManaPerSec,
            moveSpeedMod: c.report.effectiveMoveSpeedMod,
            actionsPerSec: c.report.actionsPerSec,
            freeSpirit: c.report.freeSpirit,
          },
      operations: c.operations,
    };
  });

  const tierSummary = result.tierResults.map((t) => ({
    tier: t.tier,
    labelKo: t.labelKo,
    maxEx: t.maxEx,
    feasibleFound: usePobGate
      ? Boolean(t.bestCandidate && pobById.has(t.bestCandidate.id))
      : t.feasibleFound,
    timedOut: Boolean(t.timedOut),
    bestDps: t.bestCandidate?.report.effectiveDps ?? null,
    bestPhysMaxHit: t.bestCandidate?.report.physMaxHit ?? null,
    estimatedCostEx: t.bestCandidate?.estimatedCostEx ?? null,
    bottlenecksKo: t.bottlenecksKo,
  }));

  const engineTag = usePobGate ? 'PoB2 정밀 검증' : '고속 TS 엔진';

  return {
    ok: true,
    labelKo,
    summaryKo: feasibleFound
      ? `${engineTag} 8대 Floor 통과 해 ${activeCandidates.length}건 발굴 (${result.diagnostics.evaluations.toLocaleString()}회 평가 · ${result.diagnostics.elapsedMs}ms)`
      : `${engineTag} 기준 8대 Floor 통과 해 0건 (무음 완화 없음 · 병목 ${mergedBottlenecks.length}건 진단)`,
    data: {
      feasibleFound,
      engineVerified: usePobGate ? 'pob2' : 'ts_fast',
      ...(usePobGate ? { verificationScope: 'active_set' } : {}),
      objective: result.objective,
      bossPreset: result.bossPreset,
      configLock: result.configLock,
      floorSpec: result.floorSpec,
      tierSummary,
      antiMetaBlockedKo: result.antiMetaBlockedKo,
      candidates: compactCandidates,
      bottlenecksKo: mergedBottlenecks,
      proposalId: createdProposal?.id ?? null,
      marketSource: meta?.marketSource ?? '오프라인 참고 시세',
      isMarketLive: meta?.isMarketLive ?? false,
      ...(meta?.pobVerification
        ? {
            pob2Verification: {
              verifiedCount: meta.pobVerification.verified.length,
              rejectedCount: meta.pobVerification.rejectedCount,
              timedOut: meta.pobVerification.timedOut,
              baseUnbuffedRatioPct: meta.pobVerification.baseUnbuffedRatioPct,
              evals: meta.pobVerification.evals,
              ms: meta.pobVerification.ms,
            },
          }
        : {}),
      diagnostics: result.diagnostics,
    },
    ...(createdProposal ? { createdProposal } : {}),
  };
}

/**
 * Asynchronous AI tool dispatcher. Uses Web Worker for heavy optimization and the embedded
 * PoB2 LuaJIT engine (`store.pobPrecise`) when available on desktop to enrich calculation/ranking
 * results, while falling back cleanly to the fast TS engine in web/offline environments.
 */
export async function executeAiToolAsync(
  toolName: string,
  args: Record<string, unknown>,
  store: AppStore,
  opts: ExecuteAiToolAsyncOptions = {},
): Promise<AiToolExecutionResult> {
  const currentPob2State = () => store.getCurrentPob2State?.() ?? store.pob2State;
  const makeAborted = (): AiToolExecutionResult => ({
    ok: false,
    labelKo: getAiToolLabelKo(toolName),
    summaryKo: '사용자가 도구 실행을 취소했습니다.',
    data: { error: 'aborted' },
  });

  if (opts.signal?.aborted) {
    return makeAborted();
  }

  if (buildAuthoringTools.some(tool => tool.name === toolName)) {
    return executeBuildAuthoringTool(toolName, args, opts.getStore ?? (() => store));
  }

  if (toolName === 'query_craft_db' || toolName === 'simulate_craft_plan') {
    const { runCraftTool } = await import('./craftTools');
    return runCraftTool(toolName, args, store, opts.signal);
  }

  const enginePref = typeof args.engine === 'string' ? args.engine : 'auto';
  const canUsePob2 =
    enginePref !== 'fast' &&
    isPobEngineCompatible(
      store.pobPrecise?.view.calculationTreeVersion,
      store.pob2Bundle?.tree.version,
      currentPob2State().patchMode,
    ) &&
    hasPob2Engine() &&
    Boolean(store.pobPrecise?.view.available && typeof store.pobPrecise.withBuild === 'function');
  const calculation = store.pob2Report?.calculation;
  const unavailableAsyncTools = new Set([
    'optimize_listing_combinations', 'optimize_weapon_set_passives', 'optimize_build_search',
    'audit_build_why', 'discover_unique_synergies',
  ]);
  const allowedViaNativePob2 =
    canUsePob2 &&
    (toolName === 'optimize_listing_combinations' ||
      toolName === 'compare_item_text' ||
      toolName === 'rank_passive_nodes' ||
      toolName === 'compute_trade_weights');
  if (toolName === 'compare_item_text' && canUsePob2 && calculation && !calculation.completeDpsAvailable) {
    const labelKo = getAiToolLabelKo(toolName);
    const rawText = String(args.rawText ?? '').trim();
    if (!rawText) {
      return { ok: false, labelKo, summaryKo: '비교할 아이템 텍스트가 비어 있습니다.', data: { error: 'empty rawText' } };
    }
    const base = currentPob2State();
    const slotId = typeof args.slotId === 'string'
      ? (args.slotId as GearSlotId)
      : guessGearSlotFromItemText(rawText);
    const pobSlotName =
      slotId === 'weapon' || slotId === 'offhand'
        ? GEAR_SLOT_TO_POB_SLOT[slotId] + ['', ' Swap', ' Set 3'][activeGearSet(base) - 1]
        : GEAR_SLOT_TO_POB_SLOT[slotId];
    try {
      opts.onProgress?.(`PoB2 정밀 엔진으로 ${GEAR_SLOT_LABELS_KO[slotId] ?? slotId} 장착 비교 중…`);
      const englishRaw = toPob2EnglishItemText(rawText);
      const power = await store.pobPrecise.withBuild((call) =>
        call<PobItemSwapPower>('itemSwapPower', { raw: englishRaw, slot: pobSlotName }),
      );
      if (opts.signal?.aborted) return makeAborted();
      const dpsPct = Math.round(
        (readNum(power.pct, 'FullDPS') ??
          readNum(power.pct, 'CombinedDPS') ??
          readNum(power.pct, 'TotalDPS') ??
          readNum(power.pct, 'MinionCombinedDPS') ??
          0) * 10,
      ) / 10;
      const ehpPct = Math.round((readNum(power.pct, 'TotalEHP') ?? 0) * 10) / 10;
      const verdictLabelKo =
        dpsPct >= 2 || ehpPct >= 3 || dpsPct + ehpPct >= 4
          ? '업그레이드 추천'
          : dpsPct <= -2 && ehpPct <= -2
            ? '현재 장비 유지 권장'
            : '상황에 따라 선택';
      return {
        ok: true,
        labelKo,
        summaryKo: `PoB2 정밀 · ${GEAR_SLOT_LABELS_KO[slotId] ?? slotId} ${verdictLabelKo} (DPS ${dpsPct >= 0 ? '+' : ''}${dpsPct}%, EHP ${ehpPct >= 0 ? '+' : ''}${ehpPct}%)`,
        data: {
          engineVerified: 'pob2',
          slotId,
          verdictLabelKo,
          dpsDeltaPct: dpsPct,
          ehpDeltaPct: ehpPct,
          deltas: power.deltas,
          pct: power.pct,
        },
      };
    } catch (err) {
      return {
        ok: false,
        labelKo,
        summaryKo: `PoB2 정밀 아이템 비교 실패: ${err instanceof Error ? err.message : String(err)}`,
        data: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }
  if (toolName === 'rank_passive_nodes' && canUsePob2 && calculation && !calculation.completeDpsAvailable && store.pob2Bundle) {
    const labelKo = getAiToolLabelKo(toolName);
    const requestedScope = typeof args.scope === 'string' && args.scope.trim() ? args.scope.trim() : 'shared';
    const base = currentPob2State();
    const requestedSetupId = typeof args.setupId === 'string' && args.setupId.trim() ? args.setupId.trim() : null;
    if (requestedScope !== 'shared' || (requestedSetupId && requestedSetupId !== base.activeSkillSetupId)) {
      const reason =
        requestedScope !== 'shared'
          ? `1.0 데스크톱 PoB2 정밀 패시브 효율 계산은 현재 활성 세팅의 공용(shared) 트리 기준으로만 지원합니다. 요청한 무기 세트 범위(${requestedScope})는 현재 활성 세팅으로 대체하지 않았습니다.`
          : `1.0 데스크톱 PoB2 정밀 패시브 효율 계산은 현재 활성 스킬(${base.activeSkillSetupId}) 기준으로만 지원합니다. 먼저 해당 스킬(${requestedSetupId})을 활성 스킬로 전환한 뒤 다시 요청하세요.`;
      return {
        ok: false,
        labelKo,
        summaryKo: reason,
        data: {
          error: 'unsupported_scope_in_pob2_10',
          requestedScope,
          requestedSetupId,
          activeSkillSetupId: base.activeSkillSetupId,
          engineVerified: 'pob2',
        },
      };
    }
    const metric = (['dps', 'ehp', 'life', 'es'].includes(String(args.metric)) ? String(args.metric) : 'dps') as
      | 'dps'
      | 'ehp'
      | 'life'
      | 'es';
    const limit = Math.max(1, Math.min(15, Math.round(Number(args.limit ?? 5) || 5)));
    const tree = store.pob2Bundle.tree;
    const allocated = new Set(base.allocatedNodeIds);
    const pointUsage = calculatePassivePointUsage(tree, base);
    const maxPathSteps =
      pointUsage.ordinaryBudget !== null
        ? Math.min(5, Math.max(0, pointUsage.ordinaryBudget - pointUsage.ordinarySpent))
        : 5;
    const adj = new Map<string, string[]>();
    for (const [a, b] of tree.edges) {
      let listA = adj.get(a);
      if (!listA) {
        listA = [];
        adj.set(a, listA);
      }
      listA.push(b);
      let listB = adj.get(b);
      if (!listB) {
        listB = [];
        adj.set(b, listB);
      }
      listB.push(a);
    }
    // BFS outward from shared-tree allocated nodes within verifiedPath's ordinary budget and 5-step cap.
    const dist = new Map<string, number>();
    const queue: string[] = [];
    for (const id of allocated) {
      if (tree.nodes[id]) {
        dist.set(id, 0);
        queue.push(id);
      }
    }
    const candidates: Array<{ nodeId: string; pathCost: number }> = [];
    for (let head = 0; head < queue.length && candidates.length < 24; head++) {
      const cur = queue[head];
      const d = dist.get(cur) ?? 0;
      if (d >= maxPathSteps) continue;
      for (const nextId of adj.get(cur) ?? []) {
        if (dist.has(nextId)) continue;
        const nextNode = tree.nodes[nextId];
        if (!nextNode || nextNode.asc) continue;
        dist.set(nextId, d + 1);
        queue.push(nextId);
        if ((nextNode.kind === 'notable' || nextNode.kind === 'keystone') && Number.isInteger(Number(nextId))) {
          candidates.push({ nodeId: nextId, pathCost: d + 1 });
          if (candidates.length >= 24) break;
        }
      }
    }
    if (candidates.length === 0) {
      return { ok: true, labelKo, summaryKo: '인접 미할당 주요 노드를 찾지 못했습니다.', data: { metric, engineVerified: 'pob2', nodes: [] } };
    }
    try {
      opts.onProgress?.(`PoB2 정밀 엔진으로 인접 주요 노드 ${candidates.length}개 평가 중…`);
      const pobRes = await store.pobPrecise.withBuild((call) =>
        call<PobNodePowerResult>('nodePower', { nodeIds: candidates.map((c) => Number(c.nodeId)), mode: 'add' }),
      );
      if (opts.signal?.aborted) return makeAborted();
      const byId = new Map(pobRes.results.map((r) => [String(r.id), r]));
      const metricKey =
        metric === 'ehp' ? 'TotalEHP' : metric === 'life' ? 'Life' : metric === 'es' ? 'EnergyShield' : 'CombinedDPS';
      const nodes = candidates
        .map((c) => {
          const node = tree.nodes[c.nodeId];
          const row = byId.get(c.nodeId);
          if (!node || !row) return null;
          const pathCost = Math.max(1, row.pathDist ?? c.pathCost);
          return {
            nodeId: node.id,
            nameKo: localizePoe2NodeNameKo(node),
            nameEn: node.name,
            kind: node.kind,
            dpsGainPct: Math.round((row.pct.CombinedDPS ?? row.pct.FullDPS ?? row.pct.MinionCombinedDPS ?? 0) * 100) / 100,
            ehpGainPct: Math.round((row.pct.TotalEHP ?? 0) * 100) / 100,
            pathCost,
            stats: node.stats.slice(0, 4).map(localizePoe2StatKo),
            pob2Delta:
              metric === 'dps'
                ? (row.deltas.CombinedDPS ?? row.deltas.FullDPS ?? row.deltas.MinionCombinedDPS ?? 0)
                : (row.deltas[metricKey] ?? 0),
            pob2Verified: true as const,
          };
        })
        .filter((n): n is NonNullable<typeof n> => n !== null)
        .sort((a, b) => Number(b.pob2Delta) / Math.max(1, b.pathCost) - Number(a.pob2Delta) / Math.max(1, a.pathCost))
        .slice(0, limit);
      return {
        ok: true,
        labelKo,
        summaryKo: `PoB2 1.0 정밀 ${metric.toUpperCase()} 기준 상위 ${nodes.length}개 노드 산출`,
        data: { metric, engineVerified: 'pob2', nodes },
      };
    } catch (err) {
      return {
        ok: false,
        labelKo,
        summaryKo: `PoB2 노드 효율 계산 실패: ${err instanceof Error ? err.message : String(err)}`,
        data: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }
  if (toolName === 'compute_trade_weights' && canUsePob2 && calculation && !calculation.completeDpsAvailable && store.pob2Bundle) {
    const labelKo = getAiToolLabelKo(toolName);
    const slotId = (typeof args.slotId === 'string' && Object.hasOwn(GEAR_SLOT_LABELS_KO, args.slotId)
      ? args.slotId
      : 'weapon') as GearSlotId;
    const objective = (['dps', 'ehp', 'balanced'].includes(String(args.objective))
      ? String(args.objective)
      : 'balanced') as TradeWeightObjective;
    const maxExalt = Math.max(1, Math.min(100_000, Math.round(Number(args.maxExalt ?? 80) || 80)));
    const base = currentPob2State();
    try {
      opts.onProgress?.(`PoB2 정밀 엔진으로 ${GEAR_SLOT_LABELS_KO[slotId]} 옵션 가중치 계산 중…`);
      const weightsReport = await computePob2SlotStatWeights({
        state: base,
        slotId,
        objective,
        buildRevision: fingerprintBuildState(base),
        bundle: store.pob2Bundle,
        report: store.pob2Report,
        runItemSwapPower: (raw, pobSlot) =>
          store.pobPrecise.withBuild((call) => call<PobItemSwapPower>('itemSwapPower', { raw, slot: pobSlot })),
      });
      if (opts.signal?.aborted) return makeAborted();
      const activeTerms = weightsReport.weights
        .filter((w) => w.tradeWeight > 0)
        .slice(0, 6)
        .map((w) => ({ statId: w.statId, weight: w.tradeWeight }));
      const query = buildWeightedSumTrade2Query(slotId, activeTerms, {
        category: inferSlotTradeCategory(slotId, base, store.pob2Bundle),
        securableOnly: true,
        maxExaltPrice: maxExalt,
        minWeightedSum: weightsReport.minWeightedSum,
      });
      const tradeUrlKr = buildTrade2BrowserUrl(store.selectedLeague, query, 'kakao');
      const tradeUrlGlobal = buildTrade2BrowserUrl(store.selectedLeague, query, 'global');
      return {
        ok: true,
        labelKo,
        summaryKo: `PoB2 1.0 정밀 · ${GEAR_SLOT_LABELS_KO[slotId]} 상위 가중치 ${weightsReport.weights.slice(0, 3).map((w) => w.labelKo).join(', ')}`,
        data: {
          engineVerified: 'pob2',
          slotId,
          slotKo: GEAR_SLOT_LABELS_KO[slotId],
          tradeUrlKr,
          tradeUrlGlobal,
          weights: weightsReport.weights,
        },
      };
    } catch (err) {
      return {
        ok: false,
        labelKo,
        summaryKo: `PoB2 거래 가중치 계산 실패: ${err instanceof Error ? err.message : String(err)}`,
        data: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }
  if (toolName === 'propose_build_changes' && canUsePob2 && store.pob2Bundle?.tree.version === '1_0') {
    const labelKo=getAiToolLabelKo(toolName);
    const op=Array.isArray(args.operations) && args.operations.length===1 ? args.operations[0] : null;
    const failed=(error:string)=>({ok:false,labelKo,summaryKo:error,data:{error}});
    if (op?.kind!=='allocate_node_path' || (op.scope && op.scope!=='shared') || typeof op.nodeId!=='string' ||
        !Object.hasOwn(store.pob2Bundle.tree.nodes,op.nodeId)) {
      return failed('1.0 정밀 제안은 공용 경로 한 개씩 검산합니다. 장비는 저장한 매물 조합 비교를 사용하세요.');
    }
    const base=currentPob2State();
    try {
      const {proposal}=await verifyPath(store.pob2Bundle,base,op.nodeId,store.pobPrecise.view.pobCommit);
      if(opts.signal?.aborted) return makeAborted();
      if(fingerprintBuildState(base)!==fingerprintBuildState(currentPob2State())) return failed('검산 중 빌드가 변경됐습니다.');
      return {ok:true,labelKo,summaryKo:proposal.summaryKo,createdProposal:proposal,
        data:{proposalId:proposal.id,changesKo:proposal.changesKo,deltas:proposal.deltas,verification:proposal.verification}};
    } catch(error) {return failed(error instanceof Error ? error.message : '경로 검산 실패');}
  }
  if (calculation && !calculation.completeDpsAvailable && unavailableAsyncTools.has(toolName) && !allowedViaNativePob2) {
    return {
      ok: false,
      labelKo: getAiToolLabelKo(toolName),
      summaryKo: `선택된 ${calculation.gameVersion ?? calculation.dataVersion} 런타임은 전체 DPS 검증을 제공하지 않습니다.`,
      data: { error: 'calculation_coverage', calculation },
    };
  }

  if (toolName === 'optimize_listing_combinations') {
    const { runListingTool } = await import('./listingTool');
    return runListingTool(args, store, canUsePob2, opts);
  }

  if (toolName === 'optimize_weapon_set_passives') {
    const labelKo = getAiToolLabelKo(toolName);
    const bundle = store.pob2Bundle;
    if (!bundle) return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
    const base = currentPob2State();
    const baseFingerprint = fingerprintBuildState(base);
    try {
      const options = parseWeaponSetOptimizerArgs(args);
      opts.onProgress?.(`무기 세트 ${options.scope} 패시브 후보를 제한 탐색 중…`);
      const result = await optimizeWeaponSetPassivesAsync(bundle, base, options, opts.signal);
      if (opts.signal?.aborted) return makeAborted();
      if (fingerprintBuildState(currentPob2State()) !== baseFingerprint) {
        return { ok: false, labelKo, summaryKo: '탐색 중 빌드가 변경되어 결과를 폐기했습니다.', data: { error: 'stale' } };
      }
      let formatted = formatWeaponSetOptimizationResult(labelKo, bundle, base, options, result);
      if (formatted.createdProposal && canUsePob2) {
        const rejected: string[] = [];
        let verifiedResult: AiToolExecutionResult | null = null;
        for (const [index, candidate] of result.candidates.entries()) {
          opts.onProgress?.(`무기 I/II 후보 ${index + 1}/${result.candidates.length}를 PoB2 정밀 엔진으로 검산 중…`);
          const candidateFormatted = formatWeaponSetOptimizationResult(labelKo, bundle, base, options, {
            ...result,
            candidates: [candidate],
          });
          if (!candidateFormatted.createdProposal) continue;
          try {
            const verified = await preciselyVerifyWeaponSetProposal(bundle, base, candidateFormatted.createdProposal, options, opts.signal);
            verifiedResult = {
              ...candidateFormatted,
              summaryKo: `${candidateFormatted.summaryKo} · PoB2 정밀 검산`,
              data: {
                ...(candidateFormatted.data as Record<string, unknown>),
                engineVerified: 'pob2',
                rejectedPreciseCandidates: rejected,
                candidates: ((candidateFormatted.data as { candidates?: Array<Record<string, unknown>> }).candidates ?? []).map((entry, entryIndex) =>
                  entryIndex === 0
                    ? {
                        ...entry,
                        engineVerified: 'pob2',
                        set1: verified.weaponSetComparison!.set1.after,
                        set2: verified.weaponSetComparison!.set2.after,
                      }
                    : entry,
                ),
              },
              createdProposal: verified,
            };
            break;
          } catch (error) {
            if (opts.signal?.aborted) return makeAborted();
            rejected.push(error instanceof Error ? error.message : String(error));
          }
        }
        if (fingerprintBuildState(currentPob2State()) !== baseFingerprint) {
          return { ok: false, labelKo, summaryKo: '검산 중 빌드가 변경되어 결과를 폐기했습니다.', data: { error: 'stale' } };
        }
        formatted = verifiedResult ?? {
          ok: true,
          labelKo,
          summaryKo: `TS 후보 ${result.candidates.length}건이 모두 PoB2 정밀 조건에서 탈락했습니다.`,
          data: {
            scope: options.scope,
            candidates: [],
            evaluations: result.evaluations,
            timedOut: result.timedOut,
            engineVerified: 'pob2',
            rejectedPreciseCandidates: rejected,
          },
        };
      }
      return formatted;
    } catch (err) {
      if (opts.signal?.aborted) return makeAborted();
      return { ok: false, labelKo, summaryKo: err instanceof Error ? err.message : String(err), data: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  if (toolName === 'optimize_build_search') {
    const labelKo = getAiToolLabelKo(toolName);
    const bundle = store.pob2Bundle;
    if (!bundle) {
      return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
    }
    try {
      const base = currentPob2State();
      const baseFingerprint = fingerprintBuildState(base);
      const req = parseOptimizerRequestArgs(args, store);
      const market = await fetchUniqueMarketSnapshot(store.selectedLeague || 'Conquerors of Wraeclast', {
        divineExRate: req.divineExRate,
        serverBaseUrl: store.serverUrl,
      });
      if (market.isLive) {
        req.uniquePriceExByName = { ...market.priceExByName, ...(req.uniquePriceExByName ?? {}) };
        if (market.divineExRate && market.divineExRate > 0) {
          req.divineExRate = market.divineExRate;
        }
        if (market.popularUniqueNames.length > 0) {
          req.antiMetaPopularUniques = Array.from(
            new Set([...(req.antiMetaPopularUniques ?? []), ...market.popularUniqueNames]),
          );
        }
      }
      if (opts.signal?.aborted) {
        return { ok: false, labelKo, summaryKo: '사용자가 도구 실행을 취소했습니다.', data: { error: 'aborted' } };
      }

      const result = await runBuildOptimizationInWorker(bundle, base, req, {
        signal: opts.signal,
        onProgress: opts.onProgress,
      });
      if (fingerprintBuildState(currentPob2State()) !== baseFingerprint) {
        return { ok: false, labelKo, summaryKo: '탐색 중 빌드가 변경되어 결과를 폐기했습니다.', data: { error: 'stale' } };
      }

      let pobVerification: Pob2BatchVerificationReport | undefined;
      if (canUsePob2 && result.candidates.length > 0 && !opts.signal?.aborted) {
        try {
          pobVerification = await verifyCandidatesWithPob2(store.pobPrecise.withBuild, result, {
            signal: opts.signal,
            onProgress: opts.onProgress,
          });
        } catch {
          // Fall back to TS fast verification if PoB2 VM is busy or errors out.
        }
      }
      if (fingerprintBuildState(currentPob2State()) !== baseFingerprint) {
        return { ok: false, labelKo, summaryKo: '검산 중 빌드가 변경되어 결과를 폐기했습니다.', data: { error: 'stale' } };
      }
      let formatted = formatOptimizationToolResult(labelKo, bundle, base, result, {
        pobVerification,
        marketSource: market.source,
        isMarketLive: market.isLive,
      });
      const hasSplitBranches = (base.weaponSetNodes?.set1.length ?? 0) > 0 || (base.weaponSetNodes?.set2.length ?? 0) > 0;
      if (canUsePob2 && hasSplitBranches && formatted.createdProposal) {
        opts.onProgress?.('기존 분기까지 포함해 최종 제안의 무기 I/II 전후를 재검산 중…');
        const verified = await preciselyVerifyWeaponSetProposal(
          bundle,
          base,
          formatted.createdProposal,
          { scope: 'both' },
          opts.signal,
        );
        if (opts.signal?.aborted) return makeAborted();
        if (fingerprintBuildState(currentPob2State()) !== baseFingerprint) {
          return { ok: false, labelKo, summaryKo: '양 세트 검산 중 빌드가 변경되어 결과를 폐기했습니다.', data: { error: 'stale' } };
        }
        formatted = {
          ...formatted,
          summaryKo: `${formatted.summaryKo} · 무기 I/II 정밀 검산`,
          data: { ...(formatted.data as Record<string, unknown>), verificationScope: 'both_weapon_sets' },
          createdProposal: {
            ...verified,
            ...(verified.audit ? { audit: { ...verified.audit, verificationScope: 'both_weapon_sets' } } : {}),
          },
        };
      }
      return formatted;
    } catch (err) {
      return {
        ok: false,
        labelKo,
        summaryKo: err instanceof Error ? err.message : String(err),
        data: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (toolName === 'audit_build_why') {
    const labelKo = getAiToolLabelKo(toolName);
    const bundle = store.pob2Bundle;
    if (!bundle) {
      return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
    }
    const proposalId = typeof args.proposalId === 'string' && args.proposalId.trim() ? args.proposalId.trim() : null;
    if (proposalId && !(store.aiProposals ?? []).some((p) => p.id === proposalId)) {
      return {
        ok: false,
        labelKo,
        summaryKo: `요청한 빌드 제안 ID(${proposalId})를 찾지 못했습니다.`,
        data: { error: 'proposal not found', proposalId },
      };
    }
    const targetProposal = proposalId
      ? (store.aiProposals ?? []).find((p) => p.id === proposalId)
      : (store.aiProposals ?? []).find((p) => p.status === 'pending') ?? (store.aiProposals ?? [])[0];

    if (targetProposal) {
      const bossPreset = ['pinnacle', 'map_boss', 'campaign_boss'].includes(String(args.bossPreset))
        ? (String(args.bossPreset) as BossBaselinePresetId)
        : undefined;
      const allowSelfAppliedDebuffs =
        typeof args.allowSelfAppliedDebuffs === 'boolean' ? args.allowSelfAppliedDebuffs : false;
      const budgetMs =
        typeof args.budgetMs === 'number' && Number.isFinite(args.budgetMs)
          ? Math.max(250, Math.min(10_000, Math.round(args.budgetMs)))
          : 4500;
      const why = await auditBuildProposalAsync(bundle, store.pob2State, targetProposal, {
        bossPreset,
        allowSelfAppliedDebuffs,
        budgetMs,
        withBuild: canUsePob2 ? store.pobPrecise.withBuild : undefined,
        signal: opts.signal,
        onProgress: opts.onProgress,
      });
      return {
        ok: true,
        labelKo,
        summaryKo: `${targetProposal.titleKo} (${why.audit.engineVerified === 'pob2' ? 'PoB2 정밀' : 'TS 고속'}) · 8대 Floor ${why.audit.certificate.floors.filter((f) => f.passed).length}/8 · ${why.audit.playability.grade}`,
        data: {
          target: 'proposal',
          proposalId: targetProposal.id,
          titleKo: targetProposal.titleKo,
          audit: why.audit,
          groupAblations: why.groupAblations,
          breakdownDiffs: why.breakdownDiffs,
          explanationFactsKo: why.explanationFactsKo,
        },
      };
    }
    return executeAiTool(toolName, args, store);
  }

  if (toolName === 'discover_unique_synergies') {
    const labelKo = getAiToolLabelKo(toolName);
    const bundle = store.pob2Bundle;
    if (!bundle) {
      return { ok: false, labelKo, summaryKo: 'PoB2 데이터 로딩 중', data: { error: 'bundle not loaded' } };
    }
    try {
      const parsed = parseSynergyScanArgs(args, store);
      const market = await fetchUniqueMarketSnapshot(store.selectedLeague || 'Conquerors of Wraeclast', {
        divineExRate: parsed.divineExRate,
        serverBaseUrl: store.serverUrl,
      });
      if (opts.signal?.aborted) {
        return { ok: false, labelKo, summaryKo: '사용자가 도구 실행을 취소했습니다.', data: { error: 'aborted' } };
      }

      if (canUsePob2) {
        try {
          opts.onProgress?.('임베디드 PoB2 엔진으로 전체 고유 DB × 키스톤 2-Way 시너지 스캔 중…');
          const pobScan = await runPob2UniqueSynergyScan(store.pobPrecise.withBuild, market, {
            objective: parsed.objective,
            bossPreset: parsed.bossPreset,
            maxBudgetEx: parsed.maxBudgetEx,
            slots: parsed.slots,
            divineExRate: market.divineExRate ?? parsed.divineExRate,
            includeUnknownPrice: parsed.includeUnknownPrice,
            runAntiMeta: parsed.runAntiMeta,
            budgetMs: parsed.budgetMs,
          });
          return {
            ok: true,
            labelKo,
            summaryKo: `PoB2 정밀 고유 ${pobScan.uniqueScanned}종 스캔 · 2-Way 시너지 ${pobScan.synergies.length}건 (${pobScan.ms}ms)`,
            data: {
              engineVerified: 'pob2',
              marketSource: market.source,
              isMarketLive: market.isLive,
              popularBlockedCount: parsed.runAntiMeta ? market.popularUniqueNames.length : 0,
              ...pobScan,
            },
          };
        } catch {
          // Fall back gracefully to TS fast synergy scan if PoB2 VM is busy.
        }
      }

      const tsScan = scanUniqueSynergiesTs(bundle, store.pob2State, {
        objective: parsed.objective,
        bossPreset: parsed.bossPreset,
        maxBudgetEx: parsed.maxBudgetEx,
        slots: parsed.slots,
        priceExByName: market.priceExByName,
        tabooUniques: parsed.runAntiMeta ? market.popularUniqueNames : [],
        includeUnknownPrice: parsed.includeUnknownPrice,
      });
      return {
        ok: true,
        labelKo,
        summaryKo: `고유 ${tsScan.uniqueScanned}종 × 키스톤 분석 · 2-Way 시너지 ${tsScan.synergies.length}건 (${tsScan.ms}ms)`,
        data: {
          ...tsScan,
          marketSource: market.source,
          isMarketLive: market.isLive,
          popularBlockedCount: parsed.runAntiMeta ? market.popularUniqueNames.length : 0,
        },
      };
    } catch (err) {
      return {
        ok: false,
        labelKo,
        summaryKo: err instanceof Error ? err.message : String(err),
        data: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  const baseResult = executeAiTool(toolName, args, store);
  if (opts.signal?.aborted) {
    return makeAborted();
  }

  if (baseResult.createdProposal && proposalHasWeaponSetIntent(baseResult.createdProposal) && canUsePob2) {
    const verificationBase = currentPob2State();
    const baseFingerprint = fingerprintBuildState(verificationBase);
    try {
      opts.onProgress?.('무기 I/II 제안 전후를 PoB2 정밀 엔진으로 원자 검산 중…');
      const verified = await preciselyVerifyWeaponSetProposal(
        store.pob2Bundle!,
        verificationBase,
        baseResult.createdProposal,
        {},
        opts.signal,
      );
      if (opts.signal?.aborted) return makeAborted();
      if (fingerprintBuildState(currentPob2State()) !== baseFingerprint) {
        return { ok: false, labelKo: baseResult.labelKo, summaryKo: '검산 중 빌드가 변경되어 제안을 폐기했습니다.', data: { error: 'stale' } };
      }
      return {
        ...baseResult,
        summaryKo: `${baseResult.summaryKo} · PoB2 무기 세트 검산`,
        data: { ...(baseResult.data as Record<string, unknown>), engineVerified: 'pob2' },
        createdProposal: verified,
      };
    } catch (err) {
      return {
        ok: false,
        labelKo: baseResult.labelKo,
        summaryKo: err instanceof Error ? err.message : String(err),
        data: { error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (!baseResult.ok || !canUsePob2) {
    return baseResult;
  }

  if (toolName === 'rank_passive_nodes' && (args.scope === 'set1' || args.scope === 'set2')) {
    // PoB2 nodePower currently evaluates the loaded active scenario only. Keep scoped ranks
    // sourced to the exact TS set/setup/path instead of attaching a misleading precise label.
    return baseResult;
  }

  try {
    if (toolName === 'get_calcs_breakdown') {
      // If the WASM/native engine is still cold-booting or calculating, don't stall chat for 10+ seconds — use immediate baseResult.
      if (store.pobPrecise.view.state !== 'ready') {
        return baseResult;
      }
      opts.onProgress?.('정밀 빌드 수치 확인 중…');
      const requested = currentPob2State();
      const outputs = await store.pobPrecise.withBuild((call) => call<PobOutputs>('outputs'));
      if (opts.signal?.aborted || fingerprintBuildState(requested) !== fingerprintBuildState(currentPob2State())) return makeAborted();
      const p = outputs.player;
      const actor = outputs.mainSkill.isMinion ? outputs.minion : p;
      const precise = {
        combinedDps: actor ? readNum(actor, 'CombinedDPS') : null,
        fullDps: outputs.fullDps?.combinedDPS ?? readNum(p, 'FullDPS'),
        totalEhp: readNum(p, 'TotalEHP'),
        life: readNum(p, 'Life'),
        energyShield: readNum(p, 'EnergyShield'),
        armour: readNum(p, 'Armour'),
        evasion: readNum(p, 'Evasion'),
        physMaxHit: readNum(p, 'PhysicalMaximumHitTaken'),
        fireMaxHit: readNum(p, 'FireMaximumHitTaken'),
        coldMaxHit: readNum(p, 'ColdMaximumHitTaken'),
        lightningMaxHit: readNum(p, 'LightningMaximumHitTaken'),
        chaosMaxHit: readNum(p, 'ChaosMaximumHitTaken'),
        fireResist: readNum(p, 'FireResist'),
        coldResist: readNum(p, 'ColdResist'),
        lightningResist: readNum(p, 'LightningResist'),
        chaosResist: readNum(p, 'ChaosResist'),
        str: readNum(p, 'Str'),
        dex: readNum(p, 'Dex'),
        int: readNum(p, 'Int'),
        reqStr: readNum(p, 'ReqStr'),
        reqDex: readNum(p, 'ReqDex'),
        reqInt: readNum(p, 'ReqInt'),
        spirit: readNum(p, 'Spirit'),
        spiritUnreserved: readNum(p, 'SpiritUnreserved'),
        manaCost: readNum(p, 'ManaCost'),
        manaPerSecondCost: readNum(p, 'ManaPerSecondCost'),
        netManaRegen: readNum(p, 'NetManaRegen'),
        manaLeechGainRate: readNum(p, 'ManaLeechGainRate'),
        speed: readNum(p, 'Speed'),
        effectiveMoveSpeedMod: readNum(p, 'EffectiveMovementSpeedMod'),
        calcMode: outputs.calcMode ?? 'EFFECTIVE',
        warnings: outputs.warnings,
      };
      const baseData =
        baseResult.data && typeof baseResult.data === 'object' && !Array.isArray(baseResult.data)
          ? (baseResult.data as Record<string, unknown>)
          : { breakdown: baseResult.data };
      return {
        ...baseResult,
        summaryKo: `PoB2 정밀 · DPS ${precise.combinedDps?.toLocaleString() ?? '미확인'} · EHP ${precise.totalEhp?.toLocaleString() ?? '미확인'}`,
        data: { ...baseData, engineVerified: 'pob2', pob2Precise: precise },
      };
    }

    if (toolName === 'rank_passive_nodes' && store.pob2Bundle) {
      const dataObj = baseResult.data as {
        metric?: 'dps' | 'ehp' | 'life' | 'es';
        nodes?: Array<{
          nodeId: string;
          nameKo: string;
          nameEn: string;
          kind: string;
          dpsGainPct: number;
          ehpGainPct: number;
          pathCost: number;
          stats: string[];
        }>;
      };
      const metric = dataObj.metric ?? 'dps';
      const nodes = dataObj.nodes ?? [];
      const numericIds = nodes
        .map((n) => Number(n.nodeId))
        .filter((id) => Number.isInteger(id) && id > 0)
        .slice(0, 24);
      if (numericIds.length > 0) {
        opts.onProgress?.(`PoB2 정밀 엔진으로 상위 노드 ${numericIds.length}개 재검증 중…`);
        const pobRes = await store.pobPrecise.withBuild((call) =>
          call<PobNodePowerResult>('nodePower', { nodeIds: numericIds, mode: 'add' }),
        );
        if (opts.signal?.aborted) return makeAborted();
        if (pobRes.results.length > 0) {
          const byId = new Map(pobRes.results.map((r) => [String(r.id), r]));
          const metricKey =
            metric === 'ehp' ? 'TotalEHP' : metric === 'life' ? 'Life' : metric === 'es' ? 'EnergyShield' : 'CombinedDPS';
          const enriched = nodes
            .map((n) => {
              const row = byId.get(n.nodeId);
              if (!row) return { ...n, pob2Verified: false as const };
              const pathCost = Math.max(1, row.pathDist ?? n.pathCost);
              return {
                ...n,
                pathCost,
                dpsGainPct: Math.round((row.pct.CombinedDPS ?? n.dpsGainPct) * 100) / 100,
                ehpGainPct: Math.round((row.pct.TotalEHP ?? n.ehpGainPct) * 100) / 100,
                pob2Delta: row.deltas[metricKey] ?? 0,
                pob2Verified: true as const,
              };
            })
            .sort((a, b) => {
              if (a.pob2Verified !== b.pob2Verified) return a.pob2Verified ? -1 : 1;
              if (a.pob2Verified && b.pob2Verified) {
                const aScore = Number(a.pob2Delta) / Math.max(1, a.pathCost);
                const bScore = Number(b.pob2Delta) / Math.max(1, b.pathCost);
                return bScore - aScore;
              }
              return 0;
            });
          return {
            ...baseResult,
            summaryKo: `PoB2 정밀 ${metric.toUpperCase()} 기준 상위 ${enriched.length}개 노드 산출`,
            data: { metric, engineVerified: 'pob2', nodes: enriched },
          };
        }
      }
    }
  } catch {
    if (opts.signal?.aborted) return makeAborted();
    // Graceful fallback to TS fast engine result if PoB2 VM is busy or unavailable.
  }

  return baseResult;
}
