import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createSquadServer } from '../server/index.mjs';
import { renderSharePreviewHtml } from '../server/sharePreview.mjs';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import {
  CURATED_COMMUNITY_ENTRIES,
  computeCommunityMetaFromEntries,
} from '../src/data/curatedCommunityCatalog';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { buildCreatorPublishPackage } from '../src/engine/guidePublishPackage';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { analyzeSquadSynergy } from '../src/engine/squadSynergy';
import { parsePublicShareUrl, resolveBuildImportInput } from '../src/services/buildUrlImport';
import { analyzeEconomyMetaDemand } from '../src/services/metaDemand';
import type { MarketRatesPayload, SquadSharedItem, SquadUser } from '../src/types/poe2';
import type { Pob2CalcReport, Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';

const STATIC_FIXTURE_DIR = fileURLToPath(new URL('../public', import.meta.url));
let activeServer: ReturnType<typeof createSquadServer> | null = null;

async function startTestServer(overrides: Parameters<typeof createSquadServer>[0] = {}) {
  const instance = createSquadServer({
    dbPath: ':memory:',
    inviteCode: 'test-squad',
    skipExternalFetch: true,
    disableRateLimit: true,
    distDir: STATIC_FIXTURE_DIR,
    ...overrides,
  });
  activeServer = instance;
  await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const addr = instance.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (activeServer) {
    activeServer.server.closeAllConnections?.();
    await new Promise<void>((resolve) => activeServer!.server.close(() => resolve()));
    activeServer.store.close();
    activeServer = null;
  }
});

describe('커뮤니티 허브 백엔드 · 웹 프리뷰(/b/:id)', () => {
  it('커뮤니티 엔트리 생성, 필터·검색·정렬, 포크, 중복 방지 투표, 댓글, 메타 집계가 동작한다', async () => {
    const base = await startTestServer();

    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'creator1',
        displayName: '장인유배자',
        password: 'pw1234',
        inviteCode: 'test-squad',
      }),
    });
    expect(reg.status).toBe(201);
    const { token } = (await reg.json()) as { token: string };

    // Create 3 build entries across ascendancies
    const post1 = await fetch(`${base}/api/community/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        kind: 'build',
        league: 'Conquerors of Wraeclast',
        patch: '1.0.0',
        title: '샤먼 빈 호신부 토템 원자로',
        subtitle: '정신력 460 · 겨울의 눈 토템',
        classId: 'Druid',
        ascendancyId: 'Shaman',
        mainSkill: '겨울의 눈',
        tags: ['토템', '저자본', '보스'],
        budgetTier: 'starter',
        metrics: { dps: 300000, ehp: 45000, life: 2600, es: 2000, eleResPct: 75 },
        payload: { code: 'WLP2:shaman' },
      }),
    });
    expect(post1.status).toBe(201);
    const { entry: e1 } = (await post1.json()) as { entry: { id: string; authorName: string } };
    expect(e1.authorName).toBe('장인유배자');

    const post2 = await fetch(`${base}/api/community/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'build',
        league: 'Conquerors of Wraeclast',
        title: '샤먼 분노 토템 화염 변형',
        subtitle: '토템 공속 변형',
        authorName: '익명장인',
        classId: 'Druid',
        ascendancyId: 'Shaman',
        mainSkill: '겨울의 눈',
        tags: ['토템', '화염'],
        budgetTier: 'budget',
        metrics: { dps: 420000, ehp: 51000, life: 2900, es: 1800, eleResPct: 77 },
        payload: { code: 'WLP2:shaman2' },
        forkedFromId: e1.id,
      }),
    });
    expect(post2.status).toBe(201);
    const { entry: e2 } = (await post2.json()) as { entry: { id: string; forkedFromId: string } };
    expect(e2.forkedFromId).toBe(e1.id);

    await fetch(`${base}/api/community/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'craft_recipe',
        league: 'Conquerors of Wraeclast',
        title: '진홍철 코마키 피 약병 레시피',
        subtitle: '무기 각인 순서',
        tags: ['크래프팅'],
        budgetTier: 'mid',
        payload: { steps: ['베이스 준비', '각인 적용'] },
      }),
    });

    // Vote once (authenticated) -> count 1, vote again -> toggles off to 0, vote again -> 1
    const v1 = await fetch(`${base}/api/community/entries/${e1.id}/vote`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(v1.status).toBe(200);
    expect((await v1.json()) as { voted: boolean; votesCount: number }).toMatchObject({
      voted: true,
      votesCount: 1,
    });

    const v2 = await fetch(`${base}/api/community/entries/${e1.id}/vote`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect((await v2.json()) as { voted: boolean; votesCount: number }).toMatchObject({
      voted: false,
      votesCount: 0,
    });

    const v3 = await fetch(`${base}/api/community/entries/${e1.id}/vote`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect((await v3.json()) as { voted: boolean; votesCount: number }).toMatchObject({
      voted: true,
      votesCount: 1,
    });

    // Duplicate anonymous IP votes toggle instead of inflating count
    const anonVote1 = await fetch(`${base}/api/community/entries/${e2.id}/vote`, { method: 'POST' });
    expect((await anonVote1.json()) as { votesCount: number }).toMatchObject({ votesCount: 1 });
    const anonVote2 = await fetch(`${base}/api/community/entries/${e2.id}/vote`, { method: 'POST' });
    expect((await anonVote2.json()) as { votesCount: number }).toMatchObject({ votesCount: 0 });

    // Comments (with max 500 chars enforcement)
    const badComment = await fetch(`${base}/api/community/entries/${e1.id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: '가'.repeat(501) }),
    });
    expect(badComment.status).toBe(400);

    const okComment = await fetch(`${base}/api/community/entries/${e1.id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ body: '캠페인 밀 때 정말 편합니다!' }),
    });
    expect(okComment.status).toBe(201);

    // Detail endpoint increments views and returns comments
    const detail = await fetch(`${base}/api/community/entries/${e1.id}`);
    expect(detail.status).toBe(200);
    const detailJson = (await detail.json()) as {
      entry: { views: number; votesCount: number };
      comments: Array<{ body: string; authorName: string }>;
    };
    expect(detailJson.entry.views).toBe(1);
    expect(detailJson.entry.votesCount).toBe(1);
    expect(detailJson.comments).toHaveLength(1);
    expect(detailJson.comments[0].authorName).toBe('장인유배자');

    // Filter + search + sort=dps
    const filtered = await fetch(
      `${base}/api/community/entries?kind=build&classId=Druid&q=${encodeURIComponent('화염')}&sort=dps`,
    );
    const filteredJson = (await filtered.json()) as { entries: Array<{ id: string }>; total: number };
    expect(filteredJson.total).toBe(1);
    expect(filteredJson.entries[0].id).toBe(e2.id);

    // Meta summary aggregation
    const metaRes = await fetch(`${base}/api/community/meta?league=${encodeURIComponent('Conquerors of Wraeclast')}`);
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as {
      totalBuilds: number;
      ascendancyShares: Array<{
        ascendancyId: string;
        sharePct: number;
        medianMetrics: { dps: number; ehp: number; life: number };
      }>;
      skillShares: Array<{ mainSkill: string; sharePct: number }>;
    };
    expect(meta.totalBuilds).toBe(2);
    expect(meta.ascendancyShares[0].ascendancyId).toBe('Shaman');
    expect(meta.ascendancyShares[0].sharePct).toBe(100);
    expect(meta.ascendancyShares[0].medianMetrics.dps).toBe(360000);
    expect(meta.skillShares[0].mainSkill).toBe('겨울의 눈');
  });

  it('GET /b/:id는 dist/index.html이 존재해도 항상 XSS-safe pobb.in 스타일 HTML과 OG 태그를 서빙하고 ?format=raw를 지원한다', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-dist-test-'));
    fs.writeFileSync(path.join(tmpDist, 'index.html'), '<html><body>SPA_INDEX</body></html>', 'utf8');
    try {
      const base = await startTestServer({ distDir: tmpDist });
      const createRes = await fetch(`${base}/api/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'build',
          title: '<script>alert("xss")</script> 바라쉬타 1.0',
          subtitle: '소서리스 · <img src=x onerror=alert(1)>',
          authorName: '테스터"onmouseover="alert(2)',
          payload: {
            code: 'WLP2:TESTCODE',
            pob2Code: 'eJzTestPoB2Code',
            league: 'Conquerors of Wraeclast',
            patch: '1.0.0',
            classKo: '소서리스',
            ascendancyKo: '바라쉬타의 제자',
            mainSkill: '켈라리 명령',
            keystones: ['Pure Energy', '</script><script>evil()</script>'],
            metrics: { dps: 285000, ehp: 54000, life: 1650, es: 4100, eleResPct: 75, chaosResPct: 42 },
            gear: [{ slotKo: '주 무기', nameKo: '심연 마법봉', baseType: '조율 마법봉', modLines: ['주문 레벨 +4'] }],
            guide: {
              name: 'varashta-test',
              level_intervals: [
                { min_level: 1, max_level: 30, title: '1~2막', skills_note: '스파크 + 켈라리', weapon_note: '마법봉' },
              ],
            },
          },
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string };

      const htmlRes = await fetch(`${base}/b/${created.id}`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('content-security-policy')).toContain("default-src 'none'");
      const html = await htmlRes.text();
      expect(html).not.toContain('SPA_INDEX');
      expect(html).not.toContain('<script>alert(');
      expect(html).not.toContain('<script>evil()');
      expect(html).not.toContain('<img src=x onerror=alert(1)>');
      expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
      expect(html).toContain('property="og:title"');
      expect(html).toContain('property="og:description"');
      expect(html).toContain('name="twitter:card"');
      expect(html).toContain('PoB2 코드 복사');
      expect(html).toContain('.build 파일 다운로드');
      expect(html).toContain(`wraeclast://open?share=${created.id}`);
      expect(html).toContain('285,000');

      const rawRes = await fetch(`${base}/b/${created.id}?format=raw`);
      expect(rawRes.status).toBe(200);
      expect(await rawRes.text()).toBe('eJzTestPoB2Code');

      const apiRes = await fetch(`${base}/api/share/${created.id}`);
      expect(apiRes.status).toBe(200);
      const apiJson = (await apiRes.json()) as { share: { id: string } };
      expect(apiJson.share.id).toBe(created.id);

      // Verify pasting both /b/<id> and wraeclast://open?share=<id> resolves pob2Code cleanly
      expect(parsePublicShareUrl(`wraeclast://open?share=${created.id}`, base)).toEqual({
        origin: base,
        shareId: created.id,
      });
      const resolvedDeepLink = await resolveBuildImportInput(`wraeclast://open?share=${created.id}`, base);
      expect(resolvedDeepLink).toEqual({
        ok: true,
        codeText: 'eJzTestPoB2Code',
        sourceLabel: '단축 공유 링크',
      });
    } finally {
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  });

  it('renderSharePreviewHtml이 craft_recipe 및 regex 공유 유형도 안전하게 렌더링한다', () => {
    const html = renderSharePreviewHtml(
      {
        id: 'rx9999',
        kind: 'craft_recipe',
        title: '진홍철 재련 레시피',
        subtitle: 'iLv 82 무기',
        authorName: '제작장인',
        payload: { steps: ['1단계 <script>', '2단계 완료'] },
        views: 12,
        createdAt: '2026-12-12T04:00:00Z',
      },
      'https://ledger.example.com',
    );
    expect(html).toContain('크래프팅 레시피');
    expect(html).toContain('1단계 &lt;script&gt;');
    expect(html).toContain('https://ledger.example.com/b/rx9999');
  });
});

describe('큐레이션 카탈로그 · 이코노미 수요 · 공략 패키지 · 파티 시너지 엔진', () => {
  it('오프라인 큐레이션 카탈로그는 모든 buildPresets와 정규식·크래프팅을 포함하고 메타 중앙값을 집계한다', () => {
    const curatedPresetIds = new Set(
      CURATED_COMMUNITY_ENTRIES.map((e) => e.payload?.presetId).filter((v): v is string => typeof v === 'string'),
    );
    for (const preset of BUILD_PRESETS) {
      expect(curatedPresetIds.has(preset.id)).toBe(true);
    }
    expect(CURATED_COMMUNITY_ENTRIES.some((e) => e.kind === 'regex')).toBe(true);
    expect(CURATED_COMMUNITY_ENTRIES.some((e) => e.kind === 'craft_recipe')).toBe(true);

    const meta = computeCommunityMetaFromEntries(CURATED_COMMUNITY_ENTRIES, 'all');
    expect(meta.totalBuilds).toBeGreaterThanOrEqual(BUILD_PRESETS.length);
    expect(meta.ascendancyShares.length).toBeGreaterThan(0);
    expect(meta.overallMedianMetrics.ehp).toBeGreaterThan(0);
  });

  it('analyzeEconomyMetaDemand가 급등 고유 장비·혈통 젬·영혼 핵을 랭킹하고 한글명과 아키타입 태그를 부여한다', () => {
    const marketRates: MarketRatesPayload = {
      league: 'Conquerors of Wraeclast',
      source: 'poe.ninja 테스트',
      updatedAt: '2026-12-12T05:00:00Z',
      isLive: true,
      craftPrices: {
        "atalui's bloodletting": 410,
        "amanamu's gaze": 220,
      },
      items: [
        {
          id: 'uniq-prism',
          nameKo: '프리즘 오브 빌리프 (주얼)',
          nameEn: 'Prism of Belief',
          priceEx: 520,
          change24h: 18.5,
          volumeLevel: '높음',
          trend: [420, 520],
          category: 'unique',
        },
        {
          id: 'crimson-iron',
          nameKo: '진홍철',
          nameEn: 'Crimson Iron',
          priceEx: 34,
          change24h: 12.0,
          volumeLevel: '높음',
          trend: [28, 34],
          category: 'conquest',
        },
      ],
    };

    const demand = analyzeEconomyMetaDemand(marketRates, {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: '2026-12-12T05:00:00Z',
      isLive: true,
      divineExRate: 120,
      priceExByName: { "atziri's disdain": 180 },
      popularUniqueNames: ["atziri's disdain"],
      listingCountByName: { "atziri's disdain": 95 },
    });

    expect(demand.items.length).toBeGreaterThanOrEqual(4);
    const prism = demand.items.find((i) => i.nameEn === 'Prism of Belief');
    expect(prism?.demandSignal).toBe('급등');
    expect(prism?.archetypeTags.length).toBeGreaterThan(0);

    const lineage = demand.items.find((i) => i.nameEn === "Atalui's Bloodletting");
    expect(lineage?.category).toBe('lineage_gem');
    expect(lineage?.nameKo).toBe('아탈루이의 사혈');

    const soulCore = demand.items.find((i) => i.nameEn === "Amanamu's Gaze");
    expect(soulCore?.category).toBe('soul_core');
    expect(soulCore?.nameKo).toBe('아마나무의 응시');
  });

  it('buildCreatorPublishPackage가 completeDpsAvailable을 정직하게 표시하고 오디언스별 마크다운을 생성한다', () => {
    const state = createAppStartupPob2State();
    const emptyTree: Pob2TreeData = {
      version: '1_0',
      bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
      orbitRadii: [0],
      classes: [
        {
          id: 'Sorceress',
          name: 'Sorceress',
          nameKo: '소서리스',
          attr: 'int',
          startNodeId: '1',
          baseStr: 7,
          baseDex: 7,
          baseInt: 15,
          ascendancies: [{ id: 'Disciple of Varashta', name: 'Disciple of Varashta', nameKo: '바라쉬타의 제자', startNodeId: '2' }],
        },
      ],
      jewelSocketIds: [],
      groupCenters: {},
      nodes: {
        '1': { id: '1', name: 'Start', x: 0, y: 0, kind: 'start', stats: [], adj: ['2'], group: 1, orbit: 0, orbitIndex: 0 },
        '2': { id: '2', name: 'Pure Energy', x: 1, y: 0, kind: 'keystone', stats: ['30% increased maximum Energy Shield'], adj: ['1'], group: 1, orbit: 0, orbitIndex: 1 },
      },
      edges: [['1', '2']],
    };
    const gems: Pob2GemsData = {
      version: '1_0',
      activeSkills: [],
      supportGems: [],
    };
    const socketables: Pob2SocketablesData = { version: '1_0', socketables: [], jewels: [] };
    const report: Pob2CalcReport = calculatePob2Build(emptyTree, gems, socketables, state);
    const partialReport: Pob2CalcReport = {
      ...report,
      effectiveDps: 123456,
      calculation: {
        ...report.calculation,
        completeDpsAvailable: false,
      },
    };

    const pkgInven = buildCreatorPublishPackage(state, partialReport, {
      shareUrl: 'https://wl.example.com/b/abc123',
      guideFileName: 'varashta.build',
      audience: 'inven',
    });
    expect(pkgInven.markdown).toContain('부분 추정치');
    expect(pkgInven.markdown).toContain('https://wl.example.com/b/abc123');
    expect(pkgInven.markdown).toContain('varashta.build');

    const pkgYt = buildCreatorPublishPackage(state, { ...report, calculation: { ...report.calculation, completeDpsAvailable: true } }, {
      audience: 'youtube',
    });
    expect(pkgYt.markdown).toContain('[핵심 스펙 요약]');
    expect(pkgYt.markdown).toContain('전체 계산');
  });

  it('analyzeSquadSynergy가 중복 오라·저주와 시너지 공백을 탐지한다', () => {
    const members: SquadUser[] = [
      {
        id: 'u1',
        username: 'a',
        displayName: '오치',
        starterBuild: '리치 카오스',
        currentAct: 5,
        currentLevel: 82,
        createdAt: '',
        lastSeenAt: '',
      },
      {
        id: 'u2',
        username: 'b',
        displayName: '케인',
        starterBuild: '리치 소환',
        currentAct: 5,
        currentLevel: 80,
        createdAt: '',
        lastSeenAt: '',
      },
    ];
    const shared: SquadSharedItem[] = [
      {
        id: 's1',
        authorId: 'u1',
        authorName: '오치',
        kind: 'snapshot',
        title: '리치 스냅샷 1',
        subtitle: '절망 + 압도적인 존재',
        payload: {
          skills: ['DespairPlayer', 'OverwhelmingPresencePlayer', 'FlameblastPlayer'],
        },
        createdAt: '2026-12-12T06:00:00Z',
      },
      {
        id: 's2',
        authorId: 'u2',
        authorName: '케인',
        kind: 'snapshot',
        title: '리치 스냅샷 2',
        subtitle: '절망 + 압도적인 존재',
        payload: {
          skills: ['DespairPlayer', 'OverwhelmingPresencePlayer', 'LivingBombPlayer'],
        },
        createdAt: '2026-12-12T06:05:00Z',
      },
    ];

    const report = analyzeSquadSynergy(members, shared);
    expect(report.analyzedSnapshots).toBe(2);
    expect(report.duplicateAuras.some((a) => a.key === 'overwhelming_presence' && a.isPartyShared)).toBe(true);
    expect(report.duplicateDebuffs.some((d) => d.key === 'despair')).toBe(true);
    expect(report.missingUtilities.some((u) => u.key === 'cull')).toBe(true);
    expect(report.recommendations.some((r) => r.severity === 'warning')).toBe(true);
  });
});
