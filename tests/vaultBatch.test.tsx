import { useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { useAppStore } from '../src/store/useAppStore';

it('sees the latest vault slots throughout a batch before React renders again', () => {
  function BatchedVaultActions() {
    const store = useAppStore();
    const started = useRef(false);
    if (!started.current) {
      started.current = true;
      const saved = store.saveCurrentBuildToVault('');
      expect(saved).toBeTruthy();
      const duplicate = store.duplicateSavedBuildInVault(saved!);
      expect(duplicate).toBeTruthy();
      const created = store.createBlankBuildInVault(undefined, store.pob2State);
      expect(created).toBeTruthy();
      expect(store.loadSavedBuildFromVault(duplicate!)).toBe(true);
      expect(store.setPob2CompareFromVault(created!)).toBe(true);
    }
    return <span>{store.savedBuilds.map(slot => slot.nameKo).join('|')}</span>;
  }

  expect(renderToStaticMarkup(<BatchedVaultActions />)).toContain('<span>새 PoE 2 빌드 3|');
});
