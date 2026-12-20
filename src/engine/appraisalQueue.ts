/**
 * Rate-Limit-Aware Dump Triage Queue (WP-15).
 * Accepts pasted multi-item blocks, classifies each item into 6 clear Korean triage buckets
 * (`신성급`, `고가`, `중가`, `업그레이드`, `재련`, `상점행`), and schedules sequential
 * trade lookup steps with a minimum cooldown delay to respect GGG Trade2 API rate limits.
 */
import type { MarketRatesPayload } from '../types/poe2';
import type { UniqueMarketSnapshot } from '../services/marketRates';
import { parseDumpLootText } from './dumpLootParser';

export type TriageBucketId = 'divine' | 'high' | 'mid' | 'upgrade' | 'reforge' | 'vendor';

export const TRIAGE_BUCKET_META: Record<TriageBucketId, { labelKo: string; tone: 'gold' | 'crimson' | 'jade' | 'sky' | 'muted' }> = {
  divine: { labelKo: '신성급 (1+ Div)', tone: 'crimson' },
  high: { labelKo: '고가 (20+ Ex)', tone: 'gold' },
  mid: { labelKo: '중가 (3~19 Ex)', tone: 'jade' },
  upgrade: { labelKo: '빌드 업그레이드 후보', tone: 'sky' },
  reforge: { labelKo: '재련 · 3:1 재료', tone: 'sky' },
  vendor: { labelKo: '상점 · 분해행', tone: 'muted' },
};

export interface AppraisalQueueEntry {
  id: string;
  name: string;
  itemClass: string;
  rarity: 'Currency' | 'Unique' | 'Rare' | 'Magic' | 'Normal';
  quantity: number;
  estimatedEx: number | null;
  bucket: TriageBucketId;
  reasonKo: string;
  status: 'queued' | 'checking' | 'done' | 'skipped';
  rawBlock?: string;
}

export interface AppraisalQueueSummary {
  entries: AppraisalQueueEntry[];
  countsByBucket: Record<TriageBucketId, number>;
  totalEstimatedEx: number;
  divineExRate: number;
  recommendedDelayMs: number;
}

const HIGH_SIGNAL_MOD_RE =
  /\+\d+\s+to\s+Level\s+of\s+all|모든\s+.*스킬\s+레벨\s*\+|Movement Speed|이동 속도|Spirit|정신력|Critical Hit Chance|치명타 확률|Fractured|분열됨|Rarity of Items found|아이템 희귀도/i;

export function buildAppraisalQueue(
  rawText: string,
  rates: MarketRatesPayload | null,
  uniqueSnapshot?: UniqueMarketSnapshot | null,
  options?: { buildCoreBases?: readonly string[]; minCooldownMs?: number },
): AppraisalQueueSummary {
  const parsed = parseDumpLootText(rawText, rates, uniqueSnapshot);
  const divineEx = parsed.divineExRate;
  const coreSet = new Set((options?.buildCoreBases ?? []).map((b) => b.trim().toLowerCase()));

  const entries: AppraisalQueueEntry[] = parsed.items.map((item, idx) => {
    const totalEx = item.totalPriceEx;
    const raw = item.rawBlock ?? '';
    const isCoreBase = coreSet.has(item.name.toLowerCase()) || [...coreSet].some((c) => raw.toLowerCase().includes(c));
    const hasHighSignalMod = HIGH_SIGNAL_MOD_RE.test(raw);
    const hasSocketsOrQual = /Sockets:|홈:|Quality:\s*\+(?:1\d|20)%|퀄리티:\s*\+(?:1\d|20)%/i.test(raw);
    const ilvl = Number(raw.match(/(?:Item Level|아이템 레벨):\s*(\d+)/i)?.[1] ?? 0);

    let bucket: TriageBucketId = 'vendor';
    let reasonKo = '저가 또는 일반 정리 대상';

    if (totalEx !== null && totalEx >= divineEx) {
      bucket = 'divine';
      reasonKo = `시세 추정 ${totalEx.toFixed(1)} Ex (≥ 1 Div · 즉시 개별 정밀 확인)`;
    } else if (totalEx !== null && totalEx >= 20) {
      bucket = 'high';
      reasonKo = `시세 추정 ${totalEx.toFixed(1)} Ex (고가 거래 대상)`;
    } else if (totalEx !== null && totalEx >= 3) {
      bucket = 'mid';
      reasonKo = `시세 추정 ${totalEx.toFixed(1)} Ex (중가 일괄 판매)`;
    } else if (isCoreBase || (item.rarity === 'Rare' && hasHighSignalMod && ilvl >= 75)) {
      bucket = 'upgrade';
      reasonKo = isCoreBase
        ? '내 빌드 핵심 베이스 일치 · PoB2 비교 권장'
        : `iLv ${ilvl || '?'} 핵심 접사(+스킬/이속/정신력/치명타) 감지 · 개별 감정 권장`;
    } else if (item.rarity === 'Rare' || item.rarity === 'Unique' || hasSocketsOrQual || ilvl >= 81) {
      bucket = 'reforge';
      reasonKo = hasSocketsOrQual
        ? '분해 작업대(홈/퀄리티) 또는 재련 3:1 후보'
        : '재련 3:1 또는 제작 베이스 보관 후보';
    } else {
      bucket = 'vendor';
      reasonKo = '상점 골드 처분 또는 필터 정리 대상';
    }

    return {
      id: `q-${idx + 1}`,
      name: item.name,
      itemClass: item.itemClass,
      rarity: item.rarity,
      quantity: item.quantity,
      estimatedEx: totalEx,
      bucket,
      reasonKo,
      status: totalEx !== null ? 'done' : 'queued',
      rawBlock: item.rawBlock,
    };
  });

  const countsByBucket: Record<TriageBucketId, number> = {
    divine: 0,
    high: 0,
    mid: 0,
    upgrade: 0,
    reforge: 0,
    vendor: 0,
  };
  for (const e of entries) countsByBucket[e.bucket] += 1;

  return {
    entries,
    countsByBucket,
    totalEstimatedEx: parsed.totalEx,
    divineExRate: divineEx,
    recommendedDelayMs: Math.max(1500, options?.minCooldownMs ?? 1800),
  };
}

export function nextQueuedEntry(entries: readonly AppraisalQueueEntry[]): AppraisalQueueEntry | null {
  return entries.find((e) => e.status === 'queued') ?? null;
}

export function markQueueEntryStatus(
  entries: readonly AppraisalQueueEntry[],
  id: string,
  status: AppraisalQueueEntry['status'],
  updatedEx?: number | null,
): AppraisalQueueEntry[] {
  return entries.map((e) =>
    e.id === id
      ? {
          ...e,
          status,
          ...(updatedEx !== undefined ? { estimatedEx: updatedEx } : {}),
        }
      : e,
  );
}
