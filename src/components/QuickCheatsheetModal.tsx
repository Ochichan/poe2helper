import { useRef, useState } from 'react';
import { BookOpen, X } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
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
  const modalRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<QuickTab, HTMLButtonElement | null>>>({});
  useDismiss(open, onClose, null);
  useModalFocus(open, modalRef);

  if (!open) return null;

  const isDesktop = store.isDesktop;
  const rawSheetForTab =
    tab === 'shortcuts'
      ? store.cheatSheets.find((s) => s.id === 'app-workflow-shortcuts')
      : tab === 'craft'
        ? store.cheatSheets.find((s) => s.id === 'craft-currency-matrix-10')
        : tab === 'endgame'
          ? store.cheatSheets.find((s) => s.id === 'endgame-waystone-tablet-10')
          : null;

  // Tailor the shortcuts sheet to the active runtime (Web uses Alt+L and marks HUD Desktop-only).
  const sheetForTab =
    tab === 'shortcuts' && rawSheetForTab
      ? {
          ...rawSheetForTab,
          keyFacts: [
            { label: '빠른 검색', value: 'Ctrl / ⌘ + K' },
            { label: 'AI 코치 옆창', value: isDesktop ? 'Ctrl / ⌘ + L' : 'Alt + L (웹)' },
            { label: '실행 취소', value: 'Ctrl / ⌘ + Z' },
            { label: '퀵 치트시트', value: '? 키 (입력창 밖)' },
            { label: '화면 전환 단축키', value: '기본 꺼짐 (설정에서 켜기)' },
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
                      ['Alt + Shift + A', '아이템 감정 · 시세 화면 이동', '상단 [설정]에서 단축키 켠 경우', '자동 복사 없음 · Ctrl+V 수동 붙여넣기'],
                      [
                        'Alt + Shift + H',
                        '미니 오버레이 창 전환',
                        isDesktop ? '데스크톱 전용 · [설정]에서 켠 경우' : '데스크톱 앱 전용 (웹 미지원)',
                        '세컨드 모니터 최소 폭 오버레이',
                      ],
                      ['Alt + Shift + C', '공략 치트시트 화면 이동', '상단 [설정]에서 단축키 켠 경우', '화면 이동 전용'],
                      ['Alt + Shift + M', '맵 파밍 수익 기록 화면 이동', '상단 [설정]에서 단축키 켠 경우', '경로석·석판·덤프 정산 즉시 접근'],
                    ],
                  },
                }
              : sec,
          ),
        }
      : rawSheetForTab;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="1.0 퀵 치트시트"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 92,
        background: 'rgba(6, 8, 12, 0.72)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="panel"
        style={{
          width: 'min(920px, 96vw)',
          maxHeight: '86dvh',
          display: 'grid',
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
          id="quick-cheat-tabpanel"
          role="tabpanel"
          aria-labelledby={`quick-cheat-tab-${tab}`}
          style={{ padding: 14, overflowY: 'auto', display: 'grid', gap: 12 }}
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
                <div key={sec.id} className="sub-card" style={{ padding: 12, display: 'grid', gap: 8 }}>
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
