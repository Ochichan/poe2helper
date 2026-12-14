import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const syncModule = (await import(pathToFileURL(path.join(ROOT, 'scripts/sync-pob2-data.mjs')).href)) as {
  DEFAULT_TREE_VERSION: string;
  readPobTreeLua: (raw: string) => unknown;
  compactTree: (source: unknown, version: string) => {
    nodes: Record<string, { x: number; y: number; stats: string[]; adj: string[] }>;
    edges: unknown[]; orbitRadii: number[];
  };
  resolvePob2Source: (pin: { repo: string; commit: string }, env?: Record<string, string>) => { repo: string; commit: string };
  pob2CachePath: (
    relUrl: string,
    source: { repo: string; commit: string },
    treeVersion: string,
    cacheRoot: string,
  ) => string;
  buildClassRecords: (
    tree: { classes: unknown[]; nodes: Record<string, { classesStart?: string[] }> },
    nodes: Record<string, unknown>,
    treeVersion: string,
  ) => Array<Record<string, unknown>>;
  buildCodecClasses: (
    tree: { classes: unknown[] },
    treeVersion: string,
  ) => { version: string; classes: Record<string, unknown> };
};

const vendorModule = (await import(pathToFileURL(path.join(ROOT, 'scripts/vendor-pob2.mjs')).href)) as {
  resolvePinnedSource: (
    pin: { repo: string; commit: string; branch?: string },
    env?: Record<string, string>,
  ) => { repo: string; commit: string; branch: string };
};

const publishModule = (await import(pathToFileURL(path.join(ROOT, 'scripts/pob2-publish.mjs')).href)) as {
  publishFileSet: (
    files: Array<{ source: string; target: string }>,
    options?: { tempRoot?: string; prepareRoot?: string; beforeReplace?: (index: number) => void },
  ) => void;
  withPublishLock: <T>(
    lockPath: string,
    fn: () => Promise<T> | T,
    options?: { timeoutMs?: number; retryMs?: number },
  ) => Promise<T>;
};

const PIN = {
  repo: 'Ochichan/PathOfBuilding-PoE2',
  commit: '0ed218c5477844352ee8b1465ae895a64245a6e1',
  branch: 'dev',
};

describe('PoB2 source selection', () => {
  it('uses the same full-SHA pin for the data sync and embedded bundle', () => {
    expect(syncModule.resolvePob2Source(PIN, {})).toEqual({ repo: PIN.repo, commit: PIN.commit });
    expect(vendorModule.resolvePinnedSource(PIN, {})).toEqual(PIN);
  });

  it('accepts an explicit fork and full-SHA preview without accepting a branch ref', () => {
    const env = {
      POB2_REPO: 'example/PathOfBuilding-PoE2',
      POB2_COMMIT: '1111111111111111111111111111111111111111',
    };
    expect(syncModule.resolvePob2Source(PIN, env)).toEqual({ repo: env.POB2_REPO, commit: env.POB2_COMMIT });
    expect(vendorModule.resolvePinnedSource(PIN, env)).toMatchObject({ repo: env.POB2_REPO, commit: env.POB2_COMMIT });
    expect(() => syncModule.resolvePob2Source(PIN, { POB2_COMMIT: 'dev' })).toThrow(/full 40-character commit SHA/);
  });

  it('separates cache entries by repository, commit, tree version, and source path', () => {
    const base = syncModule.pob2CachePath('Data/Gems.lua', PIN, '0_5', '/cache');
    expect(syncModule.pob2CachePath('Data/Gems.lua', PIN, '0_5', '/cache')).toBe(base);
    expect(syncModule.pob2CachePath('Data/Gems.lua', { ...PIN, repo: 'other/repo' }, '0_5', '/cache')).not.toBe(base);
    expect(syncModule.pob2CachePath('Data/Gems.lua', { ...PIN, commit: '2'.repeat(40) }, '0_5', '/cache')).not.toBe(base);
    expect(syncModule.pob2CachePath('Data/Gems.lua', PIN, '1_0', '/cache')).not.toBe(base);
    expect(syncModule.pob2CachePath('Data/ModRunes.lua', PIN, '0_5', '/cache')).not.toBe(base);
    expect(() => syncModule.pob2CachePath('../PIN.json', PIN, '0_5', '/cache')).toThrow(/invalid PoB2 source path/);
  });
});

describe('PoB2 Lua tree import', () => {
  const source = `return {
    classes={{name="Shadow", integerId=4, base_str=7, base_dex=11, base_int=11, ascendancies={}}},
    constants={orbitRadii={0,82}, skillsPerOrbit={1,12}, orbitAnglesByOrbit={{0},{0,1.57079632679}}},
    groups={[7]={x=100,y=200}}, nodes={
      [1001]={group=7, orbit=0, classesStart={"Shadow"}, connections={{id=4002,orbit=-1}}},
      [4002]={group=7, orbit=1, orbitIndex=1, stats={"example"}, connections={{id=1001,orbit=1}}}
    }
  }`;
  it('preserves passive and group IDs, array origins, and signed arc direction', () => {
    const tree = syncModule.compactTree(syncModule.readPobTreeLua(source), '1_0');
    expect(tree.orbitRadii).toEqual([0, 82]);
    expect(tree.nodes['4002']).toMatchObject({ x: 182, y: 200, stats: ['example'], adj: ['1001'] });
    expect(tree.edges).toEqual([['1001', '4002', 0, -1]]);
  });
  it('rejects sequence gaps instead of shifting orbit indices', () => {
    expect(() => syncModule.readPobTreeLua(source.replace('{0,82}', '{[1]=0,[3]=82}'))).toThrow(/Sparse/);
  });
});

describe('PoB2 class import', () => {
  const futureTree = {
    classes: [
      {
        name: 'NewClass',
        base_str: 15,
        base_dex: 7,
        base_int: 7,
        ascendancies: [],
      },
    ],
    nodes: {
      '90001': { classesStart: ['NewClass'] },
    },
  };

  it('uses upstream class stats and start nodes without Witch-style defaults', () => {
    expect(syncModule.buildClassRecords(futureTree, {}, '1_0')).toEqual([
      {
        id: 'NewClass',
        name: 'NewClass',
        nameKo: 'NewClass',
        attr: '힘',
        startNodeId: '90001',
        baseStr: 15,
        baseDex: 7,
        baseInt: 7,
        ascendancies: [],
      },
    ]);
  });

  it('leaves missing future values empty instead of copying a legacy class default', () => {
    const classes = syncModule.buildClassRecords(
      { classes: [{ name: 'UnknownClass', ascendancies: [] }], nodes: {} },
      {},
      '1_0',
    );
    expect(classes[0]).toMatchObject({ attr: '', startNodeId: null, baseStr: 0, baseDex: 0, baseInt: 0 });
  });

  it('keeps the legacy 0.5 Shadow preview but does not invent it for a future tree', () => {
    expect(syncModule.buildClassRecords(futureTree, {}, '0_5').some((entry) => entry.id === 'Shadow')).toBe(true);
    expect(syncModule.buildClassRecords(futureTree, {}, '1_0').some((entry) => entry.id === 'Shadow')).toBe(false);
  });

  it('uses official Korean names for 1.0 classes and ascendancies when upstream includes them', () => {
    const classes = syncModule.buildClassRecords(
      {
        classes: [
          {
            name: 'Duelist',
            base_str: 11,
            base_dex: 11,
            base_int: 7,
            ascendancies: [{ name: 'Knight' }, { name: 'Master at Arms' }],
          },
          {
            name: 'Shadow',
            base_str: 7,
            base_dex: 11,
            base_int: 11,
            ascendancies: [{ name: 'Assassin' }, { name: 'Infiltrator' }],
          },
        ],
        nodes: {
          '91001': { classesStart: ['Duelist'] },
          '91002': { classesStart: ['Shadow'] },
        },
      },
      {
        '92001': { id: '92001', asc: 'Knight', kind: 'ascStart' },
        '92002': { id: '92002', asc: 'Master at Arms', kind: 'ascStart' },
        '92003': { id: '92003', asc: 'Assassin', kind: 'ascStart' },
        '92004': { id: '92004', asc: 'Infiltrator', kind: 'ascStart' },
      },
      '1_0',
    );

    expect(classes.map(({ id, nameKo, ascendancies }) => ({ id, nameKo, ascendancies }))).toEqual([
      {
        id: 'Duelist',
        nameKo: '듀얼리스트',
        ascendancies: [
          { id: 'Knight', name: 'Knight', nameKo: '나이트', startNodeId: '92001' },
          { id: 'Master at Arms', name: 'Master at Arms', nameKo: '마스터 앳 암즈', startNodeId: '92002' },
        ],
      },
      {
        id: 'Shadow',
        nameKo: '쉐도우',
        ascendancies: [
          { id: 'Assassin', name: 'Assassin', nameKo: '어쌔신', startNodeId: '92003' },
          { id: 'Infiltrator', name: 'Infiltrator', nameKo: '인필트레이터', startNodeId: '92004' },
        ],
      },
    ]);
  });

  it('derives XML class and ascendancy IDs only from raw upstream classes', () => {
    expect(
      syncModule.buildCodecClasses(
        {
          classes: [
            {
              name: 'FutureClass',
              integerId: 12,
              ascendancies: [
                { name: 'First Future', internalId: 'FutureClass1' },
                { name: 'Second Future', internalId: 'FutureClass3' },
              ],
            },
          ],
        },
        '1_0',
      ),
    ).toEqual({
      version: '1_0',
      classes: {
        FutureClass: {
          id: 12,
          ascendancies: {
            'First Future': { index: 1, internalId: 'FutureClass1' },
            'Second Future': { index: 2, internalId: 'FutureClass3' },
          },
        },
      },
    });
    expect(() =>
      syncModule.buildCodecClasses({ classes: [{ name: 'MissingClassId', ascendancies: [] }] }, '1_0'),
    ).toThrow(/integerId/);
    expect(() =>
      syncModule.buildCodecClasses(
        { classes: [{ name: 'FutureClass', integerId: 12, ascendancies: [{ name: 'MissingAscId' }] }] },
        '1_0',
      ),
    ).toThrow(/internalId/);
  });
});

describe('PoB2 publication', () => {
  it('rolls back a partially replaced file set and succeeds on retry', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pob2-publish-test-'));
    const staged = path.join(dir, 'staged');
    const live = path.join(dir, 'live');
    mkdirSync(staged);
    mkdirSync(live);
    const files = ['bundle.bin', 'PIN.json', 'new.json'].map((name) => ({
      source: path.join(staged, name),
      target: path.join(live, name),
    }));
    try {
      writeFileSync(files[0].source, 'new bundle');
      writeFileSync(files[1].source, 'new pin');
      writeFileSync(files[2].source, 'new generated data');
      writeFileSync(files[0].target, 'old bundle');
      writeFileSync(files[1].target, 'old pin');

      expect(() =>
        publishModule.publishFileSet(files, {
          tempRoot: dir,
          prepareRoot: dir,
          beforeReplace: (index) => {
            if (index === 1) throw new Error('injected publication failure');
          },
        }),
      ).toThrow('injected publication failure');
      expect(readFileSync(files[0].target, 'utf8')).toBe('old bundle');
      expect(readFileSync(files[1].target, 'utf8')).toBe('old pin');
      expect(existsSync(files[2].target)).toBe(false);
      expect(readdirSync(live).sort()).toEqual(['PIN.json', 'bundle.bin']);

      publishModule.publishFileSet(files, { tempRoot: dir, prepareRoot: dir });
      expect(files.map(({ target }) => readFileSync(target, 'utf8'))).toEqual([
        'new bundle',
        'new pin',
        'new generated data',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('releases a live publisher’s lock after a forced process exit', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pob2-lock-crash-'));
    const lock = path.join(dir, 'publish.sqlite');
    try {
      const script = `
        import { withPublishLock } from './scripts/pob2-publish.mjs';
        import { writeFileSync } from 'node:fs';
        await withPublishLock(process.argv[1], () => {
          writeFileSync(process.argv[2], 'locked');
          process.kill(process.pid, 'SIGKILL');
        });
      `;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, lock, path.join(dir, 'entered')], {
        cwd: ROOT, timeout: 5000,
      });
      expect(child.error).toBeUndefined();
      expect(child.status).not.toBe(0);
      expect(readFileSync(path.join(dir, 'entered'), 'utf8')).toBe('locked');
      await expect(publishModule.withPublishLock(lock, () => 'recovered', { timeoutMs: 500 })).resolves.toBe('recovered');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serializes concurrent publishers with one shared lock', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pob2-lock-test-'));
    const events: string[] = [];
    let releaseFirst!: () => void;
    let firstEntered!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });
    const holdFirst = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    try {
      const lockPath = path.join(dir, 'publish.lock');
      const first = publishModule.withPublishLock(lockPath, async () => {
        events.push('first-enter');
        firstEntered();
        await holdFirst;
        events.push('first-exit');
      });
      await firstReady;
      const second = publishModule.withPublishLock(
        lockPath,
        () => {
          events.push('second-enter');
        },
        { retryMs: 5, timeoutMs: 1_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(events).toEqual(['first-enter']);
      releaseFirst();
      await Promise.all([first, second]);
      expect(events).toEqual(['first-enter', 'first-exit', 'second-enter']);
      expect(existsSync(lockPath)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('PoB2 readiness', () => {
  it('keeps the checked-in data at the real active version and uses an allowed PoB2 source pin', () => {
    const pin = JSON.parse(readFileSync(path.join(ROOT, 'src-tauri/pob2/PIN.json'), 'utf8')) as typeof PIN;
    expect(['PathOfBuildingCommunity/PathOfBuilding-PoE2', PIN.repo]).toContain(pin.repo);
    expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(syncModule.DEFAULT_TREE_VERSION).toBe('0_5');

    const output = execFileSync(process.execPath, ['scripts/check-pob2-sync-ready.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(output).toContain('tree=0_5 gems=0_5 socketables=0_5 codec=0_5 syncDefault=0_5');
    expect(output).toContain('pob2-sync-check: OK');
  });
});
