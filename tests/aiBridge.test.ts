import { describe, expect, it } from 'vitest';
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
