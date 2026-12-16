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
import { importOfficialCharacterJson } from '../engine/officialCharacterImport';
import { detectPoe1PobInput, importUniversalBuildCode } from '../engine/pob2XmlCodec';
import {
  buildStateFromOfficialBuild,
  classifyDroppedOrPastedInput,
  needsRelease10BundleForOfficialBuild,
  needsRelease10BundleForText,
  parseMaxrollPlannerJson,
  parseOfficialBuildJsonTolerant,
  readDroppedTextFile,
} from '../engine/universalImport';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { fetchGuidePage, isGuideAuthRequiredError } from '../services/guidePage';
import { reviseGuide, readGuideProgress, saveGuideProgress } from '../services/guideProgress';
import { isAllowedPoe2SiteUrl, openAllowedExternalUrl } from '../services/aiBridge';
import { readClipboard } from '../services/nativeBridge';
import {
  calculationVersionForPatchMode,
  loadCraftDb,
  loadFullPob2Bundle,
} from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

export const IMPORTED_FILTER_EVENT = 'wl:imported-filter';
export const OPEN_UNIVERSAL_IMPORT_EVENT = 'wl:open-universal-import';

let pendingFilterInMemory: { name: string; content: string } | null = null;
let pendingAuthImportText: string | null = null;

export function stashPendingAuthImport(text: string): void {
  const trimmed = text.trim();
  pendingAuthImportText = trimmed || null;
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

export function consumePendingFilterImport(): { name: string; content: string } | null {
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
    const parsed = JSON.parse(raw) as { name?: string; content?: string };
    if (parsed.content) return { name: parsed.name ?? 'imported.filter', content: parsed.content };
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
}

const ACCEPTED_FILE_EXTENSIONS = '.build,.xml,.json,.wlp2,.pob,.txt,.filter,.html,.htm,.md';

export type ImportOutcome = { ok: true } | { ok: false; error: string; requiresAuth?: boolean };

interface SharedImportState {
  busy: boolean;
  statusText: string;
}

const sharedImportState: SharedImportState = { busy: false, statusText: '' };
const sharedImportListeners = new Set<(state: SharedImportState) => void>();

function updateSharedImportState(patch: Partial<SharedImportState>) {
  if (patch.busy !== undefined) sharedImportState.busy = patch.busy;
  if (patch.statusText !== undefined) sharedImportState.statusText = patch.statusText;
  const snapshot: SharedImportState = { busy: sharedImportState.busy, statusText: sharedImportState.statusText };
  for (const listener of sharedImportListeners) {
    listener(snapshot);
  }
}

export function useUniversalImporter(store: AppStore) {
  const [busy, setBusy] = useState(sharedImportState.busy);
  const [statusText, setStatusText] = useState<string>(sharedImportState.statusText);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState<boolean>(false);

  useEffect(() => {
    const sync = (next: SharedImportState) => {
      setBusy(next.busy);
      setStatusText(next.statusText);
    };
    sharedImportListeners.add(sync);
    sync({ busy: sharedImportState.busy, statusText: sharedImportState.statusText });
    return () => {
      sharedImportListeners.delete(sync);
    };
  }, []);

  const fail = useCallback((message: string, authRequired = false): ImportOutcome => {
    setErrorText(message);
    setRequiresAuth(authRequired);
    return { ok: false, error: message, ...(authRequired ? { requiresAuth: true } : {}) };
  }, []);

  const executeImport = useCallback(
    async (rawText: string, fileName?: string, depth = 0): Promise<ImportOutcome> => {
      if (depth > 2) {
        return fail('중첩된 가져오기 요청을 처리할 수 없습니다. 원본 파일이나 코드를 직접 붙여넣어 주세요.');
      }
      const text = rawText.trim();
      if (!text) {
        return fail('붙여넣은 내용이나 파일이 비어 있습니다.');
      }
      setErrorText(null);
      setRequiresAuth(false);
      try {
        const classified = classifyDroppedOrPastedInput({ text, fileName });
        updateSharedImportState({ statusText: `${classified.labelKo} 인식됨 — 변환하는 중…` });

        // Exit demo preview before saving a real imported build/character/guide/filter so edits persist cleanly.
        const exitDemoBeforeRealImport = () => {
          if (store.isDemoDataActive) store.clearDemoData();
        };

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
          const payload = { name: fileName ?? 'imported.filter', content: text };
          pendingFilterInMemory = payload;
          try {
            window.sessionStorage.setItem('wl.pendingFilterImport', JSON.stringify(payload));
          } catch {
            // In-memory slot already guarantees delivery on lazy mount.
          }
          store.setActiveView('regex');
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent(IMPORTED_FILTER_EVENT, { detail: payload }));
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
          // Auto-upgrade to 1.0 bundle when the .build targets 1.0 launch classes/ascendancies.
          const targetVersion = needsRelease10BundleForOfficialBuild(parsed.guide) ? '1_0' : version;
          // Load bundle & convert BEFORE replacing the active official guide so a failed load leaves prior state untouched.
          const bundle =
            store.pob2Bundle && store.pob2Bundle.tree.version === targetVersion
              ? store.pob2Bundle
              : await loadFullPob2Bundle(targetVersion);
          const converted = buildStateFromOfficialBuild(parsed.guide, bundle);
          const allWarnings = [...parsed.warnings, ...converted.warnings];
          exitDemoBeforeRealImport();
          store.setOfficialBuildGuide(parsed.guide);
          store.createBlankBuildInVault(converted.state.buildName, converted.state);
          store.setBuildSubTab(converted.isGuideOnly ? 'guide' : 'tree');
          store.setActiveView('build');
          if (converted.isGuideOnly) {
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
          let classProbeText = text.slice(0, 12000);
          try {
            const parsedObj = JSON.parse(text) as { character?: { class?: string }; class?: string };
            const charClass = parsedObj.character?.class ?? parsedObj.class ?? '';
            if (charClass) classProbeText = `${charClass} ${classProbeText}`;
          } catch {
            // Fall back to text probe.
          }
          const wantsRelease10 = needsRelease10BundleForText(classProbeText);
          const targetVersion = wantsRelease10 ? '1_0' : version;
          const bundle =
            store.pob2Bundle && store.pob2Bundle.tree.version === targetVersion
              ? store.pob2Bundle
              : await loadFullPob2Bundle(targetVersion);
          const result = await importOfficialCharacterJson(text, bundle);
          exitDemoBeforeRealImport();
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

        // 4.5. External Loot Filter Site (FilterBlade / PoE2Filter)
        if (classified.kind === 'external_filter_site') {
          const targetUrl = classified.extractedUrl ?? classified.hints?.normalizedUrl ?? text;
          const opened = await openAllowedExternalUrl(targetUrl);
          if (!opened.ok) {
            return fail(opened.error ?? '필터 사이트를 열지 못했습니다.');
          }
          store.setActiveView('regex');
          store.pushToast(
            'jade',
            `${classified.hints?.hostLabel ?? '아이템 필터'} 사이트 안내`,
            '필터 사이트에서 .filter 파일을 다운로드한 뒤 앱 창 아무 곳에 끌어다 놓으면 바로 편집·설치됩니다.',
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
          return fail(classified.actionGuideKo ?? '해당 페이지는 본문을 복사해 붙여넣거나 브라우저에서 열어 주세요.');
        }

        // 4.8. Maxroll PoE 2 Planner URL -> fetch JSON API directly!
        if (classified.kind === 'maxroll_planner_url' && classified.hints?.plannerApiUrl) {
          updateSharedImportState({ statusText: 'Maxroll PoE 2 플래너 데이터를 불러오는 중…' });
          let rawJson: string;
          try {
            rawJson = await fetchGuidePage(classified.hints.plannerApiUrl, store.serverUrl, store.squadToken);
          } catch (err) {
            return fail(
              err instanceof Error
                ? err.message
                : 'Maxroll 플래너를 불러오지 못했습니다. Maxroll에서 "Export Build Planner (GGG)" .build 파일을 내려받아 끌어다 놓아 주세요.',
              isGuideAuthRequiredError(err),
            );
          }
          const parsedPlanner = parseMaxrollPlannerJson(rawJson, classified.hints.slugTitle, classified.hints.variantId);
          if (!parsedPlanner) {
            return fail('Maxroll 플래너 JSON 구조를 읽지 못했습니다. Maxroll에서 .build 파일로 내보낸 뒤 끌어다 놓아 주세요.');
          }
          const targetVersion = needsRelease10BundleForOfficialBuild(parsedPlanner.guide) ? '1_0' : version;
          const bundle =
            store.pob2Bundle && store.pob2Bundle.tree.version === targetVersion
              ? store.pob2Bundle
              : await loadFullPob2Bundle(targetVersion);
          const converted = buildStateFromOfficialBuild(parsedPlanner.guide, bundle);
          exitDemoBeforeRealImport();
          store.setOfficialBuildGuide(parsedPlanner.guide);
          store.createBlankBuildInVault(converted.state.buildName, converted.state);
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
            html = await fetchGuidePage(fetchUrl, store.serverUrl, store.squadToken);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return fail(msg, isGuideAuthRequiredError(err));
          }

          // Prefer exact embedded PoB2/pobb.in/Pastebin/Rentry/pob.party/GitHub or Maxroll Planner link if the guide directly links one!
          const embeddedLinks = extractEmbeddedBuildLinks(html);
          const directEmbedded = embeddedLinks.find(isDirectEmbeddedBuildLink);
          if (directEmbedded) {
            updateSharedImportState({ statusText: '가이드 본문에서 PoB2 링크를 발견해 정밀 빌드를 불러오는 중…' });
            const resolved = await resolveBuildImportInput(directEmbedded, store.serverUrl, store.squadToken);
            if (resolved.ok) {
              const fetchedEmbedded = classifyDroppedOrPastedInput({ text: resolved.codeText });
              if (
                fetchedEmbedded.kind === 'official_build' ||
                fetchedEmbedded.kind === 'loot_filter' ||
                fetchedEmbedded.kind === 'official_character_json'
              ) {
                const derivedName = decodeURIComponent(directEmbedded.split(/[?#]/)[0].split('/').pop() ?? '') || undefined;
                const routed = await executeImport(resolved.codeText, derivedName, depth + 1);
                if (routed.ok) return routed;
              }
              const bundle = store.pob2Bundle ?? (await loadFullPob2Bundle('1_0'));
              const imported = await importUniversalBuildCode(resolved.codeText, bundle);
              if (imported) {
                exitDemoBeforeRealImport();
                store.createBlankBuildInVault(imported.state.buildName, imported.state);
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
          }
          const plannerEmbedded = embeddedLinks.find(isPlannerEmbeddedBuildLink);
          if (plannerEmbedded && depth === 0) {
            const plannerOutcome = await executeImport(plannerEmbedded, undefined, depth + 1);
            if (plannerOutcome.ok) return plannerOutcome;
          }

          const targetVersion =
            needsRelease10BundleForText(`${targetUrl} ${html.slice(0, 60000)}`) || /\b1\.0\b/.test(targetUrl)
              ? '1_0'
              : version;
          const [bundle, db] = await Promise.all([loadFullPob2Bundle(targetVersion), loadCraftDb(targetVersion)]);
          let guide: ReturnType<typeof parseBuildGuide>;
          try {
            guide = parseBuildGuide(html, bundle, db);
          } catch (parseErr) {
            if (/poe2?\.ninja|poeplanner\.com/i.test(targetUrl)) {
              return fail(
                "이 페이지는 브라우저 동적 렌더링 화면이라 본문을 직접 읽을 수 없습니다. 해당 사이트에서 'Copy PoB' 코드를 복사하거나 Ctrl+A → Ctrl+C로 본문을 붙여넣어 주세요.",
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
            );
          }
          if (hints?.slugTitle && (!guide.title || guide.title.length < 3)) {
            guide.title = hints.slugTitle;
          }
          const nextProgress = reviseGuide(readGuideProgress(), guide, targetUrl);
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
          exitDemoBeforeRealImport();
          store.setOfficialBuildGuide(official);

          const wsState = matchedStage ? workstationFromGuide(guide, matchedStage.id, resolvedClassId, bundle) : null;
          const truncateNote = guide.warnings?.[0];
          if (wsState) {
            const withWeaponSet = hints?.weaponSet ? { ...wsState, activeWeaponSet: hints.weaponSet } : wsState;
            store.createBlankBuildInVault(withWeaponSet.buildName, withWeaponSet);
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
            store.setBuildSubTab('guide');
            store.setActiveView('build');
            store.pushToast(
              'gold',
              `${hints?.hostLabel ?? '해외'} 가이드 분석 완료 · ${guide.title}`,
              truncateNote ?? '가이드 탭에서 스킬과 패시브 체크리스트를 바로 따라갈 수 있습니다.',
            );
          }
          return { ok: true };
        }

        // 6. pobb.in / poe.ninja PoB / Pastebin / pob.party / Gist / Raw GitHub / short link / PoB2 XML / WLP2 code
        if (classified.kind === 'pobb_or_share_url' || classified.kind === 'pob2_code_or_xml') {
          const targetInput = classified.extractedUrl ?? text;
          const resolved = await resolveBuildImportInput(targetInput, store.serverUrl, store.squadToken);
          if (!resolved.ok) {
            return fail(resolved.error, Boolean(resolved.requiresAuth));
          }
          // If a raw GitHub/Gist file turned out to be `.build`, `.filter`, or character JSON, re-route safely without keeping a misleading `.pob` filename!
          const fetchedClassified = classifyDroppedOrPastedInput({ text: resolved.codeText });
          if (
            fetchedClassified.kind === 'official_build' ||
            fetchedClassified.kind === 'loot_filter' ||
            fetchedClassified.kind === 'official_character_json'
          ) {
            const derivedName = /^https?:\/\//i.test(targetInput)
              ? decodeURIComponent(targetInput.split(/[?#]/)[0].split('/').pop() ?? '') || undefined
              : undefined;
            return executeImport(resolved.codeText, derivedName, depth + 1);
          }
          const bundle = store.pob2Bundle ?? (await loadFullPob2Bundle(version));
          const imported = await importUniversalBuildCode(resolved.codeText, bundle);
          if (!imported) {
            if (await detectPoe1PobInput(resolved.codeText)) {
              return fail('Path of Exile 1(PoB1) 빌드 코드입니다. Path of Exile 2(PoB2) 빌드 코드나 링크를 넣어 주세요.');
            }
            return fail('빌드 코드를 읽지 못했습니다. 코드 전체가 복사되었는지 확인해 주세요.');
          }
          exitDemoBeforeRealImport();
          store.createBlankBuildInVault(imported.state.buildName, imported.state);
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
          const guide = parseBuildGuide(text, bundle, db);
          const nextProgress = reviseGuide(readGuideProgress(), guide, '');
          try {
            saveGuideProgress(nextProgress);
          } catch {
            // Session only.
          }
          const resolvedClassId = guide.classId ?? store.pob2State.classId;
          exitDemoBeforeRealImport();
          store.setOfficialBuildGuide(officialGuideFromImport(guide, resolvedClassId, '', bundle.gems.guideGemIds));
          const stage = guide.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ?? guide.stages[0];
          const wsState = stage ? workstationFromGuide(guide, stage.id, resolvedClassId, bundle) : null;
          const truncateNote = guide.warnings?.[0];
          if (wsState) {
            store.createBlankBuildInVault(wsState.buildName, wsState);
            store.setBuildSubTab('tree');
            store.pushToast(
              truncateNote ? 'gold' : 'jade',
              `가이드 분석 완료 · ${guide.title}`,
              truncateNote ? `빌드에 반영했습니다. (${truncateNote})` : '빌드와 가이드 체크리스트에 반영했습니다.',
            );
          } else {
            store.setBuildSubTab('guide');
            store.pushToast(
              'gold',
              `가이드 본문 분석 완료 · ${guide.title}`,
              truncateNote ?? '가이드 탭에서 스킬과 장비 옵션을 확인할 수 있습니다.',
            );
          }
          store.setActiveView('build');
          return { ok: true };
        }

        return fail(
          '인식할 수 없는 형식입니다. Mobalytics/Maxroll/pobb.in 링크, .build 파일, PoB2 코드, 아이템 복사 원문, 또는 .filter 파일을 넣어 주세요.',
        );
      } catch (err) {
        return fail(
          err instanceof Error ? err.message : '파일이나 링크를 읽는 중 문제가 생겼습니다.',
          isGuideAuthRequiredError(err),
        );
      }
    },
    [fail, store],
  );

  const runImport = useCallback(
    async (rawText: string, fileName?: string): Promise<ImportOutcome> => {
      if (sharedImportState.busy) {
        return fail('이미 다른 빌드·파일을 가져오는 중입니다. 잠시 후 다시 시도해 주세요.');
      }
      updateSharedImportState({ busy: true, statusText: '형식을 인식하는 중…' });
      try {
        return await executeImport(rawText, fileName);
      } finally {
        updateSharedImportState({ busy: false, statusText: '' });
      }
    },
    [executeImport, fail],
  );

  const importFile = useCallback(
    async (file: File): Promise<ImportOutcome> => {
      if (sharedImportState.busy) {
        return fail('이미 다른 빌드·파일을 가져오는 중입니다. 잠시 후 다시 시도해 주세요.');
      }
      if (file.size > 8 * 1024 * 1024) {
        return fail('8MB 이하의 파일만 불러올 수 있습니다.');
      }
      updateSharedImportState({ busy: true, statusText: `${file.name} 읽는 중…` });
      try {
        let text: string;
        try {
          text = await readDroppedTextFile(file);
        } catch {
          return fail(`'${file.name}' 파일을 읽을 수 없습니다. 폴더가 아닌 개별 파일(.build · .filter · .xml · .wlp2 · .json)을 선택해 주세요.`);
        }
        return await executeImport(text, file.name);
      } finally {
        updateSharedImportState({ busy: false, statusText: '' });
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
      const skippedOverCap = Math.max(0, allFiles.length - 12);
      const list = allFiles.slice(0, 12);
      if (list.length === 0) return fail('선택된 파일이 없습니다.');
      updateSharedImportState({ busy: true, statusText: `파일 ${list.length}개 불러오는 중…` });
      try {
        let lastOutcome: ImportOutcome = { ok: false, error: '파일을 읽지 못했습니다.' };
        let succeeded = 0;
        const failures: Array<{ name: string; error: string }> = [];
        for (const file of list) {
          if (file.size > 8 * 1024 * 1024) {
            const msg = '8MB 이하의 파일만 불러올 수 있습니다.';
            failures.push({ name: file.name, error: msg });
            lastOutcome = fail(msg);
            continue;
          }
          let text: string;
          try {
            text = await readDroppedTextFile(file);
          } catch {
            const msg = '폴더이거나 읽을 수 없는 파일입니다.';
            failures.push({ name: file.name, error: msg });
            lastOutcome = fail(`'${file.name}': ${msg}`);
            continue;
          }
          const res = await executeImport(text, file.name);
          if (res.ok) succeeded += 1;
          else failures.push({ name: file.name, error: res.error });
          lastOutcome = res;
        }
        if (list.length > 1 && succeeded > 0) {
          const capNote = skippedOverCap > 0 ? ` (12개 초과 ${skippedOverCap}개 제외)` : '';
          if (failures.length === 0) {
            store.pushToast(
              'jade',
              `파일 ${succeeded}/${list.length}개 불러오기 완료`,
              `드래그한 빌드·필터 파일을 모두 반영했습니다.${capNote}`,
            );
            return { ok: true };
          }
          const firstFail = failures[0];
          const partialMsg = `${succeeded}개 성공 · ${failures.length}개 실패 (${firstFail.name}: ${firstFail.error})${capNote}`;
          store.pushToast('gold', `파일 ${succeeded}/${list.length}개 부분 반영`, partialMsg);
          return fail(partialMsg);
        }
        return lastOutcome;
      } finally {
        updateSharedImportState({ busy: false, statusText: '' });
      }
    },
    [executeImport, fail, store],
  );

  return { busy, statusText, errorText, requiresAuth, setErrorText, setRequiresAuth, runImport, importFile, importFiles };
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
  const prevTokenRef = useRef<string | null>(store.squadToken);
  const prevAuthModalOpenRef = useRef<boolean>(store.authModalOpen);

  // Resume pending URL import automatically right after the user signs in via AuthModal,
  // and clear it if the user closes AuthModal without signing in.
  useEffect(() => {
    const prevToken = prevTokenRef.current;
    const prevAuthOpen = prevAuthModalOpenRef.current;
    prevTokenRef.current = store.squadToken;
    prevAuthModalOpenRef.current = store.authModalOpen;
    if (!prevToken && store.squadToken) {
      const pending = consumePendingAuthImport();
      if (pending) {
        store.pushToast('jade', '로그인 완료 · 링크 불러오기 재개', '아까 입력한 빌드 링크를 자동으로 불러옵니다.');
        void importer.runImport(pending).then((outcome) => {
          if (!outcome.ok) {
            window.dispatchEvent(
              new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, { detail: { text: pending, error: outcome.error } }),
            );
          }
        });
      }
    } else if (prevAuthOpen && !store.authModalOpen && !store.squadToken) {
      clearPendingAuthImport();
    }
  }, [importer, store, store.squadToken, store.authModalOpen]);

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
        void importer.importFiles(e.dataTransfer.files).then((outcome) => {
          if (!outcome.ok) {
            store.pushToast('crimson', '파일 인식 실패', outcome.error);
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
            window.dispatchEvent(
              new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, { detail: { text: droppedUri, error: outcome.error } }),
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
      if (classified.kind === 'unknown' || classified.kind === 'guide_text') return;
      // Don't hijack item pastes while AI coach drawer or dedicated build gear/trade panels are in use.
      if (
        classified.kind === 'item_text' &&
        (document.querySelector('.ai-drawer') ||
          (store.activeView === 'build' && (store.buildSubTab === 'gear' || store.buildSubTab === 'trade')))
      ) {
        return;
      }
      e.preventDefault();
      if (classified.kind === 'external_community_url') {
        window.dispatchEvent(
          new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, {
            detail: { text: pasted, error: classified.actionGuideKo ?? null },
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
          window.dispatchEvent(
            new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, { detail: { text: pasted, error: outcome.error } }),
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
      <div className="global-drop-overlay" role="status" aria-live="polite" style={{ background: 'rgba(9,11,16,0.45)' }}>
        <div className="global-drop-card" style={{ maxWidth: 380 }}>
          <Loader2 size={28} className="spin" style={{ color: 'var(--gold)' }} />
          <strong style={{ fontSize: 15 }}>{importer.statusText || '빌드 · 파일 불러오는 중…'}</strong>
        </div>
      </div>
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
}: UniversalImportModalProps) {
  const [draft, setDraft] = useState(initialText);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const importer = useUniversalImporter(store);

  useDismiss(open && !importer.busy, onClose, null);
  useModalFocus(open, modalRef);

  useEffect(() => {
    if (open) {
      setDraft(initialText);
      importer.setErrorText(initialError ?? null);
      importer.setRequiresAuth(Boolean(initialError && /웹 모드에서 외부 사이트 링크를 바로 불러오려면 로그인이 필요합니다/.test(initialError)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialText, initialError]);

  const detected = useMemo(
    () => (draft.trim() ? classifyDroppedOrPastedInput({ text: draft }) : null),
    [draft],
  );

  if (!open) return null;

  const handleDropInside = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (e.dataTransfer.files?.length) {
      void importer.importFiles(e.dataTransfer.files).then((outcome) => {
        if (outcome.ok) onClose();
      });
      return;
    }
    const droppedUri = firstUriFromDataTransfer(e.dataTransfer);
    if (droppedUri) {
      setDraft(droppedUri);
      void importer.runImport(droppedUri).then((outcome) => {
        if (outcome.ok) onClose();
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
              multiple
              accept={ACCEPTED_FILE_EXTENSIONS}
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = e.currentTarget.files;
                if (files && files.length > 0) {
                  const picked = Array.from(files);
                  e.currentTarget.value = '';
                  void importer.importFiles(picked).then((outcome) => {
                    if (outcome.ok) onClose();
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
              id="universal-import-input"
              className="textarea"
              rows={3}
              placeholder="Mobalytics · Maxroll(플래너/가이드) · poe.ninja · pobb.in · Pastebin · PoE-Vault · Icy Veins · 인벤 주소, PoB2 코드, 아이템 Ctrl+C 원문 (유튜브/채팅 문장째 붙여넣어도 OK)"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (importer.errorText) importer.setErrorText(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && draft.trim() && !importer.busy) {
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
                {!store.squadToken && importer.requiresAuth && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      stashPendingAuthImport(draft);
                      onClose();
                      store.setAuthModalOpen(true);
                    }}
                  >
                    파티 로그인하고 바로 가져오기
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
                  }}
                >
                  입력 비우고 본문/PoB 붙여넣기
                </button>
                {detected?.extractedUrl && /^https?:\/\//i.test(detected.extractedUrl) && (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    팁: 페이지에서 Ctrl+A → Ctrl+C 후 여기 Ctrl+V 하거나, .build 파일을 내려받아 끌어다 놓으세요.
                  </span>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {importer.busy ? importer.statusText || '분석 중…' : '앱 화면 어디든 파일 드래그 또는 Ctrl+V로 바로 열 수 있습니다.'}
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
