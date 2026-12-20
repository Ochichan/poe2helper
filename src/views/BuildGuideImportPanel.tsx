import { useBuildTransfer } from './build/BuildTransfer';
import { reviewBuild, useImportReview } from './build/ImportReview';
import { resolveLaunchClassTree } from '../engine/launchTreeClassOverrides';
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { recommendedGuideSupports } from '../engine/guideRecommendations';
import { CheckCircle2, Download, ExternalLink, FolderOpen, Sparkles, Star, Upload } from 'lucide-react';
import type { OfficialBuildGuide } from '../data/buildData';
import {
  buildGuideRegex,
  extractEmbeddedBuildLinks,
  isDirectEmbeddedBuildLink,
  isPlannerEmbeddedBuildLink,
  parseBuildGuide,
} from '../engine/guideImportEngine';
import { guideStageHasCalculableSkill, officialGuideFromImport, workstationFromGuide } from '../engine/guideExport';
import {
  classifyDroppedOrPastedInput,
  extractGuideUrlHints,
  needsRelease10BundleForText,
  parseOfficialBuildJsonTolerant,
  readDroppedTextFile,
  safeKoreanFileName,
} from '../engine/universalImport';
import {
  GUIDE_PROGRESS_UPDATED_EVENT,
  stashPendingAuthImport,
  useUniversalImporter,
  type ImportOutcome,
} from '../components/UniversalImportModal';
import { isAllowedPoe2SiteUrl, openAllowedExternalUrl } from '../services/aiBridge';
import {
  fetchGuidePage,
  hasConfiguredSquadServer,
  isGuideAuthRequiredError,
  translateGuideText,
} from '../services/guidePage';
import { reviseGuide, readGuideProgress, saveGuideProgress, type GuideProgress } from '../services/guideProgress';
import {
  calculationVersionForPatchMode,
  loadCraftDb,
  loadFullPob2Bundle,
  type LoadedPob2Bundle,
  type Pob2CalculationVersion,
} from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { isImeComposing } from '../utils/ime';
import './build/guideImport.css';

interface Props {
  store: AppStore;
  onEdit: (guide: OfficialBuildGuide) => void;
}

const GUIDE_SLOT_KO: Readonly<Record<string, string>> = {
  Weapon: '무기',
  Helmet: '투구',
  'Body Armour': '갑옷',
  Gloves: '장갑',
  Boots: '장화',
  Belt: '허리띠',
  Amulet: '목걸이',
  Ring: '반지',
  Shield: '방패',
  Offhand: '보조 장비',
  Quiver: '화살통',
  Any: '공통 장비',
};

function localizeGuideSlot(slot: string): string {
  return GUIDE_SLOT_KO[slot] ?? slot;
}

const VAULT_FULL_ERROR =
  '빌드 보관함(최대 50개)이 가득 차서 새 빌드를 저장하지 못했습니다. 기존 빌드를 정리한 뒤 다시 시도해 주세요.';

function throwOutcomeError(outcome: Extract<ImportOutcome, { ok: false }>): never {
  const err = new Error(outcome.error) as Error & { requiresAuth?: boolean; cancelled?: boolean };
  if (outcome.requiresAuth) err.requiresAuth = true;
  if (outcome.cancelled) err.cancelled = true;
  throw err;
}

async function readGuideWithData(source: string, version: Pob2CalculationVersion, selectedClass?: string) {
  const wants10 =
    version === '1_0' ||
    needsRelease10BundleForText(selectedClass ?? '') ||
    needsRelease10BundleForText(source.slice(0, 60000)) ||
    /\b1\.0\b/.test(source.slice(0, 4000));
  const initialVersion: Pob2CalculationVersion = wants10 ? '1_0' : version;
  let [bundle, db] = await Promise.all([loadFullPob2Bundle(initialVersion), loadCraftDb(initialVersion)]);
  let guide = parseBuildGuide(source, bundle, db);
  const id = selectedClass ?? guide.classId;
  if (
    bundle.tree.version !== '1_0' &&
    needsRelease10BundleForText([id, guide.ascendancyId, guide.title].filter(Boolean).join(' '))
  ) {
    [bundle, db] = await Promise.all([loadFullPob2Bundle('1_0'), loadCraftDb('1_0')]);
    guide = parseBuildGuide(source, bundle, db);
  }
  if (bundle.tree.version === '1_0' && id) {
    const tree = resolveLaunchClassTree(bundle.tree, id, id === guide.classId ? guide.ascendancyId : null);
    if (tree !== bundle.tree) guide = parseBuildGuide(source, { ...bundle, tree }, db);
  }
  return guide;
}

export function BuildGuideImportPanel({ store, onEdit }: Props) {
  const [progress, setProgress] = useState(readGuideProgress);
  const currentVersion = calculationVersionForPatchMode(store.pob2State.patchMode, store.pob2State.treeVersion);
  const guide = progress?.guide;
  const classId = progress?.selectedClass ?? guide?.classId ?? '';
  const guideVersion =
    guide?.dataVersion ??
    (needsRelease10BundleForText([classId, guide?.ascendancyId].filter(Boolean).join(' ')) ? '1_0' : '0_5');
  const [loaded, setLoaded] = useState<LoadedPob2Bundle | null>(null);
  const guideBundle =
    store.pob2Bundle?.tree.version === guideVersion
      ? store.pob2Bundle
      : loaded?.tree.version === guideVersion
        ? loaded
        : null;
  const [url, setUrl] = useState(progress?.sourceUrl ?? '');
  const [draft, setDraft] = useState('');
  const [language, setLanguage] = useState<'ko' | 'en'>('ko');
  const [stageChoice, setStageChoice] = useState('');
  const [error, setError] = useState('');
  const [errorRequiresAuth, setErrorRequiresAuth] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const request = useRef<AbortController | null>(null);
  const delegatedRef = useRef<boolean>(false);
  const paste = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const universalImporter = useUniversalImporter(store);
  const transfer = useBuildTransfer(store);
  const { requestReview, reviewDialog } = useImportReview();
  useEffect(
    () => () => {
      request.current?.abort();
      if (delegatedRef.current) {
        delegatedRef.current = false;
        universalImporter.cancelImport();
      }
    },
    [universalImporter.cancelImport],
  );
  useEffect(() => {
    const onGuideUpdated = () => {
      const next = readGuideProgress();
      setProgress(next);
      if (next?.sourceUrl) setUrl(next.sourceUrl);
      setError('');
      setErrorRequiresAuth(false);
    };
    window.addEventListener(GUIDE_PROGRESS_UPDATED_EVENT, onGuideUpdated);
    return () => window.removeEventListener(GUIDE_PROGRESS_UPDATED_EVENT, onGuideUpdated);
  }, []);
  useEffect(() => {
    if (!guide || guideBundle) return;
    let cancelled = false;
    void loadFullPob2Bundle(guideVersion)
      .then((bundle) => {
        if (!cancelled) setLoaded(bundle);
      })
      .catch(() => {
        if (!cancelled) setError('가이드에 필요한 패치 데이터를 불러오지 못했습니다.');
      });
    return () => {
      cancelled = true;
    };
  }, [guide, guideBundle, guideVersion]);

  const urlHints = useMemo(() => (url.trim() ? extractGuideUrlHints(url) : null), [url]);
  const urlClassification = useMemo(
    () => (url.trim() ? classifyDroppedOrPastedInput({ text: url }) : null),
    [url],
  );
  const hasRemoteServer = hasConfiguredSquadServer(store.serverUrl);

  function update(next: GuideProgress) {
    const saved = saveGuideProgress(next);
    if (!saved.ok) {
      setStorageError(true);
      return;
    }
    setProgress(next);
    setStorageError(false);
  }

  const [pasteOpen, setPasteOpen] = useState(false);

  const cancelRequest = () => {
    request.current?.abort();
    request.current = null;
    if (delegatedRef.current) {
      delegatedRef.current = false;
      universalImporter.cancelImport();
    }
    setBusy('');
  };

  async function run(label: string, action: (signal: AbortSignal) => Promise<void>, delegated = false) {
    if (request.current) return;
    const task = new AbortController();
    request.current = task;
    delegatedRef.current = delegated;
    setError('');
    setErrorRequiresAuth(false);
    setBusy(label);
    try {
      await action(task.signal);
    } catch (e) {
      const wasCancelled =
        typeof e === 'object' && e !== null && (e as { cancelled?: unknown }).cancelled === true;
      if (!task.signal.aborted && !wasCancelled) {
        const authRequired = isGuideAuthRequiredError(e);
        setError(e instanceof Error ? e.message : '가이드를 읽지 못했습니다.');
        setErrorRequiresAuth(authRequired);
        if (label === '링크 읽는 중' && !authRequired) {
          setPasteOpen(true);
          window.setTimeout(() => paste.current?.focus(), 40);
        }
      }
    } finally {
      if (request.current === task) {
        request.current = null;
      }
      delegatedRef.current = false;
      if (!task.signal.aborted) setBusy('');
    }
  }

  function importText(fromUrl: boolean) {
    if (!fromUrl) {
      void run(
        '본문 분석 중',
        async () => {
          const outcome = await universalImporter.runImport(draft);
          if (!outcome.ok) throwOutcomeError(outcome);
        },
        true,
      );
      return;
    }
    let treatAsUrl = fromUrl;
    if (fromUrl) {
      const classified = classifyDroppedOrPastedInput({ text: url });
      if (
        classified.kind === 'pobb_or_share_url' ||
        classified.kind === 'maxroll_planner_url' ||
        classified.kind === 'external_filter_site' ||
        classified.kind === 'external_community_url' ||
        classified.kind === 'external_trade_url' ||
        classified.kind === 'pob2_code_or_xml' ||
        classified.kind === 'official_build' ||
        classified.kind === 'official_character_json' ||
        classified.kind === 'loot_filter' ||
        classified.kind === 'item_text'
      ) {
        void run(
          '링크 읽는 중',
          async () => {
            const outcome = await universalImporter.runImport(url);
            if (!outcome.ok) throwOutcomeError(outcome);
          },
          true,
        );
        return;
      }
      if (classified.kind === 'guide_text') {
        void run(
          '본문 분석 중',
          async () => {
            const outcome = await universalImporter.runImport(url);
            if (!outcome.ok) throwOutcomeError(outcome);
          },
          true,
        );
        return;
      } else if (classified.kind === 'unknown') {
        setError('지원하지 않는 사이트 주소입니다. Mobalytics · Maxroll · poe.ninja · pobb.in · Rentry · 인벤 · 공식 포럼 링크를 넣거나 본문을 복사해 붙여넣어 주세요.');
        setErrorRequiresAuth(false);
        setPasteOpen(true);
        return;
      }
    }
    void run(treatAsUrl ? '링크 읽는 중' : '본문 분석 중', async (signal) => {
      const hints = treatAsUrl ? extractGuideUrlHints(url) : null;
      const targetUrl = hints?.plannerApiUrl ?? hints?.normalizedUrl ?? url;
      const source = treatAsUrl
        ? await fetchGuidePage(targetUrl, store.serverUrl, store.squadToken, signal)
        : fromUrl
          ? url
          : draft;
      if (treatAsUrl) {
        const embedded = extractEmbeddedBuildLinks(source);
        const candidates = [
          ...embedded.filter(isDirectEmbeddedBuildLink),
          ...embedded.filter((lnk) => !isDirectEmbeddedBuildLink(lnk) && isPlannerEmbeddedBuildLink(lnk)),
        ];
        for (const candidateLink of candidates) {
          if (signal.aborted) return;
          delegatedRef.current = true;
          const outcome = await universalImporter.runImport(candidateLink, undefined, { disallowLootFilter: true });
          delegatedRef.current = false;
          if (outcome.ok) return;
          if (outcome.cancelled) return;
          if (outcome.error === VAULT_FULL_ERROR) throwOutcomeError(outcome);
        }
      }
      const parsedGuide = await readGuideWithData(source, currentVersion);
      if (signal.aborted) return;
      const totalGems = parsedGuide.stages.reduce((sum, s) => sum + s.gems.length, 0);
      if (totalGems === 0 && parsedGuide.passives.length === 0 && parsedGuide.options.length === 0) {
        throw new Error(
          treatAsUrl
            ? /poe2?\.ninja|poeplanner\.com/i.test(targetUrl)
              ? "이 페이지는 동적 렌더링 화면이라 스킬·패시브가 비어 있습니다. 사이트에서 'Copy PoB' 코드를 복사하거나 Ctrl+A → Ctrl+C로 본문을 붙여넣어 주세요."
              : '이 페이지에서 PoE 2 스킬·패시브·장비 정보를 찾지 못했습니다. 브라우저에서 본문 전체(Ctrl+A → Ctrl+C)를 복사해 아래에 붙여넣어 주세요.'
            : '붙여넣은 본문에서 PoE 2 스킬·패시브·장비 정보를 찾지 못했습니다. 스킬이나 장비가 포함된 가이드 본문을 붙여넣어 주세요.',
        );
      }
      if (parsedGuide.warnings?.length) {
        store.pushToast('gold', '긴 가이드 일부 생략 안내', parsedGuide.warnings[0]);
      }
      if (hints?.slugTitle && (!parsedGuide.title || parsedGuide.title.length < 3)) {
        parsedGuide.title = hints.slugTitle;
      }
      update(reviseGuide(progress, parsedGuide, treatAsUrl ? url.trim() : ''));
      const rawVariantId = hints?.variantId?.trim().toLowerCase() ?? '';
      const variantNeedle = rawVariantId.replace(/[-_]+/g, ' ');
      const matchedVariant = rawVariantId
        ? parsedGuide.stages.find((s) => s.sourceVariantId?.toLowerCase() === rawVariantId) ??
          parsedGuide.stages.find(
            (s) =>
              (s.sourceVariantId && s.sourceVariantId.toLowerCase().includes(rawVariantId)) ||
              s.id.toLowerCase().includes(variantNeedle) ||
              s.title.toLowerCase().replace(/[-_]+/g, ' ').includes(variantNeedle),
          )
        : undefined;
      setStageChoice(matchedVariant?.id ?? '');
    });
  }

  async function importDroppedBuildFile(file: File) {
    if (file.size > 8 * 1024 * 1024) {
      setError('8MB 이하의 파일만 불러올 수 있습니다.');
      return;
    }
    const ext = file.name.includes('.') ? file.name.toLowerCase().split('.').pop() ?? '' : '';
    if (ext && ext !== 'build' && ext !== 'html' && ext !== 'htm' && ext !== 'md' && ext !== 'txt') {
      void run(
        '파일 읽는 중',
        async () => {
          const outcome = await universalImporter.importFile(file);
          if (!outcome.ok) {
            if (outcome.requiresAuth && outcome.retryText) setUrl(outcome.retryText);
            throwOutcomeError(outcome);
          }
        },
        true,
      );
      return;
    }
    void run('.build 파일 읽는 중', async (signal) => {
      const text = await readDroppedTextFile(file);
      if (signal.aborted) return;
      const classified = classifyDroppedOrPastedInput({ text, fileName: file.name });
      if (
        classified.kind === 'pobb_or_share_url' ||
        classified.kind === 'pob2_code_or_xml' ||
        classified.kind === 'loot_filter' ||
        classified.kind === 'official_character_json' ||
        classified.kind === 'official_build' ||
        classified.kind === 'guide_text' ||
        classified.kind === 'item_text' ||
        classified.kind === 'external_guide_url' ||
        classified.kind === 'maxroll_planner_url' ||
        classified.kind === 'external_filter_site' ||
        classified.kind === 'external_community_url' ||
        classified.kind === 'external_trade_url'
      ) {
        delegatedRef.current = true;
        const outcome = await universalImporter.runImport(text, file.name);
        delegatedRef.current = false;
        if (!outcome.ok) {
          if (outcome.requiresAuth && (classified.extractedUrl || outcome.retryText)) {
            setUrl(classified.extractedUrl ?? outcome.retryText ?? '');
          }
          throwOutcomeError(outcome);
        }
        return;
      }
      const tolerant = parseOfficialBuildJsonTolerant(text, file.name);
      if (tolerant) {
        delegatedRef.current = true;
        const outcome = await universalImporter.runImport(text, file.name, { forceOfficialBuild: true });
        delegatedRef.current = false;
        if (!outcome.ok) throwOutcomeError(outcome);
        return;
      }
      if (ext === 'build') {
        throw new Error('이 .build 파일에서 빌드 구성을 찾지 못했습니다. 올바른 JSON 형식인지 확인해 주세요.');
      }
      const parsedGuide = await readGuideWithData(text, currentVersion);
      if (signal.aborted) return;
      const totalGems = parsedGuide.stages.reduce((sum, s) => sum + s.gems.length, 0);
      if (totalGems === 0 && parsedGuide.passives.length === 0 && parsedGuide.options.length === 0) {
        throw new Error(
          '이 파일에서 PoE 2 스킬·패시브·장비 정보를 찾지 못했습니다. .build 파일이나 빌드 가이드 본문을 선택해 주세요.',
        );
      }
      update(reviseGuide(progress, parsedGuide, ''));
      setStageChoice('');
    });
  }

  function handleDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 1) {
      const picked = Array.from(files);
      void run(
        `파일 ${picked.length}개 읽는 중`,
        async () => {
          const outcome = await universalImporter.importFiles(picked);
          if (!outcome.ok) {
            if (outcome.requiresAuth && outcome.retryText) setUrl(outcome.retryText);
            throwOutcomeError(outcome);
          }
        },
        true,
      );
      return;
    }
    const file = files?.[0];
    if (file) {
      void importDroppedBuildFile(file);
      return;
    }
    const uriList = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    const droppedUrl = uriList
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && /^https?:\/\//i.test(l));
    if (droppedUrl) {
      setUrl(droppedUrl);
      void run(
        '링크 읽는 중',
        async () => {
          const outcome = await universalImporter.runImport(droppedUrl);
          if (!outcome.ok) throwOutcomeError(outcome);
        },
        true,
      );
    }
  }

  function chooseClass(next: string) {
    if (!progress || !guide) return;
    void run('패시브 대조 중', async (signal) => {
      const parsed = await readGuideWithData(guide.originalText ?? guide.body, guideVersion, next);
      if (signal.aborted) return;
      update({ ...progress, selectedClass: next, guide: parsed });
    });
  }

  const stage =
    guide?.stages.find((s) => s.id === stageChoice) ??
    guide?.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ??
    guide?.stages[0];
  const regex = guide && progress ? buildGuideRegex(guide.options, progress.starred, language) : '';
  const changeMark = (key: 'checked' | 'starred', id: string) => {
    if (!progress) return;
    const current = progress[key];
    update({ ...progress, [key]: current.includes(id) ? current.filter((v) => v !== id) : [...current, id] });
  };
  const asOfficial = () =>
    guide && progress && guideBundle
      ? officialGuideFromImport(guide, classId, progress.translation, guideBundle.gems.guideGemIds)
      : null;

  const classLabelKo = useMemo(() => {
    if (!guide?.classId) return '';
    const cls = guideBundle?.tree.classes.find((c) => c.id === guide.classId);
    const asc = cls?.ascendancies.find((a) => a.id === guide.ascendancyId);
    const cName = cls?.nameKo ?? (guide.classId === 'Duelist' ? '듀얼리스트' : guide.classId === 'Shadow' ? '쉐도우' : guide.classId);
    const aName = asc?.nameKo ?? guide.ascendancyId ?? '';
    return [cName, aName].filter(Boolean).join(' · ');
  }, [guide, guideBundle]);

  const openableErrorUrl = useMemo(() => {
    const candidate = urlClassification?.extractedUrl;
    if (!candidate || !/^https?:\/\//i.test(candidate)) return null;
    const httpsUrl = candidate.replace(/^http:\/\//i, 'https://');
    return isAllowedPoe2SiteUrl(httpsUrl) ? httpsUrl : null;
  }, [urlClassification?.extractedUrl]);

  const canOpenAsBuild = Boolean(!busy && guideBundle?.tree.classes.some((c) => c.id === classId) && guideStageHasCalculableSkill(stage, guideBundle));

  return (
    <section
      className={`panel guide-import ${dragOver ? 'is-drag-over' : ''}`}
      aria-label="해외 빌드 가이드"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
    >
      <header className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2 className="panel-title">해외 빌드 링크 · .build 파일 바로 가져오기</h2>
        <button
          type="button"
          className="btn btn-sm"
          disabled={!!busy}
          onClick={() => fileInputRef.current?.click()}
        >
          <FolderOpen size={13} />
          .build 파일 열기
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".build,.xml,.json,.wlp2,.pob,.txt,.filter,.html,.htm,.md"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void importDroppedBuildFile(file);
          }}
        />
      </header>
      <div className="panel-body">
        <label className="field-label" htmlFor="guide-source-url">
          해외·국내 빌드 주소 붙여넣기 (Mobalytics · Maxroll · poe.ninja · pobb.in · PoE2DB · PoE-Vault · Icy Veins · 인벤)
        </label>
        <div className="guide-actions">
          <input
            className="input"
            id="guide-source-url"
            aria-label="해외 가이드 URL"
            type="url"
            placeholder="예: https://mobalytics.gg/ko/poe-2/builds/... 또는 https://maxroll.gg/poe2/planner/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeComposing(e) && url.trim() && !busy) {
                e.preventDefault();
                importText(true);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!busy || !url.trim()}
            title={!url.trim() ? '먼저 빌드 링크를 입력해 주세요.' : undefined}
            onClick={() => importText(true)}
          >
            <Upload size={13} />
            링크 바로 가져오기
          </button>
        </div>

        {urlHints ? (
          <div className="detected-pill-row" role="status" style={{ marginTop: 6 }}>
            <CheckCircle2 size={14} style={{ color: 'var(--jade)' }} />
            <span>
              <strong>{urlHints.hostLabel}</strong> 링크 인식됨
              {urlHints.weaponSet ? ` · 무기 세트 ${urlHints.weaponSet}` : ''}
              {urlHints.variantId ? ` · 변형(${urlHints.variantId})` : ''}
            </span>
          </div>
        ) : (
          urlClassification &&
          urlClassification.kind !== 'unknown' && (
            <div className="detected-pill-row" role="status" style={{ marginTop: 6 }}>
              <CheckCircle2 size={14} style={{ color: 'var(--jade)' }} />
              <span>
                <strong>{urlClassification.labelKo}</strong> 인식됨
              </span>
            </div>
          )
        )}

        <details
          style={{ marginTop: 8 }}
          open={pasteOpen}
          onToggle={(e) => setPasteOpen(e.currentTarget.open)}
        >
          <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            링크가 막혔다면? 페이지 글 복사해서 붙여넣기 (또는 .build 파일 끌어다 놓기)
          </summary>
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className="field-label" htmlFor="guide-source-text">가이드 본문 붙여넣기</label>
            <textarea
              id="guide-source-text"
              ref={paste}
              className="textarea"
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="웹페이지에서 Ctrl+A → Ctrl+C 한 내용을 그대로 붙여넣으세요."
            />
            <div className="guide-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!!busy || !draft.trim()}
                onClick={() => importText(false)}
              >
                붙여넣은 본문 분석
              </button>
            </div>
          </div>
        </details>

        {busy && (
          <div role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <span style={{ fontSize: 12.5, color: 'var(--gold-bright)' }}>{busy}…</span>
            <button type="button" className="btn btn-sm" onClick={cancelRequest}>
              요청 취소
            </button>
          </div>
        )}
        {error && (
          <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <p style={{ color: '#f08080', fontSize: 12.5, margin: 0 }}>{error}</p>
            {((errorRequiresAuth && hasRemoteServer) || openableErrorUrl) && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {errorRequiresAuth && hasRemoteServer && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      void (async () => {
                        if (url.trim()) stashPendingAuthImport(url.trim());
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
                {openableErrorUrl && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void openAllowedExternalUrl(openableErrorUrl).then((res) => {
                        if (!res.ok) store.pushToast('crimson', '브라우저 열기 실패', res.error ?? '허용되지 않은 주소입니다.');
                      })
                    }
                  >
                    <ExternalLink size={12} />
                    브라우저에서 페이지 열기
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {storageError && (
          <p role="alert">기기에 저장할 공간이 없습니다. 지금 보이는 진행 상태는 창을 닫으면 사라집니다.</p>
        )}

        {guide && progress && (
          <article className="guide-result">
            <h3>{guide.title}</h3>
            {progress.sourceUrl && <small>{progress.sourceUrl}</small>}
            {classLabelKo && <p>{classLabelKo}</p>}
            {guide.stages.map((s) => (
              <fieldset key={s.id} disabled={!!busy} className="guide-stage">
                <legend>{s.title}</legend>
                {s.gems.length === 0 && <span>이 구간에서 확인된 스킬 젬이 없습니다.</span>}
                {s.gems.map((gem) => {
                  const linked = s.gems.find((g) => g.kind === 'active' && g.id === gem.linkedTo);
                  const hints =
                    gem.kind === 'active' && guideBundle
                      ? recommendedGuideSupports(
                          gem.id,
                          s.gems.filter((g) => g.linkedTo === gem.id).map((g) => g.id),
                          guideBundle.gems,
                        )
                      : [];
                  return (
                    <Fragment key={gem.key}>
                      <label className="guide-gem">
                        <input
                          type="checkbox"
                          aria-label={`${s.title} ${gem.nameKo} 장착`}
                          checked={progress.checked.includes(gem.key)}
                          onChange={() => changeMark('checked', gem.key)}
                        />
                        <span>{gem.nameKo}</span>
                        {gem.nameEn !== gem.nameKo && <small lang="en">{gem.nameEn}</small>}
                        {linked && <small>{linked.nameKo} 보조</small>}
                      </label>
                      {hints.length > 0 && (
                        <details className="guide-recommended">
                          <summary>{gem.nameKo} · 게임 추천 보조젬</summary>
                          <p>{hints.join(' · ')}</p>
                        </details>
                      )}
                    </Fragment>
                  );
                })}
              </fieldset>
            ))}
            {guide.passives.length > 0 && <p>주요 패시브 · {guide.passives.map((p) => p.nameKo).join(' · ')}</p>}
            {guide.options.length > 0 && (
              <section aria-label="가이드 장비 옵션">
                <h4>장비 옵션 · 상점 검색어 만들기</h4>
                <p className="panel-hint">
                  상점에서 찾을 옵션에 별표를 누르면 게임 상점 검색창에 바로 붙여넣을 수 있는 검색어를 만들어 드립니다.
                </p>
                {guide.options.map((o) => (
                  <button
                    type="button"
                    disabled={!!busy}
                    key={o.id}
                    className="guide-option"
                    aria-label={`${localizeGuideSlot(o.slot)} ${o.textKo ?? o.textEn} 별표`}
                    aria-pressed={progress.starred.includes(o.id)}
                    onClick={() => changeMark('starred', o.id)}
                  >
                    <Star size={15} fill={progress.starred.includes(o.id) ? 'currentColor' : 'none'} />
                    <small>{localizeGuideSlot(o.slot)}</small>
                    <span>{o.textKo ?? o.textEn}</span>
                  </button>
                ))}
                <fieldset className="guide-actions guide-language">
                  <legend>게임 언어</legend>
                  {(['ko', 'en'] as const).map((value) => (
                    <label key={value}>
                      <input
                        type="radio"
                        name="guide-regex-lang"
                        checked={language === value}
                        onChange={() => setLanguage(value)}
                      />{' '}
                      {value === 'ko' ? '한국어 클라이언트' : '영문 클라이언트'}
                    </label>
                  ))}
                </fieldset>
                <output className="regex-output-box">{regex || '별표한 옵션이 여기에 상점 검색어로 만들어집니다.'}</output>
                <div className="guide-actions">
                  <small>{regex.length} / 250자</small>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!regex || !!busy}
                    title={!regex ? '먼저 원하는 옵션의 별표를 눌러 상점 검색어를 만들어 주세요.' : undefined}
                    onClick={() =>
                      store.saveRegexQuickslot({
                        nameKo: guide.title,
                        mode: 'vendor',
                        clientLang: language,
                        regex,
                      })
                    }
                  >
                    상점 검색어 저장
                  </button>
                </div>
              </section>
            )}
            <details>
              <summary>가이드 원문 · 한영 용어 대조</summary>
              <p className="guide-prose">{guide.body}</p>
              {guide.glossary.length > 0 && (
                <dl>
                  {guide.glossary.map(({ en, ko }) => (
                    <div key={en}>
                      <dt lang="en">{en}</dt>
                      <dd>{ko}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {store.aiSettings.provider === 'local_coach' ? (
                <button type="button" className="btn btn-sm" onClick={() => store.setAiConnectionModalOpen(true)}>
                  번역용 AI 연결하기
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!!busy}
                  onClick={() =>
                    void run('번역 중', async (signal) => {
                      const translation = await translateGuideText(
                        guide.body,
                        guide.glossary.map(({ en, ko }) => [en, ko]),
                        store.aiSettings,
                        signal,
                      );
                      if (!signal.aborted) update({ ...progress, translation });
                    })
                  }
                >
                  연결한 AI로 한글 번역
                </button>
              )}
              {progress.translation && <p className="guide-prose">{progress.translation}</p>}
            </details>

            <div className="guide-actions">
              <label>
                직업 선택{' '}
                <select className="select" value={classId} disabled={!!busy} onChange={(e) => chooseClass(e.target.value)}>
                  <option value="" disabled>직업을 고르세요</option>
                  {guideBundle?.tree.version === '0_5' && (
                    <>
                      <option value="Duelist">듀얼리스트</option>
                      <option value="Shadow">쉐도우</option>
                    </>
                  )}
                  {guideBundle?.tree.classes.map((c) => (
                    <option key={c.id} value={c.id}>{c.nameKo}</option>
                  ))}
                </select>
              </label>
              {guide.stages.length > 1 && (
                <label>
                  적용할 육성 구간{' '}
                  <select className="select" value={stage?.id ?? ''} onChange={(e) => setStageChoice(e.target.value)}>
                    {guide.stages.map((s) => (
                      <option key={s.id} value={s.id}>{s.title}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="guide-actions" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canOpenAsBuild}
                title={!canOpenAsBuild ? '직업을 선택하고 스킬 젬이 있는 구간을 고르면 바로 열 수 있습니다.' : undefined}
                onClick={async () => {
                  if (!stage || !guideBundle) return;
                  const state = workstationFromGuide(guide, stage.id, classId, guideBundle);
                  const output = asOfficial();
                  if (!state) {
                    setError('이 구간을 빌드로 변환하지 못했습니다. 다른 구간을 선택하세요.');
                    return;
                  }
                  const withWs = urlHints?.weaponSet ? { ...state, activeWeaponSet: urlHints.weaponSet } : state;
                  try {
                    const draft = await reviewBuild('공략에서 선택한 구간', withWs,
                      output ? ['현재 가이드 편집 내용도 이 공략으로 교체합니다.'] : [], guideBundle);
                    requestReview(draft.review, () => {
                      if (!store.canCreateBuildInVault()) {
                        setError(VAULT_FULL_ERROR);
                        setErrorRequiresAuth(false);
                        return;
                      }
                      if (store.isDemoDataActive) store.clearDemoData();
                      if (!store.createBlankBuildInVault(draft.state.buildName, draft.state)) {
                        setError(VAULT_FULL_ERROR);
                        setErrorRequiresAuth(false);
                        return;
                      }
                      if (output) onEdit(output);
                      store.setBuildSubTab('tree');
                    });
                  } catch {
                    setError('공략 미리보기를 준비하지 못했습니다. 트리 버전을 확인하고 다시 시도하세요.');
                  }
                }}
              >
                <Sparkles size={13} />
                새 빌드로 열기
              </button>
              <button
                type="button"
                className="btn"
                disabled={!!busy || !classId || !guideBundle}
                title={!classId ? '먼저 위에서 직업을 선택해 주세요.' : undefined}
                onClick={() => {
                  const output = asOfficial();
                  if (output) {
                    transfer.open({ target: 'guide', name: safeKoreanFileName(guide.title, '.build'), guide: output });
                  }
                }}
              >
                <Download size={13} />
                인게임 .build 파일로 저장
              </button>
              {!canOpenAsBuild && !busy && (
                <span className="panel-hint">
                  {!classId ? '먼저 위에서 직업을 선택해 주세요.' : '이 구간에 스킬 젬이 없어 인게임 .build로만 저장할 수 있습니다.'}
                </span>
              )}
            </div>
          </article>
        )}
      </div>
      {universalImporter.reviewDialog}
      {reviewDialog}
      {transfer.dialog}
    </section>
  );
}
