import { describe, expect, it } from 'vitest';
import {
  ALLOWED_A2UI_ACTIONS,
  ALLOWED_A2UI_COMPONENTS,
  MAX_A2UI_COMPONENTS_PER_SURFACE,
  applyA2uiEnvelope,
  applyA2uiEnvelopes,
  extractA2uiFromMarkdown,
  extractCallSpec,
  getByJsonPointer,
  resolveA2uiValue,
  setByJsonPointer,
} from '../src/ai/a2ui/processor';
import { isAllowedExternalUrl } from '../src/services/aiBridge';

describe('A2UI v1.0 Protocol Processor & Security Guards', () => {
  it('creates, updates components, mutates dataModel via JSON Pointer, and deletes surfaces (v1.0)', () => {
    let surfaces = applyA2uiEnvelope([], {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: 'poe2-consult',
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        dataModel: { goal: '보스 특화', budgetEx: 100 },
        components: [
          { id: 'root', componentType: 'Column', children: ['title', 'btn'] },
          { id: 'title', componentType: 'Text', properties: { value: '@path:/goal' } },
          {
            id: 'btn',
            componentType: 'Button',
            properties: {
              label: '제출',
              '@call': { function: 'submitFormReply', arguments: { goal: '@path:/goal', budgetEx: '@path:/budgetEx' } },
            },
          },
        ],
      },
    });

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].ready).toBe(true);
    expect(surfaces[0].rootId).toBe('root');
    expect(getByJsonPointer(surfaces[0].dataModel, '/goal')).toBe('보스 특화');

    // Update dataModel via JSON Pointer
    surfaces = applyA2uiEnvelope(surfaces, {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'updateDataModel',
        surfaceId: 'poe2-consult',
        path: '/budgetEx',
        value: 250,
      },
    });
    expect(getByJsonPointer(surfaces[0].dataModel, '/budgetEx')).toBe(250);

    // Resolve @path values recursively
    const resolved = resolveA2uiValue(
      { goal: '@path:/goal', nested: ['@path:/budgetEx'] },
      surfaces[0].dataModel,
    ) as Record<string, unknown>;
    expect(resolved).toEqual({ goal: '보스 특화', nested: [250] });

    // Update components incrementally
    surfaces = applyA2uiEnvelope(surfaces, {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'updateComponents',
        surfaceId: 'poe2-consult',
        components: [{ id: 'extra', componentType: 'Badge', properties: { label: '1.0' } }],
      },
    });
    expect(surfaces[0].components.extra?.componentType).toBe('Badge');

    // Delete surface
    surfaces = applyA2uiEnvelope(surfaces, {
      protocolVersion: '1.0',
      agent_to_renderer: { type: 'deleteSurface', surfaceId: 'poe2-consult' },
    });
    expect(surfaces).toHaveLength(0);
  });

  it('supports v0.8/v0.9 surfaceUpdate + dataModelUpdate + beginRendering envelopes', () => {
    const surfaces = applyA2uiEnvelopes([], [
      {
        surfaceUpdate: {
          surfaceId: 'legacy-s1',
          components: [
            { id: 'root', component: 'Column', children: ['msg'] },
            { id: 'msg', component: 'Text', props: { value: '@path:/userName' } },
          ],
        },
      },
      {
        dataModelUpdate: {
          surfaceId: 'legacy-s1',
          contents: { userName: 'Exile' },
        },
      },
      {
        beginRendering: {
          surfaceId: 'legacy-s1',
          root: 'root',
        },
      },
    ]);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].ready).toBe(true);
    expect(surfaces[0].rootId).toBe('root');
    expect(getByJsonPointer(surfaces[0].dataModel, '/userName')).toBe('Exile');
  });

  it('extracts both JSON and JSONL ```a2ui fenced blocks cleanly from markdown', () => {
    const md = [
      '분석 결과입니다.',
      '',
      '```a2ui',
      JSON.stringify({
        protocolVersion: '1.0',
        agent_to_renderer: {
          type: 'createSurface',
          surfaceId: 's-md',
          components: [{ id: 'root', componentType: 'Text', properties: { value: 'Hi' } }],
        },
      }),
      '```',
      '',
      '추가 설명입니다.',
    ].join('\n');

    const { cleanText, envelopes } = extractA2uiFromMarkdown(md);
    expect(envelopes).toHaveLength(1);
    expect(cleanText).toContain('분석 결과입니다.');
    expect(cleanText).toContain('추가 설명입니다.');
    expect(cleanText).not.toContain('```a2ui');
  });

  it('blocks prototype pollution, non-whitelisted @call actions, component flooding, and unsafe external URLs', () => {
    // Prototype pollution guard
    const model = setByJsonPointer({}, '/__proto__/polluted', true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(model).toEqual({});

    // Action whitelist guard
    expect(extractCallSpec({ '@call': { function: 'eval', arguments: { code: 'alert(1)' } } })).toBeNull();
    expect(extractCallSpec({ '@call': { function: 'applyProposal', arguments: { proposalId: 'p1' } } })).not.toBeNull();
    expect(ALLOWED_A2UI_ACTIONS.has('applyProposal')).toBe(true);
    expect(ALLOWED_A2UI_COMPONENTS.has('BuildDiffCard')).toBe(true);

    // Component count cap
    const many = Array.from({ length: 120 }, (_, i) => ({
      id: `c-${i}`,
      componentType: 'Text',
      properties: { value: String(i) },
    }));
    const capped = applyA2uiEnvelope([], {
      protocolVersion: '1.0',
      agent_to_renderer: { type: 'createSurface', surfaceId: 'big', components: many },
    });
    expect(Object.keys(capped[0].components).length).toBeLessThanOrEqual(MAX_A2UI_COMPONENTS_PER_SURFACE);

    // External URL allowlist
    expect(isAllowedExternalUrl('https://poe.game.daum.net/trade2/search/poe2/Standard')).toBe(true);
    expect(isAllowedExternalUrl('https://www.pathofexile.com/trade2/search/poe2/Standard')).toBe(true);
    expect(isAllowedExternalUrl('https://chatgpt.com/settings/usage')).toBe(true);
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('http://poe.game.daum.net/trade2')).toBe(false);
    expect(isAllowedExternalUrl('https://evil.example.com/trade2')).toBe(false);
  });

  it('preserves arrays when writing nested JSON Pointer paths via setByJsonPointer', () => {
    const base = {
      items: [
        { id: 'a', name: '초기 A' },
        { id: 'b', name: '초기 B' },
      ],
      tags: ['dps', 'ehp'],
    };
    const updated1 = setByJsonPointer(base, '/items/1/name', '갱신 B');
    expect(Array.isArray(updated1.items)).toBe(true);
    expect((updated1.items as Array<{ id: string; name: string }>)[0]).toEqual({ id: 'a', name: '초기 A' });
    expect((updated1.items as Array<{ id: string; name: string }>)[1]).toEqual({ id: 'b', name: '갱신 B' });

    const updated2 = setByJsonPointer(updated1, '/tags/-', 'chaos');
    expect(updated2.tags).toEqual(['dps', 'ehp', 'chaos']);
    // Original object remains untouched
    expect(base.items[1].name).toBe('초기 B');
    expect(base.tags).toEqual(['dps', 'ehp']);
  });
});
