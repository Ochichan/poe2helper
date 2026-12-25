export type OnboardingOutcome = 'close' | 'later' | 'completed' | 'action-started';

export type OnboardingTopic =
  | 'sample'
  | 'import'
  | 'pob2-import'
  | 'pob2-export'
  | 'wlp2-transfer'
  | 'game-guide'
  | 'share'
  | 'item'
  | 'filter'
  | 'search';

export type RegexWorkspace = 'filter' | 'search';

export interface OnboardingGuide {
  topic: OnboardingTopic;
  title: string;
  summary: string;
  steps: string[];
  caution?: string;
}

export const ONBOARDING_DONE_KEY = 'wl.onboarded.v1';
export const ONBOARDING_STATE_KEY = 'wl.onboarding.v2';
export const OPEN_ONBOARDING_EVENT = 'wl:open-onboarding';
export const ONBOARDING_COMPLETED_EVENT = 'wl:onboarding-completed';
export const REGEX_WORKSPACE_EVENT = 'wl:regex-workspace';
const REGEX_WORKSPACE_KEY = 'wl.regex.workspace.pending';

interface StoredOnboardingState {
  status: 'later' | 'in-progress' | 'completed';
  topic?: OnboardingTopic;
}

export const ONBOARDING_GUIDES: Record<OnboardingTopic, OnboardingGuide> = {
  sample: {
    topic: 'sample',
    title: '빌드가 없다면 예제로 먼저 연습',
    summary: '게임을 켜지 않고 예시 캐릭터의 첫 스킬과 다음 목표를 확인합니다.',
    steps: [
      '예제 빌드를 열고 “예시 캐릭터” 표시를 확인합니다.',
      '스킬 탭에서 주력 스킬을 하나 찾습니다.',
      '패시브 트리에서 다음 목표 하나를 확인한 뒤, 내 빌드로 저장하거나 연습을 끝냅니다.',
    ],
    caution: '예제는 내 캐릭터가 아니며 기존 보관함을 덮어쓰지 않습니다.',
  },
  import: {
    topic: 'import',
    title: '공략 주소 · 코드 · 파일 가져오기',
    summary: '형식 이름을 몰라도 받은 자료의 모양부터 고르면 됩니다.',
    steps: [
      '주소라면 유튜브 영상 주소가 아니라 더보기 설명의 빌드 주소를 복사합니다. Mobalytics · Maxroll은 직업, 육성 단계, 주력 스킬을 원문과 대조합니다.',
      'poe.ninja처럼 내용이 비어 보이면 사이트의 PoB 코드를 우선합니다. 긴 글자라면 PoB2에서 Generate → Copy로 만든 코드를, 파일이라면 .wlp2 · .build · .json · .filter 파일을 선택합니다.',
      '빌드 가져오기에서 붙여넣거나 파일을 고르고, 직업 · 레벨 · 주력 스킬 · 경고를 확인한 뒤 새 슬롯에서 엽니다.',
    ],
    caution: '계정 비밀번호나 공식 인증용 문자열은 수첩에 붙여넣지 마세요. 원본과 다르면 미리보기에서 취소할 수 있습니다.',
  },
  'pob2-import': {
    topic: 'pob2-import',
    title: 'PoB2 빌드를 수첩으로 가져오기',
    summary: 'PoB2는 캐릭터를 계산하는 별도 프로그램입니다.',
    steps: [
      '내 캐릭터라면 PoB2의 Import/Export Build에서 Authorize with Path of Exile로 공식 인증합니다. 플레이 환경을 고르고 Start → 리그 · 캐릭터를 확인합니다.',
      'Passive Tree and Jewels와 Items and Skills를 각각 불러온 뒤 Generate를 누르고, 긴 글자가 생기면 Copy를 누릅니다. 공개 pobb.in 링크는 만들지 않아도 됩니다.',
      '수첩의 내 빌드 → 보관함 → 통합 빌드 코드 입력에 붙여넣고 자동 인식 불러오기 → 새 슬롯에서 열기를 누릅니다.',
    ],
    caution: 'PoE 1 코드이거나 중간이 잘린 코드는 열리지 않을 수 있습니다. 미리보기에서 직업 · 스킬 · 장비를 꼭 대조하세요.',
  },
  'pob2-export': {
    topic: 'pob2-export',
    title: '수첩 빌드를 PoB2에서 계산하기',
    summary: '현재 빌드를 긴 코드로 복사해 PoB2의 새 빌드로 엽니다.',
    steps: [
      '내 빌드 → 보관함에서 PoB2 / pobb.in 코드 복사를 누릅니다.',
      'PoB2 Import/Export Build의 주소 · 코드 입력칸에 붙여넣습니다.',
      'Import to a new build → Import를 누르고 주력 스킬 · 무기 세트 · 장비 · 전투 조건을 맞춥니다.',
    ],
    caution: '이 동작은 긴 코드를 복사합니다. 웹 주소를 만들거나 게임 캐릭터를 바꾸지 않습니다.',
  },
  'wlp2-transfer': {
    topic: 'wlp2-transfer',
    title: '다른 PC에서 이어 하기',
    summary: '한 빌드와 메모를 .wlp2 파일로 옮깁니다.',
    steps: [
      '보관함에서 내 빌드 파일(.wlp2) 저장을 누릅니다.',
      '저장한 파일을 다른 PC로 옮깁니다.',
      '그 PC 수첩에서 보관함 → 저장한 빌드 파일 열기 → 미리보기 → 새 슬롯에서 열기를 누르고 메모를 확인합니다.',
    ],
    caution: '.wlp2는 한 빌드를 옮기는 파일입니다. 파티 기록이나 전체 보관함 백업은 아닙니다.',
  },
  'game-guide': {
    topic: 'game-guide',
    title: '게임에서 가이드 따라 하기',
    summary: '수첩이 .build 파일을 저장하고, 마지막 선택은 게임에서 직접 합니다.',
    steps: [
      '내 빌드 → 보관함 → 게임용 가이드로 내보내기에서 이름과 내용을 확인합니다.',
      '설정에서 BuildPlanner 폴더를 확인하고 .build 파일을 저장합니다. 웹에서는 내려받은 파일을 문서 → My Games → Path of Exile 2 → BuildPlanner로 옮깁니다.',
      '게임에서 패시브 트리를 열고 왼쪽 위 빌드 플래너에서 저장한 이름을 직접 선택한 뒤 첫 스킬이나 목표 패시브를 대조합니다.',
    ],
    caution: '파일 저장 성공은 게임에서 선택했다는 뜻이 아닙니다. 목록에 없으면 문서 폴더와 .build.txt 이중 확장자를 확인하세요.',
  },
  share: {
    topic: 'share',
    title: '친구에게 보내기',
    summary: '상대가 사용할 도구에 맞는 형식을 고릅니다.',
    steps: [
      '친구도 수첩을 쓰면 .wlp2 파일이나 수첩 공유 코드를 고릅니다.',
      '친구가 PoB2를 쓰면 PoB2 코드를, 게임에서 따라 할 때는 게임용 가이드를 고릅니다.',
      '메모와 붙여넣은 내용을 전송 전에 확인합니다. 공개 단축 링크는 서버가 필요하며 링크를 가진 사람이 열 수 있습니다.',
    ],
  },
  item: {
    topic: 'item',
    title: '게임 아이템 감정 · 제작 가이드 · 시세 확인',
    summary: '사용자가 한 번 복사한 아이템 글로 시세 감정, 최대 스펙 천장, 단계별 제작 레시피를 확인합니다.',
    steps: [
      '게임에서 아이템이나 베이스에 마우스를 올리고 Ctrl+C를 누릅니다.',
      '수첩의 감정 · 제작 · 시세 탭(아이템 감정 또는 제작 가이드, 데스크톱 앱에서는 게임 위 투명 제작 오버레이)에 Ctrl+V로 붙여넣습니다.',
      '아이템 이름과 리그를 확인하고 실시간 시세 검색·가치 사다리를 누릅니다. 조회 전 표시는 “시세 확인 필요”가 정상입니다.',
    ],
    caution: '수첩은 화면이나 클립보드를 몰래 감시하지 않습니다. 예시 빌드와 비교 중이라면 내 캐릭터 기준 결과가 아닙니다.',
  },
  filter: {
    topic: 'filter',
    title: '바닥 아이템 표시 바꾸기 (.filter)',
    summary: '땅에 떨어진 아이템의 표시 규칙을 파일로 설치합니다.',
    steps: [
      '아이템 필터 만들기에서 프리셋과 규칙을 확인합니다. 받은 .filter 파일은 빌드 가져오기에서 미리 볼 수 있어요. 현재 규칙이 필요하면 교체 전에 저장하세요.',
      '데스크톱은 PoE 2 폴더에 바로 설치, 웹은 파일을 내려받아 문서 → My Games → Path of Exile 2에 넣습니다.',
      '게임 설정 → 게임 → 아이템 필터에서 새로고침 후 직접 선택합니다. 문제가 있으면 이전 필터로 되돌립니다.',
    ],
    caution: '.filter는 바닥 표시용입니다. 창고 안에서 찾는 한 줄 검색어와 다릅니다.',
  },
  search: {
    topic: 'search',
    title: '상점 · 창고에서 한 줄로 찾기',
    summary: '게임 검색창에 붙여넣을 250자 이내 검색어를 만듭니다.',
    steps: [
      '상점 · 창고 검색어에서 게임 언어와 찾을 대상을 고릅니다.',
      '조건을 하나부터 선택하고 검색어 복사를 누릅니다.',
      '게임의 상점 또는 창고 검색창(Ctrl+F)에 직접 붙여넣습니다. 결과가 없으면 지우고 조건 하나부터 다시 시도합니다.',
    ],
    caution: '한 줄 검색어는 현재 열린 상점 · 창고만 강조합니다. 바닥 아이템 표시나 게임 파일을 바꾸지 않습니다.',
  },
};

function readState(): StoredOnboardingState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ONBOARDING_STATE_KEY);
    return raw ? (JSON.parse(raw) as StoredOnboardingState) : null;
  } catch {
    return null;
  }
}

function writeState(state: StoredOnboardingState): void {
  try {
    window.localStorage.setItem(ONBOARDING_STATE_KEY, JSON.stringify(state));
  } catch {
    // The flow still works for this session when durable storage is unavailable.
  }
}

export function shouldAutoOpenOnboarding(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  if (params.has('view') || params.has('share')) return false;
  if (/^\/b\/[A-Za-z0-9_-]{4,32}\/?$/.test(window.location.pathname)) return false;
  try {
    if (window.localStorage.getItem(ONBOARDING_DONE_KEY)) return false;
  } catch {
    return false;
  }
  return readState() === null;
}

export function saveOnboardingOutcome(outcome: OnboardingOutcome, topic?: OnboardingTopic): void {
  if (outcome === 'completed') {
    writeState({ status: 'completed', topic });
    try {
      window.localStorage.setItem(ONBOARDING_DONE_KEY, '1');
      window.localStorage.setItem('wl.started.v1', '1');
    } catch {
      // Session-only fallback.
    }
    window.dispatchEvent(new CustomEvent(ONBOARDING_COMPLETED_EVENT, { detail: { topic } }));
    return;
  }
  if (outcome === 'later') writeState({ status: 'later', topic });
  if (outcome === 'action-started') writeState({ status: 'in-progress', topic });
}

export function getSavedOnboardingTopic(): OnboardingTopic | null {
  const state = readState();
  if (!state || state.status === 'completed') return null;
  const topic = state.topic;
  return topic && Object.hasOwn(ONBOARDING_GUIDES, topic) ? topic : null;
}

export function getOnboardingStatus(): StoredOnboardingState['status'] | 'new' {
  if (typeof window === 'undefined') return 'new';
  try {
    if (window.localStorage.getItem(ONBOARDING_DONE_KEY)) return 'completed';
  } catch {
    return 'new';
  }
  return readState()?.status ?? 'new';
}

export function requestOnboardingHelp(topic?: OnboardingTopic): void {
  window.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT, { detail: { topic } }));
}

export function completeOnboardingTask(topic: OnboardingTopic): void {
  saveOnboardingOutcome('completed', topic);
}

export function requestRegexWorkspace(workspace: RegexWorkspace): void {
  try {
    window.sessionStorage.setItem(REGEX_WORKSPACE_KEY, workspace);
  } catch {
    // The live event below still routes an already-mounted view.
  }
  window.dispatchEvent(new CustomEvent(REGEX_WORKSPACE_EVENT, { detail: { workspace } }));
}

export function consumeRequestedRegexWorkspace(): RegexWorkspace | null {
  try {
    const value = window.sessionStorage.getItem(REGEX_WORKSPACE_KEY);
    window.sessionStorage.removeItem(REGEX_WORKSPACE_KEY);
    return value === 'filter' || value === 'search' ? value : null;
  } catch {
    return null;
  }
}
