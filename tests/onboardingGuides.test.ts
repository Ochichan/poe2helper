import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeRequestedRegexWorkspace,
  getOnboardingStatus,
  ONBOARDING_DONE_KEY,
  ONBOARDING_GUIDES,
  requestRegexWorkspace,
  saveOnboardingOutcome,
  shouldAutoOpenOnboarding,
} from '../src/components/onboardingGuides';

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
}

function installWindow(url = 'https://ledger.test/') {
  const parsed = new URL(url);
  const target = new EventTarget();
  Object.assign(target, {
    location: { pathname: parsed.pathname, search: parsed.search },
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
  });
  vi.stubGlobal('window', target);
  return target as EventTarget & {
    localStorage: Storage;
    sessionStorage: Storage;
  };
}

describe('purpose-led onboarding state and routing', () => {
  beforeEach(() => installWindow());

  afterEach(() => vi.unstubAllGlobals());

  it('auto-opens only for a genuinely new ordinary launch', () => {
    expect(shouldAutoOpenOnboarding()).toBe(true);

    saveOnboardingOutcome('close', 'sample');
    expect(shouldAutoOpenOnboarding()).toBe(true);

    saveOnboardingOutcome('later', 'sample');
    expect(getOnboardingStatus()).toBe('later');
    expect(shouldAutoOpenOnboarding()).toBe(false);
  });

  it('does not cover a deep link or public share with first-run UI', () => {
    installWindow('https://ledger.test/?view=build');
    expect(shouldAutoOpenOnboarding()).toBe(false);

    installWindow('https://ledger.test/b/demo_share');
    expect(shouldAutoOpenOnboarding()).toBe(false);
  });

  it('marks completion separately from starting an action', () => {
    saveOnboardingOutcome('action-started', 'item');
    expect(getOnboardingStatus()).toBe('in-progress');
    expect(window.localStorage.getItem(ONBOARDING_DONE_KEY)).toBeNull();

    saveOnboardingOutcome('completed', 'item');
    expect(getOnboardingStatus()).toBe('completed');
    expect(window.localStorage.getItem(ONBOARDING_DONE_KEY)).toBe('1');
  });

  it('routes ground filters and stash searches as distinct workspaces', () => {
    requestRegexWorkspace('filter');
    expect(consumeRequestedRegexWorkspace()).toBe('filter');
    expect(consumeRequestedRegexWorkspace()).toBeNull();

    requestRegexWorkspace('search');
    expect(consumeRequestedRegexWorkspace()).toBe('search');
  });
});

describe('beginner guide coverage', () => {
  it('covers every promised input, output, external tool and game handoff', () => {
    const copy = Object.values(ONBOARDING_GUIDES)
      .flatMap((guide) => [guide.title, guide.summary, ...guide.steps, guide.caution ?? ''])
      .join('\n');

    for (const expected of [
      '유튜브',
      'Mobalytics',
      'Maxroll',
      'poe.ninja',
      'Authorize with Path of Exile',
      'pobb.in',
      '.wlp2',
      '.build',
      '.json',
      '.filter',
      'Ctrl+C',
      'Ctrl+F',
      'BuildPlanner',
      '게임 설정',
    ]) {
      expect(copy).toContain(expected);
    }
  });

  it('keeps game mutations and connection claims truthful', () => {
    expect(ONBOARDING_GUIDES['pob2-export'].caution).toContain('게임 캐릭터를 바꾸지 않습니다');
    expect(ONBOARDING_GUIDES['game-guide'].caution).toContain('게임에서 선택했다는 뜻이 아닙니다');
    expect(ONBOARDING_GUIDES.item.caution).toContain('몰래 감시하지 않습니다');
    expect(ONBOARDING_GUIDES.filter.caution).toContain('창고 안에서 찾는 한 줄 검색어와 다릅니다');
  });
});
