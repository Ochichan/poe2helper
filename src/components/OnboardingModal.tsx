import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Boxes,
  Check,
  CircleHelp,
  ExternalLink,
  FileInput,
  Filter,
  Hammer,
  PackageOpen,
  Search,
  Share2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { BUILD_PRESETS } from '../data/buildPresets';
import type { AppStore } from '../store/useAppStore';
import { OnboardingGuide } from './OnboardingGuide';
import {
  getSavedOnboardingTopic,
  ONBOARDING_DONE_KEY,
  ONBOARDING_GUIDES,
  OPEN_ONBOARDING_EVENT,
  requestRegexWorkspace,
  saveOnboardingOutcome,
  shouldAutoOpenOnboarding,
  type OnboardingOutcome,
  type OnboardingTopic,
} from './onboardingGuides';
import './onboarding.css';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

export { ONBOARDING_DONE_KEY, shouldAutoOpenOnboarding };
export type { OnboardingOutcome, OnboardingTopic } from './onboardingGuides';

interface OnboardingModalProps {
  store: AppStore;
  open: boolean;
  onClose: (outcome: OnboardingOutcome) => void;
  onOpenImport: () => void;
}

type OnboardingStage = 'choose' | 'guide' | 'ready';

const TOPIC_ACTION_LABELS: Record<OnboardingTopic, string> = {
  sample: '예제 빌드 열기',
  import: '빌드 가져오기 열기',
  'pob2-import': '보관함의 코드 입력 열기',
  'pob2-export': 'PoB2 코드 복사 화면 열기',
  'wlp2-transfer': '.wlp2 저장 화면 열기',
  'game-guide': '게임용 가이드 내보내기 열기',
  share: '공유 형식 고르기',
  item: '아이템 감정 칸 열기',
  filter: '아이템 필터 만들기 열기',
  search: '상점 · 창고 검색어 열기',
};

const PURPOSES: Array<{
  topic: OnboardingTopic;
  title: string;
  description: string;
  icon: typeof Sparkles;
  tone: 'gold' | 'jade' | 'steel';
}> = [
  {
    topic: 'sample',
    title: '아직 빌드가 없어요',
    description: '게임 없이 예제로 주력 스킬과 다음 목표 하나를 찾아봅니다.',
    icon: Sparkles,
    tone: 'gold',
  },
  {
    topic: 'import',
    title: '공략이나 내 캐릭터를 가져올래요',
    description: '주소 · 긴 코드 · 파일 중 받은 자료의 모양부터 고릅니다.',
    icon: Upload,
    tone: 'steel',
  },
  {
    topic: 'pob2-export',
    title: '빌드를 게임으로 옮기거나 공유할래요',
    description: '게임에서 볼 가이드, 다른 PC로 옮길 파일, 친구에게 보낼 코드를 고릅니다.',
    icon: ExternalLink,
    tone: 'jade',
  },
  {
    topic: 'item',
    title: '아이템을 확인할래요',
    description: '직접 복사한 아이템 글로 감정하고, 확인 후 실시간 시세를 찾습니다.',
    icon: Hammer,
    tone: 'gold',
  },
  {
    topic: 'filter',
    title: '바닥 아이템 표시를 바꿀래요',
    description: '.filter 파일을 만들고 게임 설정에서 직접 선택합니다.',
    icon: Filter,
    tone: 'steel',
  },
  {
    topic: 'search',
    title: '창고나 상점에서 찾을래요',
    description: 'Ctrl+F 검색창에 붙여넣을 한 줄을 만듭니다.',
    icon: Search,
    tone: 'jade',
  },
];

const RELATED_TOPICS: Record<OnboardingTopic, OnboardingTopic[]> = {
  sample: ['sample'],
  import: ['import', 'pob2-import'],
  'pob2-import': ['pob2-import', 'import'],
  'pob2-export': ['pob2-export', 'wlp2-transfer', 'game-guide', 'share'],
  'wlp2-transfer': ['pob2-export', 'wlp2-transfer', 'game-guide', 'share'],
  'game-guide': ['pob2-export', 'wlp2-transfer', 'game-guide', 'share'],
  share: ['pob2-export', 'wlp2-transfer', 'game-guide', 'share'],
  item: ['item'],
  filter: ['filter', 'search'],
  search: ['search', 'filter'],
};

export function OnboardingModal({ store, open, onClose, onOpenImport }: OnboardingModalProps) {
  const [stage, setStage] = useState<OnboardingStage>('choose');
  const [topic, setTopic] = useState<OnboardingTopic>('sample');
  const [checkedSteps, setCheckedSteps] = useState<boolean[]>([false, false, false]);
  const [launching, setLaunching] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const requestedTopicRef = useRef<OnboardingTopic | null>(null);

  const beginnerStarter = useMemo(
    () =>
      BUILD_PRESETS.find((preset) => preset.id === 'titan-shield-wall-supercharged-slam') ??
      BUILD_PRESETS.find((preset) => preset.id !== 'shaman-empty-charm-reactor') ??
      BUILD_PRESETS[0],
    [],
  );
  const sampleSkill = beginnerStarter?.skills.find((skill) => skill.id === beginnerStarter.activeSkillSetupId) ?? beginnerStarter?.skills[0];
  const relatedTopics = RELATED_TOPICS[topic];

  const closeWith = (outcome: OnboardingOutcome) => {
    saveOnboardingOutcome(outcome, stage === 'choose' ? undefined : topic);
    onClose(outcome);
  };

  useDismiss(open, () => closeWith('close'), null);
  useModalFocus(open, modalRef);

  useEffect(() => {
    const onRequested = (event: Event) => {
      const requested = (event as CustomEvent<{ topic?: OnboardingTopic }>).detail?.topic;
      if (!requested || !(requested in ONBOARDING_GUIDES)) return;
      requestedTopicRef.current = requested;
      setTopic(requested);
      setCheckedSteps([false, false, false]);
      setStage('guide');
    };
    window.addEventListener(OPEN_ONBOARDING_EVENT, onRequested);
    return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, onRequested);
  }, []);

  useEffect(() => {
    if (!open) return;
    const resumeTopic = requestedTopicRef.current ?? getSavedOnboardingTopic();
    requestedTopicRef.current = null;
    setCheckedSteps([false, false, false]);
    setLaunching(false);
    if (resumeTopic) {
      setTopic(resumeTopic);
      setStage('guide');
    } else {
      setStage('choose');
    }
  }, [open]);

  useEffect(() => {
    if (!open || !bodyRef.current) return;
    bodyRef.current.scrollTop = 0;
    if (stage !== 'choose' || !modalRef.current?.contains(document.activeElement)) {
      bodyRef.current.querySelector('h3')?.focus({ preventScroll: true });
    }
  }, [open, stage, topic]);

  if (!open) return null;

  const chooseTopic = (nextTopic: OnboardingTopic) => {
    setTopic(nextTopic);
    setCheckedSteps([false, false, false]);
    setStage('guide');
  };

  const performAction = (outcome: 'action-started' | 'completed') => {
    if (launching) return;
    if (topic === 'sample') {
      if (!beginnerStarter || store.activePublicShare) {
        store.pushToast('gold', '공유 빌드를 먼저 닫아 주세요', '현재 공유 빌드를 보존한 채로 예제 안내를 열 수 없습니다.');
        return;
      }
      setLaunching(true);
      const enteredDemo = !store.isDemoDataActive;
      if (enteredDemo) store.loadDemoData();
      const applied = store.applyBuildPreset(beginnerStarter.id);
      if (!applied) {
        if (enteredDemo) store.clearDemoData();
        setLaunching(false);
        return;
      }
      store.setBuildSubTab('skills');
      store.setActiveView('build');
    } else if (topic === 'import') {
      saveOnboardingOutcome(outcome, topic);
      onClose(outcome);
      onOpenImport();
      return;
    } else if (topic === 'item') {
      store.setReforgeSubTab('appraise');
      store.setActiveView('reforge');
    } else if (topic === 'filter' || topic === 'search') {
      requestRegexWorkspace(topic);
      store.setActiveView('regex');
    } else {
      store.setBuildSubTab('vault');
      store.setActiveView('build');
    }
    closeWith(outcome);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeWith('close');
      }}
    >
      <div className="modal-card onboarding-modal onboarding-v2" ref={modalRef} tabIndex={-1}>
        <div className="panel-header onboarding-header">
          <div>
            <h2 className="panel-title" id="onboarding-title">
              <BookOpenCheck size={17} aria-hidden="true" />
              처음 할 일 찾기
            </h2>
            <span>{stage === 'choose' ? '연습부터 게임에 옮기기까지' : stage === 'guide' ? '화면을 열기 전에 순서를 확인해요' : '이제 직접 해 볼 차례예요'}</span>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" aria-label="안내 닫기" onClick={() => closeWith('close')}>
            <X size={15} />
          </button>
        </div>

        <div className="onboarding-progress" aria-label="안내 진행 단계">
          <span className="is-active" aria-current={stage === 'choose' ? 'step' : undefined}>목적 선택</span>
          <span aria-current={stage === 'guide' ? 'step' : undefined} className={stage !== 'choose' ? 'is-active' : ''}>순서 확인</span>
          <span aria-current={stage === 'ready' ? 'step' : undefined} className={stage === 'ready' ? 'is-active' : ''}>직접 해 보기</span>
        </div>

        <div className="panel-body onboarding-body" ref={bodyRef}>
          {stage === 'choose' && (
            <>
              <div className="onboarding-intro">
                <h3 tabIndex={-1}>무엇을 해 볼까요?</h3>
                <p>게임을 켜지 않아도 예제로 연습할 수 있어요. 연동이나 로그인은 필요해질 때만 안내합니다.</p>
              </div>
              <div className="onboarding-purpose-list">
                {PURPOSES.map((purpose) => {
                  const Icon = purpose.icon;
                  return (
                    <button key={purpose.topic} type="button" className="onboarding-purpose" onClick={() => chooseTopic(purpose.topic)}>
                      <span className={`onboarding-purpose-icon tone-${purpose.tone}`} aria-hidden="true">
                        <Icon size={19} />
                      </span>
                      <span>
                        <strong>{purpose.title}</strong>
                        <small>{purpose.description}</small>
                      </span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {stage === 'guide' && (
            <>
              {relatedTopics.length > 1 && (
                <div className="onboarding-topic-picker" role="group" aria-label="자세한 도움말 선택">
                  {relatedTopics.map((candidate) => (
                    <button
                      key={candidate}
                      type="button"
                      className={candidate === topic ? 'is-active' : ''}
                      aria-pressed={candidate === topic}
                      onClick={() => chooseTopic(candidate)}
                    >
                      {candidate === 'pob2-export' && <Share2 size={13} />}
                      {candidate === 'wlp2-transfer' && <PackageOpen size={13} />}
                      {candidate === 'game-guide' && <Boxes size={13} />}
                      {candidate === 'share' && <ExternalLink size={13} />}
                      {candidate === 'pob2-import' && <FileInput size={13} />}
                      {candidate === 'import' && <Upload size={13} />}
                      {(candidate === 'filter' || candidate === 'search') && <Filter size={13} />}
                      {ONBOARDING_GUIDES[candidate].title}
                    </button>
                  ))}
                </div>
              )}

              <OnboardingGuide
                topic={topic}
                checkedSteps={checkedSteps}
                onToggleStep={(index) =>
                  setCheckedSteps((current) => current.map((value, itemIndex) => (itemIndex === index ? !value : value)))
                }
              />

              {topic === 'sample' && beginnerStarter && (
                <div className="onboarding-sample" role="note">
                  <span className="tag tag-gold">오프라인 예제</span>
                  <div>
                    <strong>{beginnerStarter.nameKo}</strong>
                    <span>주력 스킬: {sampleSkill?.nameKo ?? '스킬 탭에서 확인'} · 다음 목표: {beginnerStarter.guide.level_intervals[0]?.title ?? '첫 구간 목표 확인'}</span>
                  </div>
                </div>
              )}
            </>
          )}

          {stage === 'ready' && (
            <div className="onboarding-ready">
              <span className="onboarding-ready-icon" aria-hidden="true"><Check size={24} /></span>
              <h3 tabIndex={-1}>이제 직접 해 볼 차례예요</h3>
              <p>아래 버튼으로 작업 화면을 여세요. 이 안내는 설정에서 다시 볼 수 있어요.</p>
              <button type="button" className="btn btn-primary" disabled={launching} onClick={() => performAction('action-started')}>
                {TOPIC_ACTION_LABELS[topic]}
                <ArrowRight size={15} />
              </button>
              <div>
                <button type="button" className="btn btn-sm" onClick={() => closeWith('completed')}>
                  <Check size={13} /> 이미 직접 해 봤어요 · 완료
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setStage('guide')}>
                  순서 다시 보기
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="onboarding-footer">
          <div>
            {stage !== 'choose' && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setStage(stage === 'ready' ? 'guide' : 'choose')}>
                <ArrowLeft size={14} />
                {stage === 'ready' ? '이전' : '다른 목적 고르기'}
              </button>
            )}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => closeWith('later')}>
              나중에 이어 하기
            </button>
          </div>
          {stage === 'guide' && (
            <div className="onboarding-footer-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setStage('ready')}
              >
                <Check size={14} />
                다음 단계
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={launching} onClick={() => performAction('action-started')}>
                {launching ? '예제 준비 중…' : TOPIC_ACTION_LABELS[topic]}
                <ArrowRight size={14} />
              </button>
            </div>
          )}
          {stage === 'choose' && (
            <span className="onboarding-safe-note"><CircleHelp size={14} /> 언제든 설정에서 다시 볼 수 있어요.</span>
          )}
        </div>
      </div>
    </div>
  );
}
