import { AppShell } from './components/AppShell';
import { useAppStore } from './store/useAppStore';
import { CampaignView } from './views/CampaignView';
import { CommandView } from './views/CommandView';
import { CompactHudView } from './views/CompactHudView';
import { ReforgeView } from './views/ReforgeView';
import { RegexView } from './views/RegexView';
import { TradeView } from './views/TradeView';

export function App() {
  const store = useAppStore();

  if (store.isCompactHud || store.activeView === 'hud') {
    return <CompactHudView store={store} />;
  }

  return (
    <AppShell store={store}>
      {store.activeView === 'command' && <CommandView store={store} />}
      {store.activeView === 'reforge' && <ReforgeView store={store} />}
      {store.activeView === 'campaign' && <CampaignView store={store} />}
      {store.activeView === 'trade' && <TradeView store={store} />}
      {store.activeView === 'regex' && <RegexView store={store} />}
    </AppShell>
  );
}

export default App;
