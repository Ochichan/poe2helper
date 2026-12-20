import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setPob2Transport } from '../src/services/pob2Bridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import { useAppStore } from '../src/store/useAppStore';
import { BuildVaultPanel } from '../src/views/BuildVaultPanel';

const releaseData = (name: string) => JSON.parse(readFileSync(`public/data/pob2/1_0/poe2-${name}.json`, 'utf8'));
const releaseBundle: LoadedPob2Bundle = {
  tree: releaseData('tree'),
  gems: releaseData('gems'),
  socketables: releaseData('socketables'),
};

afterEach(() => setPob2Transport(null));

describe('official character controls in the build vault', () => {
  it('enables the 1.0 local importer in a browser with no legacy PoB2 engine', () => {
    setPob2Transport(null);
    function TestView() {
      const store = useAppStore();
      return <BuildVaultPanel store={{
        ...store,
        pob2Bundle: releaseBundle,
        pob2State: { ...store.pob2State, patchMode: '1.0', treeVersion: '1_0' },
        pob2Report: null,
      }} />;
    }

    const html = renderToStaticMarkup(<TestView />);
    const label = html.match(/<label[^>]*>.*?공식 캐릭터 파일 열기 \(\.json\).*?<input[^>]*>/u)?.[0] ?? '';
    expect(label).toContain('aria-disabled="false"');
    expect(label).not.toMatch(/<input[^>]*\sdisabled(?:=|\s|>)/u);
    expect(html).toContain('1.0은 내장 0.5 엔진 없이 현재 로컬 데이터로 가져옵니다');
  });
});
