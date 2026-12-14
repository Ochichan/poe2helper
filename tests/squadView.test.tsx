import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import type { AppStore } from '../src/store/useAppStore';
import { SquadView } from '../src/views/SquadView';

function storeFixture(
  room: { name: string; inviteCode: string; maxMembers: number } | null,
  overrides: Partial<AppStore> = {},
): AppStore {
  const pob2State = createAppStartupPob2State();
  return {
    squadUser: null,
    squadToken: '',
    serverUrl: 'http://127.0.0.1:8787',
    squadRoom: room,
    squadMembers: [],
    sharedItems: [],
    launchChecklist: [],
    currentZone: '오리아스 사원 구역',
    characterLevel: 84,
    selectedLeague: 'Conquerors of Wraeclast',
    availableLeagues: [{ slug: 'Conquerors of Wraeclast', labelKo: '정복자 리그 1.0' }],
    pob2State,
    pob2Bundle: null,
    pob2Report: {
      calculation: {
        dataVersion: '1_0',
        gameVersion: '1.0.0',
        engine: 'ts_fast',
        confidence: 'partial',
        scope: 'whole_character_estimate',
        context: { classId: 'Sorceress', ascendancyId: 'Disciple of Varashta', activeWeaponSet: 1, variantOverrides: {} },
        includesCharacterModifiers: true,
        verifiedBaseMultiplier: false,
        verifiedBaseMultiplierPct: null,
        primaryWeaponBaseHit: null,
        verifiedAttackSpeedModifierPct: null,
        verifiedWeaponPhysicalRate: false,
        weaponPhysicalRateModel: null,
        weaponPhysicalAverage: null,
        weaponAttacksPerSecond: null,
        rawWeaponPhysicalDps: null,
        verifiedUnlinkedPrimaryPhysicalRate: false,
        primaryWeaponOriginHit: null,
        primaryWeaponOriginDps: null,
        primaryWeaponOriginDpsWithSupports: null,
        primaryPhysicalHit: null,
        primaryPhysicalDps: null,
        primaryPhysicalDpsWithSupports: null,
        primaryConvertedHit: null,
        primaryConvertedDps: null,
        primaryConvertedDamageType: null,
        appliedVerifiedSupportIds: [],
        scopedDps: { value: null, scope: 'unavailable', includesSupports: false, wholeCharacter: false, reason: '테스트' },
        completeDpsAvailable: false,
        limitations: [],
      },
      activeSkill: null,
      activeSetup: null,
      effectiveGemLevel: 20,
      effectiveDps: 240000,
      avgHit: 100000,
      actionsPerSec: 2.4,
      effectiveCritChancePct: 25,
      effectiveCritMultiPct: 240,
      totalMoreMult: 2.5,
      totalIncDmgPct: 300,
      totalPenPct: 15,
      totalExtraDmgPct: 0,
      manaCostPerCast: 20,
      manaPerSec: 48,
      estManaPool: 1200,
      estManaRegenPerSec: 80,
      netManaPerSec: 32,
      baseSkillSpeed: 1.5,
      linkProgression: [],
      topNextSupports: [],
      totalLife: 1800,
      totalEs: 4300,
      totalArmour: 4000,
      totalEvasion: 3200,
      effectiveDeflectPct: 30,
      totalRunicWard: 500,
      eleResPct: 75,
      fireResPct: 75,
      coldResPct: 75,
      lightningResPct: 75,
      maxEleResPct: 75,
      chaosResPct: 45,
      physMitigationPct: 45,
      physMaxHit: 9000,
      eleMaxHit: 22000,
      chaosMaxHit: 10500,
      overallEhp: 58000,
      effectiveMoveSpeedMod: 1.3,
      survivalGrade: '안정',
      str: 40,
      dex: 40,
      int: 210,
      reqStr: 20,
      reqDex: 20,
      reqInt: 150,
      totalSpirit: 180,
      reservedSpirit: 130,
      freeSpirit: 50,
      allocatedPassiveCount: 40,
      allocatedAscendancyCount: 8,
      socketedJewelCount: 2,
      socketedRuneCount: 4,
      radiusAmplifiedNodes: 0,
      resistPenaltyPct: 60,
      conditionalLinesSkipped: 0,
    },
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: '테스트 이코노미 스냅샷',
      updatedAt: '2026-12-12T04:00:00Z',
      isLive: true,
      items: [
        {
          id: 'uniq-prism',
          nameKo: '프리즘 오브 빌리프 (주얼)',
          nameEn: 'Prism of Belief',
          priceEx: 520,
          change24h: 14.0,
          volumeLevel: '보통',
          trend: [440, 520],
          category: 'unique',
        },
        {
          id: 'crimson-iron',
          nameKo: '진홍철 (무기 각인)',
          nameEn: 'Crimson Iron',
          priceEx: 34,
          change24h: 18.5,
          volumeLevel: '높음',
          trend: [24, 34],
          category: 'conquest',
        },
      ],
    },
    setAuthModalOpen: () => {},
    createSquadRoom: async () => null,
    joinSquadRoom: async () => null,
    syncSquadProgressFromClient: async () => null,
    importSharedItem: () => {},
    publishSharedItem: async () => {},
    toggleLaunchCheck: () => {},
    pushToast: () => {},
    exportPob2ShareCode: () => 'WLP2:TEST',
    importPob2ShareCode: () => true,
    applyBuildPreset: () => {},
    saveRegexQuickslot: () => {},
    createPublicShortLink: async () => null,
    refreshMarketRates: async () => {},
    ...overrides,
  } as unknown as AppStore;
}

describe('squad room invite UI', () => {
  it('does not advertise or copy a placeholder invite before a real room exists', () => {
    const html = renderToStaticMarkup(<SquadView store={storeFixture(null)} />);
    expect(html).not.toContain('wraeclast10');
    expect(html).toContain('파티 방 생성 후 초대코드 복사');
    expect(html).toContain('현재 방 코드 <strong class="mono"');
    expect(html).toContain('>—</strong>');
  });

  it('shows the server-issued invite code for an active room', () => {
    const html = renderToStaticMarkup(
      <SquadView store={storeFixture({ name: '출시 파티', inviteCode: 'wl-real123', maxMembers: 6 })} />,
    );
    expect(html).toContain('wl-real123');
    expect(html).toContain('파티 초대코드 복사');
    expect(html).not.toContain('파티 방 생성 후 초대코드 복사');
  });

  it('renders Community Hub tab with curated 1.0 builds, crafting recipes, and regex packs', () => {
    const html = renderToStaticMarkup(<SquadView store={storeFixture(null)} initialSubTab="hub" />);
    expect(html).toContain('1.0 커뮤니티 빌드 · 크래프팅 · 정규식 허브');
    expect(html).toContain('샤먼 빈 호신부 460 정신력');
    expect(html).toContain('1.0 진홍철·다홍가죽 + 피 약병(Bloodvial) 각인 재련 루트');
    expect(html).toContain('1클릭 공략 패키지 · 빌드 등록');
  });

  it('renders Meta & Economy Demand tab with comparison card and Top 20 demand table', () => {
    const html = renderToStaticMarkup(<SquadView store={storeFixture(null)} initialSubTab="meta" />);
    expect(html).toContain('커뮤니티 전직 · 주력 스킬 메타 분포');
    expect(html).toContain('내 빌드 vs 커뮤니티 메타 중앙값 비교');
    expect(html).toContain('실시간 이코노미 기반 1.0 인기 고유 · 혈통 젬 · 재료 수요 TOP 20');
    expect(html).toContain('프리즘 오브 빌리프');
    expect(html).toContain('급등');
  });

  it('renders Party Synergy diagnostics and opt-in Client.txt sync button', () => {
    const html = renderToStaticMarkup(
      <SquadView
        store={storeFixture(
          { name: '오픈런 1팀', inviteCode: 'wl-abc', maxMembers: 6 },
          {
            squadMembers: [
              {
                id: 'u1',
                username: 'ochi',
                displayName: '오치',
                starterBuild: '리치 카오스',
                currentAct: 5,
                currentLevel: 84,
                createdAt: '',
                lastSeenAt: '',
              },
              {
                id: 'u2',
                username: 'kane',
                displayName: '케인',
                starterBuild: '리치 소환',
                currentAct: 5,
                currentLevel: 80,
                createdAt: '',
                lastSeenAt: '',
              },
            ],
            sharedItems: [
              {
                id: 's1',
                authorId: 'u1',
                authorName: '오치',
                kind: 'snapshot',
                title: '리치 1',
                subtitle: '',
                payload: { skills: ['DespairPlayer', 'OverwhelmingPresencePlayer'] },
                createdAt: '',
              },
              {
                id: 's2',
                authorId: 'u2',
                authorName: '케인',
                kind: 'snapshot',
                title: '리치 2',
                subtitle: '',
                payload: { skills: ['DespairPlayer', 'OverwhelmingPresencePlayer'] },
                createdAt: '',
              },
            ],
          },
        )}
        initialSubTab="squad"
      />,
    );
    expect(html).toContain('파티 시너지 · 오라/저주 중복 진단');
    expect(html).toContain('현재 액트/구역/레벨 동기화');
    expect(html).toContain('오리아스 사원 구역');
    expect(html).toContain('파티 오라 중복');
    expect(html).toContain('디버프/저주 중복');
  });
});
