import { useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FolderPlus,
  GitCompare,
  Layers,
  Plus,
  Save,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../data/buildPresets';
import { applyPob2PatchModeTransition } from '../data/poe2ItemCatalog';
import { encodePob2XmlCode, importUniversalBuildCode } from '../engine/pob2XmlCodec';
import { calculatePob2Build } from '../engine/pob2Engine';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import type { DisplayPreferences, Pob2PatchMode } from '../types/pob2';

interface BuildVaultPanelProps {
  store: AppStore;
}

export function BuildVaultPanel({ store }: BuildVaultPanelProps) {
  const [newBuildName, setNewBuildName] = useState<string>('');
  const [newBuildTags, setNewBuildTags] = useState<string>('');
  const [universalCodeDraft, setUniversalCodeDraft] = useState<string>('');
  const [importingCode, setImportingCode] = useState<boolean>(false);

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;
  const savedBuilds = store.savedBuilds;
  const prefs = store.displayPrefs;
  const patchMode: Pob2PatchMode = pob.patchMode ?? '0.5';

  const handleSaveNewBuild = () => {
    const name = newBuildName.trim() || pob.buildName;
    const tags = newBuildTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 6);
    store.saveCurrentBuildToVault(name, tags);
    setNewBuildName('');
    setNewBuildTags('');
  };

  const handleCopyWlp2 = async () => {
    const code = store.exportPob2ShareCode();
    await writeClipboard(code);
    store.pushToast('jade', 'WLP2 코드 복사 완료', '전체 빌드(트리·장비·플라스크·호신부·설정·메모)를 복사했습니다.');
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

  const handleUniversalImport = async () => {
    if (!universalCodeDraft.trim()) return;
    setImportingCode(true);
    try {
      const resolved = await resolveBuildImportInput(universalCodeDraft, store.serverUrl);
      if (!resolved.ok) {
        store.pushToast('crimson', '빌드 가져오기 실패', resolved.error);
        return;
      }
      const res = await importUniversalBuildCode(resolved.codeText, bundle);
      if (!res) {
        store.pushToast(
          'crimson',
          '빌드 코드 인식 실패',
          'pobb.in URL, 공유 링크(/b/...), WLP2:, PoB2 공유 코드, 또는 <PathOfBuilding> XML 형식을 확인해 주세요.',
        );
        return;
      }
      store.setPob2State(res.state);
      setUniversalCodeDraft('');
      const fmtLabel =
        resolved.sourceLabel !== '붙여넣기 코드'
          ? resolved.sourceLabel
          : res.format === 'wlp2'
            ? 'WLP2 코드'
            : res.format === 'pob2_xml'
              ? 'PoB2 XML'
              : 'PoB2 공유 코드';
      const warnings = res.warnings ?? [];
      store.pushToast(
        warnings.length > 0 ? 'gold' : 'jade',
        `${fmtLabel} 불러오기 완료`,
        warnings.length > 0 ? `${res.state.buildName} · 옮기지 못한 항목 ${warnings.length}건: ${warnings[0]}` : res.state.buildName,
      );
    } catch {
      store.pushToast('crimson', '빌드 코드 인식 실패', '코드를 읽는 중 오류가 났습니다. 코드 전체를 다시 복사해 붙여 넣어 주세요.');
    } finally {
      setImportingCode(false);
    }
  };

  const handleSwitchPatchMode = (nextMode: Pob2PatchMode) => {
    if (nextMode === patchMode) return;
    store.setPob2State((prev) => applyPob2PatchModeTransition(prev, nextMode));
    if (nextMode === '1.0') {
      store.pushToast('gold', '1.0 정복자 프리뷰 모드 활성', '6막 저항 페널티(-60%), 호신부 6칸 확장(기존 유지), 1.0 패치 규칙이 적용되었습니다.');
    } else {
      store.pushToast('gold', '0.5 번들 기준 모드 전환', '0.5 저항 페널티·퀘스트 보상·호신부 3칸 기준으로 복원했습니다.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="equal-split">
        <section className="panel stretch-panel" aria-label="로컬 빌드 보관함">
          <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">
              <Layers size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              내 빌드 보관함 ({savedBuilds.length}개)
            </h2>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              {store.activeSavedBuildId && savedBuilds.some((b) => b.id === store.activeSavedBuildId) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => store.overwriteSavedBuild(store.activeSavedBuildId!)}
                >
                  <Save size={12} />
                  활성 슬롯 덮어쓰기
                </button>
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
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleSaveNewBuild();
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
                  const entryReport = bundle
                    ? calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, entry.state)
                    : null;
                  const clsName = bundle?.tree.classes.find((c) => c.id === entry.state.classId)?.nameKo ?? entry.state.classId;
                  return (
                    <div
                      key={entry.id}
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
                          {(entry.state.patchMode ?? '0.5') === '1.0' && <span className="tag tag-jade">1.0</span>}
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
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            title="삭제"
                            aria-label={`${entry.nameKo} 삭제`}
                            onClick={() => store.deleteSavedBuildFromVault(entry.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text-secondary)', flexWrap: 'wrap', gap: 6 }}>
                        <span className="num">
                          {entryReport
                            ? `DPS ${entryReport.effectiveDps.toLocaleString()} · EHP ${entryReport.overallEhp.toLocaleString()} · 생존 ${entryReport.survivalGrade}`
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
          <section className="panel" aria-label="WLP2 및 PoB2 XML 코드 공유 가져오기">
            <div className="panel-header">
                <h2 className="panel-title">
                <Upload size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                빌드 코드 · pobb.in URL 가져오기 및 내보내기
              </h2>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => void handleCopyWlp2()}>
                  <Copy size={12} />
                  WLP2 코드 복사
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
                      `${pob.classId} · ${pob.ascendancyId} Lv.${pob.level}`,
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
                placeholder="https://pobb.in/..., 공유 링크(/b/...), WLP2:... 코드, PoB2 코드(eJz...), 또는 <PathOfBuilding> XML을 붙여넣으세요"
                value={universalCodeDraft}
                onChange={(e) => setUniversalCodeDraft(e.target.value)}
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

          <section className="panel" aria-label="패치 데이터 모드 설정">
            <div className="panel-header">
              <h2 className="panel-title">
                <Sparkles size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                패치 데이터 모드 (0.5 번들 / 1.0 정복자)
              </h2>
              <span className={`tag ${patchMode === '1.0' ? 'tag-jade' : 'tag-quiet'}`}>
                현재 {patchMode} 모드
              </span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="segmented" role="group" aria-label="패치 모드 선택" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`segmented-btn ${patchMode === '0.5' ? 'active' : ''}`}
                  onClick={() => handleSwitchPatchMode('0.5')}
                >
                  0.5 번들 기준 (안정)
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${patchMode === '1.0' ? 'active' : ''}`}
                  onClick={() => handleSwitchPatchMode('1.0')}
                >
                  1.0 정복자 프리뷰
                </button>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {patchMode === '1.0'
                  ? '1.0 정복자 패치 노트 기준: 6막 저항 페널티(-60%), 캠페인 보상 프리셋, 호신부 6칸 확장, 트리 치확 제외 및 중복 보조 허용 규칙이 적용됩니다. 출시 후 공식 트리/젬 파일 동기화 시 즉시 반영됩니다.'
                  : '현재 앱에 내장된 PoE 2 0.5 트리(4,879노드)·젬(964종)·룬(305종) 기준의 안정적인 계산 모드입니다.'}
              </p>
            </div>
          </section>

          <section className="panel" aria-label="화면 표시 설정">
            <div className="panel-header">
              <h2 className="panel-title">
                <SlidersHorizontal size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                화면 표시 설정 (단축키 Ctrl+K 빠른 검색)
              </h2>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label className="calc-field">
                  글꼴 크기
                  <select
                    className="select"
                    aria-label="글꼴 크기 설정"
                    value={prefs.fontScale}
                    onChange={(e) =>
                      store.updateDisplayPrefs({ fontScale: e.target.value as DisplayPreferences['fontScale'] })
                    }
                  >
                    <option value="compact">작게 (92%)</option>
                    <option value="normal">기본 (100%)</option>
                    <option value="large">크게 (108%)</option>
                  </select>
                </label>
                <label className="calc-field">
                  표시 밀도
                  <select
                    className="select"
                    aria-label="화면 표시 밀도 설정"
                    value={prefs.density}
                    onChange={(e) =>
                      store.updateDisplayPrefs({ density: e.target.value as DisplayPreferences['density'] })
                    }
                  >
                    <option value="comfortable">여유롭게</option>
                    <option value="compact">촘촘하게 (워크스테이션)</option>
                  </select>
                </label>
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`plain-check ${prefs.showStickyBuildSummary ? 'checked' : ''}`}
                  aria-pressed={prefs.showStickyBuildSummary}
                  onClick={() => store.updateDisplayPrefs({ showStickyBuildSummary: !prefs.showStickyBuildSummary })}
                >
                  <span className="plain-check-box" aria-hidden="true">
                    {prefs.showStickyBuildSummary && <Check size={10} strokeWidth={3} />}
                  </span>
                  빌드 상단 요약 바 고정 표시
                </button>
                <button
                  type="button"
                  className={`plain-check ${prefs.showEnglishNames ? 'checked' : ''}`}
                  aria-pressed={prefs.showEnglishNames}
                  onClick={() => store.updateDisplayPrefs({ showEnglishNames: !prefs.showEnglishNames })}
                >
                  <span className="plain-check-box" aria-hidden="true">
                    {prefs.showEnglishNames && <Check size={10} strokeWidth={3} />}
                  </span>
                  영문 원명 병기
                </button>
              </div>
            </div>
          </section>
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
              현재: {pob.buildName} · DPS {report.effectiveDps.toLocaleString()}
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
