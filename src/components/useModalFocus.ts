import { useEffect, type RefObject } from 'react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const activeModalStack: Array<RefObject<HTMLElement | null>> = [];

/**
 * Moves focus into an open modal dialog, traps Tab / Shift+Tab inside the topmost modal only,
 * and returns focus to the triggering element when the modal closes.
 */
export function useModalFocus(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  options?: { initialFocusRef?: RefObject<HTMLElement | null> },
): void {
  const initialFocusRef = options?.initialFocusRef;
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    activeModalStack.push(dialogRef);

    const raf = window.requestAnimationFrame(() => {
      if (activeModalStack[activeModalStack.length - 1] !== dialogRef) return;
      const preferred = initialFocusRef?.current;
      if (preferred && preferred.isConnected) {
        preferred.focus();
      } else if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
        dialogRef.current.focus();
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !dialogRef.current) return;
      // A native preview opened over this modal owns the focus trap until it closes.
      if (document.querySelector('dialog[open]')) return;
      if (activeModalStack[activeModalStack.length - 1] !== dialogRef) return;
      const container = dialogRef.current;
      const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden',
      );
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !container.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      // A programmatically focused heading can sit between the close button and the first field.
      if (event.shiftKey && (active === first || active === container ||
          (active.tabIndex < 0 && (active.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      const idx = activeModalStack.lastIndexOf(dialogRef);
      if (idx >= 0) activeModalStack.splice(idx, 1);
      window.cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown);
      if (activeModalStack.length > 0) {
        const nextTop = activeModalStack[activeModalStack.length - 1]?.current;
        if (nextTop && nextTop.isConnected) {
          if (opener && nextTop.contains(opener)) opener.focus();
          else if (!nextTop.contains(document.activeElement)) nextTop.focus();
        }
      } else if (opener && opener.isConnected) {
        opener.focus();
      }
    };
  }, [open, dialogRef, initialFocusRef]);
}
