import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  FileCode2,
  FolderOpen,
  Link2,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { BUILD_PRESETS } from '../data/buildPresets';
import {
  extractEmbeddedBuildLinks,
  isDirectEmbeddedBuildLink,
  isPlannerEmbeddedBuildLink,
  parseBuildGuide,
} from '../engine/guideImportEngine';
import { officialGuideFromImport, workstationFromGuide } from '../engine/guideExport';
import { CharacterUploadCancelled, importOfficialCharacterJson, MAX_OFFICIAL_CHARACTER_JSON_BYTES } from '../engine/officialCharacterImport';
import { detectPoe1PobInput, importUniversalBuildCode, inspectPob2TreeVersionInput } from '../engine/pob2XmlCodec';
import { describePob2NodeMeanings, describePob2TreeCandidate, inspectOfficialCharacterTreeEvidence } from '../engine/pob2TreeVersions';
import {
  buildStateFromOfficialBuild,
  classifyDroppedOrPastedInput,
  needsRelease10BundleForText,
  parseMaxrollPlannerJson,
  parseOfficialBuildJsonTolerant,
  readDroppedTextFile,
  resolveOfficialBuildTreeVersion,
} from '../engine/universalImport';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { fetchGuidePage, hasConfiguredSquadServer, isGuideAuthRequiredError } from '../services/guidePage';
import { reviseGuide, readGuideProgress, saveGuideProgress } from '../services/guideProgress';
import { isAllowedPoe2SiteUrl, openAllowedExternalUrl } from '../services/aiBridge';
import { readClipboard } from '../services/nativeBridge';
import {
  calculationVersionForPatchMode,
  loadCraftDb,
  loadFullPob2Bundle,
} from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { isImeComposing } from '../utils/ime';
import { requestRegexWorkspace } from './onboardingGuides';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';
import { reviewBuild, reviewFilter, useImportReview } from '../views/build/ImportReview';

export const IMPORTED_FILTER_EVENT = 'wl:imported-filter';
export const OPEN_UNIVERSAL_IMPORT_EVENT = 'wl:open-universal-import';
export const GUIDE_PROGRESS_UPDATED_EVENT = 'wl:guide-progress-updated';

export interface PendingFilterImport {
  importId?: string;
  name: string;
  content: string;
}

export interface OpenUniversalImportDetail {
  text?: string;
  error?: string | null;
  requiresAuth?: boolean;
}

let pendingFilterInMemory: PendingFilterImport | null = null;
let filterImportSeq = 0;
let pendingAuthImportText: string | null = null;
let activeImportController: AbortController | null = null;

function nextFilterImportId(): string {
  filterImportSeq += 1;
  return `flt-${Date.now()}-${filterImportSeq}`;
}

function safeFileNameFromUrl(rawUrl: string): string | undefined {
  if (!/^https?:\/\//i.test(rawUrl)) return undefined;
  const tail = rawUrl.split(/[?#]/)[0].split('/').pop() ?? '';
  if (!tail) return undefined;
  try {
    return decodeURIComponent(tail) || undefined;
  } catch {
    return tail || undefined;
  }
}

export function stashPendingAuthImport(text: string): void {
  const trimmed = text.trim();
  pendingAuthImportText = trimmed || null;
}

export function hasPendingAuthImport(): boolean {
  return Boolean(pendingAuthImportText);
}

export function consumePendingAuthImport(): string | null {
  const next = pendingAuthImportText;
  pendingAuthImportText = null;
  return next;
}

export function clearPendingAuthImport(): void {
  pendingAuthImportText = null;
}

export function hasPendingFilterImport(): boolean {
  if (pendingFilterInMemory) return true;
  try {
    return Boolean(window.sessionStorage.getItem('wl.pendingFilterImport'));
  } catch {
    return false;
  }
}

export function consumePendingFilterImport(): PendingFilterImport | null {
  if (pendingFilterInMemory) {
    const item = pendingFilterInMemory;
    pendingFilterInMemory = null;
    try {
      window.sessionStorage.removeItem('wl.pendingFilterImport');
    } catch {
      // Ignore storage error.
    }
    return item;
  }
  try {
    const raw = window.sessionStorage.getItem('wl.pendingFilterImport');
    if (!raw) return null;
    window.sessionStorage.removeItem('wl.pendingFilterImport');
    const parsed = JSON.parse(raw) as { importId?: string; name?: string; content?: string };
    if (parsed.content) {
      return {
        ...(parsed.importId ? { importId: parsed.importId } : {}),
        name: parsed.name ?? 'imported.filter',
        content: parsed.content,
      };
    }
  } catch {
    // Ignore storage error.
  }
  return null;
}

function firstUriFromDataTransfer(dt: DataTransfer | null): string | null {
  if (!dt) return null;
  const uriList = dt.getData('text/uri-list') || '';
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^https?:\/\//i.test(line)) return line;
  }
  const plain = (dt.getData('text/plain') || '').trim();
  return /^https?:\/\//i.test(plain) ? plain : null;
}

interface UniversalImportModalProps {
  store: AppStore;
  open: boolean;
  onClose: () => void;
  initialText?: string;
  initialError?: string | null;
  initialRequiresAuth?: boolean;
}

const ACCEPTED_FILE_EXTENSIONS = '.build,.xml,.json,.wlp2,.pob,.txt,.filter,.html,.htm,.md';
export const MAX_IMPORT_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_BATCH_IMPORT_FILES = 12;
function guideReplacementWarning(isDemo: boolean) {
  return isDemo
    ? '계속하면 연습을 끝내고 원래 빌드로 돌아가서 가이드 편집 내용을 교체합니다. 취소하면 계속 연습할 수 있습니다.'
    : '계속하면 현재 가이드 편집 내용을 교체합니다. 가이드만 열기는 빌드 슬롯과 계산 중인 빌드는 유지합니다.';
}

function officialCharacterSizeError(file: File, text: string): string | null {
  if (file.size <= MAX_OFFICIAL_CHARACTER_JSON_BYTES) return null;
  return classifyDroppedOrPastedInput({ text, fileName: file.name }).kind === 'official_character_json'
    ? '공식 캐릭터 JSON은 4MB 이하만 불러올 수 있습니다. 필요한 캐릭터 한 명의 데이터만 다시 내보내 주세요.'
    : null;
}

function maximumFileSizeError(file: File): string | null {
  if (file.size <= MAX_IMPORT_FILE_BYTES) return null;
  return file.name.toLowerCase().endsWith('.json')
    ? '공식 캐릭터 JSON은 4MB, 그 외 JSON은 8MB 이하만 불러올 수 있습니다.'
    : '이 형식은 파일당 8MB 이하만 불러올 수 있습니다.';
}

export function formatBatchImportSummary(
  succeededNames: string[],
  failures: Array<{ name: string; error: string }>,
  unprocessedNames: string[],
): string {
  const successList = succeededNames.length > 0 ? ` · 성공 목록: ${succeededNames.join(', ')}` : '';
  const failureList = failures.length > 0
    ? ` · 실패 목록: ${failures.map((entry) => `${entry.name} — ${entry.error}`).join(' / ')}`
    : '';
  const pendingList = unprocessedNames.length > 0 ? ` · 미처리 목록: ${unprocessedNames.join(', ')}` : '';
  return `${succeededNames.length}개 성공 · ${failures.length}개 실패 · ${unprocessedNames.length}개 미처리${successList}${failureList}${pendingList}`;
}

export type ImportOutcome =
  | { ok: true }
  | {
      ok: false;
      error: string;
      requiresAuth?: boolean;
      retryText?: string;
      retryFiles?: File[];
      batchSummary?: string;
      cancelled?: true;
    };

const CANCELLED_IMPORT_OUTCOME: ImportOutcome = {
  ok: false,
  error: '가져오기를 취소했습니다.',
  cancelled: true,
};

const VAULT_FULL_IMPORT_ERROR =
  '빌드 보관함(최대 50개)이 가득 차서 새 빌드를 저장하지 못했습니다. 기존 빌드를 정리한 뒤 다시 시도해 주세요.';

export interface ImportRunOptions {
  disallowLootFilter?: boolean;
  forceOfficialBuild?: boolean;
}

interface SharedImportState {
  busy: boolean;
  statusText: string;
  retryFiles: File[];
}

const sharedImportState: SharedImportState = { busy: false, statusText: '', retryFiles: [] };
const sharedImportListeners = new Set<(state: SharedImportState) => void>();

function updateSharedImportState(patch: Partial<SharedImportState>) {
  if (patch.busy !== undefined) sharedImportState.busy = patch.busy;
  if (patch.statusText !== undefined) sharedImportState.statusText = patch.statusText;
  if (patch.retryFiles !== undefined) sharedImportState.retryFiles = patch.retryFiles;
  const snapshot: SharedImportState = {
    busy: sharedImportState.busy,
    statusText: sharedImportState.statusText,
    retryFiles: sharedImportState.retryFiles,
  };
  for (const listener of sharedImportListeners) {
    listener(snapshot);
  }
}

export function useUniversalImporter(store: AppStore) {
  const [busy, setBusy] = useState(sharedImportState.busy);
  const [statusText, setStatusText] = useState<string>(sharedImportState.statusText);
  const [retryFiles, setRetryFiles] = useState<File[]>(sharedImportState.retryFiles);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState<boolean>(false);
  const { requestReviewChoice, confirmCharacterUpload, cancelReview, reviewDialog } = useImportReview();

  useEffect(() => {
    const sync = (next: SharedImportState) => {
      setBusy(next.busy);
      setStatusText(next.statusText);
      setRetryFiles(next.retryFiles);
    };
    sharedImportListeners.add(sync);
    sync({ busy: sharedImportState.busy, statusText: sharedImportState.statusText, retryFiles: sharedImportState.retryFiles });
    return () => {
      sharedImportListeners.delete(sync);
    };
  }, []);

  const fail = useCallback(
    (message: string, authRequired = false, retryText?: string): ImportOutcome => {
      setErrorText(message);
      setRequiresAuth(authRequired);
      return {
        ok: false,
        error: message,
        ...(authRequired ? { requiresAuth: true } : {}),
        ...(retryText ? { retryText } : {}),
      };
    },
    [],
  );

  const cancelImport = useCallback(() => {
    cancelReview();
    if (activeImportController) {
      activeImportController.abort();
      activeImportController = null;
    }
    updateSharedImportState({ busy: false, statusText: '' });
    setErrorText(null);
    setRequiresAuth(false);
  }, [cancelReview]);

  const executeImport = useCallback(
    async (
      rawText: string,
      fileName?: string,
      depth = 0,
      options?: ImportRunOptions,
      signal?: AbortSignal,
    ): Promise<ImportOutcome> => {
      if (signal?.aborted) {
        return CANCELLED_IMPORT_OUTCOME;
      }
      if (depth > 2) {
        return fail('중첩된 가져오기 요청을 처리할 수 없습니다. 원본 파일이나 코드를 직접 붙여넣어 주세요.');
      }
      const text = rawText.trim();
      if (!text) {
        return fail('붙여넣은 내용이나 파일이 비어 있습니다.');
      }
      const retrySnippet = text.length <= 2048 ? text : undefined;
      setErrorText(null);
      setRequiresAuth(false);
      try {
        const classified = options?.forceOfficialBuild
          ? { kind: 'official_build' as const, labelKo: '.build 빌드 파일' }
          : classifyDroppedOrPastedInput({ text, fileName });
        const retryHint = classified.extractedUrl ?? retrySnippet;
        updateSharedImportState({ statusText: `${classified.labelKo} 인식됨 — 변환하는 중…` });

        // Exit demo preview before saving a real imported build/character/guide/filter so edits persist cleanly.
        const exitDemoBeforeRealImport = () => {
          if (store.isDemoDataActive) store.clearDemoData();
        };
        const saveImportedBuildToVault = (nameKo: string, state: Parameters<typeof store.createBlankBuildInVault>[1]) => {
          if (!store.canCreateBuildInVault()) return null;
          exitDemoBeforeRealImport();
          return store.createBlankBuildInVault(nameKo, state);
        };

        const version = calculationVersionForPatchMode(
          store.pob2State.patchMode,
          store.pob2State.treeVersion,
        );
        const bundleForPob2Input = async (code: string, source: string) => {
          const inspection = await inspectPob2TreeVersionInput(code);
          if (!inspection?.ambiguous) {
            return {
              bundle: store.pob2Bundle ?? (await loadFullPob2Bundle(version)),
              selectionWarning: null as string | null,
            };
          }
          const [legacy, release] = await Promise.all([
            loadFullPob2Bundle('0_5'),
            loadFullPob2Bundle('1_0'),
          ]);
          if (signal?.aborted) return null;
          const selected = await requestReviewChoice(
            {
              source: `${source} 트리 버전 확인`,
              name: inspection.title,
              guide: true,
              counts: `활성 트리 ${inspection.activeSpecIndex + 1}/${Math.max(inspection.specCount, 1)} · treeVersion 표시 없음`,
              warnings: [
                '같은 패시브 숫자 ID도 버전에 따라 뜻이 달라 자동 변환하지 않습니다. 원본 빌드가 사용한 트리를 선택하세요.',
                describePob2TreeCandidate(inspection, '0_5', legacy, release),
                describePob2TreeCandidate(inspection, '1_0', release, legacy),
              ],
            },
            [
              { id: '0_5', label: '0.5 의미로 가져오기', primary: version === '0_5' },
              { id: '1_0', label: '1.0 의미로 가져오기', primary: version === '1_0' },
            ],
          );
          if (!selected || signal?.aborted) return null;
          const selectedVersion = selected as '0_5' | '1_0';
          return {
            bundle: selectedVersion === '1_0' ? release : legacy,
            selectionWarning: `treeVersion이 없어 사용자가 ${selectedVersion.replace('_', '.')} 트리 의미를 선택했습니다.`,
          };
        };

        // 1. Item text -> Appraisal view
        if (classified.kind === 'item_text') {
          store.ingestClipboardItem(text);
          store.setReforgeSubTab('appraise');
          store.setActiveView('reforge');
          return { ok: true };
        }

        // 2. Loot Filter (.filter) -> Filter Studio inside Regex/Filter view
        if (classified.kind === 'loot_filter') {
          if (options?.disallowLootFilter) {
            return { ok: false, error: '빌드 가이드 안의 아이템 필터 링크는 건너뜁니다.' };
          }
          const draft = reviewFilter(text, fileName ?? 'imported.filter');
          const choice = await requestReviewChoice(draft.review, draft.choices);
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const payload: PendingFilterImport = {
            importId: nextFilterImportId(),
            name: fileName ?? 'imported.filter',
            content: text,
          };
          pendingFilterInMemory = payload;
          try {
            window.sessionStorage.setItem('wl.pendingFilterImport', JSON.stringify(payload));
          } catch {
            // In-memory slot already guarantees delivery on lazy mount.
          }
          store.setActiveView('regex');
          window.setTimeout(() => {
            if (pendingFilterInMemory === payload) {
              window.dispatchEvent(new CustomEvent(IMPORTED_FILTER_EVENT, { detail: payload }));
            }
          }, 80);
          return { ok: true };
        }

        // 3. Official or 3rd-party `.build` file -> BOTH playable character build AND .build guide!
        if (classified.kind === 'official_build') {
          const parsed = parseOfficialBuildJsonTolerant(text, fileName);
          if (!parsed) {
            return fail('이 .build 파일에서 빌드 구성을 찾지 못했습니다. JSON 형식인지 확인해 주세요.');
          }
          // Auto-upgrade to 1.0 bundle when the .build targets 1.0 launch classes/ascendancies.
          const treeResolution = resolveOfficialBuildTreeVersion(parsed.guide, version);
          let targetVersion = treeResolution.version;
          if (treeResolution.ambiguous) {
            const selectedTree = await requestReviewChoice(
              {
                source: '.build 트리 확인',
                name: parsed.guide.name,
                guide: true,
                counts: `현재 트리 ${version.replace('_', '.')} · 파일 형식 버전 ${parsed.guide.version || '표시 없음'}`,
                warnings: [treeResolution.reasonKo],
              },
              [
                { id: '0_5', label: '0.5 트리로 확인', primary: version === '0_5' },
                { id: '1_0', label: '1.0 트리로 확인', primary: version === '1_0' },
              ],
            );
            if (!selectedTree || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            targetVersion = selectedTree as '0_5' | '1_0';
          }
          // Load bundle & convert BEFORE replacing the active official guide so a failed load leaves prior state untouched.
          const bundle =
            store.pob2Bundle && store.pob2Bundle.tree.version === targetVersion
              ? store.pob2Bundle
              : await loadFullPob2Bundle(targetVersion);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const converted = buildStateFromOfficialBuild(parsed.guide, bundle);
          const allWarnings = [
            ...parsed.warnings,
            ...converted.warnings,
            treeResolution.ambiguous
              ? `사용자가 ${targetVersion.replace('_', '.')} 트리를 선택했습니다.`
              : treeResolution.reasonKo,
            guideReplacementWarning(store.isDemoDataActive),
          ];
          const draft = await reviewBuild('.build 파일', converted.state, allWarnings, bundle);
          const choice = await requestReviewChoice(
            {
              ...draft.review,
              guide: true,
              limitations: [
                '장비 안내문은 실제 장착품으로 계산하거나 다시 내보내지 않습니다.',
                '원본에 구조화된 스킬·장비만 계산과 내보내기에 포함됩니다.',
              ],
            },
            [
              { id: 'guide', label: '가이드만 열기', description: '현재 가이드 편집 내용은 교체하지만 빌드 보관함과 계산 중인 빌드는 바꾸지 않습니다.' },
              { id: 'build', label: '새 빌드로 열기', primary: true, description: '새 보관함 슬롯을 만들고 계산 화면에서 엽니다.' },
            ],
          );
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          if (choice === 'build') {
            const slotId = saveImportedBuildToVault(converted.state.buildName, converted.state);
            if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
          } else {
            exitDemoBeforeRealImport();
          }
          store.setOfficialBuildGuide(parsed.guide);
          store.setBuildSubTab(choice === 'guide' || converted.isGuideOnly ? 'guide' : 'tree');
          store.setActiveView('build');
          if (choice === 'guide' || converted.isGuideOnly) {
            store.pushToast(
              'jade',
              `육성 가이드 .build 열기 완료 · ${parsed.guide.name}`,
              `${converted.intervalCount}개 레벨 구간 가이드를 열었습니다. 단계별 스킬·장비 안내를 바로 확인하세요.`,
            );
          } else {
            store.pushToast(
              allWarnings.length > 0 ? 'gold' : 'jade',
              `.build 파일 바로 열기 완료 · ${parsed.guide.name}`,
              `패시브 ${converted.matchedPassives}개 · 스킬 ${converted.matchedSkills}개 적용${
                allWarnings.length > 0 ? ` (${allWarnings[0]})` : ''
              }`,
            );
          }
          return { ok: true };
        }

        // 4. GGG Official Character JSON
        if (classified.kind === 'official_character_json') {
          const treeEvidence = inspectOfficialCharacterTreeEvidence(text);
          const wantsRelease10 = needsRelease10BundleForText(treeEvidence.className);
          let targetVersion = treeEvidence.explicitVersion ?? (wantsRelease10 ? '1_0' : null);
          let bundle = targetVersion && store.pob2Bundle?.tree.version === targetVersion ? store.pob2Bundle : null;
          if (!targetVersion) {
            const [legacy, release] = await Promise.all([
              loadFullPob2Bundle('0_5'),
              loadFullPob2Bundle('1_0'),
            ]);
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            const selected = await requestReviewChoice(
              {
                source: '공식 캐릭터 트리 버전 확인',
                name: treeEvidence.className || '직업 표시 없음',
                guide: true,
                counts: `패시브 ${treeEvidence.nodeIds.length}개 · 패치 버전 표시 없음`,
                warnings: [
                  '이 직업·전직은 0.5와 1.0에 모두 있어 이름만으로 트리를 정할 수 없습니다. 캐릭터를 저장한 패치를 선택하세요.',
                  describePob2NodeMeanings(treeEvidence.nodeIds, '0_5', legacy, release, treeEvidence.className),
                  describePob2NodeMeanings(treeEvidence.nodeIds, '1_0', release, legacy, treeEvidence.className),
                ],
              },
              [
                { id: '0_5', label: '0.5 캐릭터로 가져오기', primary: version === '0_5' },
                { id: '1_0', label: '1.0 캐릭터로 가져오기', primary: version === '1_0' },
              ],
            );
            if (!selected || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            targetVersion = selected as '0_5' | '1_0';
            bundle = targetVersion === '1_0' ? release : legacy;
          }
          bundle ??= await loadFullPob2Bundle(targetVersion);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const result = await importOfficialCharacterJson(text, bundle, confirmCharacterUpload);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const draft = await reviewBuild(
            '공식 캐릭터 파일',
            result.state,
            [...result.warnings, ...result.limitations],
            bundle,
          );
          const choice = await requestReviewChoice(
            { ...draft.review, limitations: result.limitations },
            [{ id: 'build', label: '새 빌드로 열기', primary: true }],
          );
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const slotId = saveImportedBuildToVault(result.source.name, result.state);
          if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
          store.setBuildSubTab('tree');
          store.setActiveView('build');
          store.pushToast(
            'jade',
            `내 캐릭터 불러오기 완료 · ${result.source.name}`,
            `Lv.${result.source.level} ${result.source.className} 빌드를 보관함에 저장했습니다.`,
          );
          return { ok: true };
        }

        // 4.5. External Loot Filter Site (FilterBlade / PoE2Filter)
        if (classified.kind === 'external_filter_site') {
          const targetUrl = classified.extractedUrl ?? classified.hints?.normalizedUrl ?? text;
          const opened = await openAllowedExternalUrl(targetUrl);
          if (!opened.ok) {
            return fail(opened.error ?? '필터 사이트를 열지 못했습니다.', false, targetUrl);
          }
          requestRegexWorkspace('filter');
          store.setActiveView('regex');
          store.pushToast(
            'jade',
            `${classified.hints?.hostLabel ?? '아이템 필터'} 사이트 안내`,
            '받은 .filter 파일을 앱 창에 끌어다 놓고 규칙을 확인하세요. 게임 설정에서 직접 선택해야 적용됩니다.',
          );
          return { ok: true };
        }

        // 4.6. External Community / YouTube / Trade URL -> friendly guidance instead of dead error
        if (classified.kind === 'external_community_url' || classified.kind === 'external_trade_url') {
          if (classified.kind === 'external_trade_url' && classified.extractedUrl) {
            const opened = await openAllowedExternalUrl(classified.extractedUrl);
            if (opened.ok) {
              store.pushToast('jade', `${classified.labelKo} 열기`, classified.actionGuideKo ?? '브라우저에서 페이지를 열었습니다.');
              return { ok: true };
            }
          }
          return fail(
            classified.actionGuideKo ?? '해당 페이지는 본문을 복사해 붙여넣거나 브라우저에서 열어 주세요.',
            false,
            retryHint,
          );
        }

        // 4.8. Maxroll PoE 2 Planner URL -> fetch JSON API directly!
        if (classified.kind === 'maxroll_planner_url' && classified.hints?.plannerApiUrl) {
          updateSharedImportState({ statusText: 'Maxroll PoE 2 플래너 데이터를 불러오는 중…' });
          let rawJson: string;
          try {
            rawJson = await fetchGuidePage(classified.hints.plannerApiUrl, store.serverUrl, store.squadToken, signal);
          } catch (err) {
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            return fail(
              err instanceof Error
                ? err.message
                : 'Maxroll 플래너를 불러오지 못했습니다. Maxroll에서 "Export Build Planner (GGG)" .build 파일을 내려받아 끌어다 놓아 주세요.',
              isGuideAuthRequiredError(err),
              retryHint,
            );
          }
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const parsedPlanner = parseMaxrollPlannerJson(rawJson, classified.hints.slugTitle, classified.hints.variantId);
          if (!parsedPlanner) {
            return fail(
              'Maxroll 플래너 JSON 구조를 읽지 못했습니다. Maxroll에서 .build 파일로 내보낸 뒤 끌어다 놓아 주세요.',
              false,
              retryHint,
            );
          }
          const treeResolution = resolveOfficialBuildTreeVersion(parsedPlanner.guide, version);
          let targetVersion = treeResolution.version;
          if (treeResolution.ambiguous) {
            const selectedTree = await requestReviewChoice(
              {
                source: 'Maxroll 트리 확인',
                name: parsedPlanner.guide.name,
                guide: true,
                counts: `현재 트리 ${version.replace('_', '.')} · 파일 형식 버전 ${parsedPlanner.guide.version || '표시 없음'}`,
                warnings: [treeResolution.reasonKo],
              },
              [
                { id: '0_5', label: '0.5 트리로 확인', primary: version === '0_5' },
                { id: '1_0', label: '1.0 트리로 확인', primary: version === '1_0' },
              ],
            );
            if (!selectedTree || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            targetVersion = selectedTree as '0_5' | '1_0';
          }
          const bundle =
            store.pob2Bundle && store.pob2Bundle.tree.version === targetVersion
              ? store.pob2Bundle
              : await loadFullPob2Bundle(targetVersion);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const converted = buildStateFromOfficialBuild(parsedPlanner.guide, bundle);
          const draft = await reviewBuild(
            'Maxroll 플래너',
            converted.state,
            [
              ...parsedPlanner.warnings,
              ...converted.warnings,
              treeResolution.ambiguous
                ? `사용자가 ${targetVersion.replace('_', '.')} 트리를 선택했습니다.`
                : treeResolution.reasonKo,
              guideReplacementWarning(store.isDemoDataActive),
            ],
            bundle,
          );
          const choice = await requestReviewChoice({ ...draft.review, guide: true }, [
            { id: 'guide', label: '가이드만 열기' },
            { id: 'build', label: '새 빌드로 열기', primary: true },
          ]);
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          if (choice === 'guide') {
            exitDemoBeforeRealImport();
            store.setOfficialBuildGuide(parsedPlanner.guide);
            store.setBuildSubTab('guide');
            store.setActiveView('build');
            store.pushToast('jade', 'Maxroll 가이드를 열었습니다', parsedPlanner.guide.name);
            return { ok: true };
          }
          const slotId = saveImportedBuildToVault(converted.state.buildName, converted.state);
          if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
          store.setOfficialBuildGuide(parsedPlanner.guide);
          store.setBuildSubTab(converted.isGuideOnly ? 'guide' : 'tree');
          store.setActiveView('build');
          store.pushToast(
            'jade',
            `Maxroll 플래너 가져오기 완료 · ${parsedPlanner.guide.name}`,
            `패시브 ${converted.matchedPassives}개 · 스킬 ${converted.matchedSkills}개를 내 빌드에 열었습니다.`,
          );
          return { ok: true };
        }

        // 5. External Build Guide URL (Mobalytics /ko/ + variant, Maxroll, poe.ninja, poe2db, PoE-Vault, Icy Veins, Inven, Forum)
        if (classified.kind === 'external_guide_url') {
          const targetUrl = classified.extractedUrl ?? text;
          const hints = classified.hints;
          const fetchUrl = hints?.normalizedUrl ?? targetUrl;
          updateSharedImportState({ statusText: `${hints?.hostLabel ?? '빌드 사이트'}에서 페이지를 읽는 중…` });
          let html: string;
          try {
            html = await fetchGuidePage(fetchUrl, store.serverUrl, store.squadToken, signal);
          } catch (err) {
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            const msg = err instanceof Error ? err.message : String(err);
            return fail(msg, isGuideAuthRequiredError(err), targetUrl);
          }
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;

          // Prefer exact embedded PoB2/pobb.in/Pastebin/Rentry/pob.party/GitHub or Maxroll Planner link if the guide directly links one!
          // Never allow loot_filter links inside a build guide to hijack the user into the filter editor.
          const embeddedLinks = extractEmbeddedBuildLinks(html);
          for (const directEmbedded of embeddedLinks.filter(isDirectEmbeddedBuildLink)) {
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            updateSharedImportState({ statusText: '가이드 본문에서 PoB2 링크를 발견해 정밀 빌드를 불러오는 중…' });
            const resolved = await resolveBuildImportInput(directEmbedded, store.serverUrl, store.squadToken, signal);
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            if (!resolved.ok) continue;
            const fetchedEmbedded = classifyDroppedOrPastedInput({ text: resolved.codeText });
            if (fetchedEmbedded.kind === 'loot_filter') {
              continue;
            }
            if (fetchedEmbedded.kind === 'official_build' || fetchedEmbedded.kind === 'official_character_json') {
              const derivedName = safeFileNameFromUrl(directEmbedded);
              const routed = await executeImport(
                resolved.codeText,
                derivedName,
                depth + 1,
                { disallowLootFilter: true },
                signal,
              );
              if (routed.ok || routed.cancelled || routed.error === VAULT_FULL_IMPORT_ERROR) return routed;
              continue;
            }
            const treeChoice = await bundleForPob2Input(resolved.codeText, hints?.hostLabel ?? '가이드 내장 PoB2');
            if (!treeChoice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            const bundle = treeChoice.bundle;
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            const imported = await importUniversalBuildCode(resolved.codeText, bundle);
            if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
            if (imported) {
              const draft = await reviewBuild(
                `${hints?.hostLabel ?? '가이드'} 내장 PoB2`,
                imported.state,
                [...(imported.warnings ?? []), ...(treeChoice.selectionWarning ? [treeChoice.selectionWarning] : [])],
                bundle,
              );
              const choice = await requestReviewChoice(draft.review, [
                { id: 'build', label: '새 빌드로 열기', primary: true },
              ]);
              if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
              const slotId = saveImportedBuildToVault(imported.state.buildName, imported.state);
              if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
              store.setBuildSubTab('tree');
              store.setActiveView('build');
              store.pushToast(
                'jade',
                `${hints?.hostLabel ?? '가이드'} 내장 PoB2 불러오기 완료 · ${imported.state.buildName}`,
                '페이지 안에 연결된 정밀 PoB2 빌드를 자동으로 찾아 열었습니다.',
              );
              return { ok: true };
            }
          }
          if (depth === 0) {
            for (const plannerEmbedded of embeddedLinks.filter(isPlannerEmbeddedBuildLink)) {
              if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
              const plannerOutcome = await executeImport(
                plannerEmbedded,
                undefined,
                depth + 1,
                { disallowLootFilter: true },
                signal,
              );
              if (plannerOutcome.ok || plannerOutcome.cancelled || plannerOutcome.error === VAULT_FULL_IMPORT_ERROR) {
                return plannerOutcome;
              }
            }
          }

          const targetVersion =
            needsRelease10BundleForText(`${targetUrl} ${html.slice(0, 60000)}`) || /\b1\.0\b/.test(targetUrl)
              ? '1_0'
              : version;
          const [bundle, db] = await Promise.all([loadFullPob2Bundle(targetVersion), loadCraftDb(targetVersion)]);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          let guide: ReturnType<typeof parseBuildGuide>;
          try {
            guide = parseBuildGuide(html, bundle, db);
          } catch (parseErr) {
            if (/poe2?\.ninja|poeplanner\.com/i.test(targetUrl)) {
              return fail(
                "이 페이지는 브라우저 동적 렌더링 화면이라 본문을 직접 읽을 수 없습니다. 해당 사이트에서 'Copy PoB' 코드를 복사하거나 Ctrl+A → Ctrl+C로 본문을 붙여넣어 주세요.",
                false,
                targetUrl,
              );
            }
            throw parseErr;
          }
          const totalGems = guide.stages.reduce((sum, s) => sum + s.gems.length, 0);
          if (totalGems === 0 && guide.passives.length === 0 && guide.options.length === 0) {
            return fail(
              /poe2?\.ninja|poeplanner\.com/i.test(targetUrl)
                ? "이 페이지는 동적 렌더링 화면이라 스킬·패시브가 비어 있습니다. 사이트에서 'Copy PoB' 코드를 복사하거나 Ctrl+A → Ctrl+C로 본문을 붙여넣어 주세요."
                : '이 페이지에서 PoE 2 스킬·패시브·장비 정보를 찾지 못했습니다. 브라우저에서 페이지를 연 뒤 본문 전체(Ctrl+A → Ctrl+C)를 복사해 붙여넣어 주세요.',
              false,
              targetUrl,
            );
          }
          if (hints?.slugTitle && (!guide.title || guide.title.length < 3)) {
            guide.title = hints.slugTitle;
          }
          const nextProgress = reviseGuide(readGuideProgress(), guide, targetUrl);

          // Auto-select variant stage if URL carried a variant hint (e.g. Mobalytics activeVariantId UUID)
          const rawVariantId = hints?.variantId?.trim().toLowerCase() ?? '';
          const variantNeedle = rawVariantId.replace(/[-_]+/g, ' ');
          const matchedStage =
            (rawVariantId
              ? guide.stages.find((s) => s.sourceVariantId?.toLowerCase() === rawVariantId) ??
                guide.stages.find(
                  (s) =>
                    (s.sourceVariantId && s.sourceVariantId.toLowerCase().includes(rawVariantId)) ||
                    s.id.toLowerCase().includes(variantNeedle) ||
                    s.title.toLowerCase().replace(/[-_]+/g, ' ').includes(variantNeedle),
                )
              : undefined) ??
            guide.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ??
            guide.stages[0];

          const resolvedClassId = guide.classId ?? store.pob2State.classId;
          const official = officialGuideFromImport(guide, resolvedClassId, '', bundle.gems.guideGemIds);
          const wsState = matchedStage ? workstationFromGuide(guide, matchedStage.id, resolvedClassId, bundle) : null;
          const truncateNote = guide.warnings?.[0];
          const previewWarnings = [...(guide.warnings ?? []), guideReplacementWarning(store.isDemoDataActive)];
          const preview = wsState
            ? (await reviewBuild(hints?.hostLabel ?? '웹 가이드', wsState, previewWarnings, bundle)).review
            : {
                source: hints?.hostLabel ?? '웹 가이드',
                name: guide.title,
                guide: true,
                counts: `구간 ${guide.stages.length} · 스킬 ${totalGems} · 패시브 안내 ${guide.passives.length} · 장비 안내 ${guide.options.length}`,
                warnings: previewWarnings,
              };
          const choice = await requestReviewChoice(
            { ...preview, guide: true },
            wsState
              ? [
                  { id: 'guide', label: '가이드만 열기', description: '현재 가이드 편집 내용은 교체하지만 계산 빌드와 보관함은 바꾸지 않습니다.' },
                  { id: 'build', label: '새 빌드로 열기', primary: true },
                ]
              : [{ id: 'guide', label: '가이드만 열기', primary: true, description: '현재 가이드 편집 내용을 교체합니다.' }],
          );
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          if (wsState && choice === 'build') {
            const withWeaponSet = hints?.weaponSet ? { ...wsState, activeWeaponSet: hints.weaponSet } : wsState;
            const slotId = saveImportedBuildToVault(withWeaponSet.buildName, withWeaponSet);
            if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
            store.setOfficialBuildGuide(official);
            store.setBuildSubTab('tree');
            store.setActiveView('build');
            store.pushToast(
              truncateNote ? 'gold' : 'jade',
              `${hints?.hostLabel ?? '해외'} 빌드 가져오기 완료 · ${guide.title}`,
              truncateNote
                ? `${matchedStage?.title ?? '전체 구간'} 반영 완료 (주의: ${truncateNote})`
                : `${matchedStage?.title ?? '전체 구간'}${hints?.weaponSet ? ` · 무기 세트 ${hints.weaponSet}` : ''} 기준으로 내 빌드에 열었습니다.`,
            );
          } else {
            exitDemoBeforeRealImport();
            store.setOfficialBuildGuide(official);
            store.setBuildSubTab('guide');
            store.setActiveView('build');
            store.pushToast(
              'gold',
              `${hints?.hostLabel ?? '해외'} 가이드 분석 완료 · ${guide.title}`,
              truncateNote ?? '가이드 탭에서 스킬과 패시브 체크리스트를 바로 따라갈 수 있습니다.',
            );
          }
          const progressSave = saveGuideProgress(nextProgress);
          if (progressSave.ok && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(GUIDE_PROGRESS_UPDATED_EVENT));
          } else if (!progressSave.ok) {
            store.pushToast('gold', '가이드 진행 상태 저장 안 됨', '가이드는 열었지만 체크·즐겨찾기 진행 상태를 저장하지 못했습니다.');
          }
          return { ok: true };
        }

        // 6. pobb.in / poe.ninja PoB / Pastebin / pob.party / Gist / Raw GitHub / short link / PoB2 XML / WLP2 code
        if (classified.kind === 'pobb_or_share_url' || classified.kind === 'pob2_code_or_xml') {
          const targetInput = classified.extractedUrl ?? text;
          const resolved = await resolveBuildImportInput(targetInput, store.serverUrl, store.squadToken, signal);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          if (!resolved.ok) {
            return fail(resolved.error, Boolean(resolved.requiresAuth), targetInput);
          }
          // If a raw GitHub/Gist/Rentry/Pastebin payload turned out to be `.build`, `.filter`, character JSON,
          // guide text, or an embedded planner/guide/share link, re-route cleanly without keeping a conflicting filename.
          const fetchedClassified = classifyDroppedOrPastedInput({ text: resolved.codeText });
          const shouldReroute =
            fetchedClassified.kind === 'official_build' ||
            fetchedClassified.kind === 'loot_filter' ||
            fetchedClassified.kind === 'official_character_json' ||
            (classified.kind === 'pobb_or_share_url' &&
              (fetchedClassified.kind === 'guide_text' ||
                fetchedClassified.kind === 'maxroll_planner_url' ||
                fetchedClassified.kind === 'external_guide_url' ||
                (fetchedClassified.kind === 'pobb_or_share_url' &&
                  Boolean(fetchedClassified.extractedUrl) &&
                  fetchedClassified.extractedUrl !== targetInput)));
          if (shouldReroute) {
            if (options?.disallowLootFilter && fetchedClassified.kind === 'loot_filter') {
              return { ok: false, error: '빌드 가이드 안의 아이템 필터 링크는 건너뜁니다.' };
            }
            const rawDerived = safeFileNameFromUrl(targetInput);
            const derivedExt = rawDerived?.includes('.') ? rawDerived.toLowerCase().split('.').pop() ?? '' : '';
            const conflictingExt =
              derivedExt === 'pob' ||
              derivedExt === 'xml' ||
              derivedExt === 'wlp2' ||
              (derivedExt === 'filter' && fetchedClassified.kind !== 'loot_filter') ||
              (derivedExt === 'build' && fetchedClassified.kind !== 'official_build');
            const derivedName =
              fetchedClassified.kind === 'official_build' ||
              fetchedClassified.kind === 'loot_filter' ||
              fetchedClassified.kind === 'official_character_json'
                ? conflictingExt
                  ? undefined
                  : rawDerived
                : undefined;
            return executeImport(resolved.codeText, derivedName, depth + 1, options, signal);
          }
          const treeChoice = await bundleForPob2Input(resolved.codeText, resolved.sourceLabel);
          if (!treeChoice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const bundle = treeChoice.bundle;
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const imported = await importUniversalBuildCode(resolved.codeText, bundle);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          if (!imported) {
            if (await detectPoe1PobInput(resolved.codeText)) {
              return fail(
                'Path of Exile 1(PoB1) 빌드 코드입니다. Path of Exile 2(PoB2) 빌드 코드나 링크를 넣어 주세요.',
                false,
                retryHint,
              );
            }
            return fail('빌드 코드를 읽지 못했습니다. 코드 전체가 복사되었는지 확인해 주세요.', false, retryHint);
          }
          const draft = await reviewBuild(
            resolved.sourceLabel,
            imported.state,
            [...(imported.warnings ?? []), ...(treeChoice.selectionWarning ? [treeChoice.selectionWarning] : [])],
            bundle,
          );
          const choice = await requestReviewChoice(draft.review, [
            { id: 'build', label: '새 빌드로 열기', primary: true },
          ]);
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const slotId = saveImportedBuildToVault(imported.state.buildName, imported.state);
          if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
          store.setBuildSubTab('tree');
          store.setActiveView('build');
          const warnList = imported.warnings ?? [];
          const warnSummary =
            warnList.length > 0
              ? ` · 안내: ${warnList[0]}${warnList.length > 1 ? ` 외 ${warnList.length - 1}건` : ''}`
              : '';
          store.pushToast(
            warnList.length > 0 ? 'gold' : 'jade',
            `빌드 불러오기 완료 · ${imported.state.buildName}`,
            `${resolved.sourceLabel}에서 트리·스킬·장비를 바로 열었습니다.${warnSummary}`,
          );
          return { ok: true };
        }

        // 7. Pasted guide prose / HTML / Markdown
        if (classified.kind === 'guide_text') {
          const targetVersion =
            needsRelease10BundleForText(text.slice(0, 12000)) || /\b1\.0\b/.test(text.slice(0, 2000))
              ? '1_0'
              : version;
          const [bundle, db] = await Promise.all([loadFullPob2Bundle(targetVersion), loadCraftDb(targetVersion)]);
          if (signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          const guide = parseBuildGuide(text, bundle, db);
          const totalGems = guide.stages.reduce((sum, s) => sum + s.gems.length, 0);
          if (totalGems === 0 && guide.passives.length === 0 && guide.options.length === 0) {
            return fail(
              '붙여넣은 글에서 PoE 2 스킬·패시브·장비 정보를 찾지 못했습니다. 빌드 가이드 본문 전체나 PoB2 코드, .build 파일을 넣어 주세요.',
              false,
              retrySnippet,
            );
          }
          const nextProgress = reviseGuide(readGuideProgress(), guide, '');
          const resolvedClassId = guide.classId ?? store.pob2State.classId;
          const official = officialGuideFromImport(guide, resolvedClassId, '', bundle.gems.guideGemIds);
          const stage = guide.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ?? guide.stages[0];
          const wsState = stage ? workstationFromGuide(guide, stage.id, resolvedClassId, bundle) : null;
          const truncateNote = guide.warnings?.[0];
          const previewWarnings = [...(guide.warnings ?? []), guideReplacementWarning(store.isDemoDataActive)];
          const preview = wsState
            ? (await reviewBuild('붙여넣은 가이드', wsState, previewWarnings, bundle)).review
            : {
                source: '붙여넣은 가이드',
                name: guide.title,
                guide: true,
                counts: `구간 ${guide.stages.length} · 스킬 ${totalGems} · 패시브 안내 ${guide.passives.length} · 장비 안내 ${guide.options.length}`,
                warnings: previewWarnings,
              };
          const choice = await requestReviewChoice(
            { ...preview, guide: true },
            wsState
              ? [
                  { id: 'guide', label: '가이드만 열기', description: '현재 가이드 편집 내용은 교체하지만 계산 빌드와 보관함은 바꾸지 않습니다.' },
                  { id: 'build', label: '새 빌드로 열기', primary: true },
                ]
              : [{ id: 'guide', label: '가이드만 열기', primary: true, description: '현재 가이드 편집 내용을 교체합니다.' }],
          );
          if (!choice || signal?.aborted) return CANCELLED_IMPORT_OUTCOME;
          if (wsState && choice === 'build') {
            const slotId = saveImportedBuildToVault(wsState.buildName, wsState);
            if (!slotId) return fail(VAULT_FULL_IMPORT_ERROR);
            store.setOfficialBuildGuide(official);
            store.setBuildSubTab('tree');
            store.pushToast(
              truncateNote ? 'gold' : 'jade',
              `가이드 분석 완료 · ${guide.title}`,
              truncateNote ? `빌드에 반영했습니다. (${truncateNote})` : '빌드와 가이드 체크리스트에 반영했습니다.',
            );
          } else {
            exitDemoBeforeRealImport();
            store.setOfficialBuildGuide(official);
            store.setBuildSubTab('guide');
            store.pushToast(
              'gold',
              `가이드 본문 분석 완료 · ${guide.title}`,
              truncateNote ?? '가이드 탭에서 스킬과 장비 옵션을 확인할 수 있습니다.',
            );
          }
          store.setActiveView('build');
          const progressSave = saveGuideProgress(nextProgress);
          if (progressSave.ok && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(GUIDE_PROGRESS_UPDATED_EVENT));
          } else if (!progressSave.ok) {
            store.pushToast('gold', '가이드 진행 상태 저장 안 됨', '가이드는 열었지만 체크·즐겨찾기 진행 상태를 저장하지 못했습니다.');
          }
          return { ok: true };
        }

        return fail(
          '인식할 수 없는 형식입니다. Mobalytics/Maxroll/pobb.in 링크, .build 파일, PoB2 코드, 아이템 복사 원문, 또는 .filter 파일을 넣어 주세요.',
          false,
          retrySnippet,
        );
      } catch (err) {
        if (signal?.aborted || err instanceof CharacterUploadCancelled) {
          return CANCELLED_IMPORT_OUTCOME;
        }
        return fail(
          err instanceof Error ? err.message : '파일이나 링크를 읽는 중 문제가 생겼습니다.',
          isGuideAuthRequiredError(err),
          retrySnippet,
        );
      }
    },
    [fail, requestReviewChoice, confirmCharacterUpload, store],
  );

  const runImport = useCallback(
    async (rawText: string, fileName?: string, options?: ImportRunOptions): Promise<ImportOutcome> => {
      if (sharedImportState.busy) {
        return fail('이미 다른 빌드·파일을 가져오는 중입니다. 잠시 후 다시 시도해 주세요.');
      }
      const controller = new AbortController();
      activeImportController = controller;
      updateSharedImportState({ busy: true, statusText: '형식을 인식하는 중…', retryFiles: [] });
      try {
        return await executeImport(rawText, fileName, 0, options, controller.signal);
      } finally {
        if (activeImportController === controller) {
          activeImportController = null;
          updateSharedImportState({ busy: false, statusText: '' });
        }
      }
    },
    [executeImport, fail],
  );

  const importFile = useCallback(
    async (file: File): Promise<ImportOutcome> => {
      if (sharedImportState.busy) {
        return fail('이미 다른 빌드·파일을 가져오는 중입니다. 잠시 후 다시 시도해 주세요.');
      }
      const maximumSizeError = maximumFileSizeError(file);
      if (maximumSizeError) return fail(maximumSizeError);
      const controller = new AbortController();
      activeImportController = controller;
      updateSharedImportState({ busy: true, statusText: `${file.name} 읽는 중…`, retryFiles: [] });
      try {
        let text: string;
        try {
          text = await readDroppedTextFile(file);
        } catch {
          return fail(`'${file.name}' 파일을 읽을 수 없습니다. 폴더가 아닌 개별 파일(.build · .filter · .xml · .wlp2 · .json)을 선택해 주세요.`);
        }
        if (controller.signal.aborted) return CANCELLED_IMPORT_OUTCOME;
        const sizeError = officialCharacterSizeError(file, text);
        if (sizeError) return fail(sizeError);
        return await executeImport(text, file.name, 0, undefined, controller.signal);
      } finally {
        if (activeImportController === controller) {
          activeImportController = null;
          updateSharedImportState({ busy: false, statusText: '' });
        }
      }
    },
    [executeImport, fail],
  );

  const importFiles = useCallback(
    async (files: FileList | File[]): Promise<ImportOutcome> => {
      if (sharedImportState.busy) {
        return fail('이미 다른 빌드·파일을 가져오는 중입니다. 잠시 후 다시 시도해 주세요.');
      }
      const allFiles = Array.from(files);
      const list = allFiles.slice(0, MAX_BATCH_IMPORT_FILES);
      const unprocessed = allFiles.slice(MAX_BATCH_IMPORT_FILES);
      if (list.length === 0) return fail('선택된 파일이 없습니다.');
      const controller = new AbortController();
      activeImportController = controller;
      updateSharedImportState({ busy: true, statusText: `파일 ${list.length}개 불러오는 중…`, retryFiles: [] });
      try {
        let lastOutcome: ImportOutcome = { ok: false, error: '파일을 읽지 못했습니다.' };
        const succeededNames: string[] = [];
        let anyRequiresAuth = false;
        let authRetryText: string | undefined;
        let firstRetryText: string | undefined;
        const failures: Array<{ file: File; name: string; error: string }> = [];
        const cancelledOutcome = (startIndex: number): ImportOutcome => {
          const pending = [...failures.map((entry) => entry.file), ...list.slice(startIndex), ...unprocessed];
          const summary = formatBatchImportSummary(
            succeededNames,
            failures,
            [...list.slice(startIndex), ...unprocessed].map((file) => file.name),
          );
          updateSharedImportState({ retryFiles: pending });
          setErrorText(summary);
          return { ok: false, error: summary, cancelled: true, retryFiles: pending, batchSummary: summary };
        };
        for (let index = 0; index < list.length; index += 1) {
          const file = list[index];
          if (controller.signal.aborted) {
            return cancelledOutcome(index);
          }
          const maximumSizeError = maximumFileSizeError(file);
          if (maximumSizeError) {
            const msg = maximumSizeError;
            failures.push({ file, name: file.name, error: msg });
            lastOutcome = fail(msg);
            continue;
          }
          let text: string;
          try {
            text = await readDroppedTextFile(file);
          } catch {
            const msg = '폴더이거나 읽을 수 없는 파일입니다.';
            failures.push({ file, name: file.name, error: msg });
            lastOutcome = fail(`'${file.name}': ${msg}`);
            continue;
          }
          if (controller.signal.aborted) {
            return cancelledOutcome(index);
          }
          const sizeError = officialCharacterSizeError(file, text);
          if (sizeError) {
            failures.push({ file, name: file.name, error: sizeError });
            lastOutcome = fail(sizeError);
            continue;
          }
          const res = await executeImport(text, file.name, 0, undefined, controller.signal);
          if (!res.ok && res.cancelled) {
            return cancelledOutcome(index);
          }
          if (res.ok) succeededNames.push(file.name);
          else {
            failures.push({ file, name: file.name, error: res.error });
            if (!firstRetryText && res.retryText) firstRetryText = res.retryText;
            if (res.requiresAuth) {
              anyRequiresAuth = true;
              if (!authRetryText && res.retryText) authRetryText = res.retryText;
            }
          }
          lastOutcome = res;
        }
        if (list.length > 1) {
          if (failures.length === 0 && unprocessed.length === 0) {
            store.pushToast(
              'jade',
              `파일 ${succeededNames.length}/${list.length}개 불러오기 완료`,
              '드래그한 빌드·필터 파일을 모두 반영했습니다.',
            );
            return { ok: true };
          }
          const partialMsg = formatBatchImportSummary(
            succeededNames,
            failures,
            unprocessed.map((file) => file.name),
          );
          const retryFiles = [...failures.map((entry) => entry.file), ...unprocessed];
          updateSharedImportState({ retryFiles });
          store.pushToast(succeededNames.length > 0 ? 'gold' : 'crimson', `파일 ${succeededNames.length}/${list.length}개 처리`, partialMsg);
          const failed = fail(partialMsg, anyRequiresAuth, anyRequiresAuth ? authRetryText : firstRetryText);
          return failed.ok
            ? failed
            : {
                ...failed,
                retryFiles,
                batchSummary: partialMsg,
              };
        }
        if (!lastOutcome.ok) {
          const retryFiles = [list[0], ...unprocessed];
          updateSharedImportState({ retryFiles });
          return { ...lastOutcome, retryFiles, batchSummary: lastOutcome.error };
        }
        return lastOutcome;
      } finally {
        if (activeImportController === controller) {
          activeImportController = null;
          updateSharedImportState({ busy: false, statusText: '' });
        }
      }
    },
    [executeImport, fail, store],
  );

  return {
    busy,
    statusText,
    errorText,
    requiresAuth,
    setErrorText,
    setRequiresAuth,
    cancelImport,
    runImport,
    importFile,
    importFiles,
    retryFiles,
    reviewDialog,
  };
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Global window-wide drag-and-drop (files + browser URLs) & ToS-safe Ctrl+V paste handler. */
export function GlobalFileDropZone({ store }: { store: AppStore }) {
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const importer = useUniversalImporter(store);
  const prevAuthModalOpenRef = useRef<boolean>(store.authModalOpen);
  const prevHydratedRef = useRef<boolean>(Boolean(store.squadToken && store.squadUser));
  const tokenAtAuthOpenRef = useRef<string>(store.squadToken);
  const hydratedAtAuthOpenRef = useRef<boolean>(Boolean(store.squadToken && store.squadUser));

  useDismiss(importer.busy && !dragging, importer.cancelImport, null, { respectModal: true });

  // Resume pending URL import ONLY AFTER login + cloud dataset hydration completes
  // (`squadToken && squadUser && !authModalOpen`), so `refreshSquadData` cannot overwrite the imported build.
  useEffect(() => {
    const prevAuthOpen = prevAuthModalOpenRef.current;
    const prevHydrated = prevHydratedRef.current;
    const isHydrated = Boolean(store.squadToken && store.squadUser);

    if (!prevAuthOpen && store.authModalOpen) {
      tokenAtAuthOpenRef.current = store.squadToken;
      hydratedAtAuthOpenRef.current = isHydrated;
    } else if (store.authModalOpen && !isHydrated) {
      hydratedAtAuthOpenRef.current = false;
    }

    prevAuthModalOpenRef.current = store.authModalOpen;
    prevHydratedRef.current = isHydrated;

    if (isHydrated && !store.authModalOpen) {
      const tokenChanged = store.squadToken !== tokenAtAuthOpenRef.current;
      const newlyHydrated = !prevHydrated;
      const becameHydratedSinceOpen = !hydratedAtAuthOpenRef.current;
      if (tokenChanged || becameHydratedSinceOpen || newlyHydrated) {
        tokenAtAuthOpenRef.current = store.squadToken;
        hydratedAtAuthOpenRef.current = true;
        const pending = consumePendingAuthImport();
        if (pending) {
          store.pushToast('jade', '로그인 완료 · 링크 불러오기 재개', '아까 입력한 빌드 링크를 자동으로 불러옵니다.');
          void importer.runImport(pending).then((outcome) => {
            if (!outcome.ok) {
              if (outcome.cancelled) {
                store.pushToast('gold', '가져오기 취소됨', '진행 중이던 불러오기 요청을 취소했습니다.');
                return;
              }
              window.dispatchEvent(
                new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
                  detail: {
                    text: pending,
                    error: outcome.error,
                    requiresAuth: Boolean(outcome.requiresAuth),
                  },
                }),
              );
            }
          });
        }
      } else if (prevAuthOpen) {
        // AuthModal closed without acquiring a fresh session; drop stale pending import.
        clearPendingAuthImport();
      }
    } else if (prevAuthOpen && !store.authModalOpen && !isHydrated) {
      clearPendingAuthImport();
    }
  }, [importer, store, store.squadToken, store.squadUser, store.authModalOpen]);

  useEffect(() => {
    const resetDragState = () => {
      dragDepth.current = 0;
      setDragging(false);
    };
    const isBlockedByOtherModal = () => {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog[open]'));
      return dialogs.some((el) => !el.querySelector('.universal-import-modal'));
    };
    const hasDroppablePayload = (dt: DataTransfer | null) =>
      Boolean(dt && (dt.types.includes('Files') || dt.types.includes('text/uri-list')));
    const onDragEnter = (e: globalThis.DragEvent) => {
      if (!hasDroppablePayload(e.dataTransfer) || isBlockedByOtherModal()) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const onDragOver = (e: globalThis.DragEvent) => {
      if (!hasDroppablePayload(e.dataTransfer) || isBlockedByOtherModal()) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: globalThis.DragEvent) => {
      if (!hasDroppablePayload(e.dataTransfer)) return;
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const onDrop = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || isBlockedByOtherModal()) {
        resetDragState();
        return;
      }
      if (sharedImportState.busy) {
        e.preventDefault();
        resetDragState();
        store.pushToast('gold', '다른 가져오기가 진행 중입니다', '현재 진행 중인 작업이 끝난 뒤 다시 시도해 주세요.');
        return;
      }
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        resetDragState();
        const droppedFiles = Array.from(e.dataTransfer.files);
        void importer.importFiles(droppedFiles).then((outcome) => {
          if (!outcome.ok) {
            if (outcome.cancelled) {
              store.pushToast('gold', '가져오기 중단됨', outcome.batchSummary ?? '진행 중이던 불러오기 요청을 취소했습니다.');
            }
            if (droppedFiles.length === 1 || outcome.requiresAuth || outcome.retryFiles?.length) {
              window.dispatchEvent(
                new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
                  detail: {
                    text: outcome.retryText ?? '',
                    error: outcome.error,
                    requiresAuth: Boolean(outcome.requiresAuth),
                  },
                }),
              );
            } else if (!outcome.cancelled) {
              store.pushToast('crimson', '파일 인식 실패', outcome.error);
            }
          }
        });
        return;
      }
      const droppedUri = firstUriFromDataTransfer(e.dataTransfer);
      if (droppedUri) {
        e.preventDefault();
        resetDragState();
        void importer.runImport(droppedUri).then((outcome) => {
          if (!outcome.ok) {
            if (outcome.cancelled) {
              store.pushToast('gold', '가져오기 취소됨', '진행 중이던 불러오기 요청을 취소했습니다.');
              return;
            }
            window.dispatchEvent(
              new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
                detail: {
                  text: droppedUri,
                  error: outcome.error,
                  requiresAuth: Boolean(outcome.requiresAuth),
                },
              }),
            );
          }
        });
      }
    };
    // Strictly user-initiated paste gesture (event.clipboardData only — zero background clipboard reading, GGG ToS 3.30.0 compliant).
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || isEditableElement(e.target)) return;
      if (store.activeView === 'shop') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      const pasted = e.clipboardData?.getData('text/plain')?.trim();
      if (!pasted || pasted.length < 8) return;
      const classified = classifyDroppedOrPastedInput({ text: pasted });
      if (classified.kind === 'unknown') return;
      if (classified.kind === 'guide_text') {
        const looksLikePoe2Guide =
          /<(?:html|body|main|article|section|h[1-6]|div|p|script)\b/i.test(pasted) ||
          (pasted.length >= 200 &&
            /(?:스킬|패시브|장비|육성|어센던시|전직|보조\s*젬|skills?|passives?|ascendancy|gem|support|poe\s*2|path of exile\s*2)/i.test(
              pasted,
            ));
        if (!looksLikePoe2Guide) return;
      }
      // Don't hijack item pastes while AI coach view/drawer or dedicated build gear/trade panels are in use.
      if (
        classified.kind === 'item_text' &&
        (store.activeView === 'ai' ||
          document.querySelector('.ai-drawer') ||
          (store.activeView === 'build' && (store.buildSubTab === 'gear' || store.buildSubTab === 'trade')))
      ) {
        return;
      }
      e.preventDefault();
      if (classified.kind === 'external_community_url') {
        window.dispatchEvent(
          new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
            detail: { text: pasted, error: classified.actionGuideKo ?? null, requiresAuth: false },
          }),
        );
        return;
      }
      if (sharedImportState.busy) {
        store.pushToast('gold', '다른 가져오기가 진행 중입니다', '현재 진행 중인 작업이 끝난 뒤 다시 붙여넣어 주세요.');
        return;
      }
      void importer.runImport(pasted).then((outcome) => {
        if (!outcome.ok) {
          if (outcome.cancelled) {
            store.pushToast('gold', '가져오기 취소됨', '진행 중이던 불러오기 요청을 취소했습니다.');
            return;
          }
          window.dispatchEvent(
            new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
              detail: {
                text: outcome.retryText ?? pasted,
                error: outcome.error,
                requiresAuth: Boolean(outcome.requiresAuth),
              },
            }),
          );
        }
      });
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    // Capture-phase drop always clears overlay state even when a local dropzone calls stopPropagation().
    window.addEventListener('drop', resetDragState, true);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', resetDragState);
    window.addEventListener('blur', resetDragState);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', resetDragState, true);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDragState);
      window.removeEventListener('blur', resetDragState);
      window.removeEventListener('paste', onPaste);
    };
  }, [importer, store]);

  if (!dragging && !importer.busy) return null;
  if (typeof document !== 'undefined' && document.querySelector('.universal-import-modal')) return null;

  if (importer.busy && !dragging) {
    return (
      <>
        <div className="global-drop-overlay" role="status" aria-live="polite" style={{ background: 'rgba(9,11,16,0.45)' }}>
          <div className="global-drop-card" style={{ maxWidth: 380 }}>
            <Loader2 size={28} className="spin" style={{ color: 'var(--gold)' }} />
            <strong style={{ fontSize: 15 }}>{importer.statusText || '빌드 · 파일 불러오는 중…'}</strong>
            <button type="button" className="btn btn-sm" onClick={importer.cancelImport}>
              요청 취소
            </button>
          </div>
        </div>
        {importer.reviewDialog}
      </>
    );
  }

  return (
    <div className="global-drop-overlay" role="status" aria-live="polite">
      <div className="global-drop-card">
        <Upload size={34} style={{ color: 'var(--gold)' }} />
        <strong style={{ fontSize: 18 }}>파일이나 빌드 링크를 여기에 놓으세요</strong>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13.5 }}>
          <code>.build</code> · PoB2 <code>.xml</code> · <code>.wlp2</code> · 캐릭터 <code>.json</code> · <code>.filter</code> 파일(여러 개 동시 가능) 또는 웹 링크를 자동으로 인식해 바로 엽니다.
        </p>
      </div>
    </div>
  );
}

export function UniversalImportModal({
  store,
  open,
  onClose,
  initialText = '',
  initialError = null,
  initialRequiresAuth,
}: UniversalImportModalProps) {
  const [draft, setDraft] = useState(initialText);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const eventRequiresAuthRef = useRef<boolean>(false);
  const importer = useUniversalImporter(store);

  useDismiss(open && !importer.busy, onClose, null);
  useModalFocus(open, modalRef);

  useEffect(() => {
    const onOpenEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenUniversalImportDetail>).detail;
      const authFlag = Boolean(detail?.requiresAuth);
      eventRequiresAuthRef.current = authFlag;
      if (open) {
        importer.setRequiresAuth(authFlag);
      }
    };
    window.addEventListener(OPEN_UNIVERSAL_IMPORT_EVENT, onOpenEvent);
    return () => window.removeEventListener(OPEN_UNIVERSAL_IMPORT_EVENT, onOpenEvent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) {
      setDraft(initialText);
      importer.setErrorText(initialError ?? null);
      importer.setRequiresAuth(Boolean(initialRequiresAuth ?? eventRequiresAuthRef.current));
    } else {
      eventRequiresAuthRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialText, initialError, initialRequiresAuth]);

  const detected = useMemo(
    () => (draft.trim() ? classifyDroppedOrPastedInput({ text: draft }) : null),
    [draft],
  );
  const hasRemoteServer = hasConfiguredSquadServer(store.serverUrl);

  if (!open) return null;

  const handleDropInside = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (importer.busy) return;
    if (e.dataTransfer.files?.length) {
      void importer.importFiles(e.dataTransfer.files).then((outcome) => {
        if (outcome.ok) onClose();
        else if (!outcome.cancelled) {
          if (outcome.retryText) setDraft(outcome.retryText);
        }
      });
      return;
    }
    const droppedUri = firstUriFromDataTransfer(e.dataTransfer);
    if (droppedUri) {
      setDraft(droppedUri);
      void importer.runImport(droppedUri).then((outcome) => {
        if (outcome.ok) onClose();
        else if (!outcome.cancelled && outcome.retryText) setDraft(outcome.retryText);
      });
    }
  };

  const handleSubmit = async () => {
    const outcome = await importer.runImport(draft);
    if (outcome.ok) onClose();
  };

  const handleManualClipboardPaste = async () => {
    const clip = await readClipboard();
    if (!clip?.trim()) {
      importer.setErrorText('클립보드가 비어 있거나 읽을 수 없습니다. 위 입력란에 직접 Ctrl+V로 붙여넣어 주세요.');
      return;
    }
    setDraft(clip.trim());
    importer.setErrorText(null);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="빌드 · 파일 바로 가져오기"
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={handleDropInside}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !importer.busy) onClose();
      }}
    >
      <div className="modal-card universal-import-modal" ref={modalRef} tabIndex={-1}>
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
            {store.isDesktop ? (
              <>
                형식을 고를 필요 없이 <strong>해외 빌드 링크</strong>를 붙여넣거나 <strong>내 캐릭터 <code>.build</code> 파일</strong>을 끌어다 놓으면 자동으로 인식해 바로 열어줍니다.
              </>
            ) : hasRemoteServer ? (
              <>
                형식을 고를 필요 없이 <strong><code>.build</code> · <code>.filter</code> 파일</strong>, <strong>PoB2 공유 코드</strong>, <strong>가이드 본문 복사</strong>를 바로 열 수 있습니다. 외부 사이트 주소 자동 수집은 파티 서버 로그인 후(또는 데스크톱 앱에서) 이용할 수 있습니다.
              </>
            ) : (
              <>
                형식을 고를 필요 없이 <strong><code>.build</code> · <code>.filter</code> 파일</strong>, <strong>PoB2 공유 코드</strong>, <strong>GitHub Raw 파일</strong>, <strong>가이드 본문 복사(Ctrl+A → Ctrl+C)</strong>를 넣으면 바로 열어줍니다. (해외 사이트 주소 원클릭 수집은 데스크톱 앱에서 지원)
              </>
            )}
          </p>

          <div
            className={`dropzone-box ${dragOver && !importer.busy ? 'is-over' : ''}`}
            style={importer.busy ? { opacity: 0.55, pointerEvents: 'none' } : undefined}
            onDragOver={(e) => {
              e.preventDefault();
              if (!importer.busy) setDragOver(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOver(false);
              }
            }}
            onDrop={handleDropInside}
            onClick={() => {
              if (!importer.busy) fileInputRef.current?.click();
            }}
            role="button"
            tabIndex={importer.busy ? -1 : 0}
            aria-disabled={importer.busy}
            aria-label="빌드 또는 필터 파일 선택하거나 끌어다 놓기"
            onKeyDown={(e) => {
              if (!importer.busy && (e.key === 'Enter' || e.key === ' ')) {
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
                <br />공식 캐릭터 JSON 4MB · 그 외 파일 8MB · 한 번에 최대 12개. 초과 파일은 미처리 목록에 남습니다.
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              disabled={importer.busy}
              accept={ACCEPTED_FILE_EXTENSIONS}
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = e.currentTarget.files;
                if (files && files.length > 0) {
                  const picked = Array.from(files);
                  e.currentTarget.value = '';
                  void importer.importFiles(picked).then((outcome) => {
                    if (outcome.ok) onClose();
                    else if (!outcome.cancelled) {
                      if (outcome.retryText) setDraft(outcome.retryText);
                    }
                  });
                } else {
                  e.currentTarget.value = '';
                }
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label htmlFor="universal-import-input" style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Link2 size={13} style={{ color: 'var(--gold)' }} />
                링크 · 코드 · 아이템 원문 붙여넣기
              </label>
              <button
                type="button"
                className="btn btn-sm"
                disabled={importer.busy}
                onClick={() => void handleManualClipboardPaste()}
              >
                <ClipboardPaste size={12} />
                클립보드에서 붙여넣기
              </button>
            </div>
            <textarea
              ref={textareaRef}
              id="universal-import-input"
              className="textarea"
              rows={3}
              placeholder={
                store.isDesktop
                  ? 'Mobalytics · Maxroll(플래너/가이드) · poe.ninja · pobb.in · Pastebin · PoE-Vault · Icy Veins · 인벤 주소, PoB2 코드, 아이템 Ctrl+C 원문 (유튜브/채팅 문장째 붙여넣어도 OK)'
                  : 'PoB2 공유 코드, .build JSON, 가이드 본문(Ctrl+A → Ctrl+C), GitHub Raw 주소, 아이템 Ctrl+C 원문 (해외 사이트 주소 원클릭 수집은 데스크톱 앱 또는 서버 로그인 시 지원)'
              }
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (importer.errorText) importer.setErrorText(null);
                if (importer.requiresAuth) importer.setRequiresAuth(false);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isImeComposing(e) && draft.trim() && !importer.busy) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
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
            <div className="a2ui-alert a2ui-alert-crimson" role="alert" style={{ fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span>{importer.errorText}</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {importer.retryFiles.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    data-testid="retry-failed-imports"
                    disabled={importer.busy}
                    onClick={() => {
                      const files = importer.retryFiles;
                      void importer.importFiles(files).then((outcome) => {
                        if (outcome.ok) onClose();
                      });
                    }}
                  >
                    실패·미처리 파일 {importer.retryFiles.length}개만 다시 시도
                  </button>
                )}
                {importer.requiresAuth && hasRemoteServer && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      void (async () => {
                        stashPendingAuthImport(draft);
                        onClose();
                        if (store.squadUser) {
                          await store.logoutSquad();
                        }
                        store.setAuthModalOpen(true);
                      })();
                    }}
                  >
                    {store.squadToken ? '다시 로그인하고 바로 가져오기' : '파티 로그인하고 바로 가져오기'}
                  </button>
                )}
                {detected?.extractedUrl &&
                  /^https?:\/\//i.test(detected.extractedUrl) &&
                  isAllowedPoe2SiteUrl(detected.extractedUrl.replace(/^http:\/\//i, 'https://')) && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void openAllowedExternalUrl(detected.extractedUrl!).then((res) => {
                        if (!res.ok) store.pushToast('crimson', '브라우저 열기 실패', res.error ?? '허용되지 않은 주소입니다.');
                      })
                    }
                  >
                    <ExternalLink size={12} />
                    브라우저에서 페이지 열기
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setDraft('');
                    importer.setErrorText(null);
                    importer.setRequiresAuth(false);
                    textareaRef.current?.focus();
                  }}
                >
                  입력 비우고 본문/PoB 붙여넣기
                </button>
                {importer.requiresAuth && !hasRemoteServer && !store.isDesktop ? (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    웹 미리보기(서버 미연결)에서는 페이지를 열어 Ctrl+A → Ctrl+C로 본문을 붙여넣거나, 데스크톱 앱을 사용해 주세요.
                  </span>
                ) : (
                  detected?.extractedUrl &&
                  /^https?:\/\//i.test(detected.extractedUrl) && (
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      팁: 페이지에서 Ctrl+A → Ctrl+C 후 여기 Ctrl+V 하거나, .build 파일을 내려받아 끌어다 놓으세요.
                    </span>
                  )
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {importer.busy ? importer.statusText || '분석 중…' : '앱 화면 어디든 파일 드래그 또는 Ctrl+V로 바로 열 수 있습니다.'}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              {importer.busy ? (
                <button type="button" className="btn" onClick={importer.cancelImport}>
                  요청 취소
                </button>
              ) : (
                <button type="button" className="btn" onClick={onClose}>
                  닫기
                </button>
              )}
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
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 8 }}>
              {BUILD_PRESETS.slice(0, 4).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="sub-card starter-pick-card"
                  disabled={importer.busy}
                  onClick={() => {
                    if (importer.busy) importer.cancelImport();
                    if (store.isDemoDataActive) store.clearDemoData();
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
      {importer.reviewDialog}
    </div>
  );
}
