import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useAppStore, type AppStore } from '../src/store/useAppStore';
import * as aiBridge from '../src/services/aiBridge';
import { describe, expect, it, vi } from 'vitest';
import { mergeClaudeCliReadiness } from '../src/services/aiBridge';
import { DEFAULT_AI_AUTH_STATUS, type ClaudeCliProbeResult } from '../src/types/ai';

const readyProbe: ClaudeCliProbeResult = {
  installed: true,
  loggedIn: true,
  binaryPath: '/synthetic/claude',
  version: 'qa-version',
  accountEmail: null,
  subscriptionType: 'qa-subscription',
  planTier: 'qa-plan',
  authMethod: 'claude.ai',
  stage2Note: 'ready',
};

describe('AI provider readiness', () => {
  it('publishes an independent working Claude probe over stale vault-backed defaults', () => {
    expect(mergeClaudeCliReadiness(DEFAULT_AI_AUTH_STATUS, readyProbe).claudeCli).toEqual(readyProbe);
  });

  it('does not let a failed independent reprobe erase an already-ready full status', () => {
    const current = { ...DEFAULT_AI_AUTH_STATUS, claudeCli: readyProbe };
    expect(mergeClaudeCliReadiness(current, DEFAULT_AI_AUTH_STATUS.claudeCli).claudeCli).toEqual(readyProbe);
  });
});

it('returns the refreshed vault and OAuth status to a probe caller along with CLI readiness', async () => {
  let refresh!: AppStore['refreshAiAuthStatus'];
  function CaptureStore() {
    refresh = useAppStore().refreshAiAuthStatus;
    return null;
  }
  renderToStaticMarkup(createElement(CaptureStore));
  const fresh = { ...DEFAULT_AI_AUTH_STATUS, openaiSiwcConnected: true, openaiApiKeySet: true };
  let finishVault!: (value: typeof fresh) => void;
  const vault = new Promise<typeof fresh>(resolve => { finishVault = resolve; });
  const fullProbe = vi.spyOn(aiBridge, 'fetchAiAuthStatus').mockReturnValue(vault);
  const cliProbe = vi.spyOn(aiBridge, 'probeClaudeCli').mockResolvedValue(readyProbe);
  try {
    const pending = refresh();
    await Promise.resolve();
    expect(cliProbe).toHaveBeenCalledOnce();
    finishVault(fresh);
    expect(await pending).toMatchObject({ ...fresh, claudeCli: readyProbe });
  } finally {
    fullProbe.mockRestore();
    cliProbe.mockRestore();
  }
});
