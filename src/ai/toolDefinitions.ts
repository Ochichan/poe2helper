import type { AiToolDef } from '../types/ai';
import { craftToolDefs } from './craftToolDefs';

export const buildAuthoringTools: AiToolDef[] = [
  {
    name: 'list_build_actions',
    description: '빌드 편집기 명령을 찾습니다. prefix가 없으면 이름 목록, 있으면 해당 명령의 필수·선택 인자와 선택지를 반환합니다.',
    parameters: { type: 'object', properties: { prefix: { type: 'string', description: '예: build.skill, build.gear, build.config, ui.prefs' } } },
  },
  {
    name: 'run_build_action',
    description: '사용자가 요청한 스킬·링크·장비·룬·세트·트리·전투 설정·화면 설정 변경을 실제 앱에 적용합니다. build.workspace.get으로 현재 상태와 세팅 ID를 확인하고 list_build_actions로 인자를 조회하세요.',
    parameters: {
      type: 'object', required: ['action'], properties: {
        action: { type: 'string', description: 'list_build_actions에 있는 정확한 명령 이름' },
        args: { type: 'object', description: '명령 인자. 변경 예: {"setup":"세팅 ID","patch":{"gemLevel":20}}' },
      },
    },
  },
  {
    name: 'export_build_guides',
    description: '공식 PoE 2 .build 파일을 만들고 운영체제 다운로드 폴더에 저장합니다. 파일 샘플이나 폴더 경로를 요청할 필요가 없습니다. 현재 빌드는 source=workstation, 편집 중인 가이드는 editor, 새 가이드는 guides로 보냅니다. 1~6막과 최종본은 guides 항목 7개로 한 번에 내보냅니다.',
    parameters: {
      type: 'object', properties: {
        source: { type: 'string', enum: ['editor', 'workstation'] },
        file: { type: 'string', description: '단일 파일 이름. 확장자는 자동으로 붙습니다.' },
        guides: { type: 'array', items: { type: 'object', required: ['guide'], properties: {
          file: { type: 'string', description: '예: 01-레인저-1막.build' },
          guide: { type: 'object', required: ['name'], properties: {
            name: { type: 'string' }, description: { type: 'string' }, author: { type: 'string' }, link: { type: 'string' },
            class: { type: 'string', description: '예: Ranger' }, ascendancy: { type: 'string', description: '예: Deadeye 또는 Ranger1' },
            skills: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }] }, description: '예: [{"id":"LightningArrowPlayer","support_skills":["SupportPiercePlayer"],"level_interval":[1,12]}]. 앱 젬 ID 또는 공식 Metadata 경로.' },
            passives: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }] }, description: '공식 패시브 ID 또는 {id, weapon_set, level_interval, additional_text}' },
            inventory_slots: { type: 'array', items: { type: 'object' }, description: '예: [{"inventory_id":"Weapon1","additional_text":"물리 활"}]' },
          } },
        } } },
      },
    },
  },
];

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
    name: 'analyze_timeless_socket',
    description:
      '현재 빌드의 주얼 소켓에서 PoE 2 군단주얼(영웅적인 비극 Heroic Tragedy · 죽지 않는 증오 Undying Hate)의 반경 내 할당 주요 패시브·핵심 노드·공물(Tribute) 합계와 내장 PoB2 실측 기준 최고 주요 패시브/정복자 키스톤/훼손 오버라이드 순위 및 로컬 기록 시드 상위 후보를 분석합니다 (읽기 전용).',
    parameters: {
      type: 'object',
      properties: {
        socketId: { type: 'string', description: '분석할 주얼 소켓 노드 ID (생략 시 장착/할당 우선순위가 가장 높은 소켓 자동 선택)' },
        family: { type: 'string', enum: ['heroic', 'hate', 'both'], description: '분석할 군단주얼 종류 (기본 both)' },
        objective: { type: 'string', enum: ['dps', 'ehp', 'balanced'], description: '정렬 목표 (기본 dps)' },
        manualTribute: { type: 'number', minimum: 0, maximum: 500, description: '죽지 않는 증오 공물(Tribute) 수동 가정치 (생략 시 반경 내 할당 소형 노드로 자동 계산)' },
        topNotables: { type: 'number', minimum: 1, maximum: 12, description: '패밀리별 상위 주요 패시브 반환 개수 (기본 5)' },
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
