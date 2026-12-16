import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { BUILD_PRESETS } from '../data/buildPresets';
import { POE2_UNIQUE_ITEMS } from '../data/poe2ItemCatalog';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import type { Pob2TreeNode } from '../types/pob2';
import { isImeComposing } from '../utils/ime';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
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
  }, [open, cursor]);

  const staticEntries = useMemo<PaletteEntry[]>(() => {
    const currentSet = activeGearSet(store.pob2State);
    const nextSet = currentSet === 1 ? 2 : currentSet === 2 && hasThirdWeaponSet(store.pob2State) ? 3 : 1;
    const entries: PaletteEntry[] = [
      ...(onOpenImport
        ? [
            {
              id: 'act-universal-import',
              groupKo: '빠른 동작',
              titleKo: '빌드 · 링크 · .build 파일 가져오기',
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
      ...(store.isDesktop
        ? [
            {
              id: 'act-toggle-hud',
              groupKo: '빠른 동작',
              titleKo: '미니 오버레이 창 전환',
              subtitleKo: '게임 옆에 띄워두는 한 줄 요약 오버레이로 전환합니다',
              keywords: 'hud mini overlay 미니 창 오버레이',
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
              titleKo: `AI 코치 옆창 토글 (${store.isDesktop ? 'Ctrl+L' : 'Alt+L'})`,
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
        subtitleKo: '로컬 다중 빌드 관리, PoB2 XML 가져오기, 화면 설정',
        keywords: 'vault home builds 보관함 홈 설정 1.0 xml',
        run: () => {
          store.setBuildSubTab('vault');
          store.setActiveView('build');
        },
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
        titleKo: '스킬 그룹 · 링크 · Full DPS',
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
        titleKo: '빌드 설정 (저항 페널티 · 전투 조건 · 적)',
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
        titleKo: '빌드 계산 내역 (최대 피격 · EHP 분해)',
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
        titleKo: '지휘관 · 거래 장부',
        subtitleKo: '정복자 요새 지휘관 파견 타이머 및 거래 수익 장부',
        keywords: 'command dispatch trade 지휘관 파견 거래 장부',
        run: () => store.setActiveView('command'),
      },
      {
        id: 'nav-reforge',
        groupKo: '앱 화면',
        titleKo: '감정 · 제작 · 시세',
        subtitleKo: '아이템 감정, 화폐 시세 알림, 제작 시뮬레이터, 옵션 사전',
        keywords: 'reforge appraise market craft db 감정 재련 제작 시세',
        run: () => store.setActiveView('reforge'),
      },
      {
        id: 'nav-campaign',
        groupKo: '앱 화면',
        titleKo: '캠페인 · 맵핑 · 사망',
        subtitleKo: '1~6막 보상 체크리스트, 맵핑 수익 기록, 사망 원인 분석',
        keywords: 'campaign atlas deaths 캠페인 맵핑 사망',
        run: () => store.setActiveView('campaign'),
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
        id: 'nav-regex',
        groupKo: '앱 화면',
        titleKo: '필터 · 상점 검색어',
        subtitleKo: '아이템 필터 생성·설치 및 경로석·상인·서판·유물 250자 검색어',
        keywords: 'regex filter relic waystone tablet 정규식 유물 필터 경로석 서판 석판 상점 검색어',
        run: () => store.setActiveView('regex'),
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
          void writeClipboard(store.exportPob2ShareCode()).then((ok) => {
            store.pushToast(
              ok ? 'jade' : 'crimson',
              ok ? '빌드 코드 복사 완료' : '빌드 코드 복사 실패',
              ok ? '전체 빌드 공유 코드를 클립보드에 복사했습니다.' : '클립보드 권한을 확인해 주세요.',
            );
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
          store.loadSavedBuildFromVault(saved.id);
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
          store.applyBuildPreset(preset.id);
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
  }, [store, onOpenImport, onOpenSettings]);

  const indexedTreeNodes = useMemo(
    () => (store.pob2Bundle ? indexPassiveNodesForPalette(store.pob2Bundle.tree.nodes) : []),
    [store.pob2Bundle],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = !q
      ? staticEntries.slice(0, 14)
      : staticEntries.filter(
          (e) =>
            e.titleKo.toLowerCase().includes(q) ||
            e.subtitleKo.toLowerCase().includes(q) ||
            e.keywords.toLowerCase().includes(q),
        );

    const out = [...matched.slice(0, 12)];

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
        padding: '72px 16px 24px',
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
          background: 'var(--bg-surface)',
          border: '1px solid var(--gold-border)',
          borderRadius: 10,
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.7)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !isImeComposing(e)) {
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
                ? Math.min(results.length - 1, cursor + 1)
                : Math.max(0, cursor - 1);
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
            aria-activedescendant={results[cursor] ? `wl-quick-opt-${results[cursor].id}` : undefined}
            aria-autocomplete="list"
            style={{ border: 'none', background: 'transparent', padding: 0, flex: 1, fontSize: 14 }}
            placeholder="화면, 빌드, 프리셋, 패시브 노드, 고유 아이템, 동작 검색... (↑↓ 이동 · Enter 실행)"
            aria-label="빠른 검색어 입력"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeComposing(e)) {
                e.preventDefault();
                execute(results[cursor]);
              }
            }}
          />
          <button type="button" className="btn btn-sm btn-ghost" aria-label="빠른 검색 닫기" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div
          id="wl-quick-search-listbox"
          role="listbox"
          aria-label="검색 결과"
          style={{ maxHeight: 'min(420px, calc(100dvh - 170px))', overflowY: 'auto', padding: '6px' }}
        >
          {results.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              일치하는 항목이 없습니다.
            </div>
          ) : (
            results.map((entry, idx) => {
              const active = idx === cursor;
              return (
                <button
                  key={entry.id}
                  id={`wl-quick-opt-${entry.id}`}
                  ref={active ? activeOptionRef : null}
                  type="button"
                  role="option"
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
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{entry.titleKo}</div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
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
            })
          )}
        </div>
      </div>
    </div>
  );
}
