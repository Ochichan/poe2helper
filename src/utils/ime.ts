import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

type KeyboardLikeEvent =
  | KeyboardEvent
  | ReactKeyboardEvent<HTMLElement>
  | { isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean; keyCode?: number } };

/**
 * Returns true when a keyboard event is part of an active IME composition
 * (including macOS Safari / Tauri WKWebView where `isComposing` flips false
 * on the final Hangul Enter while `keyCode === 229`).
 */
export function isImeComposing(event: KeyboardLikeEvent): boolean {
  const native: { isComposing?: boolean; keyCode?: number } =
    'nativeEvent' in event && event.nativeEvent ? event.nativeEvent : event;
  return Boolean(native.isComposing) || native.keyCode === 229;
}
