import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Filter,
  FolderSearch,
  Hammer,
  Layers,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { BUILD_PRESETS } from '../data/buildPresets';
import { detectBuildPlannerDir, detectClientLogPath, isTauriRuntime } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

export const ONBOARDING_DONE_KEY = 'wl.onboarded.v1';

interface OnboardingModalProps {
  store: AppStore;
  open: boolean;
  onClose: () => void;
  onOpenImport: () => void;
}

export function shouldAutoOpenOnboarding(): boolean {
  if (typeof window === 'undefined') return false;
  // Never block deep links, public share links (/b/<id> or ?share=<id>), or automated tests specifying ?view=...
  const params = new URLSearchParams(window.location.search);
  if (params.has('view') || params.has('share')) return false;
  if (/^\/b\/[A-Za-z0-9_-]{4,32}\/?$/.test(window.location.pathname)) return false;
  try {
    return !window.localStorage.getItem(ONBOARDING_DONE_KEY);
  } catch {
    return false;
  }
}

export function markOnboardingDone(): void {
  try {
    window.localStorage.setItem(ONBOARDING_DONE_KEY, '1');
    window.localStorage.setItem('wl.started.v1', '1');
  } catch {
    // Session-only fallback.
  }
}

export function OnboardingModal({ store, open, onClose, onOpenImport }: OnboardingModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedStart, setSelectedStart] = useState<'appraise' | 'regex' | 'starter' | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [detectNote, setDetectNote] = useState<string>('');
  const modalRef = useRef<HTMLDivElement | null>(null);
  const isDesktop = isTauriRuntime();
  const uiMode = store.displayPrefs?.uiMode ?? 'simple';

  const beginnerStarter =
    BUILD_PRESETS.find((p) => p.id === 'titan-shield-wall-supercharged-slam') ??
    BUILD_PRESETS.find((p) => p.id !== 'shaman-empty-charm-reactor') ??
    BUILD_PRESETS[0];

  const finish = (applyChoice = false) => {
    if (applyChoice) {
      if (selectedStart === 'appraise') {
        store.setReforgeSubTab('appraise');
        store.setActiveView('reforge');
      } else if (selectedStart === 'regex') {
        store.setActiveView('regex');
      } else if (selectedStart === 'starter' && beginnerStarter && !store.activePublicShare) {
        if (store.isDemoDataActive) store.clearDemoData();
        store.applyBuildPreset(beginnerStarter.id);
        store.setBuildSubTab('tree');
        store.setActiveView('build');
      }
    }
    markOnboardingDone();
    onClose();
  };

  useDismiss(open, () => finish(false), null);
  useModalFocus(open, modalRef);

  useEffect(() => {
    if (open) {
      setStep(1);
      setSelectedStart(null);
      setDetectNote('');
    }
  }, [open]);

  if (!open) return null;

  const handleAutoDetect = async () => {
    setDetecting(true);
    setDetectNote('');
    try {
      const [logPath, plannerDir] = await Promise.all([
        detectClientLogPath(),
        detectBuildPlannerDir(store.buildPlannerDir),
      ]);
      if (logPath) {
        store.setClientLogPath(logPath);
      }
      if (plannerDir) {
        await store.setBuildPlannerDir(plannerDir);
      }
      let watchOk = store.logWatchActive;
      if (logPath && !store.logWatchActive) {
        watchOk = await store.toggleLogWatcher(logPath);
      }
      if (logPath || plannerDir) {
        setDetectNote(
          [
            logPath
              ? watchOk
                ? '게임 로그(Client.txt)를 자동으로 찾아 연동을 켰습니다.'
                : '게임 로그 경로는 찾았지만 자동 연동을 켜지 못했습니다. [설정]에서 경로 권한을 확인해 주세요.'
              : '게임 로그는 아직 찾지 못했습니다.',
            plannerDir ? '공식 빌드 폴더도 연결했습니다.' : '',
          ]
            .filter(Boolean)
            .join(' '),
        );
      } else {
        setDetectNote('자동으로 설치 폴더를 찾지 못했습니다. 게임을 한 번 실행한 뒤 다시 누르거나 설정에서 경로를 고를 수 있습니다.');
      }
    } finally {
      setDetecting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="레이클라스트 수첩 처음 시작 안내"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) finish(false);
      }}
    >
      <div className="modal-card onboarding-modal" ref={modalRef} tabIndex={-1}>
        <div className="panel-header">
          <h2 className="panel-title">
            <Sparkles size={15} style={{ color: 'var(--gold)' }} />
            레이클라스트 수첩 빠른 시작 ({step} / 3)
          </h2>
          <button type="button" className="btn btn-sm btn-ghost" aria-label="안내 닫기" onClick={() => finish(false)}>
            <X size={15} />
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="onboarding-stepper" aria-hidden="true">
            <span className={step >= 1 ? 'active' : ''}>1. 시작 방법</span>
            <span className={step >= 2 ? 'active' : ''}>{isDesktop ? '2. 게임 자동 연동' : '2. 핵심 사용 팁'}</span>
            <span className={step >= 3 ? 'active' : ''}>3. 화면 난이도</span>
          </div>

          {step === 1 && (
            <>
              <div>
                <h3 style={{ margin: '0 0 6px', fontSize: 'calc(16px * var(--font-scale, 1))' }}>
                  어려운 설정 없이, 지금 필요한 것부터 바로 시작하세요
                </h3>
                <p style={{ margin: 0, fontSize: 'calc(13px * var(--font-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  별도 프로그램 설치나 회원가입 없이 아래 3가지 중 하나만 눌러도 바로 PoE 2 도우미를 쓸 수 있습니다.
                </p>
              </div>
              <div className="onboarding-choice-grid">
                <button
                  type="button"
                  className="sub-card onboarding-choice"
                  onClick={() => {
                    finish(false);
                    onOpenImport();
                  }}
                >
                  <Upload size={20} style={{ color: 'var(--gold)' }} />
                  <strong>1. 유튜브·해외 빌드 링크 그대로 가져오기</strong>
                  <span>
                    {isDesktop
                      ? '유튜브 설명란·해외 공략 주소나 .build 파일을 그대로 붙여넣으면 패시브·스킬·장비 순서를 한글로 정리해 줍니다.'
                      : '내 .build 파일이나 해외 공략 페이지 본문(Ctrl+A 복사)을 붙여넣으면 한글 빌드 가이드로 자동 정리해 줍니다.'}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={selectedStart === 'appraise'}
                  className={`sub-card onboarding-choice ${selectedStart === 'appraise' ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedStart('appraise');
                    setStep(2);
                  }}
                >
                  <Hammer size={20} style={{ color: 'var(--jade)' }} />
                  <strong>2. 인게임 템 Ctrl+C 감정 · 시세 확인</strong>
                  <span>
                    게임에서 아이템 위에 마우스를 올리고 Ctrl+C 복사 후 붙여넣으면 내 빌드 업그레이드 여부와 적정 시세를 바로 알려줍니다.
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={selectedStart === 'regex'}
                  className={`sub-card onboarding-choice ${selectedStart === 'regex' ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedStart('regex');
                    setStep(2);
                  }}
                >
                  <Filter size={20} style={{ color: 'var(--steel)' }} />
                  <strong>3. 1클릭 아이템 필터 · 창고 검색어 만들기</strong>
                  <span>
                    초보도 1클릭으로 1.0 아이템 필터(.filter)를 내려받고, 상인·창고·지도 검색어를 한글로 바로 복사할 수 있습니다.
                  </span>
                </button>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${selectedStart === 'starter' ? 'btn-gold-outline' : 'btn-ghost'}`}
                  aria-pressed={selectedStart === 'starter'}
                  onClick={() => {
                    setSelectedStart('starter');
                    setStep(2);
                  }}
                >
                  <Sparkles size={13} />
                  아직 정한 빌드가 없다면? 1.0 추천 초보 스타터로 바로 시작하기
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            isDesktop ? (
              <>
                <div>
                  <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>게임과 자동으로 연결할까요? (선택)</h3>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    PoE 2가 기록하는 로그 파일만 <strong>읽기 전용</strong>으로 확인해 현재 구역 가이드, 사망 알림, 은신처 복귀 알림을 자동으로 띄워 줍니다.
                  </p>
                </div>

                <div className="sub-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 600 }}>
                      <CheckCircle2 size={15} style={{ color: store.logWatchActive ? 'var(--jade)' : 'var(--text-muted)' }} />
                      {store.logWatchActive ? '게임 자동 연동이 켜져 있습니다' : '게임 자동 연동 대기 중'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={detecting}
                      onClick={() => void handleAutoDetect()}
                    >
                      <FolderSearch size={13} />
                      {detecting ? '찾는 중…' : '설치 폴더 자동 찾기 & 켜기'}
                    </button>
                  </div>
                  {detectNote && <div style={{ fontSize: 12.5, color: 'var(--gold-bright)' }}>{detectNote}</div>}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
                    <ShieldCheck size={14} style={{ color: 'var(--jade)', flexShrink: 0, marginTop: 2 }} />
                    <span>화면 캡처·메모리 읽기·자동 매크로가 전혀 없는 안전한 도우미입니다. 연동하지 않아도 모든 빌드·시세·치트시트 기능을 그대로 쓸 수 있습니다.</span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>알아두면 10배 편한 3가지 사용 팁</h3>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    별도 설정 없이 지금 웹 화면에서 바로 쓸 수 있는 핵심 기능들입니다.
                  </p>
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  <div className="sub-card" style={{ fontSize: 'calc(12.5px * var(--font-scale, 1))', lineHeight: 1.5 }}>
                    <strong>① 어디서나 파일 드래그 · Ctrl+V 붙여넣기</strong>
                    <div style={{ color: 'var(--text-secondary)' }}><code>.build</code> · <code>.filter</code> 파일, 빌드 공유 코드, 또는 해외 공략 페이지 전체 복사(<code>Ctrl+A → Ctrl+C</code>)를 창에 붙여넣으면 바로 열립니다. (외부 URL 원클릭 불러오기는 데스크톱 앱 또는 파티 서버 로그인 시 지원)</div>
                  </div>
                  <div className="sub-card" style={{ fontSize: 'calc(12.5px * var(--font-scale, 1))', lineHeight: 1.5 }}>
                    <strong>② 게임 아이템 Ctrl+C → 시세·업그레이드 즉시 확인</strong>
                    <div style={{ color: 'var(--text-secondary)' }}>게임에서 아이템에 마우스를 올리고 <code>Ctrl+C</code> 복사한 뒤 <strong>감정 · 제작 · 시세</strong> 탭에 붙여넣으세요.</div>
                  </div>
                  <div className="sub-card" style={{ fontSize: 'calc(12.5px * var(--font-scale, 1))', lineHeight: 1.5 }}>
                    <strong>③ 구역 자동 추적·원클릭 필터 설치는 데스크톱 앱</strong>
                    <div style={{ color: 'var(--text-secondary)' }}>데스크톱 앱(Windows/macOS)을 설치하면 게임 구역 자동 연동과 PoE 2 폴더 직접 저장까지 지원됩니다.</div>
                  </div>
                </div>
              </>
            )
          )}

          {step === 3 && (
            <>
              <div>
                <h3 style={{ margin: '0 0 6px', fontSize: 'calc(16px * var(--font-scale, 1))' }}>원하는 화면 복잡도를 골라 주세요</h3>
                <p style={{ margin: 0, fontSize: 'calc(13px * var(--font-scale, 1))', color: 'var(--text-secondary)' }}>
                  언제든 화면 오른쪽 위의 <strong>[간편 / 전문가]</strong> 버튼이나 설정에서 바꿀 수 있습니다. 처음이라면 <strong>간편 모드</strong>를 추천합니다.
                </p>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                <button
                  type="button"
                  aria-pressed={uiMode === 'simple'}
                  className={`sub-card onboarding-choice ${uiMode === 'simple' ? 'is-selected' : ''}`}
                  onClick={() => store.updateDisplayPrefs({ uiMode: 'simple' })}
                >
                  <Sparkles size={18} style={{ color: 'var(--gold)' }} />
                  <strong>간편 모드 (추천)</strong>
                  <span>복잡한 계산표·개발자 옵션·중복 패널을 숨기고, 빌드 따라가기·아이템 감정·필터 같은 핵심 기능만 깔끔하게 보여줍니다.</span>
                </button>
                <button
                  type="button"
                  aria-pressed={uiMode === 'expert'}
                  className={`sub-card onboarding-choice ${uiMode === 'expert' ? 'is-selected' : ''}`}
                  onClick={() => store.updateDisplayPrefs({ uiMode: 'expert' })}
                >
                  <Layers size={18} style={{ color: 'var(--steel)' }} />
                  <strong>전문가 모드 (상세 분석)</strong>
                  <span>상세 데미지 계산식, 고급 제작 확률 시뮬레이터, 필터 규칙 코드 편집 등 모든 세부 분석 도구를 표시합니다.</span>
                </button>
              </div>
            </>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => finish(false)}>
              건너뛰기
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              {step > 1 && (
                <button type="button" className="btn btn-sm" onClick={() => setStep((s) => (s === 3 ? 2 : 1))}>
                  이전
                </button>
              )}
              {step < 3 ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setStep((s) => (s === 1 ? 2 : 3))}>
                  다음
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => finish(true)}>
                  시작하기
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
