import { parsePoe2ItemText } from '../engine/itemParser';
import { listingAnointNodeId, listingEquipText, type ListingBuild, type ListingCandidate } from '../engine/listingSearch';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { ProposalOp } from '../types/ai';
import type { Pob2BuildState } from '../types/pob2';

/** Apply exactly the quoted pieces, including the anoint on the new amulet. */
export function listingOperations(
  bundle: LoadedPob2Bundle, base: Pob2BuildState, listings: readonly ListingCandidate[], picks: ListingBuild['picks'],
  originalQuotes?: ReadonlyMap<string, ListingCandidate>,
): ProposalOp[] {
  const byId = new Map(listings.map(item => [item.id, item]));
  const operations: ProposalOp[] = [];
  for (const { listingId, slotId } of picks) {
    const item = byId.get(listingId);
    if (!item) throw new Error('선택한 매물의 원문을 찾을 수 없습니다.');
    const rawText = listingEquipText(item);
    operations.push({ kind: 'equip_pob_item', slotId, rawText, labelKo: parsePoe2ItemText(originalQuotes?.get(listingId)?.rawText ?? item.rawText)?.name, priceEx: item.priceEx });
    if (slotId === 'amulet') {
      const nodeId = listingAnointNodeId(rawText, bundle);
      if (nodeId !== (base.anointedNodeId ?? null)) operations.push({ kind: 'set_anoint', nodeId });
    }
  }
  return operations;
}
