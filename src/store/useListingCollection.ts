import { useCallback, useMemo, useRef, useState } from 'react';
import { validateListing, type ListingCandidate } from '../engine/listingSearch';
import type { GearSlotId } from '../types/pob2';

export const LISTING_COLLECTION_STORAGE_KEY = 'wraeclast_listing_collection_v1';
export const MAX_LISTINGS_PER_LEAGUE = 50;

interface ListingCollectionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredListingCollection {
  version: 1;
  candidates: ListingCandidate[];
}

export interface NewListingCandidate {
  slotId: GearSlotId;
  rawText: string;
  priceEx: number;
  priceDivine?: number;
}

function browserStorage(): ListingCollectionStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizedRawText(rawText: string): string {
  return rawText.replace(/\r\n?/g, '\n').trim();
}

function listingIdentity(candidate: Pick<ListingCandidate, 'league' | 'rawText'>): string {
  // The same physical quote can be reassigned to another hand or finger or repriced.
  const item = normalizedRawText(candidate.rawText).replace(/(?:\n-+)?\n(?:Note|메모):\s*~(?:price|b\/o)\b[^\n]*$/i, '');
  return `${candidate.league}\u0000${item}`;
}

function observedAtMs(candidate: ListingCandidate): number {
  return Date.parse(candidate.observedAt);
}

function isValidListingCandidate(value: unknown): value is ListingCandidate {
  if (!value || typeof value !== 'object') return false;
  try {
    validateListing(value as ListingCandidate);
    return (value as ListingCandidate).priceEx > 0;
  } catch {
    return false;
  }
}

function boundedByLeague(candidates: ListingCandidate[]): ListingCandidate[] {
  const retainedPerLeague = new Map<string, number>();
  return [...candidates]
    .sort((left, right) => observedAtMs(right) - observedAtMs(left))
    .filter((candidate) => {
      const retained = retainedPerLeague.get(candidate.league) ?? 0;
      if (retained >= MAX_LISTINGS_PER_LEAGUE) return false;
      retainedPerLeague.set(candidate.league, retained + 1);
      return true;
    });
}

export function addListingToCollection(
  candidates: readonly ListingCandidate[],
  candidate: ListingCandidate,
): ListingCandidate[] {
  validateListing(candidate);
  if (candidate.priceEx <= 0) {
    throw new Error('매물 가격은 0보다 큰 Ex 값이어야 합니다.');
  }

  const normalized: ListingCandidate = {
    ...candidate,
    league: candidate.league.trim(),
    rawText: normalizedRawText(candidate.rawText),
  };
  const identity = listingIdentity(normalized);
  const duplicate = candidates.find((existing) => listingIdentity(existing) === identity);
  const idCollision = candidates.some(
    (existing) => existing.id === normalized.id && listingIdentity(existing) !== identity,
  );
  if (idCollision) throw new Error('매물 ID가 기존의 다른 매물과 충돌합니다.');
  const retainedIdCandidate = duplicate ? { ...normalized, id: duplicate.id } : normalized;
  const isReplacement = duplicate !== undefined;
  const leagueCount = candidates.filter((existing) => existing.league === normalized.league).length;
  if (!isReplacement && leagueCount >= MAX_LISTINGS_PER_LEAGUE) {
    throw new Error(`비교함은 리그별 최대 ${MAX_LISTINGS_PER_LEAGUE}개입니다. 먼저 매물을 삭제해 주세요.`);
  }
  return [
    retainedIdCandidate,
    ...candidates.filter((existing) => listingIdentity(existing) !== identity),
  ].sort((left, right) => observedAtMs(right) - observedAtMs(left));
}

export function addListingsToCollection(
  candidates: readonly ListingCandidate[],
  additions: readonly ListingCandidate[],
): ListingCandidate[] {
  return additions.reduce<ListingCandidate[]>(
    (next, candidate) => addListingToCollection(next, candidate),
    [...candidates],
  );
}

export function removeListingFromCollection(
  candidates: readonly ListingCandidate[],
  listingId: string,
): ListingCandidate[] {
  return candidates.filter((candidate) => candidate.id !== listingId);
}

export function listListingsForLeague(
  candidates: readonly ListingCandidate[],
  league: string,
): ListingCandidate[] {
  return candidates.filter((candidate) => candidate.league === league);
}

export function loadListingCollection(
  storage: ListingCollectionStorage | null = browserStorage(),
): ListingCandidate[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(LISTING_COLLECTION_STORAGE_KEY);
    if (!raw) return [];
    const stored = JSON.parse(raw) as Partial<StoredListingCollection>;
    if (stored.version !== 1 || !Array.isArray(stored.candidates)) return [];
    return boundedByLeague(stored.candidates.filter(isValidListingCandidate))
      .reduce<ListingCandidate[]>((collection, candidate) => addListingToCollection(collection, candidate), []);
  } catch {
    return [];
  }
}

export function saveListingCollection(
  candidates: readonly ListingCandidate[],
  storage: ListingCollectionStorage | null = browserStorage(),
): void {
  if (!storage) throw new Error('이 환경에서는 매물 비교함을 저장할 수 없습니다.');
  try {
    const payload: StoredListingCollection = { version: 1, candidates: [...candidates] };
    storage.setItem(LISTING_COLLECTION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    throw new Error('매물 비교함을 저장하지 못했습니다. 로컬 저장 공간을 확인해 주세요.');
  }
}

function createListingId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `listing-${uuid}`;
  return `listing-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useListingCollection(selectedLeague: string) {
  const [allListingCandidates, setAllListingCandidates] = useState<ListingCandidate[]>(() =>
    loadListingCollection(),
  );
  const allListingCandidatesRef = useRef(allListingCandidates);
  allListingCandidatesRef.current = allListingCandidates;

  const listingCandidates = useMemo(
    () => listListingsForLeague(allListingCandidates, selectedLeague),
    [allListingCandidates, selectedLeague],
  );

  const candidatesFromDrafts = useCallback(
    (drafts: readonly NewListingCandidate[]): ListingCandidate[] => {
      const observedAt = new Date().toISOString();
      return drafts.map((draft) => {
        const identity = listingIdentity({ league: selectedLeague, rawText: draft.rawText });
        const existingId = allListingCandidatesRef.current.find(
          (candidate) => listingIdentity(candidate) === identity,
        )?.id;
        return {
          id: existingId ?? createListingId(),
          league: selectedLeague,
          slotId: draft.slotId,
          rawText: normalizedRawText(draft.rawText),
          priceEx: Math.round(draft.priceEx * 100) / 100,
          ...(draft.priceDivine !== undefined ? { priceDivine: draft.priceDivine } : {}),
          observedAt,
        };
      });
    },
    [selectedLeague],
  );

  const addListingCandidates = useCallback(
    (drafts: readonly NewListingCandidate[]): ListingCandidate[] => {
      const candidates = candidatesFromDrafts(drafts);
      const next = addListingsToCollection(allListingCandidatesRef.current, candidates);
      saveListingCollection(next);
      allListingCandidatesRef.current = next;
      setAllListingCandidates(next);
      return candidates;
    },
    [candidatesFromDrafts],
  );

  const addListingCandidate = useCallback(
    (draft: NewListingCandidate): ListingCandidate => addListingCandidates([draft])[0],
    [addListingCandidates],
  );

  const removeListingCandidate = useCallback((listingId: string) => {
    const next = removeListingFromCollection(allListingCandidatesRef.current, listingId);
    saveListingCollection(next);
    allListingCandidatesRef.current = next;
    setAllListingCandidates(next);
  }, []);

  return { listingCandidates, addListingCandidate, addListingCandidates, removeListingCandidate };
}
