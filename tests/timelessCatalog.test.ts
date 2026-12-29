import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TIMELESS_DESECRATED_MAX,
  TIMELESS_HATE_LEADERS,
  TIMELESS_HEROIC_LEADERS,
  TIMELESS_SEED_BOUNDS,
  calculateTimelessTribute,
  findDesecratedOverride,
  findTimelessLeader,
  findTimelessNotableById,
  getRollableTimelessNotables,
  getTimelessFamily,
  isValidTimelessFamily,
  isValidTimelessLeader,
  isValidTimelessLegionNodeId,
  isValidTimelessSeed,
  listTimelessSocketsSorted,
  normalizeTimelessSocketOverride,
} from '../src/engine/timelessCatalog';
import { KNOWN_DESECRATED_OVERRIDES } from '../src/engine/timelessItemParser';
import type { Pob2TreeData } from '../src/types/pob2';
import type { TimelessCatalog } from '../src/types/timeless';

const ROOT = process.cwd();
const catalog: TimelessCatalog = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'poe2-timeless-catalog.json'), 'utf8'),
);
const tree10: Pob2TreeData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'pob2', '1_0', 'poe2-tree.json'), 'utf8'),
);
const kakaoStats = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'poe2-kakao-stats-ko-current.json'), 'utf8'),
) as { pairs?: Array<{ id: string; textEn: string; textKo: string }> };
const luaTimelessSrc = fs.readFileSync(
  path.join(ROOT, 'src-tauri', 'pob2', 'wl', 'timeless.lua'),
  'utf8',
);

const WITCH_SOCKET_28544_NODES = [
  '54447', '44871', '56216', '9485', '60685', '1826', '39037', '11672', '40783',
  '15358', '10320', '14548', '3443', '55180', '28544', '21540', '27658', '13542',
  '24035', '60741', '33922', '30346', '29695', '43736', '2254',
];

describe('poe2-timeless-catalog.json invariants', () => {
  it('matches PoE 2 1.0.1 Heroic Tragedy & Undying Hate cardinalities and radius', () => {
    expect(catalog.schemaVersion).toBe(1);
    expect(catalog.provenance.veryLargeEffectiveRadius).toBe(1260);
    expect(catalog.families.heroic.effectiveRadius).toBe(1260);
    expect(catalog.families.heroic.seedMin).toBe(100);
    expect(catalog.families.heroic.seedMax).toBe(8000);
    expect(catalog.families.heroic.leaders.map((l) => l.nameEn)).toEqual([...TIMELESS_HEROIC_LEADERS]);
    expect(catalog.families.heroic.notables).toHaveLength(37);
    expect(getRollableTimelessNotables(catalog, 'heroic')).toHaveLength(37);

    expect(catalog.families.hate.seedMin).toBe(79);
    expect(catalog.families.hate.seedMax).toBe(30977);
    expect(catalog.families.hate.leaders.map((l) => l.nameEn)).toEqual([...TIMELESS_HATE_LEADERS]);
    expect(catalog.families.hate.notables).toHaveLength(30);
    expect(getRollableTimelessNotables(catalog, 'hate')).toHaveLength(29);
    const buried = catalog.families.hate.notables.find((n) => n.id === 'abyss_notable_22');
    expect(buried?.nameEn).toBe('Buried Animosity');
    expect(buried?.rollable).toBe(false);

    expect(catalog.desecratedOverrides).toHaveLength(25);
  });

  it('has complete non-empty Korean names and stats across all entries and verified Kakao trade stat IDs', () => {
    const kakaoIds = new Set((kakaoStats.pairs ?? []).map((entry) => entry.id));

    for (const family of ['heroic', 'hate'] as const) {
      const fam = getTimelessFamily(catalog, family);
      expect(fam.nameKo.length).toBeGreaterThan(0);
      for (const leader of fam.leaders) {
        expect(leader.nameKo.length).toBeGreaterThan(0);
        expect(leader.keystone.nameKo.length).toBeGreaterThan(0);
        expect(leader.keystone.statsKo.length).toBeGreaterThan(0);
        expect(kakaoIds.has(leader.tradeStatId), `missing Kakao trade stat ${leader.tradeStatId}`).toBe(true);
      }
      for (const notable of fam.notables) {
        expect(notable.nameKo.length).toBeGreaterThan(0);
        expect(notable.statsKo.length).toBeGreaterThan(0);
      }
    }

    for (const ovr of catalog.desecratedOverrides) {
      expect(ovr.nameKo.length).toBeGreaterThan(0);
      expect(ovr.statsKo.length).toBeGreaterThan(0);
      expect(ovr.hash).toBeGreaterThan(0);
    }
  });

  it('matches the 60 jewel sockets and 614 notables in radius on the 1.0 passive tree', () => {
    const sockets10 = Object.values(catalog.sockets['1_0']);
    expect(sockets10).toHaveLength(60);
    let totalSocketNotablePairs = 0;
    const uniqueNotables = new Set<string>();
    for (const sock of sockets10) {
      totalSocketNotablePairs += sock.notableIds.length;
      for (const nid of sock.notableIds) uniqueNotables.add(nid);
    }
    expect(totalSocketNotablePairs).toBe(614);
    expect(uniqueNotables.size).toBe(575);
    expect(Object.keys(catalog.sockets['0_5'])).toHaveLength(12);
  });

  it('keeps DESECRATED_OVERRIDES in wl/timeless.lua and KNOWN_DESECRATED_OVERRIDES 1:1 with the catalog', () => {
    expect(KNOWN_DESECRATED_OVERRIDES).toHaveLength(catalog.desecratedOverrides.length);
    for (const ovr of catalog.desecratedOverrides) {
      const known = KNOWN_DESECRATED_OVERRIDES.find((k) => k.id === ovr.id);
      expect(known).toEqual({
        id: ovr.id,
        hash: ovr.hash,
        nameEn: ovr.nameEn,
        nameKo: ovr.nameKo,
      });
      expect(luaTimelessSrc).toContain(`id = "${ovr.id}"`);
      expect(luaTimelessSrc).toContain(`hash = ${ovr.hash}`);
      expect(luaTimelessSrc).toContain(`dn = "${ovr.nameEn}"`);
      for (const statLine of ovr.statsEn) {
        expect(luaTimelessSrc).toContain(statLine);
      }
    }
  });
});

describe('timelessCatalog helpers', () => {
  it('validates families, leaders, seed bounds, and legion node IDs', () => {
    expect(isValidTimelessFamily('heroic')).toBe(true);
    expect(isValidTimelessFamily('hate')).toBe(true);
    expect(isValidTimelessFamily('other')).toBe(false);

    expect(isValidTimelessLeader('heroic', 'Vorana')).toBe(true);
    expect(isValidTimelessLeader('heroic', 'Amanamu')).toBe(false);
    expect(isValidTimelessLeader('hate', 'Amanamu')).toBe(true);
    expect(isValidTimelessLeader('hate', 'Olroth')).toBe(false);

    expect(isValidTimelessSeed('heroic', TIMELESS_SEED_BOUNDS.heroic.min)).toBe(true);
    expect(isValidTimelessSeed('heroic', TIMELESS_SEED_BOUNDS.heroic.max)).toBe(true);
    expect(isValidTimelessSeed('heroic', 99)).toBe(false);
    expect(isValidTimelessSeed('heroic', 8001)).toBe(false);
    expect(isValidTimelessSeed('heroic', 5112.5)).toBe(false);

    expect(isValidTimelessSeed('hate', TIMELESS_SEED_BOUNDS.hate.min)).toBe(true);
    expect(isValidTimelessSeed('hate', TIMELESS_SEED_BOUNDS.hate.max)).toBe(true);
    expect(isValidTimelessSeed('hate', 78)).toBe(false);
    expect(isValidTimelessSeed('hate', 30978)).toBe(false);

    expect(isValidTimelessLegionNodeId('kalguur_notable30')).toBe(true);
    expect(isValidTimelessLegionNodeId('abyss_notable_25')).toBe(true);
    expect(isValidTimelessLegionNodeId('abyss_notable_override_8')).toBe(true);
    expect(isValidTimelessLegionNodeId('invalid_node')).toBe(false);
  });

  it('finds leaders, notables, keystones, and desecrated overrides by ID, hash, EN, and KO', () => {
    expect(findTimelessLeader(catalog, 'heroic', '보라나')?.nameEn).toBe('Vorana');
    expect(findTimelessLeader(catalog, 'hate', 'tecrod')?.nameKo).toBe('테크로드');
    expect(findTimelessLeader(catalog, 'heroic', 'Amanamu')).toBeNull();

    expect(findTimelessNotableById(catalog, 'kalguur_notable30')?.nameEn).toBe('Druidic Training');
    expect(findTimelessNotableById(catalog, 'kalguur_keystone_1')?.nameEn).toBe('Black Scythe Training');
    expect(findTimelessNotableById(catalog, 'kalguur_keystone_2')?.nameEn).toBe('Circular Teachings');
    expect(findTimelessNotableById(catalog, 'abyss_notable_override_24')?.nameEn).toBe('Kingslayer');

    expect(findDesecratedOverride(catalog, 9390)?.id).toBe('abyss_notable_override_8');
    expect(findDesecratedOverride(catalog, '9390')?.nameEn).toBe('Calloused Marrow');
    expect(findDesecratedOverride(catalog, '못 박인 골수')?.id).toBe('abyss_notable_override_8');
    expect(findDesecratedOverride(catalog, 'kingslayer')?.id).toBe('abyss_notable_override_24');
  });

  it('sorts sockets by allocated status and computes exact Undying Hate Tribute for Witch socket 28544', () => {
    const sorted = listTimelessSocketsSorted(catalog, tree10, WITCH_SOCKET_28544_NODES);
    expect(sorted[0].socket.socketId).toBe('28544');
    expect(sorted[0].allocated).toBe(true);
    expect(sorted[0].socket.notableIds).toContain('13542');
    expect(sorted[0].socket.notableIds).toContain('33922');
    expect(sorted[0].socket.notableIds).not.toContain('2254');

    const tribute = calculateTimelessTribute(sorted[0].socket, new Set(WITCH_SOCKET_28544_NODES));
    expect(tribute.smallCount).toBe(6);
    expect(tribute.attributeCount).toBe(0);
    expect(tribute.total).toBe(30);
  });

  it('normalizes socket overrides by deduplicating/capping desecrated overrides and filtering invalid notable IDs', () => {
    const normalized = normalizeTimelessSocketOverride({
      family: 'hate',
      seed: 12345,
      leader: 'Amanamu',
      desecrated: [
        'abyss_notable_override_8',
        'abyss_notable_override_8',
        'abyss_notable_override_24',
        'abyss_notable_override_1',
      ],
      tributeOverride: 110.4,
      conqueredNotables: {
        '13542': 'abyss_notable_25',
        '33922': 'kalguur_notable1', // wrong family -> stripped
        bad: 'abyss_notable_1', // non-numeric node -> stripped
      },
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.desecrated).toEqual([
      'abyss_notable_override_8',
      'abyss_notable_override_24',
    ]);
    expect(normalized!.desecrated?.length).toBeLessThanOrEqual(TIMELESS_DESECRATED_MAX);
    expect(normalized!.tributeOverride).toBe(110);
    expect(normalized!.conqueredNotables).toEqual({
      '13542': 'abyss_notable_25',
    });
  });
});
