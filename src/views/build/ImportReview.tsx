import { useEffect, useRef, useState } from 'react';
import type { OfficialBuildGuide } from '../../data/buildData';
import type { Pob2BuildState } from '../../types/pob2';
import { exportPob2XmlDetailed } from '../../engine/pob2XmlCodec';
import {
  calculationVersionForPatchMode,
  loadFullPob2Bundle,
  type LoadedPob2Bundle,
} from '../../services/pob2DataLoader';
import { normalizePassiveVariantChoices } from '../../engine/passiveVariantChoices';

export interface ImportReview {
  source: string;
  name: string;
  counts: string;
  warnings: string[];
  guide?: boolean;
}

export async function reviewBuild(
  source: string,
  state: Pob2BuildState,
  warnings: string[],
  active: LoadedPob2Bundle | null,
) {
  const version = calculationVersionForPatchMode(state.patchMode, state.treeVersion);
  const bundle = active?.tree.version === version ? active : await loadFullPob2Bundle(version);
  const normalized = normalizePassiveVariantChoices(bundle.tree, state);
  const lost = state.allocatedNodeIds.filter(
    (id) => !bundle.tree.nodes[id] || !normalized.allocatedNodeIds.includes(id),
  );
  const notes = [...warnings, ...(state.formatDiagnostics?.verificationBlockedReasons ?? [])];
  if (lost.length) notes.push('확인이 필요한 패시브 ID ' + lost.slice(0, 12).join(', '));
  try {
    notes.push(...exportPob2XmlDetailed(normalized, bundle).warnings.map((w) => 'PoB2 재출력 · ' + w));
  } catch {
    notes.push('PoB2 재출력 가능 여부를 확인하지 못했습니다. 원본을 보관하세요.');
  }
  const review: ImportReview = {
    source,
    name: state.buildName,
    counts: [
      '트리 ' + version.replace('_', '.'),
      'Lv.' + state.level,
      '패시브 ' + normalized.allocatedNodeIds.length,
      '스킬 ' + state.skills.length,
      '활성 세트 ' + (state.activeWeaponSet ?? 1),
      '장비 ' + Object.values(state.gear).filter((item) => item.rawText || item.baseType).length,
    ].join(' · '),
    warnings: [...new Set(notes)],
  };
  return { review, state: normalized };
}

export function reviewGuide(guide: OfficialBuildGuide): ImportReview {
  const levels = [...(guide.skills ?? []), ...(guide.passives ?? []), ...(guide.inventory_slots ?? [])].flatMap(
    (row) => (typeof row === 'object' && row.level_interval ? [row.level_interval] : []),
  );
  return {
    name: guide.name,
    source: '.build 가이드',
    guide: true,
    counts:
      '패시브 ' +
      (guide.passives?.length ?? 0) +
      ' · 스킬 ' +
      (guide.skills?.length ?? 0) +
      ' · 장비 슬롯 ' +
      (guide.inventory_slots?.length ?? 0) +
      ' · 레벨 구간 ' +
      (guide.sourceFormat === 'ggg-v1'
        ? new Set(levels.map((l) => JSON.stringify(l))).size
        : guide.level_intervals.length),
    warnings: [
      '현재 가이드 편집 내용을 교체합니다. 빌드 슬롯은 그대로 유지됩니다.',
      ...(guide.sourceFormat !== 'ggg-v1'
        ? ['이전 편집기 형식입니다. 게임용으로 내보내면 구간별 설명이 v1 필드로 변환됩니다. 원본도 보관하세요.']
        : []),
    ],
  };
}

export function useImportReview() {
  const [pending, setPending] = useState<{ item: ImportReview; accept: () => void } | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pending && !ref.current?.open) ref.current?.showModal();
  }, [pending]);
  const requestReview = (item: ImportReview, accept: () => void) => setPending({ item, accept });
  const reviewDialog = pending && (
    <dialog
      ref={ref}
      className="panel import-review-dialog"
      aria-label="가져오기 미리보기"
      style={{
        width: 'min(540px,92vw)',
        color: 'var(--text-primary)',
        padding: 20,
        maxHeight: '80dvh',
        overflow: 'auto',
        overflowWrap: 'anywhere',
      }}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
          ref.current?.close();
        }
      }}
      onClose={() => setPending(null)}
    >
      <h2 className="panel-title">
        {pending.item.source} · {pending.item.name}
      </h2>
      <p>{pending.item.counts}</p>
      {!pending.item.guide && <p>새 슬롯에서 열고 저장하지 않은 기존 빌드도 보관합니다.</p>}
      {pending.item.warnings.length > 0 && (
        <ul>
          {pending.item.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'end', flexWrap: 'wrap' }}>
        <button type="button" className="btn" onClick={() => ref.current?.close()}>
          취소
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            const accept = pending.accept;
            setPending(null);
            ref.current?.close();
            accept();
          }}
        >
          {pending.item.guide ? '가이드 열기' : '새 슬롯에서 열기'}
        </button>
      </div>
    </dialog>
  );
  return { requestReview, reviewDialog };
}
