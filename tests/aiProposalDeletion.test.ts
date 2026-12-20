import { describe, expect, it } from 'vitest';
import {
  proposalRefreshCanCommit,
  registerProposalUnlessDeleted,
  removeDeletedProposalReferencesFromMessagePatch,
  removeProposalReferencesFromThreads,
} from '../src/ai/proposalReferences';
import type { A2uiSurfaceState } from '../src/ai/a2ui/types';
import type { AiChatThread } from '../src/types/ai';
import type { BuildProposal } from '../src/types/ai';

const targetId = 'proposal-delete-me';

function mixedSurface(): A2uiSurfaceState {
  return {
    surfaceId: 'mixed', protocolVersion: '1.0', rootId: 'root', supportedCatalogIds: ['basic', 'wraeclast-poe2'], ready: true,
    dataModel: {},
    components: {
      root: { id: 'root', componentType: 'Column', children: ['target-card', 'keep-text'] },
      'target-card': { id: 'target-card', componentType: 'BuildDiffCard', properties: { proposalId: targetId } },
      'keep-text': { id: 'keep-text', componentType: 'Text', properties: { value: 'unrelated guidance stays' } },
    },
  };
}

describe('AI proposal reference deletion', () => {
  it('removes only the deleted proposal from messages and mixed A2UI surfaces', () => {
    const threads: AiChatThread[] = [{
      id: 'thread-1', titleKo: 'test', buildNameTag: 'build', createdAt: 1, updatedAt: 1,
      messages: [{
        id: 'message-1', role: 'assistant', content: 'analysis remains', createdAt: 1, status: 'done', toolTraces: [],
        proposalIds: [targetId, 'proposal-keep'], surfaces: [mixedSurface()],
      }],
    }];

    const next = removeProposalReferencesFromThreads(threads, targetId);
    const message = next[0].messages[0];
    expect(message.proposalIds).toEqual(['proposal-keep']);
    expect(message.content).toBe('analysis remains');
    expect(message.surfaces).toHaveLength(1);
    expect(message.surfaces[0].components).not.toHaveProperty('target-card');
    expect(message.surfaces[0].components.root.children).toEqual(['keep-text']);
    expect(message.surfaces[0].components).toHaveProperty('keep-text');
  });

  it('resolves dynamically bound proposal references before removing cards', () => {
    const surface = mixedSurface();
    surface.dataModel = { selected: targetId };
    surface.components['target-card'].properties = { proposalId: '@path:/selected' };
    const patch = removeDeletedProposalReferencesFromMessagePatch({ surfaces: [surface] }, new Set([targetId]));
    expect(patch.surfaces?.[0].components.root.children).toEqual(['keep-text']);
  });

  it('drops a proposal-rooted surface and filters late in-flight message updates', () => {
    const rooted = mixedSurface();
    rooted.rootId = 'target-card';
    const patch = removeDeletedProposalReferencesFromMessagePatch({
      proposalIds: [targetId, 'proposal-keep'],
      surfaces: [rooted, mixedSurface()],
    }, new Set([targetId]));

    expect(patch.proposalIds).toEqual(['proposal-keep']);
    expect(patch.surfaces).toHaveLength(1);
    expect(patch.surfaces?.[0].components).not.toHaveProperty('target-card');
    expect(patch.surfaces?.[0].components).toHaveProperty('keep-text');
  });

  it('does not re-register a proposal deleted while its AI turn was still finishing', () => {
    const proposal = { id: targetId, createdAt: 1 } as BuildProposal;
    expect(registerProposalUnlessDeleted([], proposal, new Set([targetId]))).toEqual([]);
    expect(registerProposalUnlessDeleted([], { ...proposal, id: 'proposal-new' }, new Set([targetId])))
      .toEqual([{ ...proposal, id: 'proposal-new' }]);
  });

  it('blocks an in-flight refresh from committing after deletion or replacement', () => {
    const original = { id: targetId, createdAt: 1 } as BuildProposal;
    expect(proposalRefreshCanCommit([original], original)).toBe(true);
    expect(proposalRefreshCanCommit([], original)).toBe(false);
    expect(proposalRefreshCanCommit([{ ...original }], original)).toBe(false);
  });
});
