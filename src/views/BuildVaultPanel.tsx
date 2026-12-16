import { reviewBuild, useImportReview } from './build/ImportReview';
import { useState } from 'react';
import {
  BookOpen,
  Copy,
  Download,
  FolderPlus,
  GitCompare,
  Layers,
  Plus,
  Save,
  Share2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  OPEN_UNIVERSAL_IMPORT_EVENT,
  useUniversalImporter,
  type OpenUniversalImportDetail,
} from '../components/UniversalImportModal';
import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../data/buildPresets';
import { applyPob2PatchModeTransition, legacyModeUnavailable } from '../data/poe2ItemCatalog';
import { detectPoe1PobInput, encodePob2XmlCode, importUniversalBuildCode } from '../engine/pob2XmlCodec';
import {
  classifyDroppedOrPastedInput,
  needsRelease10BundleForText,
  readDroppedTextFile,
  safeKoreanFileName,
} from '../engine/universalImport';
import { calculatePob2Build } from '../engine/pob2Engine';
import {
  importOfficialCharacterJson,
  MAX_OFFICIAL_CHARACTER_JSON_BYTES,
  OfficialCharacterImportError,
} from '../engine/officialCharacterImport';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { isTauriRuntime, writeClipboard } from '../services/nativeBridge';
import { hasPob2Engine } from '../services/pob2Bridge';
import { loadFullPob2Bundle } from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import type { Pob2PatchMode } from '../types/pob2';
import { isImeComposing } from '../utils/ime';
import { buildDpsSummary, CalculationCoverageNotice, completeDpsText } from './build/CalculationCoverageNotice';

function deriveFileNameFromUrl(rawUrl: string): string | undefined {
  if (!/^https?:\/\//i.test(rawUrl)) return undefined;
  const tail = rawUrl.split(/[?#]/)[0].split('/').pop() ?? '';
  if (!tail) return undefined;
  try {
    return decodeURIComponent(tail) || undefined;
  } catch {
    return tail || undefined;
  }
}

interface BuildVaultPanelProps {
  store: AppStore;
}

export function BuildVaultPanel({ store }: BuildVaultPanelProps) {
  const { requestReview, reviewDialog } = useImportReview();
  const [newBuildName, setNewBuildName] = useState<string>('');
  const [newBuildTags, setNewBuildTags] = useState<string>('');
  const [universalCodeDraft, setUniversalCodeDraft] = useState<string>('');
  const [importingCode, setImportingCode] = useState<boolean>(false);
  const [importingCharacter, setImportingCharacter] = useState<boolean>(false);
  const [characterImportReport, setCharacterImportReport] = useState<{
    fileName: string; warnings: string[]; limitations: string[];
  } | null>(null);
  const [confirmOverwriteActive, setConfirmOverwriteActive] = useState(false);
  const [confirmDeleteBuildId, setConfirmDeleteBuildId] = useState<string | null>(null);
  const universalImporter = useUniversalImporter(store);

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;
  const savedBuilds = store.savedBuilds;
  const prefs = store.displayPrefs;
  const isExpert = prefs?.uiMode === 'expert';
  const currentClsKo = bundle?.tree.classes.find((c) => c.id === pob.classId)?.nameKo ?? pob.classId;
  const currentAscKo =
    bundle?.tree.classes
      .find((c) => c.id === pob.classId)
      ?.ascendancies.find((a) => a.id === pob.ascendancyId)?.nameKo ?? pob.ascendancyId;
  const patchMode: Pob2PatchMode = pob.treeVersion === '1_0' ? '1.0' : pob.patchMode ?? '0.5';
  const releaseCharacterImport = bundle?.gems.version === '1_0' || bundle?.tree.version === '1_0';
  const canImportOfficialCharacter = releaseCharacterImport || isTauriRuntime() || hasPob2Engine();

  const handleSaveNewBuild = () => {
    const name = newBuildName.trim() || pob.buildName;
    const tags = newBuildTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 6);
    if (!store.saveCurrentBuildToVault(name, tags)) return;
    setNewBuildName('');
    setNewBuildTags('');
  };

  const handleCopyWlp2 = async () => {
    const code = store.exportPob2ShareCode();
    await writeClipboard(code);
    store.pushToast('jade', '수첩 공유 코드 복사 완료', '전체 빌드(트리·장비·플라스크·호신부·설정·메모)를 복사했습니다.');
  };

  const handleCopyPob2XmlCode = async () => {
    try {
      const code = await encodePob2XmlCode(pob, bundle);
      await writeClipboard(code);
      store.pushToast('jade', 'PoB2 호환 코드 복사 완료', 'Path of Building 2 / pobb.in 호환 zlib XML 코드를 복사했습니다.');
    } catch {
      store.pushToast('crimson', 'PoB2 코드 생성 실패', '브라우저 압축 API를 사용할 수 없습니다.');
    }
  };

  const handleUniversalImport = async (input = universalCodeDraft) => {
    const trimmed = input.trim();
    if (!trimmed) return;
    const classified = classifyDroppedOrPastedInput({ text: trimmed });
    if (
      classified.kind === 'external_guide_url' ||
      classified.kind === 'maxroll_planner_url' ||
      classified.kind === 'external_community_url' ||
      classified.kind === 'external_trade_url' ||
      classified.kind === 'official_build' ||
      classified.kind === 'official_character_json' ||
      classified.kind === 'external_filter_site' ||
      classified.kind === 'loot_filter' ||
      classified.kind === 'item_text' ||
      classified.kind === 'guide_text'
    ) {
      setImportingCode(true);
      try {
        const outcome = await universalImporter.runImport(trimmed);
        if (outcome.ok) {
          setUniversalCodeDraft('');
        } else {
          window.dispatchEvent(
            new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
              detail: {
                text: trimmed,
                error: outcome.error,
                requiresAuth: Boolean(outcome.requiresAuth),
              },
            }),
          );
        }
      } finally {
        setImportingCode(false);
      }
      return;
    }
    setImportingCode(true);
    try {
      const targetInput = classified.extractedUrl ?? trimmed;
      const resolved = await resolveBuildImportInput(targetInput, store.serverUrl, store.squadToken);
      if (!resolved.ok) {
        if (resolved.requiresAuth) {
          window.dispatchEvent(
            new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
              detail: { text: trimmed, error: resolved.error, requiresAuth: true },
            }),
          );
        } else {
          store.pushToast('crimson', '빌드 가져오기 실패', resolved.error);
        }
        return;
      }
      const fetchedClassified = classifyDroppedOrPastedInput({ text: resolved.codeText });
      const fetchedKind = fetchedClassified.kind;
      const shouldReroute =
        fetchedKind === 'official_build' ||
        fetchedKind === 'loot_filter' ||
        fetchedKind === 'official_character_json' ||
        fetchedKind === 'guide_text' ||
        fetchedKind === 'maxroll_planner_url' ||
        fetchedKind === 'external_guide_url' ||
        (fetchedKind === 'pobb_or_share_url' &&
          Boolean(fetchedClassified.extractedUrl) &&
          fetchedClassified.extractedUrl !== targetInput);
      if (shouldReroute) {
        const rawDerived = deriveFileNameFromUrl(targetInput);
        const derivedExt = rawDerived?.includes('.') ? rawDerived.toLowerCase().split('.').pop() ?? '' : '';
        const conflictingExt =
          derivedExt === 'pob' ||
          derivedExt === 'xml' ||
          derivedExt === 'wlp2' ||
          (derivedExt === 'filter' && fetchedKind !== 'loot_filter') ||
          (derivedExt === 'build' && fetchedKind !== 'official_build');
        const derivedName =
          fetchedKind === 'official_build' || fetchedKind === 'loot_filter' || fetchedKind === 'official_character_json'
            ? conflictingExt
              ? undefined
              : rawDerived
            : undefined;
        const outcome = await universalImporter.runImport(resolved.codeText, derivedName);
        if (outcome.ok) {
          setUniversalCodeDraft('');
        } else {
          window.dispatchEvent(
            new CustomEvent<OpenUniversalImportDetail>(OPEN_UNIVERSAL_IMPORT_EVENT, {
              detail: {
                text: trimmed,
                error: outcome.error,
                requiresAuth: Boolean(outcome.requiresAuth),
              },
            }),
          );
        }
        return;
      }
      const res = await importUniversalBuildCode(resolved.codeText, bundle);
      if (!res) {
        if (await detectPoe1PobInput(resolved.codeText)) {
          store.pushToast('crimson', 'PoE 1(PoB1) 빌드 코드', 'Path of Exile 1 코드입니다. Path of Exile 2(PoB2) 코드를 넣어 주세요.');
          return;
        }
        store.pushToast(
          'crimson',
          '빌드 코드 인식 실패',
          'Mobalytics · Maxroll · poe.ninja · pobb.in · Pastebin 링크, 수첩/PoB2 공유 코드, 또는 <PathOfBuilding> XML을 확인해 주세요.',
        );
        return;
      }
      const fmtLabel =
        resolved.sourceLabel !== '붙여넣기 코드'
          ? resolved.sourceLabel
          : res.format === 'wlp2'
            ? '수첩 공유 코드'
            : res.format === 'pob2_xml'
              ? 'PoB2 XML'
              : 'PoB2 공유 코드';
      const warnings = res.warnings ?? [];
      const draft = await reviewBuild(fmtLabel, res.state, warnings, bundle);
      requestReview(draft.review, () => {
        if (!store.canCreateBuildInVault()) {
          store.pushToast(
            'crimson',
            '빌드 보관함 가득 참',
            '빌드 보관함(최대 50개)이 가득 차서 새 빌드를 저장하지 못했습니다. 기존 빌드를 정리한 뒤 다시 시도해 주세요.',
          );
          return;
        }
        if (store.isDemoDataActive) store.clearDemoData();
        if (!store.createBlankBuildInVault(draft.state.buildName, draft.state)) return;
        setUniversalCodeDraft('');
        store.pushToast(
          warnings.length > 0 ? 'gold' : 'jade',
          `${fmtLabel} 불러오기 완료`,
          warnings.length > 0 ? `${res.state.buildName} · 옮기지 못한 항목 ${warnings.length}건: ${warnings[0]}` : res.state.buildName,
        );
      });
    } catch {
      store.pushToast('crimson', '빌드 코드 인식 실패', '코드를 읽는 중 오류가 났습니다. 코드 전체를 다시 복사해 붙여 넣어 주세요.');
    } finally {
      setImportingCode(false);
    }
  };

  const handleOfficialCharacterFile = async (file: File | null) => {
    if (!file || importingCharacter) return;
    if (file.size > MAX_OFFICIAL_CHARACTER_JSON_BYTES) {
      store.pushToast('crimson', '캐릭터 파일 가져오기 실패', '캐릭터 파일은 4MB 이하여야 합니다.');
      return;
    }
    if (!bundle) {
      store.pushToast('crimson', '캐릭터 파일 가져오기 실패', 'PoB2 데이터가 아직 준비되지 않았습니다. 잠시 뒤 다시 시도해 주세요.');
      return;
    }
    setImportingCharacter(true);
    setCharacterImportReport(null);
    try {
      const rawText = await readDroppedTextFile(file);
      const targetBundle =
        bundle.tree.version !== '1_0' && needsRelease10BundleForText(rawText.slice(0, 12000))
          ? await loadFullPob2Bundle('1_0')
          : bundle;
      const result = await importOfficialCharacterJson(rawText, targetBundle);
      const draft = await reviewBuild('공식 캐릭터 파일', result.state, [...result.warnings, ...result.limitations], targetBundle);
      requestReview(draft.review, () => {
        if (!store.canCreateBuildInVault()) {
          store.pushToast(
            'crimson',
            '빌드 보관함 가득 참',
            '빌드 보관함(최대 50개)이 가득 차서 새 빌드를 저장하지 못했습니다. 기존 빌드를 정리한 뒤 다시 시도해 주세요.',
          );
          return;
        }
        if (store.isDemoDataActive) store.clearDemoData();
        if (!store.createBlankBuildInVault(result.source.name, draft.state)) return;
        setCharacterImportReport({ fileName: file.name, warnings: result.warnings, limitations: result.limitations });
        const issueCount = result.warnings.length + result.limitations.length;
        store.pushToast(
          issueCount ? 'gold' : 'jade',
          `공식 캐릭터 불러오기 완료 · ${result.source.name}`,
          issueCount ? `장비, 스킬, 패시브를 새 보관함 슬롯에 저장했습니다. 아래 제한 사항 ${issueCount}건을 확인해 주세요.` : '장비, 스킬, 패시브를 새 보관함 슬롯에 저장했습니다.',
        );
      });
    } catch (error) {
      const message = error instanceof OfficialCharacterImportError
        ? error.message
        : '내장 PoB2 엔진이 이 파일을 변환하지 못했습니다.';
      store.pushToast('crimson', '캐릭터 파일 가져오기 실패', `${message} 현재 빌드는 바뀌지 않았습니다.`);
    } finally {
      setImportingCharacter(false);
    }
  };

  const handleSwitchPatchMode = (nextMode: Pob2PatchMode) => {
    if (nextMode === patchMode) return;
    store.setPob2State((prev) => applyPob2PatchModeTransition(prev, nextMode));
    if (nextMode === '1.0') {
      store.pushToast('gold', '1.0 데이터 활성', '1.0 전용 패시브 프로필과 계산 데이터를 불러왔습니다.');
    } else {
      store.pushToast('gold', '0.5 번들 기준 모드 전환', '0.5 저항 페널티·퀘스트 보상·호신부 3칸 기준으로 복원했습니다.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {reviewDialog}
      {isExpert && report && <CalculationCoverageNotice report={report} precise={store.pobPrecise?.view} />}
      <div className="equal-split">
        <section className="panel stretch-panel" aria-label="로컬 빌드 보관함">
          <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">
              <Layers size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              내 빌드 보관함 ({savedBuilds.length}개)
            </h2>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              {store.activeSavedBuildId && savedBuilds.some((b) => b.id === store.activeSavedBuildId) && (
                confirmOverwriteActive ? (
                  <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        store.overwriteSavedBuild(store.activeSavedBuildId!);
                        setConfirmOverwriteActive(false);
                      }}
                    >
                      덮어쓰기 확인
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmOverwriteActive(false)}
                    >
                      취소
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setConfirmOverwriteActive(true)}
                  >
                    <Save size={12} />
                    활성 슬롯 덮어쓰기
                  </button>
                )
              )}
              <button type="button" className="btn btn-sm" onClick={() => store.createBlankBuildInVault()}>
                <FolderPlus size={12} />
                새 빈 빌드
              </button>
            </div>
          </div>

          <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <input
                className="input"
                style={{ flex: '1.3 1 150px', minWidth: 0 }}
                placeholder={`저장할 빌드 이름 (기본: ${pob.buildName.slice(0, 18)})`}
                aria-label="보관함에 저장할 빌드 이름"
                value={newBuildName}
                onChange={(e) => setNewBuildName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isImeComposing(e)) handleSaveNewBuild();
                }}
              />
              <input
                className="input"
                style={{ flex: '1 1 130px', minWidth: 0 }}
                placeholder="태그 (쉼표 구분, 예: 스타터,보스)"
                aria-label="빌드 태그"
                value={newBuildTags}
                onChange={(e) => setNewBuildTags(e.target.value)}
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveNewBuild}>
                <Plus size={13} />
                현재 빌드 저장
              </button>
            </div>

            {savedBuilds.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6 }}>
                저장된 로컬 빌드가 없습니다.<br />
                위 [현재 빌드 저장]을 누르면 캐릭터별 빌드를 여러 개 보관하고 원클릭 전환·비교할 수 있습니다.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 420, overflowY: 'auto' }}>
                {savedBuilds.map((entry) => {
                  const isActive = store.activeSavedBuildId === entry.id;
                  const entryBundle = store.pob2BundleForState(entry.state);
                  const entryReport = entryBundle
                    ? calculatePob2Build(entryBundle.tree, entryBundle.gems, entryBundle.socketables, entry.state)
                    : null;
                  const clsName = entryBundle?.tree.classes.find((c) => c.id === entry.state.classId)?.nameKo ?? entry.state.classId;
                  return (
                    <div
                      key={entry.id}
                      aria-label={`보관함 빌드 ${entry.nameKo}`}
                      style={{
                        border: `1px solid ${isActive ? 'var(--gold)' : 'var(--border-subtle)'}`,
                        borderRadius: 6,
                        padding: '10px 12px',
                        background: isActive ? 'rgba(212, 168, 83, 0.08)' : 'rgba(255,255,255,0.02)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13.5 }}>{entry.nameKo}</strong>
                          {isActive && <span className="tag tag-gold">편집 중</span>}
                          <span className="tag tag-quiet">
                            {clsName} Lv.{entry.state.level}
                          </span>
                          {(entry.state.patchMode === '1.0' || (entry.state.patchMode === undefined && entry.state.treeVersion === '1_0')) && <span className="tag tag-jade">1.0</span>}
                        </div>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => store.loadSavedBuildFromVault(entry.id)}
                          >
                            불러오기
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            title="이 빌드를 비교 기준으로 지정"
                            aria-label={`${entry.nameKo} 비교 기준으로 지정`}
                            onClick={() => {
                              store.setPob2CompareFromVault(entry.id);
                              store.setBuildSubTab('compare');
                            }}
                          >
                            <GitCompare size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            title="복제"
                            aria-label={`${entry.nameKo} 복제`}
                            onClick={() => store.duplicateSavedBuildInVault(entry.id)}
                          >
                            <Copy size={12} />
                          </button>
                          {confirmDeleteBuildId === entry.id ? (
                            <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                aria-label={`${entry.nameKo} 삭제 확인`}
                                onClick={() => {
                                  store.deleteSavedBuildFromVault(entry.id);
                                  setConfirmDeleteBuildId(null);
                                }}
                              >
                                삭제
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => setConfirmDeleteBuildId(null)}
                              >
                                취소
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              title="삭제"
                              aria-label={`${entry.nameKo} 삭제`}
                              onClick={() => setConfirmDeleteBuildId(entry.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text-secondary)', flexWrap: 'wrap', gap: 6 }}>
                        <span className="num">
                          {entryReport
                            ? entryReport.calculation.completeDpsAvailable
                              ? `DPS ${completeDpsText(entryReport)} · EHP ${entryReport.overallEhp.toLocaleString()} · 생존 ${entryReport.survivalGrade}`
                              : buildDpsSummary(entryReport)
                            : '계산 대기 중'}
                        </span>
                        <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                          {entry.tags.map((tag) => (
                            <span key={tag} className="meta-chip">{tag}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="panel" aria-label="빌드 공유 코드 및 파일 가져오기">
            <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 className="panel-title">
                <Upload size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                외부 링크 · 빌드 코드 가져오기 및 공유
              </h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => window.dispatchEvent(new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, { detail: {} }))}
              >
                <Upload size={12} />
                통합 가져오기 창 열기
              </button>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label className="btn btn-sm" aria-disabled={importingCharacter || !canImportOfficialCharacter}
                  style={{ opacity: importingCharacter || !canImportOfficialCharacter ? 0.55 : 1, cursor: importingCharacter || !canImportOfficialCharacter ? 'not-allowed' : 'pointer' }}>
                  <Upload size={12} />
                  {importingCharacter ? '캐릭터 변환 중...' : '공식 캐릭터 파일 열기 (.json)'}
                  <input type="file" accept="application/json,.json" style={{ display: 'none' }}
                    disabled={importingCharacter || !canImportOfficialCharacter}
                    onChange={(event) => {
                      void handleOfficialCharacterFile(event.target.files?.[0] ?? null);
                      event.currentTarget.value = '';
                    }} />
                </label>
                <small className="panel-hint">
                  공식 홈페이지에서 내려받은 캐릭터 정보 파일을 기기에서 바로 읽습니다. 계정 로그인이나 API 연결 기능이 아닙니다.
                  {releaseCharacterImport && ' 1.0은 내장 0.5 엔진 없이 현재 로컬 데이터로 가져옵니다.'}
                </small>
              </div>
              {characterImportReport && (characterImportReport.limitations.length > 0 || characterImportReport.warnings.length > 0) && (
                <details>
                  <summary>{characterImportReport.fileName} · 가져오기 제한 사항</summary>
                  <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>
                    {characterImportReport.limitations.map((line) => <li key={`limit-${line}`}>{line}</li>)}
                    {characterImportReport.warnings.map((line) => <li key={`warning-${line}`}>{line}</li>)}
                  </ul>
                </details>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => {
                  const code = store.exportPob2ShareCode();
                  const url = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
                  const anchor = document.createElement('a');
                  anchor.href = url;
                  anchor.download = safeKoreanFileName(pob.buildName, '.wlp2');
                  anchor.click();
                  setTimeout(() => URL.revokeObjectURL(url), 30000);
                }}>내 빌드 파일(.wlp2) 저장</button>
                <label className="btn btn-sm road-picker">저장한 빌드 파일 열기 (.wlp2 · XML · PoB)
                  <input type="file" accept=".wlp2,.xml,.pob,.txt" disabled={importingCode} onChange={async e => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    try {
                      if (file.size > 8 * 1024 * 1024) throw new Error('8MB 이하의 파일만 불러올 수 있습니다.');
                      const text = (await readDroppedTextFile(file)).trim();
                      if (!text) throw new Error('파일 내용이 비어 있습니다.');
                      await handleUniversalImport(text);
                    } catch (error) { store.pushToast('crimson','파일 읽기 실패',error instanceof Error ? error.message : file.name); }
                  }}/>
                </label>
                <small>웹에서 편집 후 파일을 저장하고 데스크톱 보관함에서 열어 정밀 계산하세요. 메모와 장비가 포함됩니다.</small>
                <button type="button" className="btn btn-sm" onClick={() => void handleCopyWlp2()}>
                  <Copy size={12} />
                  수첩 공유 코드 복사
                </button>
                <button type="button" className="btn btn-sm" onClick={() => void handleCopyPob2XmlCode()}>
                  <Download size={12} />
                  PoB2 / pobb.in 코드 복사
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void store.createPublicShortLink(
                      'build',
                      pob.buildName,
                      `${currentClsKo}${currentAscKo ? ` · ${currentAscKo}` : ''} Lv.${pob.level}`,
                      { code: store.exportPob2ShareCode() },
                    )
                  }
                >
                  <Share2 size={12} />
                  짧은 링크 공유 (/b/...)
                </button>
              </div>
              <textarea
                className="textarea mono"
                rows={3}
                aria-label="통합 빌드 코드 입력"
                placeholder="Mobalytics · Maxroll · poe.ninja · pobb.in · Pastebin 링크, 수첩/PoB2 공유 코드, .build 파일을 붙여넣으세요"
                value={universalCodeDraft}
                onChange={(e) => setUniversalCodeDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isImeComposing(e) && universalCodeDraft.trim() && !importingCode) {
                    e.preventDefault();
                    void handleUniversalImport();
                  }
                }}
              />
              <div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={importingCode || !universalCodeDraft.trim()}
                  onClick={() => void handleUniversalImport()}
                >
                  {importingCode ? '가져오는 중...' : '자동 인식 불러오기'}
                </button>
              </div>
            </div>
          </section>

          <details className="panel" open={prefs.uiMode === 'expert'} aria-label="패치 데이터 모드 설정">
            <summary className="panel-header" style={{ cursor: 'pointer' }}>
              <h2 className="panel-title">
                <Sparkles size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                패치 데이터 모드 (0.5 번들 / 1.0 정복자)
              </h2>
              <span className={`tag ${patchMode === '1.0' ? 'tag-jade' : 'tag-quiet'}`}>
                현재 {patchMode} 모드
              </span>
            </summary>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div
                className="segmented"
                role="group"
                aria-label="패치 모드 선택"
                style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))' }}
              >
                <button
                  type="button"
                  className={`segmented-btn ${patchMode === '0.5' ? 'active' : ''}`}
                  disabled={legacyModeUnavailable(pob)}
                  title={legacyModeUnavailable(pob) ? '이 빌드의 패시브 ID는 1.0 트리에 속합니다. 0.5 빌드는 보관함에서 열 수 있습니다.' : undefined}
                  onClick={() => handleSwitchPatchMode('0.5')}
                >
                  0.5 번들 기준 (안정)
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${patchMode === '1.0' ? 'active' : ''}`}
                  onClick={() => handleSwitchPatchMode('1.0')}
                >
                  {hasPob2Engine() ? '1.0 정밀 계산 지원' : '1.0 부분 검증'}
                </button>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {patchMode === '1.0'
                  ? hasPob2Engine() ? '내장 PoB2 엔진이 현재 빌드의 계산을 마치면 전체 수치가 표시됩니다. 계산 제외와 경고를 확인하세요.'
                  : '1.0.0.1 트리와 전체 출시 젬 목록을 사용합니다. 버전별 패시브 선택을 따로 보관하며 같은 숫자 ID를 다른 트리 노드로 재해석하지 않습니다.'
                  : '저장된 트리·젬·룬 데이터와 0.5 규칙으로 계산합니다.'}
              </p>
            </div>
          </details>
        </div>
      </div>

      <section className="panel" aria-label="1.0 추천 빌드 빠른 시작">
        <div className="panel-header">
          <h2 className="panel-title">
            <BookOpen size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
            1.0 추천 스타터 프리셋 ({BUILD_PRESETS.length}종)
          </h2>
          {report && (
            <span className="panel-hint num">
              현재: {pob.buildName} · {report ? buildDpsSummary(report) : '—'}
            </span>
          )}
        </div>
        <div
          className="panel-body"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}
        >
          {BUILD_PRESETS.map((preset) => (
            <div
              key={preset.id}
              style={{
                border: '1px solid var(--border-subtle)',
                borderRadius: 6,
                padding: '10px 12px',
                background: 'rgba(255,255,255,0.02)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <strong style={{ fontSize: 13 }}>{preset.nameKo}</strong>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (store.isDemoDataActive) store.clearDemoData();
                    if (store.applyBuildPreset(preset.id)) {
                      store.setBuildSubTab('tree');
                    }
                  }}
                >
                  적용
                </button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {preset.taglineKo}
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {BUILD_RATING_LABELS.slice(0, 3).map(({ key, labelKo }) => (
                  <span key={key} className={`tag ${preset.ratings[key] >= 5 ? 'tag-gold' : 'tag-quiet'}`} style={{ fontSize: 11 }}>
                    {labelKo} {preset.ratings[key]}/5
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
