import { Maximize2, MessageSquarePlus, Sparkles, X } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { AiChatPane } from './AiChatPane';
import { useDismiss } from './useDismiss';

interface AiCoachDrawerProps {
  store: AppStore;
  onJumpToTreeNode?: (nodeId: string) => void;
}

export function AiCoachDrawer({ store, onJumpToTreeNode }: AiCoachDrawerProps) {
  useDismiss(store.aiDrawerOpen, () => store.setAiDrawerOpen(false), '.ai-drawer, [data-ai-drawer-trigger]');

  if (!store.aiDrawerOpen) return null;

  return (
    <div className="ai-drawer-backdrop" aria-hidden="false">
      <aside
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
              <div className="ai-drawer-sub">{store.pob2State.buildName} · Ctrl+L</div>
            </div>
          </div>

          <div style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="새 대화 시작"
              aria-label="드로어 새 대화"
              onClick={() => store.createAiThread()}
            >
              <MessageSquarePlus size={13} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="AI 빌드 코치 전체 화면으로 열기"
              aria-label="AI 전체 탭으로 열기"
              onClick={() => {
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

        <div className="ai-drawer-body">
          <AiChatPane store={store} compact onJumpToTreeNode={onJumpToTreeNode} />
        </div>
      </aside>
    </div>
  );
}
