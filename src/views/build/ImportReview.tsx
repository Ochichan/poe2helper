import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfficialBuildGuide } from '../../data/buildData';
import type { Pob2BuildState } from '../../types/pob2';
import { exportPob2XmlDetailed } from '../../engine/pob2XmlCodec';
import {
  calculationVersionForPatchMode,
  loadFullPob2Bundle,
  type LoadedPob2Bundle,
} from '../../services/pob2DataLoader';
import { normalizePassiveVariantChoices } from '../../engine/passiveVariantChoices';
import { isEmptyGearSlot } from '../../engine/pobItemText';

export interface ImportReview {
  source: string;
  name: string;
  counts: string;
  warnings: string[];
  guide?: boolean;
  limitations?: string[];
}

export interface ImportReviewChoice {
  id: string;
  label: string;
  primary?: boolean;
  description?: string;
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
  const matchedClass = bundle.tree.classes.find((entry) => entry.id === normalized.classId);
  const automaticNodeIds = new Set([
    matchedClass?.startNodeId,
    matchedClass?.ascendancies.find((entry) => entry.id === normalized.ascendancyId)?.startNodeId,
  ].filter((id): id is string => Boolean(id)));
  const selectedPassiveCount = normalized.allocatedNodeIds.filter((id) => !automaticNodeIds.has(id)).length;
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
      matchedClass?.nameKo || normalized.classId,
      'Lv.' + state.level,
      '직접 선택 패시브 ' + selectedPassiveCount,
      automaticNodeIds.size > 0 ? '자동 시작점 ' + normalized.allocatedNodeIds.filter((id) => automaticNodeIds.has(id)).length : '',
      '스킬 ' + state.skills.length,
      '활성 세트 ' + (state.activeWeaponSet ?? 1),
      '실제 장비 ' + Object.values(state.gear).filter((item) => !isEmptyGearSlot(item)).length,
    ].filter(Boolean).join(' · '),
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
      ' · 장비 안내 ' +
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
  const [pending, setPending] = useState<{
    item: ImportReview;
    choices: ImportReviewChoice[];
    settle: (choiceId: string | null) => void;
  } | null>(null);
  const pendingRef = useRef<typeof pending>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const closingChoice = useRef<string | null>(null);
  const replacePending = useCallback((next: typeof pending) => {
    pendingRef.current?.settle(null);
    pendingRef.current = next;
    setPending(next);
  }, []);
  useEffect(() => () => {
    const current = pendingRef.current;
    pendingRef.current = null;
    current?.settle(null);
  }, []);
  useEffect(() => {
    if (pending && !ref.current?.open) ref.current?.showModal();
  }, [pending]);
  const requestReview = (item: ImportReview, accept: () => void) =>
    replacePending({
      item,
      choices: [{ id: 'accept', label: item.guide ? '가이드 열기' : '새 슬롯에서 열기', primary: true }],
      settle: (choiceId) => {
        if (choiceId === 'accept') accept();
      },
    });
  const requestReviewChoice = (item: ImportReview, choices: ImportReviewChoice[]) =>
    new Promise<string | null>((resolve) => replacePending({ item, choices, settle: resolve }));
  const settle = (choiceId: string | null) => {
    const finish = pendingRef.current?.settle;
    pendingRef.current = null;
    setPending(null);
    finish?.(choiceId);
  };
  const cancelReview = useCallback(() => {
    closingChoice.current = null;
    if (ref.current?.open) ref.current.close();
    else {
      const finish = pendingRef.current?.settle;
      pendingRef.current = null;
      setPending(null);
      finish?.(null);
    }
  }, []);
  const closeWith = (choiceId: string | null) => {
    closingChoice.current = choiceId;
    ref.current?.close();
  };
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
      onClose={() => {
        const choice = closingChoice.current;
        closingChoice.current = null;
        if (pending) settle(choice);
      }}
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
      {pending.item.limitations && pending.item.limitations.length > 0 && (
        <div className="a2ui-alert a2ui-alert-gold" data-testid="import-limitations">
          <strong>형식 제한</strong>
          <ul>
            {pending.item.limitations.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'end', flexWrap: 'wrap' }}>
        <button type="button" className="btn" onClick={() => closeWith(null)} data-testid="import-review-cancel">
          취소
        </button>
        {pending.choices.map((choice) => (
          <button
            key={choice.id}
            type="button"
            className={choice.primary ? 'btn btn-primary' : 'btn'}
            title={choice.description}
            data-testid={`import-review-${choice.id}`}
            onClick={() => closeWith(choice.id)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </dialog>
  );
  return { requestReview, requestReviewChoice, cancelReview, reviewDialog };
}
