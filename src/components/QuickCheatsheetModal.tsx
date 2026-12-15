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
  useDismiss(open, onClose, null);
  useModalFocus(open, modalRef);

  if (!open) return null;

  const sheetForTab =
    tab === 'shortcuts'
      ? store.cheatSheets.find((s) => s.id === 'app-workflow-shortcuts')
      : tab === 'craft'
        ? store.cheatSheets.find((s) => s.id === 'craft-currency-matrix-10')
        : tab === 'endgame'
          ? store.cheatSheets.find((s) => s.id === 'endgame-waystone-tablet-10')
          : null;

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
        <div className="panel-header" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={16} />
            <strong>PoE 2 1.0 퀵 치트시트</strong>
            <span className="panel-hint">? 키로 언제든 열기 · Esc 닫기</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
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
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            const idx = TABS.findIndex((t) => t.id === tab);
            const nextIdx = e.key === 'ArrowRight' ? (idx + 1) % TABS.length : (idx - 1 + TABS.length) % TABS.length;
            setTab(TABS[nextIdx].id);
          }}
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`quick-cheat-tab-${t.id}`}
              type="button"
              role="tab"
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
                  <strong style={{ fontSize: 13 }}>{sec.titleKo}</strong>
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
                    <div style={{ display: 'grid', gap: 6, fontSize: 12.5 }}>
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
