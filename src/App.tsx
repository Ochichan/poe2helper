import { useAgentControl } from './agent/useAgentControl';
import { AppShell } from './components/AppShell';
import { useAppStore } from './store/useAppStore';
import { BuildView } from './views/BuildView';
import { CampaignView } from './views/CampaignView';
import { CheatsheetView } from './views/CheatsheetView';
import { CommandView } from './views/CommandView';
import { CompactHudView } from './views/CompactHudView';
import { ReforgeView } from './views/ReforgeView';
import { RegexView } from './views/RegexView';
import { SquadView } from './views/SquadView';

export function App() {
  const store = useAppStore();
  // Lives here and not in the shell, so the CLI keeps working while the mini overlay is shown.
  const agent = useAgentControl(store);

  if (store.isCompactHud || store.activeView === 'hud') {
    return <CompactHudView store={store} />;
  }

  return (
    <AppShell store={store} agent={agent}>
      {store.activeView === 'command' && <CommandView store={store} />}
      {store.activeView === 'build' && <BuildView store={store} />}
      {store.activeView === 'reforge' && <ReforgeView store={store} />}
      {store.activeView === 'campaign' && <CampaignView store={store} />}
      {store.activeView === 'cheatsheet' && <CheatsheetView store={store} />}
      {store.activeView === 'regex' && <RegexView store={store} />}
      {store.activeView === 'squad' && <SquadView store={store} />}
    </AppShell>
  );
}

export default App;
