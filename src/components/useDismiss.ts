import { useEffect, useRef } from 'react';

/**
 * Closes a popover or modal on Escape, and on a pointer press outside `insideSelector`.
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
    const handleKeyDown = (event: KeyboardEvent) => {
      // Escape during IME composition cancels the composition, not the dialog.
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      if (respectModal && document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) {
        return;
      }
      onDismissRef.current();
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (insideSelector === null) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest(insideSelector)) onDismissRef.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [active, insideSelector, respectModal]);
}
