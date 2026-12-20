import { useEffect, useRef } from 'react';
import { isImeComposing } from '../utils/ime';

interface DismissEntry {
  id: number;
  respectModal: boolean;
  onDismissRef: React.MutableRefObject<() => void>;
}

let nextDismissId = 1;
const dismissStack: DismissEntry[] = [];
let keydownBound = false;

function handleGlobalEscape(event: KeyboardEvent): void {
  // Escape during IME composition cancels the composition, not the dialog.
  if (event.defaultPrevented || event.key !== 'Escape' || isImeComposing(event)) return;
  if (dismissStack.length === 0) return;
  // Let open native <dialog> handle its own Escape first without dismissing underlying modals.
  if (document.querySelector('dialog[open]')) return;

  // LIFO: close ONLY the topmost modal entry first.
  for (let i = dismissStack.length - 1; i >= 0; i -= 1) {
    if (!dismissStack[i].respectModal) {
      event.preventDefault();
      dismissStack[i].onDismissRef.current();
      return;
    }
  }

  // No active modal registered in stack: if an external ARIA modal exists, respect it.
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

  // Close ONLY the topmost non-modal entry (drawer or popover).
  event.preventDefault();
  dismissStack[dismissStack.length - 1].onDismissRef.current();
}

function syncGlobalEscapeListener(): void {
  if (typeof document === 'undefined') return;
  if (dismissStack.length > 0 && !keydownBound) {
    document.addEventListener('keydown', handleGlobalEscape);
    keydownBound = true;
  } else if (dismissStack.length === 0 && keydownBound) {
    document.removeEventListener('keydown', handleGlobalEscape);
    keydownBound = false;
  }
}

/**
 * Closes a popover or modal on Escape (LIFO topmost only), and on a pointer press outside `insideSelector`.
 * Pass `null` as the selector to dismiss on Escape only.
 * Pass `respectModal: true` for non-modal panels (like popovers or side drawers) so Escape closes an open modal first.
 */
export function useDismiss(
  active: boolean,
  onDismiss: () => void,
  insideSelector: string | null,
  options?: { respectModal?: boolean },
): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const respectModal = Boolean(options?.respectModal);

  useEffect(() => {
    if (!active) return;
    const entry: DismissEntry = {
      id: nextDismissId++,
      respectModal,
      onDismissRef,
    };
    dismissStack.push(entry);
    syncGlobalEscapeListener();

    const handlePointerDown = (event: PointerEvent) => {
      if (insideSelector === null) return;
      const target = event.target instanceof Element ? event.target : null;
      // Clicking toast notifications (or their X dismiss button) must never close active popovers/editors.
      if (target?.closest('.toast-banner')) return;
      if (respectModal && document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) {
        return;
      }
      if (!target?.closest(insideSelector)) onDismissRef.current();
    };

    if (insideSelector !== null) {
      document.addEventListener('pointerdown', handlePointerDown);
    }
    return () => {
      const idx = dismissStack.findIndex((item) => item.id === entry.id);
      if (idx >= 0) dismissStack.splice(idx, 1);
      syncGlobalEscapeListener();
      if (insideSelector !== null) {
        document.removeEventListener('pointerdown', handlePointerDown);
      }
    };
  }, [active, insideSelector, respectModal]);
}
