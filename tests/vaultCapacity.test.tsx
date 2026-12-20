import { useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { encodePob2BuildCode } from '../src/engine/pob2Engine';
import { STORAGE_KEY } from '../src/store/slices/storePersistence';
import { useAppStore } from '../src/store/useAppStore';

afterEach(() => vi.unstubAllGlobals());

for (const count of [48, 49, 50]) {
  it(`reserves a separate slot for unlinked work with ${count} builds`, () => {
    const original = { ...createAppStartupPob2State(), notes: 'draft to preserve' };
    const state = createAppStartupPob2State();
    const savedBuilds = Array.from({ length: count }, (_, i) => ({
      id: String(i), nameKo: '기존 ' + i, tags: [], updatedAt: 42, state,
    }));
    vi.stubGlobal('window', {
      location: { search: '', origin: 'https://ledger.invalid', pathname: '/', protocol: 'https:' },
      localStorage: { getItem: (key: string) => key === STORAGE_KEY ? JSON.stringify({ savedBuilds, pob2State: original }) : null },
    });
    function Probe() {
      const store = useAppStore();
      const started = useRef(false);
      if (!started.current) {
        started.current = true;
        expect(store.canCreateBuildInVault()).toBe(count === 48);
        expect(Boolean(store.createBlankBuildInVault('받은 빌드', state))).toBe(count === 48);
        if (count === 50) {
          expect(store.loadSavedBuildFromVault('0')).toBe(false);
          expect(store.importPob2ShareCode(encodePob2BuildCode(state))).toBe(false);
        }
      }
      return <span>{store.savedBuilds.length}|{store.pob2State.notes ?? store.pob2State.buildName}|{store.savedBuilds.at(-1)?.state.notes}</span>;
    }
    const output = renderToStaticMarkup(<Probe />);
    expect(output).toContain(count === 48 ? '50|받은 빌드|draft to preserve' : `${count}|draft to preserve|`);
  });
}
