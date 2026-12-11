import { afterEach, describe, expect, it, vi } from 'vitest';
import { playHideoutChime } from '../src/services/soundAlert';

function installAudio(initialState: 'running' | 'suspended') {
  vi.useFakeTimers();
  const contexts: TestContext[] = [];
  class TestContext {
    state: AudioContextState = initialState;
    currentTime = 0;
    destination = {};
    notes: { onended?: () => void }[] = [];
    constructor() { contexts.push(this); }
    resume = () => new Promise<void>(() => {});
    close = vi.fn(async () => { this.state = 'closed'; });
    createOscillator() {
      const node = {
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
        onended: undefined as (() => void) | undefined,
      };
      this.notes.push(node);
      return node;
    }
    createGain() {
      return {
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(), disconnect: vi.fn(),
      };
    }
  }
  vi.stubGlobal('window', { AudioContext: TestContext, setTimeout, clearTimeout });
  return contexts;
}

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('hideout chime', () => {
  it('shares the output across overlapping chimes and closes it after the last note', () => {
    const contexts = installAudio('running');
    for (let i = 0; i < 64; i++) playHideoutChime();
    expect(contexts).toHaveLength(1);
    const [first] = contexts;
    expect(first.notes).toHaveLength(192);
    for (const note of first.notes.slice(0, -1)) note.onended?.();
    expect(first.close).not.toHaveBeenCalled();
    first.notes.at(-1)?.onended?.();
    expect(first.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    playHideoutChime();
    expect(contexts).toHaveLength(2);
    first.notes.at(-1)?.onended?.();
    expect(contexts[1].close).not.toHaveBeenCalled();
    contexts[1].notes.at(-1)?.onended?.();
    expect(contexts[1].close).toHaveBeenCalledOnce();
  });

  it('bounds pending notes and releases a context when autoplay never resumes', () => {
    const contexts = installAudio('suspended');
    for (let i = 0; i < 64; i++) playHideoutChime();
    expect(contexts).toHaveLength(1);
    expect(contexts[0].notes).toHaveLength(3);
    vi.runOnlyPendingTimers();
    expect(contexts[0].close).toHaveBeenCalledOnce();
    playHideoutChime();
    expect(contexts).toHaveLength(2);
  });
});
