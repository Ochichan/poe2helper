import { describe, expect, it } from 'vitest';
import { parseClientLogLine } from '../src/engine/clientLogParser';
import {
  createTradeLedgerEntry,
  exportTradeLedgerCsv,
  formatTradeLedgerSummaryText,
  parseTradeWhisperMessage,
  summarizeTradeLedger,
  toggleTradeLedgerEntryStatus,
} from '../src/engine/tradeLedgerEngine';
import type { MarketRatesPayload } from '../src/types/poe2';

const MARKET: MarketRatesPayload = {
  league: 'Conquerors of Wraeclast',
  source: 'test',
  updatedAt: '2026-12-14T10:00:00Z',
  isLive: true,
  items: [
    { id: 'divine', nameKo: '신성한 오브', nameEn: 'Divine Orb', priceEx: 110, trend: [], category: 'currency' },
    { id: 'chaos', nameKo: '카오스 오브', nameEn: 'Chaos Orb', priceEx: 15, trend: [], category: 'currency' },
  ],
};

describe('Client.txt trade whisper profit ledger', () => {
  it('parses English @From and @To official PoE 2 trade whispers via parseClientLogLine', () => {
    const incomingLine =
      '2026/12/14 10:05:12 123456 [INFO Client 99] @From BuyerHero: Hi, I would like to buy your Headhunter Heavy Belt listed for 2 divine in Conquerors of Wraeclast (stash tab "Sell"; position: left 3, top 4)';
    const evtIn = parseClientLogLine(incomingLine, 'w-in-1');
    expect(evtIn).not.toBeNull();
    expect(evtIn!.type).toBe('whisper');
    expect(evtIn!.whisper).toMatchObject({
      direction: 'incoming',
      counterparty: 'BuyerHero',
      itemName: 'Headhunter Heavy Belt',
      priceAmount: 2,
      priceCurrency: 'divine',
      league: 'Conquerors of Wraeclast',
    });

    const outgoingLine =
      '2026/12/14 10:10:00 123456 [INFO Client 99] @To <Guild> SellerMage: Hi, I would like to buy your Storm Wand listed for 45 exalted in Conquerors of Wraeclast (stash tab "~b/o 45 exalted"; position: left 1, top 2)';
    const evtOut = parseClientLogLine(outgoingLine, 'w-out-1');
    expect(evtOut).not.toBeNull();
    expect(evtOut!.type).toBe('whisper');
    expect(evtOut!.whisper).toMatchObject({
      direction: 'outgoing',
      counterparty: 'SellerMage',
      itemName: 'Storm Wand',
      priceAmount: 45,
      priceCurrency: 'exalted',
    });
  });

  it('parses Korean @수신 and @발신 official PoE 2 trade whispers', () => {
    const krIncoming =
      '2026/12/14 10:20:00 123456 [INFO Client 99] @수신 구매자닉: 안녕하세요, Conquerors of Wraeclast(보관함 "판매"; 위치: 왼쪽 2, 위쪽 5)에 1.5 신성한 오브(으)로 올려놓은 별의 목걸이(을)를 구매하고 싶습니다';
    const evtKrIn = parseClientLogLine(krIncoming, 'w-kr-1');
    expect(evtKrIn).not.toBeNull();
    expect(evtKrIn!.type).toBe('whisper');
    expect(evtKrIn!.whisper).toMatchObject({
      direction: 'incoming',
      counterparty: '구매자닉',
      itemName: '별의 목걸이',
      priceAmount: 1.5,
      priceCurrency: 'divine',
    });

    const krOutgoing =
      '2026/12/14 10:25:00 123456 [INFO Client 99] @발신 판매자닉: 안녕하세요. "Trade"에 30 엑잘티드 오브에 올려두신 폭풍 마법봉 구매하고 싶습니다.';
    const evtKrOut = parseClientLogLine(krOutgoing, 'w-kr-2');
    expect(evtKrOut).not.toBeNull();
    expect(evtKrOut!.type).toBe('whisper');
    expect(evtKrOut!.whisper).toMatchObject({
      direction: 'outgoing',
      counterparty: '판매자닉',
      itemName: '폭풍 마법봉',
      priceAmount: 30,
      priceCurrency: 'exalted',
    });

    // Regular party chat must not be misclassified as a trade whisper
    expect(parseTradeWhisperMessage('@From Friend: 같이 맵핑할래?')).toBeNull();
  });

  it('normalizes currencies, computes net profit and Ex/Div per hour, and supports confirm/exclude + CSV', () => {
    const t0 = Date.parse('2026-12-14T10:00:00Z');
    const t1 = Date.parse('2026-12-14T10:30:00Z');
    const t2 = Date.parse('2026-12-14T11:00:00Z');

    const sale1 = createTradeLedgerEntry(
      {
        id: 't1',
        timestamp: '10:00:00',
        loggedAt: t0,
        whisper: {
          direction: 'incoming',
          counterparty: 'Buyer1',
          itemName: 'Astramentis',
          priceAmount: 2,
          priceCurrency: 'divine',
          body: '',
        },
      },
      MARKET,
    );
    const buy1 = createTradeLedgerEntry(
      {
        id: 't2',
        timestamp: '10:30:00',
        loggedAt: t1,
        whisper: {
          direction: 'outgoing',
          counterparty: 'Seller1',
          itemName: 'Craft Base',
          priceAmount: 2,
          priceCurrency: 'chaos',
          body: '',
        },
      },
      MARKET,
    );
    const sale2 = createTradeLedgerEntry(
      {
        id: 't3',
        timestamp: '10:45:00',
        loggedAt: t1 + 900_000,
        whisper: {
          direction: 'incoming',
          counterparty: 'NoShowBuyer',
          itemName: 'Ring',
          priceAmount: 50,
          priceCurrency: 'exalted',
          body: '',
        },
      },
      MARKET,
    );

    expect(sale1.priceEx).toBe(220);
    expect(buy1.priceEx).toBe(30);

    const toggled = toggleTradeLedgerEntryStatus([sale1, buy1, sale2], 't3');
    const summary = summarizeTradeLedger(toggled, {
      sessionStartedAtMs: t0,
      nowMs: t2,
      divineExRate: 110,
    });

    expect(summary).toMatchObject({
      totalEntries: 3,
      confirmedCount: 2,
      excludedCount: 1,
      salesCount: 1,
      purchaseCount: 1,
      grossSalesEx: 220,
      grossPurchasesEx: 30,
      netProfitEx: 190,
      sessionDurationHours: 1,
      exPerHour: 190,
    });
    expect(summary.netProfitDiv).toBeCloseTo(1.73, 2);
    expect(summary.divPerHour).toBeCloseTo(1.73, 2);

    const csv = exportTradeLedgerCsv(toggled);
    expect(csv).toContain('timestamp,direction,counterparty,itemName,priceAmount,priceCurrency,priceEx,status');
    expect(csv).toContain('10:00:00,sale,Buyer1,Astramentis,2,divine,220,confirmed');
    expect(csv).toContain('10:45:00,sale,NoShowBuyer,Ring,50,exalted,50,excluded');

    const summaryText = formatTradeLedgerSummaryText(summary);
    expect(summaryText).toContain('순수익: +190 Ex');
    expect(summaryText).toContain('190 Ex/h');
  });
});
