import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { isImeComposing } from '../utils/ime';

export interface NumericInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode'> {
  value: number | null;
  onChangeValue: (next: number) => void;
  onChangeNullable?: (next: number | null) => void;
  min?: number;
  max?: number;
  integer?: boolean;
  allowEmpty?: boolean;
  emptyFallback?: number;
  commitOnChange?: boolean;
}

function formatNumberDraft(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  return String(value);
}

/**
 * Non-technical gamer friendly numeric input:
 * - Preserves in-progress text ("", "-", "0.") while focused so backspace, decimals, and negative numbers work naturally.
 * - Strips commas (e.g. "21,500") cleanly and clamps to [min, max] on commit/blur.
 */
export function NumericInput({
  value,
  onChangeValue,
  onChangeNullable,
  min,
  max,
  integer = false,
  allowEmpty = false,
  emptyFallback = 0,
  commitOnChange = true,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: NumericInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatNumberDraft(value));

  useEffect(() => {
    if (!focused) {
      setDraft(formatNumberDraft(value));
    }
  }, [value, focused]);

  const clampAndNormalize = (num: number): number => {
    let out = integer ? Math.round(num) : num;
    if (min !== undefined && out < min) out = min;
    if (max !== undefined && out > max) out = max;
    return Object.is(out, -0) ? 0 : out;
  };

  const commitText = (raw: string, isBlur: boolean) => {
    const cleaned = raw.replace(/,/g, '').trim();
    if (cleaned === '') {
      if (allowEmpty && onChangeNullable) {
        onChangeNullable(null);
      } else if (isBlur) {
        const fb = clampAndNormalize(emptyFallback);
        onChangeValue(fb);
        setDraft(String(fb));
      }
      return;
    }
    if (cleaned === '-' || cleaned === '.' || cleaned === '-.' || (!isBlur && cleaned.endsWith('.'))) {
      if (isBlur) {
        if (allowEmpty && onChangeNullable) {
          onChangeNullable(null);
          setDraft('');
        } else {
          const fb = clampAndNormalize(value ?? emptyFallback);
          onChangeValue(fb);
          setDraft(String(fb));
        }
      }
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) {
      if (isBlur) setDraft(formatNumberDraft(value));
      return;
    }
    const normalized = clampAndNormalize(parsed);
    if (onChangeNullable) onChangeNullable(normalized);
    onChangeValue(normalized);
    if (isBlur) setDraft(String(normalized));
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      value={draft}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (commitOnChange) {
          commitText(next, false);
        }
      }}
      onBlur={(e) => {
        setFocused(false);
        commitText(draft, true);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isImeComposing(e)) {
          commitText(draft, true);
          e.currentTarget.blur();
        }
        onKeyDown?.(e);
      }}
    />
  );
}
