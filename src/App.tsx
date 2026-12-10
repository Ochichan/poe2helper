import { useEffect, useState } from 'react';
import { useAgentControl } from './agent/useAgentControl';
import { CraftWorkbenchProvider } from './store/craftWorkbench';
import { AppShell } from './components/AppShell';
import type { SavedWorkspace } from './store/workspaceStorage';
import { useAppStore } from './store/useAppStore';
import { AiCoachView } from './views/AiCoachView';
import { BuildView } from './views/BuildView';
import { CampaignView } from './views/CampaignView';
import { CheatsheetView } from './views/CheatsheetView';
import { CommandView } from './views/CommandView';
import { CompactHudView } from './views/CompactHudView';
import { ReforgeView } from './views/ReforgeView';
import { RegexView } from './views/RegexView';
import { SquadView } from './views/SquadView';

export function App({ saved }: { saved: SavedWorkspace }) {
  return <CraftWorkbenchProvider><Workspace saved={saved} /></CraftWorkbenchProvider>;
}

function Workspace({ saved }: { saved: SavedWorkspace }) {
  const store = useAppStore(saved);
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
    return <CompactHudView store={store} />;
  }

  return (
    <AppShell
      store={store}
      agent={agent}
      onJumpToTreeNode={handleJumpToTreeNode}
    >
      {store.activeView === 'command' && <CommandView store={store} />}
      {store.activeView === 'build' && <BuildView store={store} jumpNode={jumpNode} />}
      {store.activeView === 'ai' && <AiCoachView store={store} onJumpToTreeNode={handleJumpToTreeNode} />}
      {store.activeView === 'reforge' && <ReforgeView store={store} />}
      {store.activeView === 'campaign' && <CampaignView store={store} />}
      {store.activeView === 'cheatsheet' && <CheatsheetView store={store} />}
      {store.activeView === 'regex' && <RegexView store={store} />}
      {store.activeView === 'squad' && <SquadView store={store} />}
    </AppShell>
  );
}

export default App;
