import { afterEach, describe, expect, it } from 'vitest';
import { setMockAiStreamHandler } from '../src/services/aiBridge';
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
});
