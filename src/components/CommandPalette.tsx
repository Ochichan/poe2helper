import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { BUILD_PRESETS } from '../data/buildPresets';
import { POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { useCraftOverlay } from '../store/craftOverlayContext';
import type { Pob2TreeNode } from '../types/pob2';
import { isImeComposing } from '../utils/ime';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { requestRegexWorkspace } from './onboardingGuides';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

interface IndexedPassiveNode {
  node: Pob2TreeNode;
  nameKo: string;
  nameKoLower: string;
  nameEnLower: string;
  statsLower: string[];
  kindWeight: number;
}

const NODE_KIND_WEIGHT: Record<Pob2TreeNode['kind'], number> = {
  keystone: 160,
  ascNotable: 130,
  notable: 120,
  jewel: 50,
  ascStart: 40,
  start: 40,
  ascSmall: 20,
  small: 0,
};

export function indexPassiveNodesForPalette(nodes: Record<string, Pob2TreeNode>): IndexedPassiveNode[] {
  return Object.values(nodes).map((node) => {
    const nameKo = localizePoe2NodeNameKo(node);
    return {
      node,
      nameKo,
      nameKoLower: nameKo.toLowerCase(),
      nameEnLower: node.name.toLowerCase(),
      statsLower: node.stats.flatMap((s) => {
        const ko = localizePoe2StatKo(s);
        return ko !== s ? [s.toLowerCase(), ko.toLowerCase()] : [s.toLowerCase()];
      }),
      kindWeight: NODE_KIND_WEIGHT[node.kind] ?? 0,
    };
  });
}

/**
 * Full-tree ranked search for Ctrl+K palette.
 * Scans every node without stopping early so exact matches, keystones, and notables
 * later in tree insertion order are never crowded out by earlier small nodes.
 */
export function searchPassiveNodesForPalette(
  indexed: readonly IndexedPassiveNode[],
  rawQuery: string,
  limit = 8,
): Array<{ node: Pob2TreeNode; nameKo: string; score: number }> {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 2) return [];

  const matches: Array<{ node: Pob2TreeNode; nameKo: string; score: number }> = [];
  for (const item of indexed) {
    let matchScore = 0;
    if (item.nameKoLower === q || item.nameEnLower === q) {
      matchScore = 1000;
    } else if (item.nameKoLower.startsWith(q) || item.nameEnLower.startsWith(q)) {
      matchScore = 500;
    } else if (item.nameKoLower.includes(q) || item.nameEnLower.includes(q)) {
      matchScore = 250;
    } else if (item.statsLower.some((s) => s.includes(q))) {
      matchScore = 60;
    }
    if (matchScore === 0) continue;

    matches.push({
      node: item.node,
      nameKo: item.nameKo,
      score: matchScore + item.kindWeight,
    });
  }

  matches.sort(
    (a, b) =>
      b.score - a.score ||
      a.node.name.length - b.node.name.length ||
      a.node.id.localeCompare(b.node.id),
  );
  return matches.slice(0, limit);
}

// A short Korean query often omits spaces or combines words from different labels.
export function rankPaletteEntries<T extends Pick<PaletteEntry, 'titleKo' | 'subtitleKo' | 'keywords'>>(entries: T[], query: string): T[] {
  const words = query.toLowerCase().trim().split(/\s+/);
  const compact = words.join('');
  if (!compact) return entries.slice(0, 12);
  return entries.flatMap(entry => {
    const title = entry.titleKo.toLowerCase().replace(/\s+/g, '');
    const subtitle = entry.subtitleKo.toLowerCase();
    const haystack = [title, subtitle, entry.keywords.toLowerCase()].join(' ');
    const score = title === compact ? 5 : title.startsWith(compact) ? 4 : title.includes(compact) ? 3
      : words.every(word => title.includes(word)) ? 2
      : words.every(word => haystack.includes(word)) || subtitle.replace(/\s+/g, '').includes(compact) ? 1 : 0;
    return score ? [{ entry, score }] : [];
  }).sort((a, b) => b.score - a.score).slice(0, 12).map(result => result.entry);
}

interface CommandPaletteProps {
  store: AppStore;
  open: boolean;
  onClose: () => void;
  onJumpToTreeNode?: (nodeId: string) => void;
  onOpenImport?: () => void;
  onOpenSettings?: () => void;
}

interface PaletteEntry {
  id: string;
  groupKo: string;
  titleKo: string;
  subtitleKo: string;
  keywords: string;
  run: () => void;
}

export function CommandPalette({
  store,
  open,
  onClose,
  onJumpToTreeNode,
  onOpenImport,
  onOpenSettings,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const craftOverlay = useCraftOverlay();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeOptionRef = useRef<HTMLButtonElement | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  useDismiss(open, onClose, null);
  useModalFocus(open, dialogRef, { initialFocusRef: inputRef });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    lastPointerRef.current = null;
  }, [open]);

  useEffect(() => {
    if (open) {
      activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, cursor, query]);

  const staticEntries = useMemo<PaletteEntry[]>(() => {
    if (!open) return [];
    const currentSet = activeGearSet(store.pob2State);
    const nextSet = currentSet === 1 ? 2 : currentSet === 2 && hasThirdWeaponSet(store.pob2State) ? 3 : 1;
    const entries: PaletteEntry[] = [
      ...(onOpenImport
        ? [
            {
              id: 'act-universal-import',
              groupKo: '빠른 동작',
              titleKo: '빌드 가져오기 · 링크나 파일 열기',
              subtitleKo: 'Mobalytics · Maxroll · poe.ninja · pobb.in · .build · .filter 자동 인식',
              keywords: 'import mobalytics maxroll pobbin ninja pastebin build filter 가져오기 링크 드롭',
              run: onOpenImport,
            },
          ]
        : []),
      ...(onOpenSettings
        ? [
            {
              id: 'act-open-settings',
              groupKo: '빠른 동작',
              titleKo: '앱 설정 · 화면 모드 · 게임 자동 연동 열기',
              subtitleKo: '간편/전문가 모드, 글꼴 크기, Client.txt 게임 연동, 단축키',
              keywords: 'settings config client log font simple expert 설정 연동 글꼴 간편 전문가',
              run: onOpenSettings,
            },
          ]
        : []),
      {
        id: 'act-open-timeless-jewel',
        groupKo: '빌드 분석',
        titleKo: '군단주얼 분석·검색기 열기 (영웅적인 비극 · 죽지 않는 증오)',
        subtitleKo: 'PoB2 실측 랭킹 · 2D DPS/EHP 산점도 · 공물/훼손 편집 · 카카오/글로벌 거래소 분할 검색',
        keywords: 'timeless jewel heroic tragedy undying hate 군단주얼 무궁한 주얼 영웅적인 비극 죽지 않는 증오 공물 훼손 시드',
        run: () => {
          store.setActiveView('build');
          store.setBuildSubTab('tree');
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent('wl:open-timeless-modal', { detail: { socketId: null } }));
          }, 0);
        },
      },
      ...(store.isDesktop
        ? [
            ...(craftOverlay.status.visible && craftOverlay.status.clickThrough
              ? [
                  {
                    id: 'act-unlock-craft-overlay',
                    groupKo: '빠른 동작',
                    titleKo: '제작 오버레이 클릭 통과 해제',
                    subtitleKo: '클릭 통과를 즉시 해제해 오버레이 버튼과 붙여넣기를 다시 조작할 수 있게 합니다',
                    keywords: 'craft overlay unlock clickthrough 클릭 통과 해제 잠금 제작 오버레이',
                    run: () => void craftOverlay.updateConfig({ clickThrough: false }),
                  },
                ]
              : []),
            {
              id: 'act-toggle-craft-overlay',
              groupKo: '빠른 동작',
              titleKo: craftOverlay.status.visible
                ? '제작 가이드 투명 오버레이 숨기기'
                : '제작 가이드 투명 오버레이 열기',
              subtitleKo:
                craftOverlay.status.globalShortcutsEnabled && !craftOverlay.status.shortcutError
                  ? `게임 위에 띄우는 투명·클릭통과 제작 가이드 (${craftOverlay.status.toggleShortcut})`
                  : '게임 위에 띄우는 투명·클릭통과 제작 가이드 창 (Windows·macOS)',
              keywords: 'craft overlay transparent clickthrough 제작 가이드 오버레이 투명 클릭통과',
              run: () => void craftOverlay.toggle(),
            },
            {
              id: 'act-reset-craft-overlay',
              groupKo: '빠른 동작',
              titleKo: '제작 오버레이 위치·크기 초기화',
              subtitleKo: '오버레이 창을 주 모니터 오른쪽 기본 위치(480×820)로 되돌리고 클릭 통과를 해제합니다',
              keywords: 'craft overlay reset bounds 제작 오버레이 위치 초기화 복구',
              run: () => void craftOverlay.resetBounds(),
            },
            {
              id: 'act-toggle-hud',
              groupKo: '빠른 동작',
              titleKo: '미니 창 (HUD) 전환',
              subtitleKo: '게임 옆에 띄워두는 한 줄 요약 미니 창(HUD)으로 전환합니다',
              keywords: 'hud mini 미니 창 요약',
              run: () => void store.toggleCompactHud(),
            },
          ]
        : []),
      {
        id: 'nav-ai-coach',
        groupKo: 'AI 빌드 코치',
        titleKo: 'AI 빌드 코치 열기',
        subtitleKo: '무료 기본 코치 · ChatGPT / Claude 연결 · 맞춤 빌드 상담',
        keywords: 'ai coach chat openai chatgpt claude 빌드 코치 채팅 상담',
        run: () => store.setActiveView('ai'),
      },
      ...(store.activeView !== 'ai'
        ? [
            {
              id: 'act-ai-drawer',
              groupKo: 'AI 빌드 코치',
              titleKo: `AI 코치 옆창 열기 / 닫기 (${store.isDesktop ? 'Ctrl+L' : 'Alt+L'})`,
              subtitleKo: '현재 화면(트리·장비·스킬)을 보면서 옆에서 대화',
              keywords: 'ai drawer ctrl+l alt+l 드로어 옆창 사이드 채팅',
              run: () => store.setAiDrawerOpen(!store.aiDrawerOpen),
            },
          ]
        : []),
      {
        id: 'act-ai-connect',
        groupKo: 'AI 빌드 코치',
        titleKo: 'AI 계정 · API 키 연결 설정 열기',
        subtitleKo: 'ChatGPT 로그인 · Claude 연결 · API 키 설정',
        keywords: 'ai login subscription key api chatgpt claude 연결 로그인',
        run: () => store.setAiConnectionModalOpen(true),
      },
      {
        id: 'act-ai-consult-form',
        groupKo: 'AI 빌드 코치',
        titleKo: '맞춤 빌드 상담 시작하기',
        subtitleKo: '플레이 스타일·방어 방식·예산을 골라 1.0 빌드 추천받기',
        keywords: 'ai build consult form 상담 추천 스타터',
        run: () => {
          void store.sendAiMessage('새 빌드 상담 폼을 열어서 내 조건에 맞는 1.0 빌드를 추천해 줘.', { openDrawer: true });
        },
      },
      {
        id: 'nav-build-vault',
        groupKo: '빌드 화면',
        titleKo: '빌드 보관함 · 홈 · 1.0 모드',
        subtitleKo: '내 PC에 빌드 저장, 이름 변경, 파일 백업과 복구',
        keywords: 'vault home builds 보관함 홈 설정 1.0 xml',
        run: () => {
          store.setBuildSubTab('vault');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-simulator',
        groupKo: '빌드 화면',
        titleKo: '패시브 시뮬레이터',
        subtitleKo: '포인트를 쓰기 전에 찍을 경로와 효과 비교',
        keywords: 'simulation simulator 패시브시뮬레이터 시뮬 모의 투자',
        run: () => { store.setBuildSubTab('simulator'); store.setActiveView('build'); },
      },
      {
        id: 'nav-build-tree',
        groupKo: '빌드 화면',
        titleKo: '패시브 트리 · 무기 세트 · 성유 · 아틀라스',
        subtitleKo: '패시브 트리 및 주얼·성유·아틀라스 트리',
        keywords: 'tree passive jewel anoint atlas 트리 주얼 성유 아틀라스',
        run: () => {
          store.setBuildSubTab('tree');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-skills',
        groupKo: '빌드 화면',
        titleKo: '스킬 · 보조 젬 · 초당 피해',
        subtitleKo: '2~6링크, 보조 젬 개별 토글, 부여 스킬, 정신력 오라',
        keywords: 'skills gems links full dps 스킬 젬 링크 버프 오라',
        run: () => {
          store.setBuildSubTab('skills');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-gear',
        groupKo: '빌드 화면',
        titleKo: '장비 · 플라스크 · 호신부 · 고유 · 제작',
        subtitleKo: '10부위, 무기 세트 I/II, 플라스크, 호신부, 보관함, 고유 도감',
        keywords: 'gear items flask charm unique craft stash 장비 플라스크 호신부 고유 제작 보관함',
        run: () => {
          store.setBuildSubTab('gear');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-config',
        groupKo: '빌드 화면',
        titleKo: '전투 설정 · 적과 저항 페널티',
        subtitleKo: '캠페인 보상, 38종 전투 조건, 사용자 지정 옵션',
        keywords: 'config settings conditions quest 설정 조건 퀘스트 적',
        run: () => {
          store.setBuildSubTab('config');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-calcs',
        groupKo: '빌드 화면',
        titleKo: '상세 계산 · 최대 피격과 생존력',
        subtitleKo: '생명력·방어·저항 기본/증가/배수 및 5종 피해 최대 피격',
        keywords: 'calcs breakdown maxhit ehp 계산 내역 최대 피격',
        run: () => {
          store.setBuildSubTab('calcs');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-trade',
        groupKo: '빌드 화면',
        titleKo: '빌드 거래 · 옵션 가중치 · 매물 비교',
        subtitleKo: '부위별 DPS/EHP 기여 순위, 공식 거래소 가중합, 매물 붙여넣기 비교',
        keywords: 'trade weight listing compare regex 거래 가중치 매물 비교 정규식',
        run: () => {
          store.setBuildSubTab('trade');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-compare',
        groupKo: '빌드 화면',
        titleKo: '빌드 비교',
        subtitleKo: '공유 코드·프리셋·고정 빌드와 25개 지표 및 구성 비교',
        keywords: 'compare diff 비교',
        run: () => {
          store.setBuildSubTab('compare');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-history',
        groupKo: '빌드 화면',
        titleKo: '변경 기록 · 빌드 메모',
        subtitleKo: '실행 취소/다시 실행, 특정 시점 복원, 메모 편집',
        keywords: 'history undo redo notes 기록 메모 실행취소',
        run: () => {
          store.setBuildSubTab('history');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-build-guide',
        groupKo: '빌드 화면',
        titleKo: '공식 .build 한글 가이드',
        subtitleKo: '인게임 BuildPlanner 폴더 저장 및 툴팁 미리보기',
        keywords: 'guide .build 가이드 육성 공략 leveling tutorial',
        run: () => {
          store.setBuildSubTab('guide');
          store.setActiveView('build');
        },
      },
      {
        id: 'nav-shop',
        groupKo: '앱 화면',
        titleKo: '장비 쇼핑',
        subtitleKo: '장비별 거래소 검색 조건, 가이드 쇼핑 목록, 예산 조합',
        keywords: 'trade shop budget gear equipment upgrade 매물 거래소 장바구니 장비 쇼핑 예산',
        run: () => store.setActiveView('shop'),
      },
      {
        id: 'nav-command',
        groupKo: '앱 화면',
        titleKo: '지휘관 파견',
        subtitleKo: '정복자 요새에서 보낸 지휘관의 남은 시간',
        keywords: 'command dispatch 타이머 파견',
        run: () => { store.setCommandSubTab('dispatch'); store.setActiveView('command'); },
      },
      {
        id: 'nav-ledger',
        groupKo: '앱 화면',
        titleKo: '거래 장부',
        subtitleKo: '거래 수익을 기록하고 확인',
        keywords: 'ledger 수익 기록',
        run: () => { store.setCommandSubTab('trade'); store.setActiveView('command'); },
      },
      {
        id: 'nav-reforge',
        groupKo: '앱 화면',
        titleKo: '아이템 감정 · 재련',
        subtitleKo: '아이템 설명을 복사해 붙여넣고 옵션 확인',
        keywords: 'reforge appraise 감정 가격 확인 얼마',
        run: () => { store.setReforgeSubTab('appraise'); store.setActiveView('reforge'); },
      },
      {
        id: 'nav-market',
        groupKo: '앱 화면',
        titleKo: '실시간 시세 · 환산',
        subtitleKo: '화폐 가격과 환율 확인',
        keywords: 'market 화폐 디바인 엑잘 환율 시세',
        run: () => { store.setReforgeSubTab('market'); store.setActiveView('reforge'); },
      },
      {
        id: 'nav-craft-guide',
        groupKo: '앱 화면',
        titleKo: '친절한 제작 가이드',
        subtitleKo: '베이스·아이템 붙여넣기 → 스펙 천장·실시간 시세·단계별 레시피',
        keywords: 'craft guide 제작 가이드 베이스 천장 옵션 시세 얼마 레시피 poe2way',
        run: () => { store.setReforgeSubTab('guide'); store.setActiveView('reforge'); },
      },
      {
        id: 'nav-craft',
        groupKo: '앱 화면',
        titleKo: '제작 시뮬레이터',
        subtitleKo: '재료를 쓰기 전에 제작 연습',
        keywords: 'craft 제작 연습',
        run: () => { store.setReforgeSubTab('craft'); store.setActiveView('reforge'); },
      },
      {
        id: 'nav-dictionary',
        groupKo: '앱 화면',
        titleKo: '한영 사전 · 제작 도감',
        subtitleKo: '영문 옵션과 한글 이름 찾기',
        keywords: '번역 사전',
        run: () => { store.setReforgeSubTab('bridge'); store.setActiveView('reforge'); },
      },
      {
        id: 'nav-db',
        groupKo: '앱 화면',
        titleKo: '제작 데이터 검색',
        subtitleKo: '제작에 쓸 옵션과 재료 찾기',
        keywords: 'db 제작 검색',
        run: () => { store.setReforgeSubTab('db'); store.setActiveView('reforge'); },
      },
      {
        id: 'nav-campaign',
        groupKo: '앱 화면',
        titleKo: '캠페인 보상',
        subtitleKo: '막별 진행 상황과 보상 체크리스트',
        keywords: 'campaign 육성 액트 보상',
        run: () => { store.setCampaignSubTab('campaign'); store.setActiveView('campaign'); },
      },
      {
        id: 'nav-mapping',
        groupKo: '앱 화면',
        titleKo: '맵핑 수익 기록',
        subtitleKo: '아틀라스에서 번 화폐 확인',
        keywords: 'atlas 매핑 지도 수익',
        run: () => { store.setCampaignSubTab('atlas'); store.setActiveView('campaign'); },
      },
      {
        id: 'nav-deaths',
        groupKo: '앱 화면',
        titleKo: '사망 분석',
        subtitleKo: '죽은 원인과 다음에 피할 옵션 확인',
        keywords: 'death 사망 원인 왜 죽었지 죽음 데스',
        run: () => { store.setCampaignSubTab('deaths'); store.setActiveView('campaign'); },
      },
      {
        id: 'nav-regex',
        groupKo: '앱 화면',
        titleKo: '아이템 필터',
        subtitleKo: '바닥에 보이는 아이템 표시 변경',
        keywords: 'filter 바닥 드랍 드롭 필터',
        run: () => { requestRegexWorkspace('filter'); store.setActiveView('regex'); },
      },
      {
        id: 'nav-storage',
        groupKo: '앱 화면',
        titleKo: '창고 · 상점 검색어',
        subtitleKo: '게임 검색창에 붙여넣을 한 줄 만들기',
        keywords: 'regex 정규식 상인 경로석 유물 서판 창고검색 상점검색',
        run: () => { requestRegexWorkspace('search'); store.setActiveView('regex'); },
      },
      {
        id: 'nav-cheatsheet',
        groupKo: '앱 화면',
        titleKo: `공략 치트시트 (${store.cheatSheets.length}종)`,
        subtitleKo: '시련·균열·의식·탐험·환영·정복자 핵심 공략',
        keywords: 'cheatsheet league 치트시트 공략',
        run: () => store.setActiveView('cheatsheet'),
      },
      {
        id: 'nav-squad',
        groupKo: '앱 화면',
        titleKo: '커뮤니티 · 파티',
        subtitleKo: '인기 스타터 구경, 10인 이하 파티 시너지 및 공유 보드',
        keywords: 'squad party checklist community 오픈런 파티 체크리스트 커뮤니티',
        run: () => store.setActiveView('squad'),
      },
      {
        id: 'act-undo',
        groupKo: '빠른 동작',
        titleKo: '빌드 변경 실행 취소 (Ctrl+Z)',
        subtitleKo: '직전 빌드 변경을 되돌립니다',
        keywords: 'undo 실행 취소 되돌리기',
        run: () => {
          if (!store.undoPob2Build()) {
            store.pushToast('gold', '되돌릴 기록이 없습니다', '현재 세션에 실행 취소할 빌드 변경 기록이 없습니다.');
          }
        },
      },
      {
        id: 'act-redo',
        groupKo: '빠른 동작',
        titleKo: '빌드 변경 다시 실행 (Ctrl+Y)',
        subtitleKo: '되돌린 빌드 변경을 다시 적용합니다',
        keywords: 'redo 다시 실행',
        run: () => {
          if (!store.redoPob2Build()) {
            store.pushToast('gold', '다시 실행할 기록이 없습니다', '실행 취소해 둔 빌드 변경 기록이 없습니다.');
          }
        },
      },
      {
        id: 'act-ws-toggle',
        groupKo: '빠른 동작',
        titleKo: `무기 세트 전환 (현재 세트 ${'I'.repeat(currentSet)} → ${'I'.repeat(nextSet)})`,
        subtitleKo: '무기 세트 I/II 및 무기 세트 패시브 즉시 전환',
        keywords: 'weapon set swap 무기 세트 전환',
        run: () => store.setPob2ActiveWeaponSet(nextSet),
      },
      {
        id: 'act-copy-code',
        groupKo: '빠른 동작',
        titleKo: '현재 빌드 공유 코드 복사',
        subtitleKo: '클립보드에 전체 빌드 공유 코드를 복사합니다',
        keywords: 'copy code export share 코드 복사 공유',
        run: () => {
          const code = store.exportPob2ShareCode();
          void writeClipboard(code).then(ok => {
            if (ok) store.pushToast('jade', '빌드 코드 복사 완료', '친구에게 보낼 메시지에 붙여넣으세요.');
            else window.dispatchEvent(new CustomEvent('wl:manual-copy', { detail: code }));
          });
        },
      },
    ];

    for (const saved of store.savedBuilds) {
      entries.push({
        id: `saved-${saved.id}`,
        groupKo: '저장된 빌드',
        titleKo: saved.nameKo,
        subtitleKo: `${saved.state.classId} Lv.${saved.state.level}${saved.tags.length ? ` · ${saved.tags.join(', ')}` : ''}`,
        keywords: `${saved.nameKo} ${saved.state.classId} ${saved.tags.join(' ')}`,
        run: () => {
          if (!store.loadSavedBuildFromVault(saved.id)) return;
          store.setActiveView('build');
        },
      });
    }

    for (const preset of BUILD_PRESETS) {
      entries.push({
        id: `preset-${preset.id}`,
        groupKo: '1.0 추천 프리셋',
        titleKo: preset.nameKo,
        subtitleKo: preset.taglineKo,
        keywords: `${preset.nameKo} ${preset.classId} ${preset.ascendancyId} ${preset.taglineKo}`,
        run: () => {
          if (store.isDemoDataActive) store.clearDemoData();
          if (!store.applyBuildPreset(preset.id)) return;
          store.setBuildSubTab('tree');
          store.setActiveView('build');
        },
      });
    }

    for (const u of POE2_UNIQUE_ITEMS) {
      entries.push({
        id: `unique-${u.id}`,
        groupKo: '고유 아이템',
        titleKo: `${u.nameKo} (${u.nameEn})`,
        subtitleKo: u.summaryKo,
        keywords: `${u.nameKo} ${u.nameEn} ${u.baseTypeKo} ${u.tagsKo.join(' ')}`,
        run: () => {
          store.setBuildSubTab('gear');
          store.setActiveView('build');
          store.pushToast(
            'gold',
            `고유 아이템 안내 · ${u.nameKo}`,
            `${u.baseTypeKo} · ${u.summaryKo} (장비 탭 우측 [고유]에서 "${u.nameKo}" 검색 후 장착 가능)`,
          );
        },
      });
    }

    return entries;
  }, [open, store, onOpenImport, onOpenSettings, craftOverlay]);

  const indexedTreeNodes = useMemo(
    () => (open && store.pob2Bundle ? indexPassiveNodesForPalette(store.pob2Bundle.tree.nodes) : []),
    [open, store.pob2Bundle],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = rankPaletteEntries(staticEntries, q);

    if (q.length >= 2 && indexedTreeNodes.length > 0) {
      for (const { node, nameKo } of searchPassiveNodesForPalette(indexedTreeNodes, q, 8)) {
        out.push({
          id: `node-${node.id}`,
          groupKo: '패시브 노드',
          titleKo: `${nameKo} (${node.name})`,
          subtitleKo: node.stats.slice(0, 2).join(' · ') || node.kind,
          keywords: node.name,
          run: () => {
            store.setBuildSubTab('tree');
            store.setActiveView('build');
            onJumpToTreeNode?.(node.id);
          },
        });
      }
    }

    return out.slice(0, 20);
  }, [query, staticEntries, indexedTreeNodes, store, onJumpToTreeNode]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!open) return null;

  const safeCursor = results.length > 0 ? Math.min(cursor, results.length - 1) : 0;

  const execute = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    entry.run();
    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 92,
        background: 'rgba(6, 8, 12, 0.72)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: 'min(72px, 9vh) 16px 12px',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="빠른 검색"
        style={{
          width: '100%',
          maxWidth: 620,
          maxHeight: '100%',
          background: 'var(--bg-surface)',
          border: '1px solid var(--gold-border)',
          borderRadius: 10,
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.7)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
            return;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const target = e.target as HTMLElement | null;
            const inSearchOrOption =
              target === inputRef.current || target?.getAttribute('role') === 'option';
            if (!inSearchOrOption) return;
            e.preventDefault();
            if (results.length === 0) {
              setCursor(0);
              return;
            }
            const nextIdx =
              e.key === 'ArrowDown'
                ? Math.min(results.length - 1, safeCursor + 1)
                : Math.max(0, safeCursor - 1);
            setCursor(nextIdx);
            if (target?.getAttribute('role') === 'option') {
              const options = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]');
              options?.[nextIdx]?.focus();
            }
          }
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <Search size={15} style={{ color: 'var(--gold)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            className="input"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="wl-quick-search-listbox"
            aria-activedescendant={results[safeCursor] ? `wl-quick-opt-${results[safeCursor].id}` : undefined}
            aria-autocomplete="list"
            style={{ border: 'none', background: 'transparent', padding: 0, flex: 1, minWidth: 0, minHeight: 32, fontSize: 14 }}
            placeholder="예: 창고 검색, 사망 분석, 패시브"
            aria-label="빠른 검색어 입력"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeComposing(e)) {
                e.preventDefault();
                execute(results[safeCursor]);
              }
            }}
          />
          {query && <button type="button" className="btn btn-sm" onClick={() => {
            setQuery('');
            inputRef.current?.focus();
          }}>지우기</button>}
          <button type="button" className="btn btn-sm btn-ghost" aria-label="빠른 검색 닫기" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div
          id="wl-quick-search-listbox"
          role="listbox"
          hidden={!results.length}
          aria-label="검색 결과"
          style={{ maxHeight: '420px', overflowY: 'auto', padding: '6px' }}
        >
          {results.map((entry, idx) => {
            const active = idx === safeCursor;
            return (
              <button
                key={entry.id}
                id={`wl-quick-opt-${entry.id}`}
                ref={active ? activeOptionRef : null}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={active}
                onMouseMove={(e) => {
                  const prev = lastPointerRef.current;
                  if (prev && prev.x === e.clientX && prev.y === e.clientY) return;
                  lastPointerRef.current = { x: e.clientX, y: e.clientY };
                  setCursor(idx);
                }}
                onFocus={() => setCursor(idx)}
                onClick={() => execute(entry)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  border: 'none',
                  borderRadius: 6,
                  padding: '9px 11px',
                  background: active ? 'rgba(212, 168, 83, 0.14)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: 'calc(13.5px * var(--font-scale, 1))', fontWeight: 600 }}>{entry.titleKo}</div>
                  <div
                    style={{
                      fontSize: 'calc(12px * var(--font-scale, 1))',
                      color: 'var(--text-muted)',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {entry.subtitleKo}
                  </div>
                </div>
                <span className="tag tag-quiet nowrap" style={{ flexShrink: 0 }}>
                  {entry.groupKo}
                </span>
              </button>
            );
          })}
        </div>
        <div role="status" className="palette-hint">
          {!results.length ? '검색 결과가 없습니다. 짧은 단어로 다시 찾아보세요.'
            : '↑ ↓ 이동 · Enter 선택 · Esc 닫기'}
        </div>
      </div>
    </div>
  );
}
