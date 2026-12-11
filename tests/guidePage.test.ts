import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setMockAiStreamHandler, type AiStreamStartRequest } from '../src/services/aiBridge';
import { fetchGuidePage, translateGuideText } from '../src/services/guidePage';
import { DEFAULT_AI_SETTINGS } from '../src/types/ai';

afterEach(() => setMockAiStreamHandler(null));

describe('external guide inputs', () => {
  it('offers paste in the offline browser', async () => {
    await expect(fetchGuidePage('https://maxroll.gg/poe2/build-guides/test')).rejects.toThrow('붙여넣으세요');
  });
  it('sends only the guide and glossary to the selected translator', async () => {
    setMockAiStreamHandler(async (request, emit) => {
      expect(request.messages).toEqual([{ role: 'user', content: 'Equip Spark.' }]);
      expect(request.systemPrompt).toContain('불꽃');
      expect(request.tools).toEqual([]);
      expect(request.webSearchEnabled).toBe(false);
      emit({ requestId: request.requestId, kind: 'text_delta', text: '불꽃을 장착하세요.' });
    });
    const value = await translateGuideText('Equip Spark.', [['Spark', '불꽃']],
      { ...DEFAULT_AI_SETTINGS, provider: 'openai_siwc' });
    expect(value).toBe('불꽃을 장착하세요.');
  });
  it('routes interleaved translation deltas to 64 independent full-length guides', async () => {
    const glossary = Array.from({ length: 550 }, (_, i) => [`gem-${i}`, `젬-${i}`] as const);
    const settings = { ...DEFAULT_AI_SETTINGS, provider: 'openai_api' as const };
    const ids = new Set<string>();
    vi.stubGlobal('window', { crypto: globalThis.crypto });
    try {
      mockIPC(async (cmd, payload) => {
        expect(cmd).toBe('ai_chat_start');
        const { request } = payload as { request: AiStreamStartRequest };
        ids.add(request.requestId);
        expect(request.systemPrompt).toContain('"젬-499"');
        expect(request.systemPrompt).not.toContain('"젬-500"');
        const label = request.messages[0].content.trimEnd();
        for (let i = 0; i < 32; i++) {
          await emit('ai-stream-event', { requestId: request.requestId, kind: 'text_delta', text: label });
        }
        await emit('ai-stream-event', { requestId: request.requestId, kind: 'done' });
      }, { shouldMockEvents: true });
      await Promise.all(Array.from({ length: 64 }, async (_, index) => {
        const label = `🗺️ 가이드 ${index}`;
        const translation = await translateGuideText(label.padEnd(60_000), glossary, settings);
        expect(translation).toBe(label.repeat(32));
      }));
      expect(ids.size).toBe(64);
      await expect(translateGuideText('가'.repeat(60_001), glossary, settings)).rejects.toThrow('60,000');
    } finally {
      clearMocks();
      vi.unstubAllGlobals();
    }
  });

});
