import { resolveA2uiValue } from './a2ui/processor';
import type { A2uiComponentNode, A2uiSurfaceState } from './a2ui/types';
import type { AiChatMessage, AiChatThread, BuildProposal } from '../types/ai';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function registerProposalUnlessDeleted(
  proposals: BuildProposal[],
  proposal: BuildProposal,
  deletedProposalIds: ReadonlySet<string>,
): BuildProposal[] {
  if (deletedProposalIds.has(proposal.id)) return proposals;
  return [proposal, ...proposals.filter(candidate => candidate.id !== proposal.id)].slice(0, 40);
}

export function proposalRefreshCanCommit(
  proposals: readonly BuildProposal[],
  originalProposal: BuildProposal,
): boolean {
  return proposals.find(candidate => candidate.id === originalProposal.id) === originalProposal;
}

function valueReferencesProposal(value: unknown, proposalId: string): boolean {
  if (Array.isArray(value)) return value.some(item => valueReferencesProposal(item, proposalId));
  if (!isRecord(value)) return false;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'proposalId' && child === proposalId) return true;
    if (key === 'proposalIds' && Array.isArray(child) && child.includes(proposalId)) return true;
    if (valueReferencesProposal(child, proposalId)) return true;
  }
  return false;
}

function descendantIds(components: Record<string, A2uiComponentNode>, roots: Set<string>): Set<string> {
  const removed = new Set(roots);
  const queue = [...roots];
  while (queue.length > 0) {
    const node = components[queue.shift()!];
    for (const childId of node?.children ?? []) {
      if (removed.has(childId)) continue;
      removed.add(childId);
      queue.push(childId);
    }
  }
  return removed;
}

export function removeProposalFromSurface(
  surface: A2uiSurfaceState,
  proposalId: string,
): A2uiSurfaceState | null {
  const directlyReferenced = new Set(
    Object.values(surface.components)
      .filter(component => valueReferencesProposal(resolveA2uiValue(component.properties, surface.dataModel), proposalId))
      .map(component => component.id),
  );
  if (directlyReferenced.size === 0) return surface;

  const removed = descendantIds(surface.components, directlyReferenced);
  if (removed.has(surface.rootId)) return null;
  const components = Object.fromEntries(
    Object.entries(surface.components)
      .filter(([id]) => !removed.has(id))
      .map(([id, component]) => [
        id,
        component.children
          ? { ...component, children: component.children.filter(childId => !removed.has(childId)) }
          : component,
      ]),
  );
  return { ...surface, components };
}

function removeDeletedFromSurfaces(
  surfaces: A2uiSurfaceState[],
  deletedProposalIds: ReadonlySet<string>,
): A2uiSurfaceState[] {
  let next = surfaces;
  for (const proposalId of deletedProposalIds) {
    next = next.flatMap(surface => {
      const cleaned = removeProposalFromSurface(surface, proposalId);
      return cleaned ? [cleaned] : [];
    });
  }
  return next;
}

export function removeDeletedProposalReferencesFromMessagePatch(
  patch: Partial<AiChatMessage>,
  deletedProposalIds: ReadonlySet<string>,
): Partial<AiChatMessage> {
  return {
    ...patch,
    ...(patch.proposalIds
      ? { proposalIds: patch.proposalIds.filter(id => !deletedProposalIds.has(id)) }
      : {}),
    ...(patch.surfaces
      ? { surfaces: removeDeletedFromSurfaces(patch.surfaces, deletedProposalIds) }
      : {}),
  };
}

export function removeProposalReferencesFromThreads(
  threads: AiChatThread[],
  proposalId: string,
): AiChatThread[] {
  const deleted = new Set([proposalId]);
  return threads.map(thread => ({
    ...thread,
    messages: thread.messages.map(message => ({
      ...message,
      ...removeDeletedProposalReferencesFromMessagePatch(message, deleted),
    })),
  }));
}
