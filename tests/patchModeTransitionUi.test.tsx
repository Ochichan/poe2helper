import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { applyPob2PatchModeTransition } from '../src/data/poe2ItemCatalog';
import { useAppStore } from '../src/store/useAppStore';
import type { Pob2BuildState } from '../src/types/pob2';
import { BuildVaultPanel } from '../src/views/BuildVaultPanel';

function renderPatchControls(state: Pob2BuildState): string {
  function TestView() {
    const store = useAppStore();
    return <BuildVaultPanel store={{ ...store, pob2State: state, pob2Bundle: null, pob2Report: null }} />;
  }
  return renderToStaticMarkup(<TestView />);
}

function legacyButton(markup: string): string {
  return markup.match(/<button[^>]*>0\.5 번들 기준 \(안정\)<\/button>/u)?.[0] ?? '';
}

describe('patch mode switch controls', () => {
  it('enables a reversible versioned preview and explains ID isolation', () => {
    const preview = applyPob2PatchModeTransition(createAppStartupPob2State(), '1.0');
    const html = renderPatchControls(preview);
    expect(legacyButton(html)).not.toContain('disabled');
    expect(html).toContain('같은 숫자 ID를 다른 트리 노드로 재해석하지 않습니다');
  });

  it('disables a destructive downgrade for a fresh real 1.0 build', () => {
    const fresh10: Pob2BuildState = {
      ...createAppStartupPob2State(),
      patchMode: '1.0',
      treeVersion: '1_0',
      allocatedNodeIds: ['151'],
    };
    const button = legacyButton(renderPatchControls(fresh10));
    expect(button).toContain('disabled');
    expect(button).toContain('1.0 트리에 속합니다');
  });
});
