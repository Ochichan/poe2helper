import { useEffect, useRef, useState } from 'react';
import { GitCompareArrows, Maximize2, MessageSquarePlus, Sparkles, X } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { AiChatPane } from './AiChatPane';
import { AiProposalCard } from './AiProposalDeck';
import { useDismiss } from './useDismiss';

interface AiCoachDrawerProps {
  store: AppStore;
  onJumpToTreeNode?: (nodeId: string) => void;
}

export function AiCoachDrawer({ store, onJumpToTreeNode }: AiCoachDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<'chat' | 'proposals'>('chat');
  const open = store.aiDrawerOpen && store.activeView !== 'ai';
  const drawerRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const focusInsideRef = useRef(false);
  useDismiss(open, () => store.setAiDrawerOpen(false), null, { respectModal: true });

  useEffect(() => {
    if (open && store.aiStreaming) {
      setDrawerTab('chat');
    }
  }, [open, store.aiStreaming]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      focusInsideRef.current = true;
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const raf = window.requestAnimationFrame(() => {
        const container = drawerRef.current;
        if (!container) return;
        const preferred =
          container.querySelector<HTMLElement>('textarea:not([disabled])') ??
          container.querySelector<HTMLElement>('input:not([disabled])') ??
          container.querySelector<HTMLElement>('button:not([disabled])');
        if (preferred) preferred.focus();
        else container.focus();
        focusInsideRef.current = true;
      });
      const onFocusIn = (event: FocusEvent) => {
        const container = drawerRef.current;
        const node = event.target;
        focusInsideRef.current = Boolean(container && node instanceof Node && container.contains(node));
      };
      const onPointerDown = (event: PointerEvent) => {
        const container = drawerRef.current;
        const node = event.target;
        if (!(container && node instanceof Node && container.contains(node))) {
          focusInsideRef.current = false;
        }
      };
      document.addEventListener('focusin', onFocusIn);
      document.addEventListener('pointerdown', onPointerDown, true);
      return () => {
        window.cancelAnimationFrame(raf);
        document.removeEventListener('focusin', onFocusIn);
        document.removeEventListener('pointerdown', onPointerDown, true);
      };
    }
    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const opener = openerRef.current;
      openerRef.current = null;
      const active = document.activeElement;
      const container = drawerRef.current;
      const stillInsideOrReset =
        active === null || active === document.body || (container !== null && container.contains(active));
      if (focusInsideRef.current && stillInsideOrReset && opener && opener.isConnected) {
        opener.focus();
      }
      focusInsideRef.current = false;
    }
  }, [open]);

  if (!open) return null;

  const pendingCount = store.aiProposals.filter((p) => p.status === 'pending').length;

  return (
    <div className="ai-drawer-backdrop" aria-hidden="false">
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className="ai-drawer"
        role="dialog"
        aria-modal="false"
        aria-label="AI 빌드 코치 슬라이드 드로어"
      >
        <div className="ai-drawer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Sparkles size={15} style={{ color: 'var(--gold)', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div className="ai-drawer-title">AI 빌드 코치</div>
              <div className="ai-drawer-sub">
                {store.pob2State.buildName} · {store.isDesktop ? 'Ctrl / ⌘ + L' : 'Alt + L'}
              </div>
            </div>
          </div>

          <div style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="새 대화 시작"
              aria-label="드로어 새 대화"
              onClick={() => {
                setDrawerTab('chat');
                store.createAiThread();
              }}
            >
              <MessageSquarePlus size={13} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="AI 빌드 코치 전체 화면으로 열기"
              aria-label="AI 전체 탭으로 열기"
              onClick={() => {
                focusInsideRef.current = false;
                store.setAiDrawerOpen(false);
                store.setActiveView('ai');
              }}
            >
              <Maximize2 size={13} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-label="AI 드로어 닫기"
              onClick={() => store.setAiDrawerOpen(false)}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="ai-drawer-tabs">
          <div className="segmented" role="tablist" aria-label="AI 드로어 보기 전환" style={{ flex: 1 }}>
            <button
              id="ai-drawer-tab-chat"
              type="button"
              role="tab"
              tabIndex={drawerTab === 'chat' ? 0 : -1}
              aria-selected={drawerTab === 'chat'}
              aria-controls="ai-drawer-tabpanel"
              className={`segmented-btn ${drawerTab === 'chat' ? 'active' : ''}`}
              style={{ flex: 1, padding: '4px 8px', fontSize: 12 }}
              onClick={() => setDrawerTab('chat')}
            >
              대화
            </button>
            <button
              id="ai-drawer-tab-proposals"
              type="button"
              role="tab"
              tabIndex={drawerTab === 'proposals' ? 0 : -1}
              aria-selected={drawerTab === 'proposals'}
              aria-controls="ai-drawer-tabpanel"
              className={`segmented-btn ${drawerTab === 'proposals' ? 'active' : ''}`}
              style={{ flex: 1, padding: '4px 8px', fontSize: 12 }}
              onClick={() => setDrawerTab('proposals')}
            >
              제안 {store.aiProposals.length}
              {pendingCount > 0 ? ` (대기 ${pendingCount})` : ''}
            </button>
          </div>
          {store.aiProposals.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              title="빌드 비교 탭에서 모든 AI 제안을 표로 비교합니다"
              onClick={() => {
                focusInsideRef.current = false;
                store.setBuildSubTab('compare');
                store.setActiveView('build');
                store.setAiDrawerOpen(false);
              }}
            >
              <GitCompareArrows size={12} />
              비교
            </button>
          )}
        </div>

        <div
          id="ai-drawer-tabpanel"
          role="tabpanel"
          aria-labelledby={drawerTab === 'chat' ? 'ai-drawer-tab-chat' : 'ai-drawer-tab-proposals'}
          className="ai-drawer-body"
        >
          {drawerTab === 'chat' ? (
            <AiChatPane store={store} compact onJumpToTreeNode={onJumpToTreeNode} />
          ) : (
            <div className="ai-drawer-proposals" aria-label="AI 빌드 변경 제안 목록">
              {store.aiProposals.length === 0 ? (
                <div className="ai-prop-empty">
                  아직 생성된 빌드 변경 제안이 없습니다. 대화 탭에서 AI 코치에게 패시브·스킬·장비 개선안을 요청해 보세요.
                </div>
              ) : (
                <>
                  {store.aiProposals.slice(0, 12).map((prop) => (
                    <AiProposalCard
                      key={prop.id}
                      proposal={prop}
                      store={store}
                      compact
                      onJumpToTreeNode={onJumpToTreeNode}
                    />
                  ))}
                  {store.aiProposals.length > 12 && (
                    <div className="panel-hint" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 4 }}>
                      <span>외 {store.aiProposals.length - 12}건 더 있음</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => {
                          focusInsideRef.current = false;
                          store.setBuildSubTab('compare');
                          store.setActiveView('build');
                          store.setAiDrawerOpen(false);
                        }}
                      >
                        전체 비교 보기
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
