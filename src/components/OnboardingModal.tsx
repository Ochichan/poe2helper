import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  FolderSearch,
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
  // Never block deep links, public share links (/b/<id>), or automated tests specifying ?view=...
  if (new URLSearchParams(window.location.search).has('view')) return false;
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
  const [selectedStart, setSelectedStart] = useState<'starter' | 'cheatsheet' | null>(null);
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
      if (selectedStart === 'starter' && beginnerStarter && !store.activePublicShare) {
        if (store.isDemoDataActive) store.clearDemoData();
        store.applyBuildPreset(beginnerStarter.id);
        store.setBuildSubTab('tree');
        store.setActiveView('build');
      } else if (selectedStart === 'cheatsheet') {
        store.setActiveView('cheatsheet');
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
                <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>가장 먼저 무엇을 해볼까요?</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  복잡한 설정 없이 링크 하나 붙여넣거나 파일 하나 끌어다 놓는 것만으로 바로 시작할 수 있습니다.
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
                  <strong>해외 빌드 링크 · .build 파일 넣기</strong>
                  <span>
                    {isDesktop
                      ? 'Mobalytics / Maxroll / poe.ninja / pobb.in 주소나 내 .build 파일을 바로 불러옵니다.'
                      : '내 .build · .filter 파일, PoB2 코드, 가이드 복사 본문(Ctrl+A)을 바로 불러옵니다.'}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={selectedStart === 'starter'}
                  className={`sub-card onboarding-choice ${selectedStart === 'starter' ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedStart('starter');
                    setStep(2);
                  }}
                >
                  <Sparkles size={20} style={{ color: 'var(--jade)' }} />
                  <strong>1.0 추천 스타터로 시작</strong>
                  <span>초보 친화적인 1.0 추천 스타터를 골라두고 마지막에 [시작하기]를 누르면 바로 적용합니다.</span>
                </button>
                <button
                  type="button"
                  aria-pressed={selectedStart === 'cheatsheet'}
                  className={`sub-card onboarding-choice ${selectedStart === 'cheatsheet' ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedStart('cheatsheet');
                    setStep(2);
                  }}
                >
                  <Compass size={20} style={{ color: 'var(--steel)' }} />
                  <strong>치트시트 · 시세 · 감정 먼저 보기</strong>
                  <span>아이템 가격 감정, 보스 공략, 1~6막 필수 보상부터 가볍게 확인합니다.</span>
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
                  <div className="sub-card" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
                    <strong>① 어디서나 파일 드래그 · Ctrl+V 붙여넣기</strong>
                    <div style={{ color: 'var(--text-secondary)' }}><code>.build</code> · <code>.filter</code> 파일, PoB2 코드, 또는 해외 가이드 페이지 전체 복사(<code>Ctrl+A → Ctrl+C</code>)를 창에 붙여넣으면 바로 열립니다. (외부 URL 원클릭 불러오기는 데스크톱 앱 또는 파티 서버 로그인 시 지원)</div>
                  </div>
                  <div className="sub-card" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
                    <strong>② 게임 아이템 Ctrl+C → 시세·업그레이드 즉시 확인</strong>
                    <div style={{ color: 'var(--text-secondary)' }}>게임에서 아이템에 마우스를 올리고 <code>Ctrl+C</code> 복사한 뒤 <strong>감정 · 제작 · 시세</strong> 탭에 붙여넣으세요.</div>
                  </div>
                  <div className="sub-card" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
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
                <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>원하는 화면 복잡도를 골라 주세요</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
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
                  <span>복잡한 수식·개발자 옵션·중복 패널을 숨기고 꼭 필요한 핵심 기능만 깔끔하게 보여줍니다.</span>
                </button>
                <button
                  type="button"
                  aria-pressed={uiMode === 'expert'}
                  className={`sub-card onboarding-choice ${uiMode === 'expert' ? 'is-selected' : ''}`}
                  onClick={() => store.updateDisplayPrefs({ uiMode: 'expert' })}
                >
                  <Layers size={18} style={{ color: 'var(--steel)' }} />
                  <strong>전문가 모드 (PoB2 상세)</strong>
                  <span>PoB2 상세 수식표, 고급 제작 시뮬레이터, 필터 규칙 코드 편집 등 모든 도구를 표시합니다.</span>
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
