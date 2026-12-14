import { lazy, Suspense, useEffect, useState } from 'react';
import { useAgentControl } from './agent/useAgentControl';
import { CraftWorkbenchProvider } from './store/craftWorkbench';
import { AppShell } from './components/AppShell';
import { useAppStore } from './store/useAppStore';

const AiCoachView = lazy(() => import('./views/AiCoachView').then((m) => ({ default: m.AiCoachView })));
const BuildView = lazy(() => import('./views/BuildView').then((m) => ({ default: m.BuildView })));
const CampaignView = lazy(() => import('./views/CampaignView').then((m) => ({ default: m.CampaignView })));
const CheatsheetView = lazy(() => import('./views/CheatsheetView').then((m) => ({ default: m.CheatsheetView })));
const CommandView = lazy(() => import('./views/CommandView').then((m) => ({ default: m.CommandView })));
const CompactHudView = lazy(() => import('./views/CompactHudView').then((m) => ({ default: m.CompactHudView })));
const ReforgeView = lazy(() => import('./views/ReforgeView').then((m) => ({ default: m.ReforgeView })));
const RegexView = lazy(() => import('./views/RegexView').then((m) => ({ default: m.RegexView })));
const ShopView = lazy(() => import('./views/ShopView').then((m) => ({ default: m.ShopView })));
const SquadView = lazy(() => import('./views/SquadView').then((m) => ({ default: m.SquadView })));

function ViewLoadingFallback() {
  return (
    <div
      className="panel panel-body"
      role="status"
      aria-live="polite"
      style={{ margin: '16px auto', maxWidth: 420, textAlign: 'center', color: 'var(--text-muted)' }}
    >
      화면을 불러오는 중입니다…
    </div>
  );
}

export function App() {
  return <CraftWorkbenchProvider><Workspace /></CraftWorkbenchProvider>;
}

function Workspace() {
  const store = useAppStore();
  // Lives here and not in the shell, so the CLI keeps working while the mini overlay is shown.
  const agent = useAgentControl(store);
  const [jumpNode, setJumpNode] = useState<{ id: string; nonce: number } | null>(null);

  useEffect(() => {
    if (store.aiTreeJumpRequest) {
      setJumpNode({ id: store.aiTreeJumpRequest.nodeId, nonce: store.aiTreeJumpRequest.nonce });
    }
  }, [store.aiTreeJumpRequest]);

  const handleJumpToTreeNode = (id: string) =>
    setJumpNode((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));

  if (store.isCompactHud || store.activeView === 'hud') {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <CompactHudView store={store} />
      </Suspense>
    );
  }

  return (
    <AppShell
      store={store}
      agent={agent}
      onJumpToTreeNode={handleJumpToTreeNode}
    >
      <Suspense fallback={<ViewLoadingFallback />}>
        {store.activeView === 'shop' && <ShopView key={store.selectedLeague} store={store} />}
        {store.activeView === 'command' && <CommandView store={store} />}
        {store.activeView === 'build' && <BuildView store={store} jumpNode={jumpNode} />}
        {store.activeView === 'ai' && <AiCoachView store={store} onJumpToTreeNode={handleJumpToTreeNode} />}
        {store.activeView === 'reforge' && <ReforgeView store={store} />}
        {store.activeView === 'campaign' && <CampaignView store={store} />}
        {store.activeView === 'cheatsheet' && <CheatsheetView store={store} />}
        {store.activeView === 'regex' && <RegexView store={store} />}
        {store.activeView === 'squad' && <SquadView store={store} />}
      </Suspense>
    </AppShell>
  );
}

export default App;
