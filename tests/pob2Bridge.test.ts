import { afterEach, describe, expect, it } from 'vitest';
import { pobCalcLabelKo, pobWarningKo } from '../src/data/pobLabelsKo';
import {
  Pob2BridgeError,
  hasPob2Engine,
  pob2Call,
  pob2Exclusive,
  pob2Status,
  setPob2Transport,
  type Pob2Transport,
} from '../src/services/pob2Bridge';
import { fingerprintOf, requestPreciseOutputs, resetPobPreciseForTests } from '../src/store/usePobPrecise';
import { fmtCompact, fmtInt, fmtSigned, headlineDps } from '../src/views/build/pobFormat';
import { POB_SLOT_OF_GEAR, pobItemTypeKo, pobSlotKo } from '../src/views/build/pobSlots';

function fakeTransport(handler: (method: string, args: unknown) => unknown, log: string[] = []): Pob2Transport {
  return {
    status: async () => ({ available: true, booted: true, pobCommit: 'abc', bootMs: 1, lastError: null }),
    call: async (method, argsJson) => {
      log.push(`start:${method}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
      const result = handler(method, JSON.parse(argsJson));
      log.push(`end:${method}`);
      return typeof result === 'string' ? result : JSON.stringify({ ok: true, result });
    },
  };
}

afterEach(() => setPob2Transport(null));

describe('pob2Bridge', () => {
  it('reports no engine outside the desktop app and rejects calls there', async () => {
    expect(hasPob2Engine()).toBe(false);
    expect((await pob2Status()).available).toBe(false);
    await expect(pob2Call('status')).rejects.toBeInstanceOf(Pob2BridgeError);
  });

  it('returns the result of a successful call and sends the arguments as JSON', async () => {
    const seen: unknown[] = [];
    setPob2Transport(
      fakeTransport((method, args) => {
        seen.push([method, args]);
        return { life: 2047 };
      }),
    );
    expect(hasPob2Engine()).toBe(true);
    await expect(pob2Call<{ life: number }>('outputs', { a: 1 })).resolves.toEqual({ life: 2047 });
    await pob2Call('status');
    expect(seen).toEqual([
      ['outputs', { a: 1 }],
      ['status', {}],
    ]);
  });

  it('turns an engine error reply into a Pob2BridgeError that names the method', async () => {
    setPob2Transport(fakeTransport(() => JSON.stringify({ ok: false, error: 'no build is loaded', trace: 'stack' })));
    const err = await pob2Call('outputs').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Pob2BridgeError);
    expect((err as Pob2BridgeError).message).toBe('no build is loaded');
    expect((err as Pob2BridgeError).method).toBe('outputs');
    expect((err as Pob2BridgeError).trace).toBe('stack');
  });

  it('rejects a reply that is not JSON, and a transport failure', async () => {
    setPob2Transport(fakeTransport(() => 'not json'));
    await expect(pob2Call('outputs')).rejects.toBeInstanceOf(Pob2BridgeError);
    setPob2Transport({
      status: async () => {
        throw new Error('down');
      },
      call: async () => {
        throw new Error('down');
      },
    });
    await expect(pob2Call('outputs')).rejects.toThrow(/down/);
    expect((await pob2Status()).lastError).toContain('down');
  });

  it('runs an exclusive job with no other call in between, and keeps the queue alive after a failure', async () => {
    const log: string[] = [];
    setPob2Transport(
      fakeTransport((method) => {
        if (method === 'boom') return JSON.stringify({ ok: false, error: 'boom' });
        return { method };
      }, log),
    );
    const exclusive = pob2Exclusive(async (call) => {
      await call('loadBuild', { xml: '<x/>' });
      await call('outputs');
      return 'done';
    });
    const other = pob2Call('status');
    const failing = pob2Call('boom').catch(() => 'failed');
    const after = pob2Call('itemTypes');
    await expect(exclusive).resolves.toBe('done');
    await expect(other).resolves.toEqual({ method: 'status' });
    await expect(failing).resolves.toBe('failed');
    await expect(after).resolves.toEqual({ method: 'itemTypes' });
    expect(log).toEqual([
      'start:loadBuild',
      'end:loadBuild',
      'start:outputs',
      'end:outputs',
      'start:status',
      'end:status',
      'start:boom',
      'end:boom',
      'start:itemTypes',
      'end:itemTypes',
    ]);
  });
});

describe('precise engine helpers', () => {
  it('drops a late 0.5 load result on a mode switch and reloads when the build becomes active again', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const xml = '<PathOfBuilding2/>';
    const build = { xml, fingerprint: fingerprintOf(xml) };
    resetPobPreciseForTests();
    setPob2Transport(fakeTransport(method => {
      calls.push(method);
      if (method === 'loadBuild' && calls.length === 1) controller.abort();
      return method === 'loadBuild' ? { warnings: [] } : { player: { Life: 100 } };
    }));

    await expect(requestPreciseOutputs(build, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(requestPreciseOutputs(build, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toEqual(['loadBuild']);
    const resumed = await requestPreciseOutputs(build, new AbortController().signal);
    expect(resumed.outputs.player.Life).toBe(100);
    expect(calls).toEqual(['loadBuild', 'loadBuild', 'outputs']);
    resetPobPreciseForTests();
  });

  it('fingerprints two exports differently and the same export identically', () => {
    const a = fingerprintOf('<PathOfBuilding2 level="90"/>');
    expect(fingerprintOf('<PathOfBuilding2 level="90"/>')).toBe(a);
    expect(fingerprintOf('<PathOfBuilding2 level="91"/>')).not.toBe(a);
  });

  it('formats numbers the way the stat bar shows them', () => {
    expect(fmtInt(null)).toBe('—');
    expect(fmtInt(2047)).toBe('2,047');
    expect(fmtInt(7.66)).toBe('7.7');
    expect(fmtCompact(4895.1)).toBe('4,895');
    expect(fmtCompact(1_234_567)).toBe('123만');
    expect(fmtCompact(250_000_000)).toBe('2.5억');
    expect(fmtSigned(12.34)).toBe('+12.3');
    expect(fmtSigned(-3)).toBe('−3');
    expect(fmtSigned(0)).toBe('0');
  });

  it('picks the headline damage figure in PoB2 order: Full DPS, minion, combined, total', () => {
    expect(headlineDps({ FullDPS: 9, CombinedDPS: 5, TotalDPS: 4 }, null)).toEqual({
      value: 9,
      labelKo: 'Full DPS',
      stat: 'FullDPS',
    });
    expect(headlineDps({ FullDPS: 0, CombinedDPS: 5 }, { CombinedDPS: 70 })).toEqual({ value: 70, labelKo: '소환수 DPS' });
    expect(headlineDps({ CombinedDPS: 5, TotalDPS: 4 }, null)).toEqual({
      value: 5,
      labelKo: 'DPS',
      stat: 'CombinedDPS',
    });
    expect(headlineDps({ TotalDPS: 4 }, null)).toEqual({
      value: 4,
      labelKo: 'DPS',
      stat: 'TotalDPS',
    });
    expect(headlineDps(null, null).value).toBeNull();
  });

  it('translates the PoB2 warnings a planner build produces and leaves others as written', () => {
    expect(pobWarningKo('You do not meet the Dexterity requirement of Wind Dancer')).toBe('Wind Dancer의 민첩 요구치가 부족합니다');
    expect(pobWarningKo('Your unreserved Spirit is negative')).toBe('점유하고 남은 정신력이 음수입니다');
    expect(pobWarningKo("Socket group 2: Unrecognised gem name 'Foo Bar'")).toBe('스킬 그룹 2: PoB2가 모르는 젬 이름입니다 (Foo Bar)');
    expect(pobWarningKo('Something PoB2 adds later')).toBe('Something PoB2 adds later');
  });

  it('labels Calcs column headers, with or without the trailing colon', () => {
    expect(pobCalcLabelKo('All Types:')).toBe('전체');
    expect(pobCalcLabelKo('Fire:')).toBe('화염');
    expect(pobCalcLabelKo('No Such Label:')).toBe('No Such Label');
  });

  it('names every gear slot and passes unknown slots through', () => {
    for (const slot of Object.values(POB_SLOT_OF_GEAR)) expect(pobSlotKo(slot)).not.toBe(slot);
    expect(pobSlotKo('Flask 2')).toBe('플라스크 2');
    expect(pobSlotKo('Charm 3')).toBe('호신부 3');
    expect(pobSlotKo('Jewel 61419')).toBe('주얼 소켓 61419');
    expect(pobSlotKo('Graft 1')).toBe('Graft 1');
    expect(pobItemTypeKo('Wand')).toBe('마법봉');
    expect(pobItemTypeKo('Unknown Type')).toBe('Unknown Type');
  });
});
