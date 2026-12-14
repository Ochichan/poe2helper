import type { PublicShareRecord } from '../src/types/poe2';

export function escapeHtml(raw: unknown): string;

export function renderSharePreviewHtml(
  share: PublicShareRecord,
  origin?: string,
  options?: { nonce?: string },
): string;
