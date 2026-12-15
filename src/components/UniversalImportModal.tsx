import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  CheckCircle2,
  FileCode2,
  FolderOpen,
  Link2,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { BUILD_PRESETS } from '../data/buildPresets';
import { parseBuildGuide } from '../engine/guideImportEngine';
import { officialGuideFromImport, workstationFromGuide } from '../engine/guideExport';
import { importOfficialCharacterJson } from '../engine/officialCharacterImport';
import { importUniversalBuildCode } from '../engine/pob2XmlCodec';
import {
  buildStateFromOfficialBuild,
  classifyDroppedOrPastedInput,
  parseOfficialBuildJsonTolerant,
} from '../engine/universalImport';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { fetchGuidePage } from '../services/guidePage';
import { reviseGuide, readGuideProgress, saveGuideProgress } from '../services/guideProgress';
import {
  calculationVersionForPatchMode,
  loadCraftDb,
  loadFullPob2Bundle,
} from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { useDismiss } from './useDismiss';

export const IMPORTED_FILTER_EVENT = 'wl:imported-filter';

interface UniversalImportModalProps {
  store: AppStore;
  open: boolean;
  onClose: () => void;
  initialText?: string;
}

const ACCEPTED_FILE_EXTENSIONS = '.build,.xml,.json,.wlp2,.txt,.filter';

export type ImportOutcome = { ok: true } | { ok: false; error: string };

export function useUniversalImporter(store: AppStore) {
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string>('');
  const [errorText, setErrorText] = useState<string | null>(null);

  const fail = useCallback((message: string): ImportOutcome => {
    setErrorText(message);
    return { ok: false, error: message };
  }, []);

  const runImport = useCallback(
    async (rawText: string, fileName?: string): Promise<ImportOutcome> => {
      const text = rawText.trim();
      if (!text) {
        return fail('붙여넣은 내용이나 파일이 비어 있습니다.');
      }
      setBusy(true);
      setErrorText(null);
      try {
        const classified = classifyDroppedOrPastedInput({ text, fileName });
        setStatusText(`${classified.labelKo} 인식됨 — 변환하는 중…`);

        const version = calculationVersionForPatchMode(
          store.pob2State.patchMode,
          store.pob2State.treeVersion,
        );

        // 1. Item text -> Appraisal view
        if (classified.kind === 'item_text') {
          store.ingestClipboardItem(text);
          store.setReforgeSubTab('appraise');
          store.setActiveView('reforge');
          return { ok: true };
        }

        // 2. Loot Filter (.filter) -> Filter Studio inside Regex/Filter view
        if (classified.kind === 'loot_filter') {
          try {
            window.sessionStorage.setItem('wl.pendingFilterImport', JSON.stringify({ name: fileName ?? 'imported.filter', content: text }));
          } catch {
            // Fallback to event only.
          }
          store.setActiveView('regex');
          window.setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent(IMPORTED_FILTER_EVENT, {
                detail: { name: fileName ?? 'imported.filter', content: text },
              }),
            );
          }, 80);
          store.pushToast('jade', '아이템 필터 불러오기 완료', `${fileName ?? '필터 텍스트'}를 필터 편집기로 보냈습니다.`);
          return { ok: true };
        }

        // 3. Official or 3rd-party `.build` file -> BOTH playable character build AND .build guide!
        if (classified.kind === 'official_build') {
          const parsed = parseOfficialBuildJsonTolerant(text, fileName);
          if (!parsed) {
            return fail('이 .build 파일에서 빌드 구성을 찾지 못했습니다. JSON 형식인지 확인해 주세요.');
          }
          // Load bundle & convert BEFORE replacing the active official guide so a failed load leaves prior state untouched.
          const bundle = store.pob2Bundle ?? (await loadFullPob2Bundle(version));
          const converted = buildStateFromOfficialBuild(parsed.guide, bundle);
          const allWarnings = [...parsed.warnings, ...converted.warnings];
          store.setOfficialBuildGuide(parsed.guide);
          store.createBlankBuildInVault(converted.state.buildName, converted.state);
          store.setBuildSubTab('tree');
          store.setActiveView('build');
          store.pushToast(
            allWarnings.length > 0 ? 'gold' : 'jade',
            `.build 파일 바로 열기 완료 · ${parsed.guide.name}`,
            `패시브 ${converted.matchedPassives}개 · 스킬 ${converted.matchedSkills}개 적용${
              allWarnings.length > 0 ? ` (${allWarnings[0]})` : ''
            }`,
          );
          return { ok: true };
        }

        // 4. GGG Official Character JSON
        if (classified.kind === 'official_character_json') {
          const bundle = store.pob2Bundle ?? (await loadFullPob2Bundle(version));
          const result = await importOfficialCharacterJson(text, bundle);
          store.createBlankBuildInVault(result.source.name, result.state);
          store.setBuildSubTab('tree');
          store.setActiveView('build');
          store.pushToast(
            'jade',
            `내 캐릭터 불러오기 완료 · ${result.source.name}`,
            `Lv.${result.source.level} ${result.source.className} 빌드를 보관함에 저장했습니다.`,
          );
          return { ok: true };
        }

        // 5. External Build Guide URL (Mobalytics /ko/ + variant, Maxroll, poe.ninja, poe2db)
        if (classified.kind === 'external_guide_url') {
          const hints = classified.hints;
          setStatusText(`${hints?.hostLabel ?? '해외 사이트'}에서 빌드 페이지를 읽는 중…`);
          let html: string;
          try {
            html = await fetchGuidePage(text);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return fail(msg);
          }
          const [bundle, db] = await Promise.all([loadFullPob2Bundle(version), loadCraftDb(version)]);
          const guide = parseBuildGuide(html, bundle, db);
          if (hints?.slugTitle && (!guide.title || guide.title.length < 3)) {
            guide.title = hints.slugTitle;
          }
          const nextProgress = reviseGuide(readGuideProgress(), guide, text);
          try {
            saveGuideProgress(nextProgress);
          } catch {
            // Keep session-only.
          }

          // Auto-select variant stage if URL carried a variant hint (e.g. Mobalytics activeVariantId)
          const variantNeedle = hints?.variantId?.toLowerCase().replace(/[-_]+/g, ' ') ?? '';
          const matchedStage =
            (variantNeedle
              ? guide.stages.find(
                  (s) =>
                    s.id.toLowerCase().includes(variantNeedle) ||
                    s.title.toLowerCase().replace(/[-_]+/g, ' ').includes(variantNeedle),
                )
              : undefined) ??
            guide.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ??
            guide.stages[0];

          const resolvedClassId = guide.classId ?? store.pob2State.classId;
          const official = officialGuideFromImport(guide, resolvedClassId, '', bundle.gems.guideGemIds);
          store.setOfficialBuildGuide(official);

          const wsState = matchedStage ? workstationFromGuide(guide, matchedStage.id, resolvedClassId, bundle) : null;
          if (wsState) {
            const withWeaponSet = hints?.weaponSet ? { ...wsState, activeWeaponSet: hints.weaponSet } : wsState;
            store.createBlankBuildInVault(withWeaponSet.buildName, withWeaponSet);
            store.setBuildSubTab('tree');
            store.setActiveView('build');
            store.pushToast(
              'jade',
              `${hints?.hostLabel ?? '해외'} 빌드 가져오기 완료 · ${guide.title}`,
              `${matchedStage?.title ?? '전체 구간'}${hints?.weaponSet ? ` · 무기 세트 ${hints.weaponSet}` : ''} 기준으로 내 빌드에 열었습니다.`,
            );
          } else {
            store.setBuildSubTab('guide');
            store.setActiveView('build');
            store.pushToast(
              'gold',
              `${hints?.hostLabel ?? '해외'} 가이드 분석 완료 · ${guide.title}`,
              '가이드 탭에서 스킬과 패시브 체크리스트를 바로 따라갈 수 있습니다.',
            );
          }
          return { ok: true };
        }

        // 6. pobb.in / Wraeclast short link / PoB2 XML / WLP2 code
        if (classified.kind === 'pobb_or_share_url' || classified.kind === 'pob2_code_or_xml') {
          const resolved = await resolveBuildImportInput(text, store.serverUrl);
          if (!resolved.ok) {
            return fail(resolved.error);
          }
          const bundle = store.pob2Bundle ?? (await loadFullPob2Bundle(version));
          const imported = await importUniversalBuildCode(resolved.codeText, bundle);
          if (!imported) {
            return fail('빌드 코드를 읽지 못했습니다. 코드 전체가 복사되었는지 확인해 주세요.');
          }
          store.createBlankBuildInVault(imported.state.buildName, imported.state);
          store.setBuildSubTab('tree');
          store.setActiveView('build');
          store.pushToast(
            'jade',
            `빌드 불러오기 완료 · ${imported.state.buildName}`,
            `${resolved.sourceLabel}에서 트리·스킬·장비를 바로 열었습니다.`,
          );
          return { ok: true };
        }

        // 7. Pasted guide prose / HTML / Markdown
        if (classified.kind === 'guide_text') {
          const [bundle, db] = await Promise.all([loadFullPob2Bundle(version), loadCraftDb(version)]);
          const guide = parseBuildGuide(text, bundle, db);
          const nextProgress = reviseGuide(readGuideProgress(), guide, '');
          try {
            saveGuideProgress(nextProgress);
          } catch {
            // Session only.
          }
          const resolvedClassId = guide.classId ?? store.pob2State.classId;
          store.setOfficialBuildGuide(officialGuideFromImport(guide, resolvedClassId, '', bundle.gems.guideGemIds));
          const stage = guide.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ?? guide.stages[0];
          const wsState = stage ? workstationFromGuide(guide, stage.id, resolvedClassId, bundle) : null;
          if (wsState) {
            store.createBlankBuildInVault(wsState.buildName, wsState);
            store.setBuildSubTab('tree');
          } else {
            store.setBuildSubTab('guide');
          }
          store.setActiveView('build');
          store.pushToast('jade', `가이드 분석 완료 · ${guide.title}`, '빌드와 가이드 체크리스트에 반영했습니다.');
          return { ok: true };
        }

        return fail(
          '인식할 수 없는 형식입니다. Mobalytics/Maxroll/pobb.in 링크, .build 파일, PoB2 코드, 아이템 복사 원문, 또는 .filter 파일을 넣어 주세요.',
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : '파일이나 링크를 읽는 중 문제가 생겼습니다.');
      } finally {
        setBusy(false);
        setStatusText('');
      }
    },
    [fail, store],
  );

  const importFile = useCallback(
    async (file: File): Promise<ImportOutcome> => {
      if (file.size > 5 * 1024 * 1024) {
        return fail('5MB 이하의 파일만 불러올 수 있습니다.');
      }
      const text = await file.text();
      return runImport(text, file.name);
    },
    [fail, runImport],
  );

  return { busy, statusText, errorText, setErrorText, runImport, importFile };
}

/** Global window-wide drag-and-drop overlay so dropping `.build`, `.xml`, `.json`, `.filter` works anywhere. */
export function GlobalFileDropZone({ store }: { store: AppStore }) {
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const importer = useUniversalImporter(store);

  useEffect(() => {
    const resetDragState = () => {
      dragDepth.current = 0;
      setDragging(false);
    };
    const onDragEnter = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const onDragOver = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const onDrop = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      resetDragState();
      const file = e.dataTransfer.files[0];
      if (file) {
        void importer.importFile(file).then((outcome) => {
          if (!outcome.ok) {
            store.pushToast('crimson', '파일 인식 실패', outcome.error);
          }
        });
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    // Capture-phase drop always clears overlay state even when a local dropzone calls stopPropagation().
    window.addEventListener('drop', resetDragState, true);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', resetDragState);
    window.addEventListener('blur', resetDragState);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', resetDragState, true);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDragState);
      window.removeEventListener('blur', resetDragState);
    };
  }, [importer, store]);

  if (!dragging) return null;

  return (
    <div className="global-drop-overlay" role="status" aria-live="polite">
      <div className="global-drop-card">
        <Upload size={34} style={{ color: 'var(--gold)' }} />
        <strong style={{ fontSize: 18 }}>파일을 여기에 놓으세요</strong>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13.5 }}>
          <code>.build</code> · PoB2 <code>.xml</code> · <code>.wlp2</code> · 캐릭터 <code>.json</code> · <code>.filter</code> 파일을 자동으로 인식해 바로 엽니다.
        </p>
      </div>
    </div>
  );
}

export function UniversalImportModal({ store, open, onClose, initialText = '' }: UniversalImportModalProps) {
  const [draft, setDraft] = useState(initialText);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importer = useUniversalImporter(store);

  useDismiss(open && !importer.busy, onClose, null);

  useEffect(() => {
    if (open) {
      setDraft(initialText);
      importer.setErrorText(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialText]);

  const detected = useMemo(
    () => (draft.trim() ? classifyDroppedOrPastedInput({ text: draft }) : null),
    [draft],
  );

  if (!open) return null;

  const handleDropInside = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void importer.importFile(file).then((outcome) => {
        if (outcome.ok) onClose();
      });
    }
  };

  const handleSubmit = async () => {
    const outcome = await importer.runImport(draft);
    if (outcome.ok) onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="빌드 · 파일 바로 가져오기"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !importer.busy) onClose();
      }}
    >
      <div className="modal-card universal-import-modal">
        <div className="panel-header">
          <h2 className="panel-title">
            <Upload size={15} style={{ color: 'var(--gold)' }} />
            빌드 · 파일 바로 가져오기
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="가져오기 창 닫기"
            disabled={importer.busy}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            형식을 고를 필요 없이 <strong>해외 빌드 링크</strong>를 붙여넣거나 <strong>내 캐릭터 <code>.build</code> 파일</strong>을 끌어다 놓으면 자동으로 인식해 바로 열어줍니다.
          </p>

          <div
            className={`dropzone-box ${dragOver ? 'is-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDropInside}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            aria-label="빌드 또는 필터 파일 선택하거나 끌어다 놓기"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <FolderOpen size={22} style={{ color: 'var(--gold)' }} />
            <div>
              <strong>파일을 여기로 끌어다 놓거나 클릭해 선택하세요</strong>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                지원: 인게임·외부 툴 <code>.build</code> · PoB2 <code>.xml</code> · <code>.wlp2</code> · 캐릭터 <code>.json</code> · 아이템 <code>.filter</code>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_FILE_EXTENSIONS}
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) {
                  void importer.importFile(file).then((outcome) => {
                    if (outcome.ok) onClose();
                  });
                }
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="universal-import-input" style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Link2 size={13} style={{ color: 'var(--gold)' }} />
              링크 · 코드 · 아이템 원문 붙여넣기
            </label>
            <textarea
              id="universal-import-input"
              className="textarea"
              rows={3}
              placeholder="예: https://mobalytics.gg/ko/poe-2/builds/... , https://maxroll.gg/poe2/... , https://pobb.in/... , PoB2 코드, 아이템 Ctrl+C 원문"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />

            {detected && detected.kind !== 'unknown' && (
              <div className="detected-pill-row" role="status">
                <CheckCircle2 size={14} style={{ color: 'var(--jade)', flexShrink: 0 }} />
                <span>
                  자동 감지: <strong>{detected.labelKo}</strong>
                  {detected.hints?.weaponSet ? ` · 무기 세트 ${detected.hints.weaponSet}` : ''}
                  {detected.hints?.variantId ? ` · 변형(${detected.hints.variantId})` : ''}
                </span>
              </div>
            )}
          </div>

          {importer.errorText && (
            <div className="a2ui-alert a2ui-alert-crimson" role="alert" style={{ fontSize: 12.5 }}>
              {importer.errorText}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {importer.busy ? importer.statusText || '분석 중…' : '앱 화면 어디든 파일을 끌어다 놓아도 바로 열립니다.'}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" disabled={importer.busy} onClick={onClose}>
                닫기
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={importer.busy || !draft.trim()}
                onClick={() => void handleSubmit()}
              >
                {importer.busy ? <Loader2 size={14} className="spin" /> : <FileCode2 size={14} />}
                {importer.busy ? '불러오는 중…' : '자동 인식해 바로 열기'}
              </button>
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Sparkles size={12} style={{ color: 'var(--gold)' }} />
              링크나 파일이 없다면? 1.0 인기 스타터로 1클릭 시작
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              {BUILD_PRESETS.slice(0, 4).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="sub-card starter-pick-card"
                  onClick={() => {
                    if (store.applyBuildPreset(preset.id)) {
                      store.setBuildSubTab('tree');
                      store.setActiveView('build');
                      onClose();
                    }
                  }}
                >
                  <strong style={{ fontSize: 13 }}>{preset.nameKo}</strong>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{preset.taglineKo}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
