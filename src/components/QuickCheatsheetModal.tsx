import { useEffect, useRef, useState } from 'react';
import { BookOpen, Hammer, X } from 'lucide-react';
import {
  APP_SHORTCUTS_CHANGED_EVENT,
  loadAppShortcutConfig,
  type AppShortcutConfig,
} from '../services/appShortcutManager';
import { useCraftOverlay } from '../store/craftOverlayContext';
import type { AppStore } from '../store/useAppStore';
import { isImeComposing } from '../utils/ime';
import { BossSurvivalCheatsheetPanel } from './BossSurvivalCheatsheetPanel';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

interface QuickCheatsheetModalProps {
  open: boolean;
  onClose: () => void;
  store: AppStore;
}

type QuickTab = 'shortcuts' | 'bosses' | 'craft' | 'endgame';

const TABS: Array<{ id: QuickTab; labelKo: string }> = [
  { id: 'shortcuts', labelKo: '단축키 · 기본 사용법' },
  { id: 'bosses', labelKo: '내 빌드 보스 생존력' },
  { id: 'craft', labelKo: '1.0 제작 화폐 가이드' },
  { id: 'endgame', labelKo: '경로석 · 석판 · 세케마' },
];

export function QuickCheatsheetModal({ open, onClose, store }: QuickCheatsheetModalProps) {
  const [tab, setTab] = useState<QuickTab>('shortcuts');
  const [shortcutCfg, setShortcutCfg] = useState<AppShortcutConfig>(() => loadAppShortcutConfig());
  const craftOverlay = useCraftOverlay();
  const modalRef = useRef<HTMLDivElement | null>(null);
  const panelBodyRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<QuickTab, HTMLButtonElement | null>>>({});
  useDismiss(open, onClose, null);
  useModalFocus(open, modalRef);

  useEffect(() => {
    if (!open) return;
    setShortcutCfg(loadAppShortcutConfig());
    const sync = () => setShortcutCfg(loadAppShortcutConfig());
    window.addEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
  }, [open]);

  useEffect(() => {
    if (open && panelBodyRef.current) {
      panelBodyRef.current.scrollTop = 0;
    }
  }, [open, tab]);

  if (!open) return null;

  const isDesktop = store.isDesktop;
  const overlayShortcutsActive =
    craftOverlay.supported &&
    craftOverlay.status.globalShortcutsEnabled &&
    !craftOverlay.status.shortcutError;
  const rawSheetForTab =
    tab === 'shortcuts'
      ? store.cheatSheets.find((s) => s.id === 'app-workflow-shortcuts')
      : tab === 'craft'
        ? store.cheatSheets.find((s) => s.id === 'craft-currency-matrix-10')
        : tab === 'endgame'
          ? store.cheatSheets.find((s) => s.id === 'endgame-waystone-tablet-10')
          : null;

  // Tailor the shortcuts sheet to the active runtime and live user bindings.
  const sheetForTab =
    tab === 'shortcuts' && rawSheetForTab
      ? {
          ...rawSheetForTab,
          keyFacts: [
            { label: '빠른 검색', value: 'Ctrl / ⌘ + K' },
            { label: 'AI 코치 옆창', value: isDesktop ? 'Ctrl / ⌘ + L' : 'Alt + L (웹)' },
            { label: '실행 취소', value: 'Ctrl / ⌘ + Z' },
            { label: '퀵 치트시트', value: '? 키 (입력창 밖)' },
            {
              label: '화면 전환 단축키',
              value: shortcutCfg.enabled ? '켜짐 (앱 포커스 시)' : '기본 꺼짐 (설정에서 켜기)',
            },
            ...(isDesktop
              ? [
                  {
                    label: '제작 오버레이 글로벌 키',
                    value: overlayShortcutsActive
                      ? `${craftOverlay.status.toggleShortcut} / ${craftOverlay.status.clickThroughShortcut}`
                      : '기본 꺼짐 (설정에서 켜기)',
                  },
                ]
              : []),
          ],
          sections: rawSheetForTab.sections.map((sec) =>
            sec.id === 'shortcut-table'
              ? {
                  ...sec,
                  table: {
                    columns: ['단축키', '기능', '사용 조건', '안전 안내'],
                    rows: [
                      ['Ctrl / ⌘ + K', '빠른 검색 열기/닫기', '항상 활성 (앱 창 포커스 시)', '화면·빌드·노드 빠른 이동'],
                      [
                        isDesktop ? 'Ctrl / ⌘ + L' : 'Alt + L',
                        'AI 빌드 코치 옆창 열기/닫기',
                        isDesktop ? '항상 활성 (입력창 외부)' : '웹 브라우저 전용 (Ctrl+L 주소창 충돌 방지)',
                        '클립보드·거래소 자동 접근 없음',
                      ],
                      ['Ctrl / ⌘ + Z / Y', '빌드 변경 실행 취소 / 다시 실행', '빌드 화면 포커스 시 (입력창 외부)', '패시브·장비·스킬 변경 즉시 복원'],
                      ['?', '퀵 치트시트 열기/닫기', '입력창 외부 포커스 시', '보스 생존 · 단축키 · 제작 즉시 확인'],
                      [
                        shortcutCfg.bindings.focus_appraisal,
                        '아이템 감정 · 시세 화면 이동',
                        shortcutCfg.enabled ? '활성 (앱 포커스 시)' : '상단 [설정]에서 단축키 켠 경우',
                        '자동 복사 없음 · Ctrl+V 수동 붙여넣기',
                      ],
                      [
                        shortcutCfg.bindings.focus_craft_guide,
                        '친절한 제작 가이드 화면 이동',
                        shortcutCfg.enabled ? '활성 (앱 포커스 시)' : '상단 [설정]에서 단축키 켠 경우',
                        '스펙 천장·가치 사다리·단계별 레시피',
                      ],
                      [
                        shortcutCfg.bindings.toggle_compact_hud,
                        '미니 창 (HUD) 전환',
                        isDesktop
                          ? shortcutCfg.enabled
                            ? '활성 (데스크톱 앱)'
                            : '데스크톱 전용 · [설정]에서 켠 경우'
                          : '데스크톱 앱 전용 (웹 미지원)',
                        '세컨드 모니터 한 줄 요약 HUD',
                      ],
                      [
                        shortcutCfg.bindings.open_cheatsheet,
                        '공략 치트시트 화면 이동',
                        shortcutCfg.enabled ? '활성 (앱 포커스 시)' : '상단 [설정]에서 단축키 켠 경우',
                        '화면 이동 전용',
                      ],
                      [
                        shortcutCfg.bindings.focus_map_ledger,
                        '맵 파밍 수익 기록 화면 이동',
                        shortcutCfg.enabled ? '활성 (앱 포커스 시)' : '상단 [설정]에서 단축키 켠 경우',
                        '경로석·석판·덤프 정산 즉시 접근',
                      ],
                      ...(isDesktop
                        ? [
                            [
                              craftOverlay.status.toggleShortcut,
                              '제작 가이드 투명 오버레이 표시/숨김',
                              overlayShortcutsActive ? '글로벌 단축키 활성' : '기본 꺼짐 · [설정]에서 켠 경우',
                              '창 표시 전환 전용 (게임 입력/클립보드 없음)',
                            ],
                            [
                              craftOverlay.status.clickThroughShortcut,
                              '제작 오버레이 클릭 통과 켜기/해제',
                              overlayShortcutsActive ? '글로벌 단축키 활성' : '기본 꺼짐 · [설정]에서 켠 경우',
                              '메인 창 우상단 [클릭 통과 해제]로도 항상 해제 가능',
                            ],
                          ]
                        : []),
                    ],
                  },
                }
              : sec,
          ),
        }
      : rawSheetForTab;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="1.0 퀵 치트시트"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="modal-card panel"
        style={{
          width: 'min(920px, 96vw)',
          maxWidth: 920,
          maxHeight: '86dvh',
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          gridTemplateRows: 'auto auto 1fr',
          overflow: 'hidden',
        }}
      >
        <div className="panel-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <BookOpen size={16} />
            <strong>PoE 2 1.0 퀵 치트시트</strong>
            <span className="panel-hint">? 키로 언제든 열기 · Esc 닫기</span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {tab === 'craft' && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  onClose();
                  store.setReforgeSubTab('guide');
                  store.setActiveView('reforge');
                }}
              >
                <Hammer size={13} />
                친절한 제작 가이드 열기
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onClose();
                store.setActiveView('cheatsheet');
              }}
            >
              전체 치트시트 화면으로 이동
            </button>
            <button type="button" className="btn btn-sm" aria-label="퀵 치트시트 닫기" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="퀵 치트시트 항목"
          style={{ display: 'flex', gap: 6, padding: '8px 14px', borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}
          onKeyDown={(e) => {
            if (isImeComposing(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
            e.preventDefault();
            const idx = TABS.findIndex((t) => t.id === tab);
            const nextIdx =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? TABS.length - 1
                  : e.key === 'ArrowRight'
                    ? (idx + 1) % TABS.length
                    : (idx - 1 + TABS.length) % TABS.length;
            const nextTab = TABS[nextIdx].id;
            setTab(nextTab);
            tabRefs.current[nextTab]?.focus();
          }}
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`quick-cheat-tab-${t.id}`}
              type="button"
              role="tab"
              tabIndex={tab === t.id ? 0 : -1}
              aria-selected={tab === t.id}
              aria-controls="quick-cheat-tabpanel"
              className={`btn btn-sm ${tab === t.id ? 'btn-primary' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.labelKo}
            </button>
          ))}
        </div>

        <div
          ref={panelBodyRef}
          id="quick-cheat-tabpanel"
          role="tabpanel"
          aria-labelledby={`quick-cheat-tab-${tab}`}
          style={{
            padding: 14,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr)',
            gap: 12,
            alignContent: 'start',
          }}
        >
          {tab === 'bosses' ? (
            <BossSurvivalCheatsheetPanel store={store} compact />
          ) : sheetForTab ? (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {sheetForTab.keyFacts.map((kf) => (
                  <span key={kf.label} className="tag">
                    {kf.label}: <strong>{kf.value}</strong>
                  </span>
                ))}
              </div>
              {sheetForTab.sections.map((sec) => (
                <div key={sec.id} className="sub-card" style={{ padding: 12, display: 'grid', gap: 8, minWidth: 0 }}>
                  <strong style={{ fontSize: 'calc(13px * var(--font-scale, 1))' }}>{sec.titleKo}</strong>
                  {sec.table && (
                    <div style={{ overflowX: 'auto' }}>
                      <table className="data-table compact" style={{ width: '100%' }}>
                        <thead>
                          <tr>
                            {sec.table.columns.map((c) => (
                              <th key={c}>{c}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sec.table.rows.map((r, i) => (
                            <tr key={i}>
                              {r.map((cell, j) => (
                                <td key={j} style={j === 0 ? { fontWeight: 600, whiteSpace: 'nowrap' } : undefined}>
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {sec.entries && (
                    <div style={{ display: 'grid', gap: 6, fontSize: 'calc(12.5px * var(--font-scale, 1))' }}>
                      {sec.entries.map((entry) => (
                        <div key={entry.id}>
                          <strong>{entry.nameKo}</strong> — {entry.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
