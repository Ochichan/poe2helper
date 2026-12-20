import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';
import { createShopPlan, shopStats, shopTradeUrl, splitShopBudget, type ShopStat } from '../engine/shopPlan';
import type { AppStore } from '../store/useAppStore';
import type { AiToolExecutionResult } from './toolRegistry';

export function shopIntent(text: string) {
  if (/저장|비교함|장바구니|가중치|후보\s*매물|정규식|검색어|필터|무기\s*세트|스왑\s*세트|패시브\s*(?:트리|노드|최적화)/.test(text)) return null;
  const budget = text.match(/(?<![\d.,-])(-?(?:\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.\d+)?)\s*(div(?:ine)?(?![a-z])|디바인|디바(?=$|[\s,.?!~]|로|에|짜리|정도|이하|까지|만|쯤|씩)|딥(?=$|[\s,.?!~]|으로|에|짜리|정도|이하|까지|만|쯤|씩)|신성한\s*오브|ex(?:alted)?(?![a-z])|엑잘|엑(?=$|[\s,.?!~]|으로|에|짜리|정도|이하|까지|만|쯤|씩))/i);
  if (!budget && /(?:어떻게|방법|사용법|뭐야|무엇|알려|설명)/.test(text)) return null;
  if (!/쇼핑|상점|구매|장비\s*(?:교체|바꿔|바꾸|맞춰)|뭘\s*사/.test(text)
    && !(budget && /장비|거래소|업그레이드|무기|보조|투구|갑옷|장갑|장화|신발|목걸이|반지|허리띠|활|석궁|마법봉|지팡이|단검|육척봉|셉터|철퇴|맞춰|바꿔|교체|사려|사고|뭐\s*사|사야|사지|살까|장만/.test(text))) return null;
  const chaosFloor = text.match(/카오스\s*저항\s*(?:최소|유지|은|을)?\s*(-?\d+)\s*%/);
  const floor = text.match(/(?<!카오스\s*)(?:원소\s*)?저항\s*(?:최소|유지|은|을)?\s*(\d+)\s*%/);
  const goal = /생존|방어(?!구)|덜\s*죽|ehp/i.test(text) ? 'ehp' : /딜|공격|화력|보스|dps/i.test(text) ? 'dps' : 'balanced';
  const slot = Object.entries(GEAR_SLOT_LABELS_KO).find(([, name]) => text.includes(name))?.[0]
    ?? (/(?:무기|활|석궁|마법봉|지팡이|단검|육척봉|셉터|철퇴)/.test(text) ? 'weapon' : text.includes('신발') ? 'boots' : text.includes('반지') ? 'ring_1' : undefined);
  return {
    amount: budget ? Number(budget[1].replaceAll(',', '')) : undefined,
    currency: budget && /^(?:div|디바|딥|신성)/i.test(budget[2]) ? 'Div' : 'Ex',
    objective: goal,
    slot,
    minEleResPct: floor ? Number(floor[1]) : undefined,
    minChaosResPct: chaosFloor ? Number(chaosFloor[1]) : undefined,
  };
}

export function runShopTool(args: Record<string, unknown>, store: AppStore): AiToolExecutionResult {
  const { amount, currency = 'Ex', objective = 'balanced', slot, minEleResPct, minChaosResPct } = args;
  const labelKo = 'AI 상점 구매 계획';
  const fail = (summaryKo: string) => ({ ok: false, labelKo, summaryKo, data: { error: summaryKo } });
  if (!store.pob2Bundle || !store.pob2Report) return fail('빌드 데이터를 불러온 뒤 다시 시도하세요.');
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1e9
    || (currency !== 'Ex' && currency !== 'Div')) return fail('구매 예산을 알려주세요. 예를 들어 “5디바인으로 보스용 장비를 맞춰 줘”라고 입력하세요.');
  if (objective !== 'balanced' && objective !== 'dps' && objective !== 'ehp') return fail('구매 목표를 확인하세요.');
  if (minEleResPct !== undefined && (typeof minEleResPct !== 'number' || !Number.isFinite(minEleResPct)
    || minEleResPct < 0 || minEleResPct > 90)) return fail('최소 원소 저항은 0~90%로 입력하세요.');
  if (minChaosResPct !== undefined && (typeof minChaosResPct !== 'number' || !Number.isFinite(minChaosResPct)
    || minChaosResPct < -60 || minChaosResPct > 90)) return fail('최소 카오스 저항은 -60~90%로 입력하세요.');
  const pOut = store.pobPrecise?.view.outputs?.player;
  const readNum = (k: string) => {
    const v = pOut?.[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const uncapped = (k: string) => {
    const base = readNum(k);
    if (base === null) return null;
    const over = readNum(`${k}OverCap`);
    return base + (over !== null && over > 0 ? over : 0);
  };
  const nativeResists = pOut
    ? {
        fireResPct: uncapped('FireResist'),
        coldResPct: uncapped('ColdResist'),
        lightningResPct: uncapped('LightningResist'),
        chaosResPct: uncapped('ChaosResist'),
        fireResCappedPct: readNum('FireResist'),
        coldResCappedPct: readNum('ColdResist'),
        lightningResCappedPct: readNum('LightningResist'),
        chaosResCappedPct: readNum('ChaosResist'),
      }
    : null;
  const hasNativeResists = Boolean(
    nativeResists &&
      (nativeResists.fireResPct !== null ||
        nativeResists.coldResPct !== null ||
        nativeResists.lightningResPct !== null ||
        nativeResists.chaosResPct !== null),
  );
  const plan = createShopPlan(
    store.pob2Bundle,
    store.pob2State,
    store.pob2Report,
    objective,
    minEleResPct,
    hasNativeResists ? nativeResists : null,
    minChaosResPct,
  );
  const budgets = slot ? [{ amount, currency } as const] : splitShopBudget({ amount, currency });
  const rows = plan.filter(row => slot === undefined ? !row.unique : row.slot === slot).slice(0, budgets.length);
  if (!rows.length) return fail('교체할 부위를 지정하세요. 고유 장비는 핵심 효과를 직접 확인해야 합니다.');
  const searches = rows.map((row, i) => {
    const cap = budgets[i];
    const minimums = Object.entries(row.minimums).map(([key, n]) => `${shopStats[key as ShopStat][0]} ≥ ${n}`).join(' · ');
    return {
      slotKo: `${GEAR_SLOT_LABELS_KO[row.slot]} · ${cap.amount} ${currency}`,
      reason: row.reason, minimums, tradeUrlKr: shopTradeUrl(store.selectedLeague, row, cap, true),
      tradeUrlGlobal: shopTradeUrl(store.selectedLeague, row, cap, false),
    };
  });
  const summaryKo = [
    `**${store.selectedLeague} · 예산 ${amount} ${currency}**\n\n교체 우선순위와 검색 상한입니다. 실제 매물과 판매가는 공홈에서 확인하세요.`,
    ...searches.map((row, i) => `${i + 1}. **${row.slotKo}** · ${row.reason}\n   ${row.minimums || '부위와 가격으로 검색'}`),
    store.pob2Report.calculation.completeDpsAvailable
      ? '각 부위를 하나씩 비운 간이 계산입니다. 함께 교체할 때는 장비 쇼핑의 장바구니에서 다시 비교하세요.'
      : hasNativeResists
        ? 'PoB2 1.0 정밀 엔진의 현재 저항(오버캡 포함)과 장착 옵션 기준으로 계산했습니다. 함께 교체할 때는 장비 쇼핑의 장바구니에서 다시 검증하세요.'
        : '1.0은 장비에 표시된 옵션 기준입니다. 캐릭터 최종 저항과 전체 DPS는 검증되지 않아 보장할 수 없습니다.',
  ].join('\n\n');
  return { ok: true, labelKo, summaryKo, data: { searches, summaryKo },
    a2uiEnvelopes: [{ protocolVersion: '1.0', agent_to_renderer: {
      type: 'createSurface', surfaceId: `shop-${Date.now()}`, supportedCatalogIds: ['basic', 'wraeclast-poe2'],
      components: [
        { id: 'root', componentType: 'Column', children: searches.map((_, i) => `search${i}`) },
        ...searches.map((row, i) => ({ id: `search${i}`, '@catalogId': 'wraeclast-poe2' as const,
          componentType: 'TradeSearchCard', properties: { ...row, shop: true } })),
      ],
    } }] };
}
