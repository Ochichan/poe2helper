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

    const resolved = resolveA2uiValue(
      { goal: '@path:/goal', nested: ['@path:/budgetEx'] },
      surfaces[0].dataModel,
    ) as Record<string, unknown>;
    expect(resolved).toEqual({ goal: '보스 특화', nested: [250] });

    surfaces = applyA2uiEnvelope(surfaces, {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'updateComponents',
        surfaceId: 'poe2-consult',
        components: [{ id: 'extra', componentType: 'Badge', properties: { label: '1.0' } }],
      },
    });
    expect(surfaces[0].components.extra?.componentType).toBe('Badge');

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
    const model = setByJsonPointer({}, '/__proto__/polluted', true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(model).toEqual({});

    expect(extractCallSpec({ '@call': { function: 'eval', arguments: { code: 'alert(1)' } } })).toBeNull();
    expect(extractCallSpec({ '@call': { function: 'applyProposal', arguments: { proposalId: 'p1' } } })).not.toBeNull();
    expect(ALLOWED_A2UI_ACTIONS.has('applyProposal')).toBe(true);
    expect(ALLOWED_A2UI_ACTIONS.has('deleteProposal')).toBe(true);
    expect(ALLOWED_A2UI_COMPONENTS.has('BuildDiffCard')).toBe(true);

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

    expect(isAllowedExternalUrl('https://poe.kakaogames.com/trade2/search/poe2/Standard')).toBe(true);
    expect(isAllowedExternalUrl('https://poe.game.daum.net/trade2/search/poe2/Standard')).toBe(false);
    expect(isAllowedExternalUrl('https://www.pathofexile.com/trade2/search/poe2/Standard')).toBe(true);
    expect(isAllowedExternalUrl('https://chatgpt.com/settings/usage')).toBe(true);
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('http://poe.kakaogames.com/trade2')).toBe(false);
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
    expect(base.items[1].name).toBe('초기 B');
    expect(base.tags).toEqual(['dps', 'ehp']);
  });

  it('mounts 3-envelope v1.0 consultation forms (createSurface -> updateComponents -> updateDataModel)', () => {
    const surfaces = applyA2uiEnvelopes([], [
      {
        protocolVersion: '1.0',
        agent_to_renderer: {
          type: 'createSurface',
          surfaceId: 'poe2-1-0-consult',
          rootId: 'consult_card',
          supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        },
      },
      {
        protocolVersion: '1.0',
        agent_to_renderer: {
          type: 'updateComponents',
          surfaceId: 'poe2-1-0-consult',
          components: [
            {
              id: 'consult_card',
              componentType: 'Card',
              properties: { title: 'PoE 2 1.0 새 빌드 상담 폼' },
              children: ['mode_chips', 'submit_btn'],
            },
            {
              id: 'mode_chips',
              componentType: 'ChoiceChips',
              properties: {
                label: '시작 방식',
                value: '@path:/startMode',
                options: ['새 캐릭터', '현재 캐릭터 활용'],
              },
            },
            {
              id: 'submit_btn',
              componentType: 'Button',
              properties: {
                label: '1.0 빌드 추천 받기',
                variant: 'primary',
                '@call': { function: 'submitFormReply', arguments: { startMode: '@path:/startMode' } },
              },
            },
          ],
        },
      },
      {
        protocolVersion: '1.0',
        agent_to_renderer: {
          type: 'updateDataModel',
          surfaceId: 'poe2-1-0-consult',
          dataModel: { startMode: '새 캐릭터', budgetEx: 80 },
        },
      },
    ]);

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].ready).toBe(true);
    expect(surfaces[0].rootId).toBe('consult_card');
    expect(surfaces[0].components.consult_card?.children).toEqual(['mode_chips', 'submit_btn']);
    expect(getByJsonPointer(surfaces[0].dataModel, '/startMode')).toBe('새 캐릭터');
  });

  it('supports official A2UI v0.9/v1.0 keyed envelopes, flat props, child aliases, and v0.8 object components + ValueMap', () => {
    // Official v0.9/v1.0 keyed envelopes with flat properties and aliases
    const v09 = applyA2uiEnvelopes([], [
      { version: '0.9', createSurface: { surfaceId: 'consult-v09', root: 'form_card' } },
      {
        version: '0.9',
        updateComponents: {
          surfaceId: 'consult-v09',
          components: [
            { id: 'form_card', component: 'Card', title: '1.0 빌드 상담', child: 'col' },
            { id: 'col', component: 'Stack', children: ['style', 'btn'] },
            {
              id: 'style',
              component: 'MultipleChoice',
              label: '플레이 스타일',
              selections: { path: '/playstyle' },
              options: ['근접', '원거리', '소환수'],
            },
            {
              id: 'btn',
              component: 'Button',
              label: '추천 받기',
              action: {
                name: 'submitFormReply',
                context: [{ key: 'playstyle', value: { path: '/playstyle' } }],
              },
            },
          ],
        },
      },
      {
        version: '0.9',
        updateDataModel: {
          surfaceId: 'consult-v09',
          path: '/',
          value: { playstyle: '근접' },
        },
      },
    ]);

    expect(v09).toHaveLength(1);
    expect(v09[0].ready).toBe(true);
    expect(v09[0].rootId).toBe('form_card');
    expect(v09[0].components.form_card?.children).toEqual(['col']);
    expect(v09[0].components.style?.componentType).toBe('ChoiceChips');
    expect(resolveA2uiValue({ path: '/playstyle' }, v09[0].dataModel)).toBe('근접');
    const callSpec = extractCallSpec(v09[0].components.btn?.properties);
    expect(callSpec?.function).toBe('submitFormReply');
    expect(resolveA2uiValue(callSpec?.arguments, v09[0].dataModel)).toEqual({ playstyle: '근접' });

    // Official v0.8 object-keyed components + explicitList + ValueMap array + beginRendering.rootId
    const v08 = applyA2uiEnvelopes([], [
      {
        surfaceUpdate: {
          surfaceId: 'consult-v08',
          components: [
            {
              id: 'card_root',
              component: {
                Card: {
                  title: { literalString: 'PoE 2 1.0 새 빌드 상담 폼' },
                  child: 'body_col',
                },
              },
            },
            {
              id: 'body_col',
              component: {
                Column: {
                  children: { explicitList: ['budget_slider'] },
                },
              },
            },
            {
              id: 'budget_slider',
              component: {
                Slider: {
                  label: { literalString: '장비 예산' },
                  value: { path: '/budgetEx' },
                  min: 10,
                  max: 500,
                },
              },
            },
          ],
        },
      },
      {
        dataModelUpdate: {
          surfaceId: 'consult-v08',
          contents: [
            { key: 'budgetEx', valueNumber: 120 },
            { key: 'mode', valueString: '새 캐릭터' },
          ],
        },
      },
      {
        beginRendering: {
          surfaceId: 'consult-v08',
          rootId: 'card_root',
        },
      },
    ]);

    expect(v08).toHaveLength(1);
    expect(v08[0].ready).toBe(true);
    expect(v08[0].rootId).toBe('card_root');
    expect(v08[0].components.body_col?.children).toEqual(['budget_slider']);
    expect(getByJsonPointer(v08[0].dataModel, '/budgetEx')).toBe(120);
    expect(resolveA2uiValue(v08[0].components.card_root?.properties?.title, v08[0].dataModel)).toBe(
      'PoE 2 1.0 새 빌드 상담 폼',
    );
  });

  it('normalizes inline nested child components while respecting component caps', () => {
    const surfaces = applyA2uiEnvelopes([], [
      {
        type: 'createSurface',
        surfaceId: 'inline-form',
        dataModel: { goal: '보스' },
        components: [
          {
            id: 'root',
            componentType: 'Card',
            properties: { title: '상담' },
            children: [
              {
                componentType: 'Text',
                properties: { text: '@path:/goal' },
              },
            ],
          },
        ],
      },
    ]);

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].ready).toBe(true);
    expect(surfaces[0].components.root?.children).toEqual(['root_c0']);
    expect(surfaces[0].components.root_c0?.componentType).toBe('Text');
  });
});
