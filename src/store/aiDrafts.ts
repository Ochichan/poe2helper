import { createContext, useContext, useState, useSyncExternalStore } from 'react';

// Kept outside the serializable AppStore, AI context, persisted conversations and sync payloads.
// Only the mounted composer subscribes, so typing does not render the entire workspace.
export function createDrafts() {
  const entries = new Map<string, { text: string }>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const write = (id: string, text: string) => {
    if (text) entries.set(id, { text });
    else entries.delete(id);
    notify();
  };
  return {
    write,
    read: (id: string) => entries.get(id)?.text ?? '',
    hasText: () => entries.size > 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    retain(ids: string[]) {
      for (const id of entries.keys()) if (!ids.includes(id)) entries.delete(id);
    },
    onAccepted(id: string) {
      const submitted = entries.get(id);
      return () => {
        if (submitted && entries.get(id) === submitted) write(id, '');
      };
    },
  };
}

export const DraftContext = createContext<ReturnType<typeof createDrafts> | null>(null);

export function useQuestionDraft(id: string) {
  const shared = useContext(DraftContext);
  const [fallback] = useState(createDrafts);
  const drafts = shared ?? fallback;
  const read = () => drafts.read(id);
  const draft = useSyncExternalStore(drafts.subscribe, read, read);
  return { drafts, draft, setDraft: (text: string) => drafts.write(id, text) };
}
