import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_COMMANDS, COMMANDS_BY_NAME, STORE_ACTION_COMMANDS } from '../src/agent/commands';
import { AgentEventLog } from '../src/agent/eventLog';
import { AgentError, checkPatch, resolveArgs } from '../src/agent/protocol';
import { createAgentRuntime } from '../src/agent/runtime';
import { INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { DISPATCH_PRESETS, INITIAL_COMMANDERS } from '../src/data/conquestData';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { mergeBuildConfig, type Pob2BuildConfigPatch } from '../src/engine/buildConfigEngine';
import { encodePob2BuildCode } from '../src/engine/pob2Engine';
import type { AppStore } from '../src/store/useAppStore';
import type { CommanderSlot } from '../src/types/poe2';

// Names the wl CLI keeps for itself; a command argument with one of them could never be passed.
const CLI_OPTION_NAMES = ['wait', 'compact', 'ascii', 'json'];

function idleCommander(overrides: Partial<CommanderSlot> = {}): CommanderSlot {
  return { ...INITIAL_COMMANDERS[0], id: 'cmd-test', status: 'idle', startedAt: undefined, ...overrides };
}

/** The slice of the store the commander commands touch, with dispatch applied like the real store. */
function commanderStore(commander: CommanderSlot) {
  const store = {
    commanders: [commander],
    fortressGoldReserve: 50_000,
    dispatchCommander: vi.fn((id: string, presetId: string) => {
      const preset = DISPATCH_PRESETS.find((p) => p.id === presetId)!;
      store.commanders = store.commanders.map((c) =>
        c.id === id ? { ...c, status: 'active', durationSec: preset.durationSec, startedAt: Date.now() } : c,
      );
      store.fortressGoldReserve -= preset.goldCost;
    }),
  };
  return store;
}

describe('agent command registry', () => {
  it('routes every exposed store action to a command that exists', () => {
    for (const [action, target] of Object.entries(STORE_ACTION_COMMANDS)) {
      if (typeof target === 'string') {
        expect(COMMANDS_BY_NAME.has(target), `${action} -> ${target}`).toBe(true);
      } else {
        expect(target.notExposed.length).toBeGreaterThan(0);
      }
    }
  });

  it('has unique command names and no argument that collides with a CLI option', () => {
    expect(COMMANDS_BY_NAME.size).toBe(AGENT_COMMANDS.length);
    for (const cmd of AGENT_COMMANDS) {
      const names = cmd.args.map((arg) => arg.name);
      expect(new Set(names).size, cmd.name).toBe(names.length);
      expect(names.filter((name) => CLI_OPTION_NAMES.includes(name)), cmd.name).toEqual([]);
    }
  });
});

describe('agent argument handling', () => {
  const dispatch = COMMANDS_BY_NAME.get('commander.dispatch')!;
  const claim = COMMANDS_BY_NAME.get('commander.claim')!;

  it('fills arguments from positional values and coerces text to the declared type', () => {
    expect(resolveArgs(dispatch, { positional: ['cmd-1', 'preset-a'] })).toEqual({ commander: 'cmd-1', preset: 'preset-a' });
    expect(resolveArgs(claim, { args: { gold: '21500', exalt: '36' }, positional: ['cmd-1'] })).toEqual({
      commander: 'cmd-1',
      gold: 21500,
      exalt: 36,
    });
  });

  it('rejects unknown, missing and mistyped arguments with a usable message', () => {
    const codeOf = (run: () => unknown) => {
      try {
        run();
      } catch (err) {
        return err instanceof AgentError ? err.code : 'not-an-agent-error';
      }
      return 'no-error';
    };
    expect(codeOf(() => resolveArgs(dispatch, { args: { commander: 'cmd-1', presett: 'x' } }))).toBe('unknown_argument');
    expect(codeOf(() => resolveArgs(dispatch, { args: { commander: 'cmd-1' } }))).toBe('missing_argument');
    expect(codeOf(() => resolveArgs(claim, { args: { commander: 'c', gold: 'lots', exalt: 1 } }))).toBe('bad_argument');
    expect(codeOf(() => resolveArgs(dispatch, { positional: ['a', 'b', 'c'] }))).toBe('too_many_arguments');
    // `--commander --preset x` on the command line sends commander: true.
    expect(codeOf(() => resolveArgs(dispatch, { args: { commander: true, preset: 'x' } }))).toBe('bad_argument');
  });

  it('accepts only declared fields of the declared type in a patch', () => {
    const allowed = { level: 'number', buildName: 'string' } as const;
    expect(checkPatch<{ level: number; buildName: string }>({ level: 90 }, allowed, '--patch')).toEqual({ level: 90 });
    expect(() => checkPatch({ level: '90' }, allowed, '--patch')).toThrow(AgentError);
    expect(() => checkPatch({ allocatedNodeIds: [] }, allowed, '--patch')).toThrow(/cannot change "allocatedNodeIds"/);
  });
});

describe('agent runtime', () => {
  it('dispatches an idle commander and reports the new state', async () => {
    const store = commanderStore(idleCommander());
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const reply = await runtime.handle({ command: 'commander.dispatch', positional: ['cmd-test', DISPATCH_PRESETS[0].id] });

    expect(store.dispatchCommander).toHaveBeenCalledWith('cmd-test', DISPATCH_PRESETS[0].id);
    expect(reply).toMatchObject({
      ok: true,
      result: { commander: { id: 'cmd-test', status: 'active' }, goldReserve: 50_000 - DISPATCH_PRESETS[0].goldCost },
    });
  });

  it('refuses to dispatch a commander that is busy, and names the reason', async () => {
    const store = commanderStore(idleCommander({ status: 'active', durationSec: 600, startedAt: Date.now() }));
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const reply = await runtime.handle({ command: 'commander.dispatch', positional: ['cmd-test', DISPATCH_PRESETS[0].id] });

    expect(reply).toMatchObject({ ok: false, error: { code: 'bad_state' } });
    expect(store.dispatchCommander).not.toHaveBeenCalled();
  });

  it('rejects text that is not a copied item before it reaches the store', async () => {
    const store = { commanders: [], selectedBuild: undefined, ingestClipboardItem: vi.fn() };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const reply = await runtime.handle({ command: 'item.appraise', args: { text: 'not an item' } });

    expect(reply).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(store.ingestClipboardItem).not.toHaveBeenCalled();
  });

  it('keeps a guide intact when the output of build.guide.get is sent back, and rejects other shapes', async () => {
    const store = {
      commanders: [],
      officialBuildGuide: INITIAL_OFFICIAL_BUILD_GUIDE,
      setOfficialBuildGuide: vi.fn(),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const read = await runtime.handle({ command: 'build.guide.get' });
    const guide = read.ok ? read.result : null;

    expect(await runtime.handle({ command: 'build.guide.set', args: { guide } })).toMatchObject({ ok: true });
    expect(store.setOfficialBuildGuide).toHaveBeenLastCalledWith(INITIAL_OFFICIAL_BUILD_GUIDE);

    const official = {
      ...INITIAL_OFFICIAL_BUILD_GUIDE,
      author: 'Grinding Gear Games',
      passives: ['melee17'],
      skills: [{ id: 'Metadata/Items/Gems/SkillGemEarthquake', support_skills: ['Metadata/Items/Gems/SupportGemAftershock'] }],
      inventory_slots: [{ inventory_id: 'Weapon1', level_interval: [1, 50] as [number, number] }],
    };
    expect(await runtime.handle({ command: 'build.guide.set', args: { guide: official } })).toMatchObject({ ok: true });
    expect(store.setOfficialBuildGuide).toHaveBeenLastCalledWith(official);

    for (const broken of [{ nam: 'typo' }, 'text', { ...INITIAL_OFFICIAL_BUILD_GUIDE, level_intervals: [] }]) {
      const reply = await runtime.handle({ command: 'build.guide.set', args: { guide: broken } });
      expect(reply).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    }
    expect(store.setOfficialBuildGuide).toHaveBeenCalledTimes(2);
  });

  it('imports only a share code that holds a complete build', async () => {
    const store = { commanders: [], pob2State: createInitialPob2State(), pob2Report: null, importPob2ShareCode: vi.fn(() => true) };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const partial = encodePob2BuildCode({ classId: 'x', allocatedNodeIds: [] } as never);

    expect(await runtime.handle({ command: 'build.code.import', args: { code: partial } })).toMatchObject({
      ok: false,
      error: { code: 'bad_argument' },
    });
    expect(store.importPob2ShareCode).not.toHaveBeenCalled();

    const full = encodePob2BuildCode(createInitialPob2State());
    expect(await runtime.handle({ command: 'build.code.import', args: { code: full } })).toMatchObject({ ok: true });
    expect(store.importPob2ShareCode).toHaveBeenCalledWith(full);
  });

  it('lists the build presets and applies one by id, naming the passives the tree lacks', async () => {
    const tree = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public', 'data', 'poe2-tree.json'), 'utf8'));
    const store = {
      commanders: [],
      pob2Bundle: { tree },
      pob2State: createInitialPob2State(),
      pob2Report: null,
      applyBuildPreset: vi.fn(() => true),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);

    const listed = await runtime.handle({ command: 'build.preset.list', args: {} });
    expect(listed).toMatchObject({ ok: true });
    expect((listed as { result: Array<{ id: string }> }).result.map((p) => p.id)).toEqual(BUILD_PRESETS.map((p) => p.id));

    expect(await runtime.handle({ command: 'build.preset.apply', args: { id: 'no-such-build' } })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(store.applyBuildPreset).not.toHaveBeenCalled();

    const targetPresetId = BUILD_PRESETS[0].id;
    const applied = await runtime.handle({ command: 'build.preset.apply', args: { id: targetPresetId } });
    expect(applied).toMatchObject({ ok: true, result: { missingPassives: [] } });
    expect(store.applyBuildPreset).toHaveBeenCalledWith(targetPresetId);
  });

  it('sets a comparison build from exactly one source and rejects an incomplete share code', async () => {
    const store = {
      commanders: [],
      pob2State: createInitialPob2State(),
      pob2Report: null,
      pob2CompareRef: { labelKo: 'x', state: createInitialPob2State() },
      setPob2CompareFromCode: vi.fn(() => true),
      setPob2CompareFromPreset: vi.fn(() => true),
      pinPob2CompareFromCurrent: vi.fn(),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const run = (args: Record<string, unknown>) => runtime.handle({ command: 'build.compare.set', args });

    expect(await run({})).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await run({ code: 'WLP2:x', current: true })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    const partial = encodePob2BuildCode({ classId: 'x', allocatedNodeIds: [] } as never);
    expect(await run({ code: partial })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(store.setPob2CompareFromCode).not.toHaveBeenCalled();

    const full = encodePob2BuildCode(createInitialPob2State());
    expect(await run({ code: full })).toMatchObject({ ok: true });
    expect(store.setPob2CompareFromCode).toHaveBeenCalledWith(full);
    expect(await run({ current: true })).toMatchObject({ ok: true });
    expect(store.pinPob2CompareFromCurrent).toHaveBeenCalledTimes(1);
  });

  it('reports nothing to undo, and stores build notes', async () => {
    const store = {
      commanders: [],
      pob2State: { ...createInitialPob2State(), notes: '' } as ReturnType<typeof createInitialPob2State>,
      pob2Report: null,
      pob2History: [],
      pob2RedoCount: 0,
      undoPob2Build: vi.fn(() => false),
      redoPob2Build: vi.fn(() => false),
      setPob2Notes: vi.fn((text: string) => {
        store.pob2State = { ...store.pob2State, notes: text };
      }),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);

    expect(await runtime.handle({ command: 'build.undo', args: {} })).toMatchObject({ ok: false, error: { code: 'bad_state' } });
    expect(await runtime.handle({ command: 'build.redo', args: {} })).toMatchObject({ ok: false, error: { code: 'bad_state' } });
    expect(store.undoPob2Build).not.toHaveBeenCalled();

    expect(await runtime.handle({ command: 'build.notes.set', args: { text: 'hello' } })).toMatchObject({ ok: true, result: { length: 5 } });
    expect(store.setPob2Notes).toHaveBeenCalledWith('hello');
  });

  it('merges build settings patches and rejects values outside the limits', async () => {
    const store = {
      commanders: [],
      pob2State: createInitialPob2State(),
      pob2Report: null,
      pob2Bundle: null,
      updatePob2Config: vi.fn((patch: Pob2BuildConfigPatch) => {
        store.pob2State = { ...store.pob2State, config: mergeBuildConfig(store.pob2State.config, patch) };
      }),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const set = (patch: unknown) => runtime.handle({ command: 'build.config.set', args: { patch } });

    expect(await runtime.handle({ command: 'build.config.get', args: {} })).toMatchObject({
      ok: true,
      result: { isDefault: true, config: { enemyHitDamage: 3500, conditions: null }, customLinesWithoutEffect: [] },
    });

    expect(await set({ quest: { life: 20 } })).toMatchObject({ ok: true, result: { config: { quest: { life: 20, spirit: 100 } } } });
    expect(await set({ quest: { spirit: 0 } })).toMatchObject({ ok: true, result: { config: { quest: { life: 20, spirit: 0 } } } });

    const withCondition = await set({ conditions: { lowLife: true } });
    expect(withCondition).toMatchObject({ ok: true, result: { config: { conditions: { lowLife: true } } } });
    expect(Object.keys((withCondition as { result: { config: { conditions: object } } }).result.config.conditions).length).toBeGreaterThan(1);
    expect(await set({ conditions: null })).toMatchObject({ ok: true, result: { config: { conditions: null } } });

    const calls = store.updatePob2Config.mock.calls.length;
    expect(await set({ enemyHitDamage: 99 })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await set({ resistPenaltyActs: 7 })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await set({ quest: { life: 501 } })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await set({ nope: 1 })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await set({ conditions: { notACondition: true } })).toMatchObject({ ok: false, error: { code: 'bad_argument', message: expect.stringContaining('notACondition') } });
    expect(await set([1])).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await set({ quest: { toString: 5 } })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(await set({ customModLines: ['+5 to maximum Life\n+500 to maximum Life'] })).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    expect(store.updatePob2Config.mock.calls.length).toBe(calls);
  });

  it('accepts the config and calcs tabs of the build screen', async () => {
    const store = {
      commanders: [],
      isCompactHud: false,
      pob2State: createInitialPob2State(),
      pob2Report: null,
      setActiveView: vi.fn(),
      setBuildSubTab: vi.fn(),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    expect(await runtime.handle({ command: 'view.set', args: { view: 'build', tab: 'config' } })).toMatchObject({ ok: true });
    expect(store.setBuildSubTab).toHaveBeenCalledWith('config');
    expect(await runtime.handle({ command: 'view.set', args: { view: 'build', tab: 'calcs' } })).toMatchObject({ ok: true });
    expect(store.setBuildSubTab).toHaveBeenCalledWith('calcs');
  });

  it('returns the full or sectioned build calculation breakdown via build.calcs', async () => {
    const dataDir = path.resolve(process.cwd(), 'public', 'data');
    const bundle = {
      tree: JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree.json'), 'utf8')),
      gems: JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')),
      socketables: JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-socketables.json'), 'utf8')),
    };
    const store = {
      commanders: [],
      pob2Bundle: null as typeof bundle | null,
      pob2State: createInitialPob2State(),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);

    expect(await runtime.handle({ command: 'build.calcs', args: {} })).toMatchObject({ ok: false, error: { code: 'not_ready' } });

    store.pob2Bundle = bundle;
    const full = await runtime.handle({ command: 'build.calcs', args: {} });
    expect(full).toMatchObject({
      ok: true,
      result: {
        pools: { life: { final: expect.any(Number) } },
        resistances: { fire: { effectivePct: expect.any(Number) }, chaos: { effectivePct: expect.any(Number) } },
        maxHits: { physical: { maxHit: expect.any(Number) }, chaos: { maxHit: expect.any(Number) } },
      },
    });

    const maxhit = await runtime.handle({ command: 'build.calcs', args: { section: 'maxhit' } });
    expect(maxhit).toMatchObject({ ok: true, result: { maxHits: { fire: { maxHit: expect.any(Number) } } } });
    expect(maxhit.ok && 'pools' in (maxhit.result as object)).toBe(false);

    expect(await runtime.handle({ command: 'build.calcs', args: { section: 'unknown' } })).toMatchObject({
      ok: false,
      error: { code: 'bad_argument' },
    });
  });

  it('runs state-changing commands one at a time, so two identical calls do not undo each other', async () => {
    const store = {
      commanders: [],
      isCompactHud: false,
      toggleCompactHud: vi.fn(async () => {
        await Promise.resolve();
        store.isCompactHud = !store.isCompactHud;
      }),
    };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const call = () => runtime.handle({ command: 'hud.set', args: { enabled: true } });
    const replies = await Promise.all([call(), call()]);

    expect(replies.every((reply) => reply.ok)).toBe(true);
    expect(store.toggleCompactHud).toHaveBeenCalledTimes(1);
    expect(store.isCompactHud).toBe(true);
  });

  it('rejects a build whose socket or link counts the screens cannot draw', async () => {
    const store = { commanders: [], pob2State: createInitialPob2State(), pob2Report: null, importPob2ShareCode: vi.fn(() => true) };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);
    const base = createInitialPob2State();
    const hugeSockets = { ...base, gear: { ...base.gear, weapon: { ...base.gear.weapon, maxSockets: 1e9 } } };
    const hugeLinks = { ...base, skills: [{ ...base.skills[0], linkSockets: 1e9 }, ...base.skills.slice(1)] };
    const noGemLevel = { ...base, skills: [{ ...base.skills[0], gemLevel: undefined }, ...base.skills.slice(1)] };

    for (const broken of [hugeSockets, hugeLinks, noGemLevel]) {
      const reply = await runtime.handle({ command: 'build.code.import', args: { code: encodePob2BuildCode(broken as never) } });
      expect(reply).toMatchObject({ ok: false, error: { code: 'bad_argument' } });
    }
    expect(store.importPob2ShareCode).not.toHaveBeenCalled();
  });

  it('refuses to point the app at another squad server while a session token is held', async () => {
    const store = { commanders: [], hasSquadSession: true, squadUser: null, setServerUrl: vi.fn(), loginSquad: vi.fn() };
    const runtime = createAgentRuntime(() => store as unknown as AppStore);

    for (const request of [
      { command: 'squad.server.set', args: { url: 'http://other.example' } },
      { command: 'squad.login', args: { username: 'u', password: 'p', url: 'http://other.example' } },
    ]) {
      expect(await runtime.handle(request)).toMatchObject({ ok: false, error: { code: 'bad_state' } });
    }
    expect(store.setServerUrl).not.toHaveBeenCalled();
    expect(store.loginSquad).not.toHaveBeenCalled();
  });

  it('does not run a queued command whose caller already got a timeout', async () => {
    vi.useFakeTimers();
    try {
      let finishFirst: () => void = () => {};
      const store = {
        commanders: [],
        isCompactHud: false,
        toggleCompactHud: vi.fn(() => new Promise<void>((resolve) => (finishFirst = resolve))),
        pushToast: vi.fn(),
      };
      const runtime = createAgentRuntime(() => store as unknown as AppStore);
      const stuck = runtime.handle({ command: 'hud.set', args: { enabled: true } });
      const queued = runtime.handle({ command: 'say', args: { text: 'hello' } });

      await vi.advanceTimersByTimeAsync(12_500);
      expect(await stuck).toMatchObject({ ok: false, error: { code: 'timeout' } });
      expect(await queued).toMatchObject({ ok: false, error: { code: 'timeout' } });

      finishFirst();
      await vi.advanceTimersByTimeAsync(100);
      expect(store.pushToast).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs later state-changing commands after an earlier one hung past its timeout', async () => {
    vi.useFakeTimers();
    try {
      const store = {
        commanders: [],
        isCompactHud: false,
        toggleCompactHud: vi.fn(() => new Promise<void>(() => {})),
        pushToast: vi.fn(),
      };
      const runtime = createAgentRuntime(() => store as unknown as AppStore);
      const stuck = runtime.handle({ command: 'hud.set', args: { enabled: true } });
      await vi.advanceTimersByTimeAsync(12_500);
      expect(await stuck).toMatchObject({ ok: false, error: { code: 'timeout' } });

      expect(await runtime.handle({ command: 'say', args: { text: 'hello' } })).toMatchObject({ ok: true });
      expect(store.pushToast).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('suggests commands of the same group for an unknown command', async () => {
    const runtime = createAgentRuntime(() => ({ commanders: [] }) as unknown as AppStore);
    const reply = await runtime.handle({ command: 'commander.send' });
    expect(reply).toMatchObject({ ok: false, error: { code: 'unknown_command' } });
    expect(reply.ok ? '' : reply.error.message).toContain('commander.dispatch');
  });

  it('reports a finished dispatch once, even when the store has not marked it yet', async () => {
    const overdue = idleCommander({ status: 'active', durationSec: 60, startedAt: Date.now() - 120_000 });
    const runtime = createAgentRuntime(() => ({ commanders: [overdue] }) as unknown as AppStore);

    const first = await runtime.handle({ command: 'events', args: { since: 0 } });
    expect(first).toMatchObject({ ok: true, result: { events: [{ type: 'commander_ready', data: { id: 'cmd-test' } }] } });
    expect(first.ok && first.retry).toBeFalsy();

    const lastSeq = first.ok ? (first.result as { lastSeq: number }).lastSeq : -1;
    const second = await runtime.handle({ command: 'events', args: { since: lastSeq } });
    expect(second).toMatchObject({ ok: true, retry: true, result: { events: [], lastSeq } });
  });

  it('turns game log entries and notices into ordered events', () => {
    const runtime = createAgentRuntime(() => ({ commanders: [] }) as unknown as AppStore);
    const zone = { id: 'e1', timestamp: '15:01:10', type: 'zone_enter' as const, zone: '해안 은신처', isHideout: true, raw: 'x' };
    const death = { id: 'e2', timestamp: '15:04:00', type: 'death' as const, character: '오치', raw: 'y' };
    runtime.observeLogEvents([zone]);
    runtime.observeLogEvents([death, zone]);
    runtime.observeNotice({ id: 't1', tone: 'crimson', title: '사망 로그 감지', detail: '' });
    runtime.observeNotice({ id: 't1', tone: 'crimson', title: '사망 로그 감지', detail: '' });

    const { events } = runtime.events.page(0, 50);
    expect(events.map((event) => event.type)).toEqual(['zone_enter', 'death', 'notice']);
    expect(events[0].data).toEqual({ zone: '해안 은신처', isHideout: true, logTime: '15:01:10' });
  });
});

describe('agent event log', () => {
  it('pages by sequence number without skipping events when a page is full', () => {
    const log = new AgentEventLog(1000);
    for (const type of ['a', 'b', 'c', 'd', 'e']) log.push(type, {});
    expect(log.page(undefined, 2).events.map((event) => event.type)).toEqual(['d', 'e']);

    const first = log.page(0, 2);
    expect(first).toMatchObject({ more: true, lastSeq: 1002 });
    expect(first.events.map((event) => event.type)).toEqual(['a', 'b']);

    const rest = log.page(first.lastSeq, 50);
    expect(rest).toMatchObject({ more: false, lastSeq: 1005 });
    expect(rest.events.map((event) => event.type)).toEqual(['c', 'd', 'e']);
  });

  it('numbers a new session above an earlier one, so an old sequence number misses nothing', () => {
    const earlier = new AgentEventLog(1000);
    earlier.push('old', {});
    const kept = earlier.page(0, 50).lastSeq;

    const restarted = new AgentEventLog(5000);
    restarted.push('new', {});
    expect(restarted.page(kept, 50).events.map((event) => event.type)).toEqual(['new']);
  });
});
