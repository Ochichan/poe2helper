import { useEffect, useRef } from 'react';

/**
 * Closes a popover or modal on Escape, and on a pointer press outside `insideSelector`.
 * Pass `null` as the selector to dismiss on Escape only.
 */
export function useDismiss(active: boolean, onDismiss: () => void, insideSelector: string | null): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // Escape during IME composition cancels the composition, not the dialog.
      if (event.key === 'Escape' && !event.isComposing) onDismissRef.current();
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
  }, [active, insideSelector]);
}
