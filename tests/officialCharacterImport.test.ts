import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importOfficialCharacterJson } from '../src/engine/officialCharacterImport';
import { parsePob2XmlDetailed } from '../src/engine/pob2XmlCodec';
import { setPob2Transport, type Pob2Transport } from '../src/services/pob2Bridge';
import { createServerPob2Transport } from '../src/services/pob2WebTransport';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

const data = (name: string) => JSON.parse(readFileSync(`public/data/poe2-${name}.json`, 'utf8'));
const bundle: LoadedPob2Bundle = { tree: data('tree'), gems: data('gems'), socketables: data('socketables') };
const characterRaw = readFileSync('tests/fixtures/official-character/sorceress-stormweaver.json', 'utf8');
const convertedXml = readFileSync('tests/fixtures/pob2/sorceress-stormweaver-spark-es.xml', 'utf8');
const hasLuajit = ['luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some((bin) => spawnSync(bin, ['-v']).status === 0);

afterEach(() => setPob2Transport(null));

describe('official Account Character JSON import', () => {
  it('passes validated detail JSON to PoB2 and validates the returned XML as a complete build', async () => {
    const call = vi.fn(async (method: string, argsJson: string) => {
      const args = JSON.parse(argsJson);
      expect(method).toBe('importCharacter');
      expect(args.character).toMatchObject({ name: 'LocalJsonStormweaver', class: 'Stormweaver', level: 42 });
      expect(args.character.equipment).toHaveLength(1);
      expect(args.character.skills[0].socketedItems).toHaveLength(1);
      expect(args.character.passives.hashes).toEqual([40721, 64789]);
      return JSON.stringify({
        ok: true,
        result: {
          xml: convertedXml,
          summary: { className: 'Sorceress', ascendClassName: 'Stormweaver', level: 42, itemCount: 1, socketGroupCount: 1, allocatedNodes: 2 },
          warnings: ['pinned PoB warning'],
          limitations: ['pinned PoB limitation'],
        },
      });
    });
    const transport: Pob2Transport = {
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 1, lastError: null }),
      call,
    };
    setPob2Transport(transport);

    const result = await importOfficialCharacterJson(characterRaw, bundle);
    expect(result.source).toEqual({ name: 'LocalJsonStormweaver', className: 'Stormweaver', level: 42 });
    expect(result.state.buildName).toBe('LocalJsonStormweaver');
    expect(result.state.classId).toBe('Sorceress');
    expect(result.state.ascendancyId).toBe('Stormweaver');
    expect(result.state.skills.some((skill) => skill.activeSkillId === 'SparkPlayer')).toBe(true);
    expect(result.warnings).toContain('pinned PoB warning');
    expect(result.limitations).toEqual(expect.arrayContaining([
      '캐릭터 계정 ID는 빌드 보관함에 저장하지 않습니다.',
      '아이콘, 표시 크기, verified 같은 API 표시 전용 아이템 필드는 저장하지 않습니다.',
      'pinned PoB limitation',
    ]));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('sends no character without approval and binds approval to the chosen server', async () => {
    const call = vi.fn(async () => JSON.stringify({ ok: true, result: { xml: convertedXml } }));
    const transport: Pob2Transport = {
      characterUploadUrl: 'https://ledger.invalid/api/pob2/calc',
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 1, lastError: null }),
      call,
    };
    setPob2Transport(transport);
    await expect(importOfficialCharacterJson(characterRaw, bundle)).rejects.toThrow(/취소/);
    await expect(importOfficialCharacterJson(characterRaw, bundle, async () => false)).rejects.toThrow(/취소/);
    await expect(importOfficialCharacterJson(characterRaw, bundle, async () => {
      setPob2Transport({ ...transport, characterUploadUrl: 'https://other.invalid/api/pob2/calc' });
      return true;
    })).rejects.toThrow(/서버가 바뀌었습니다/);
    expect(call).not.toHaveBeenCalled();
    setPob2Transport(transport);
    await importOfficialCharacterJson(characterRaw, bundle, async url => url === transport.characterUploadUrl);
    expect(call).toHaveBeenCalledTimes(1);
    const [, raw] = vi.mocked(transport.call).mock.calls[0];
    expect(Object.keys(JSON.parse(raw).character).sort()).toEqual(
      ['class', 'equipment', 'jewels', 'level', 'name', 'passives', 'skills'],
    );
  });

  it('keeps previously loaded XML out of the character conversion request only', async () => {
    const requests: Array<{ method: string; xml?: string }> = [];
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
      requests.push(JSON.parse(String(options.body)));
      return new Response('{}');
    });
    try {
      const server = createServerPob2Transport('https://ledger.invalid');
      await server.call('loadBuild', JSON.stringify({ xml: 'unrelated notes' }));
      await server.call('importCharacter', '{}');
      await server.call('outputs', '{}');
      expect(requests[1]).not.toHaveProperty('xml');
      expect(requests[2].xml).toBe('unrelated notes');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['', '비어 있습니다'],
    ['{}', 'character 객체가 없습니다'],
    ['{"character":{"name":"x","class":"Stormweaver","level":42,"skills":[],"passives":{"hashes":[]}}}', 'skills 항목이 없습니다'],
    ['{"character":{"name":"x","class":"Stormweaver","level":42,"skills":[{}],"passives":{"hashes":[-1]}}}', 'passives.hashes'],
  ])('rejects invalid detail JSON before calling the native bridge', async (raw, message) => {
    const call = vi.fn();
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 1, lastError: null }),
      call,
    });
    await expect(importOfficialCharacterJson(raw, bundle)).rejects.toThrow(message);
    expect(call).not.toHaveBeenCalled();
  });

  it('retains a third weapon set without sending it to the unsupported PoB2 importer', async () => {
    const fixture = JSON.parse(characterRaw);
    const nodeIds = Object.keys(bundle.tree.nodes).filter((id) => /^\d+$/.test(id));
    fixture.character.passives.specialisations.set1 = nodeIds.slice(0, 30).map(Number);
    fixture.character.passives.specialisations.set3 = [Number(nodeIds[30])];
    fixture.character.passives.hashes.push(0xffffffff);
    const call = vi.fn(async (_method: string, argsJson: string) => {
      const args = JSON.parse(argsJson);
      expect(args.character.passives.specialisations).not.toHaveProperty('set3');
      return JSON.stringify({
        ok: true,
        result: {
          xml: convertedXml,
          summary: { className: 'Sorceress', ascendClassName: 'Stormweaver', level: 42, itemCount: 1, socketGroupCount: 1, allocatedNodes: 2 },
        },
      });
    });
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 1, lastError: null }),
      call,
    });
    const result = await importOfficialCharacterJson(JSON.stringify(fixture), bundle);
    expect(result.state.weaponSetNodes?.set1).toEqual(nodeIds.slice(0, 30));
    expect(result.state.weaponSetNodes?.set3).toEqual([nodeIds[30]]);
    expect(result.state.allocatedNodeIds).not.toContain(nodeIds[30]);
    expect(result.state.allocatedNodeIds).toContain(String(0xffffffff));
    expect(result.state.formatDiagnostics).toMatchObject({ unsupportedWeaponSets: [3], unknownNodeIds: [String(0xffffffff)] });
    expect(result.limitations).toContainEqual(expect.stringContaining('무기 세트 III'));
  });

  it('leaves caller state untouched when the embedded PoB import fails', async () => {
    const active = { buildName: 'Current build' };
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 1, lastError: null }),
      call: async () => JSON.stringify({ ok: false, error: 'unsupported item' }),
    });
    await expect(importOfficialCharacterJson(characterRaw, bundle)).rejects.toThrow('unsupported item');
    expect(active).toEqual({ buildName: 'Current build' });
  });

  it.skipIf(!hasLuajit)('keeps the official skill group intact through the real pinned PoB2 importer and XML codec', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wl-character-import-'));
    try {
      const character = JSON.parse(characterRaw).character;
      const seq = join(dir, 'calls.json');
      writeFileSync(seq, JSON.stringify([{ method: 'importCharacter', args: { character } }]));
      const replies = JSON.parse(execFileSync('node', ['scripts/pob2-run.mjs', '--seq', seq], {
        encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      }));
      expect(replies[0].ok).toBe(true);
      const converted = parsePob2XmlDetailed(replies[0].result.xml, bundle);
      expect(converted).not.toBeNull();
      expect(converted?.state).toMatchObject({ classId: 'Sorceress', ascendancyId: 'Stormweaver', level: 42 });
      expect(converted?.state.gear.weapon.rawText).toContain('Ashen Staff');
      expect(converted?.state.allocatedNodeIds).toContain('64789');
      expect(converted?.state.weaponSetNodes?.set1).toContain('44871');
      const spark = converted?.state.skills.find((skill) => skill.activeSkillId === 'SparkPlayer');
      expect(spark).toMatchObject({
        gemLevel: 12,
        quality: 5,
        supportIds: ['SupportRapidCastingPlayer'],
        supportLevels: [1],
        linkSockets: 2,
      });
      expect(spark?.supportQualities).toBeUndefined();
      expect(converted?.state.skills.filter((skill) => skill.activeSkillId === 'SparkPlayer')).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
