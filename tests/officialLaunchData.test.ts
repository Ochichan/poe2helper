import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface ParserModule {
  buildOfficialLaunchCatalog(payload: unknown): {
    source: { postId: number; url: string; snapshot: string; title: string; publishedAt: string };
    categories: Array<{
      id: string;
      section: string;
      category: string;
      relation: string;
      filterField: 'Class' | 'BaseType' | null;
      entries: Array<{
        id: string;
        name: string;
        status: string;
        literal: string;
        relation: { kind: string; from?: string; to?: string };
      }>;
    }>;
  };
}

const parserUrl = pathToFileURL(`${process.cwd()}/scripts/sync-official-launch-data.mjs`).href;

function text(value: string) {
  return { type: 'text', text: value };
}

function paragraph(...values: string[]) {
  return {
    type: 'paragraph',
    content: values.flatMap((value, index) =>
      index === 0 ? [text(value)] : [{ type: 'hardBreak' }, text(value)],
    ),
  };
}

function heading(value: string) {
  return { type: 'heading', attrs: { level: 1 }, content: [text(value)] };
}

function list(...values: string[]) {
  return {
    type: 'bulletList',
    content: values.map((value) => ({ type: 'listItem', content: [paragraph(value)] })),
  };
}

const samplePost = {
  data: {
    id: 1420,
    title: 'Full Release Item Filter Information',
    locale: 'en_US',
    createTime: '2026-12-11T00:21:42+00:00',
    content: {
      type: 'doc',
      content: [
        heading('Item Class Changes'),
        paragraph('The Shield item class has been split into three separate item classes: Tower Shields, Crest Shields, and Targes.'),
        paragraph('Item Class: Tower Shields'),
        list('Splintered Tower Shield'),
        heading('New Items'),
        paragraph('Item class: Skill Gems'),
        list('Soul Extraction'),
        paragraph('Item class: Support Gems'),
        list('Amplification'),
        heading('Renamed Items'),
        list('"Ancient Greatblade" renamed to "Chieftain Sword"'),
        heading('Removed Items'),
        list('Marching Mace'),
        heading('Build Guide Information'),
        paragraph('Build guide preamble.'),
        paragraph(
          'Metadata/Items/Gems/SkillGemSoulExtraction',
          'Metadata/Items/Gems/SupportGemAmplification',
        ),
      ],
    },
  },
};

describe('official launch post parser', () => {
  it('preserves source categories, rename relations, literals, and singular/plural metadata paths', async () => {
    const parser = (await import(parserUrl)) as ParserModule;
    const catalog = parser.buildOfficialLaunchCatalog(samplePost);

    expect(catalog.source).toEqual({
      postId: 1420,
      url: 'https://pathofexile2.com/internal-api/community/posts/1420',
      snapshot: 'scripts/data/official-post-1420.json',
      title: 'Full Release Item Filter Information',
      publishedAt: '2026-12-11T00:21:42+00:00',
    });
    expect(catalog.categories.find((group) => group.id === 'renamed-items')?.entries).toEqual([
      {
        id: 'Chieftain Sword',
        name: 'Chieftain Sword',
        status: 'renamed',
        literal: '"Ancient Greatblade" renamed to "Chieftain Sword"',
        relation: { kind: 'renamed', from: 'Ancient Greatblade', to: 'Chieftain Sword' },
      },
    ]);
    expect(catalog.categories.filter((group) => group.section === 'Build Guide Information')).toMatchObject([
      {
        category: 'Skill Gems',
        entries: [{ id: 'Metadata/Items/Gems/SkillGemSoulExtraction', status: 'new' }],
      },
      {
        category: 'Support Gems',
        entries: [{ id: 'Metadata/Items/Gems/SupportGemAmplification', status: 'new' }],
      },
    ]);
  });

  it('rejects malformed official documents instead of silently generating partial data', async () => {
    const parser = (await import(parserUrl)) as ParserModule;
    expect(() => parser.buildOfficialLaunchCatalog({ data: { id: 1420 } })).toThrow(/content/i);
    expect(() =>
      parser.buildOfficialLaunchCatalog({
        ...samplePost,
        data: { ...samplePost.data, id: 1421 },
      }),
    ).toThrow(/1420/);
  });
});

describe('checked-in official launch catalog', () => {
  it('contains the complete post-1420 launch dataset with 149 ordered unique metadata IDs', () => {
    const catalog = JSON.parse(
      readFileSync('src/data/officialLaunchBaseTypes.json', 'utf8'),
    ) as ReturnType<ParserModule['buildOfficialLaunchCatalog']>;
    const metadata = catalog.categories
      .filter((group) => group.section === 'Build Guide Information')
      .flatMap((group) => group.entries);

    expect(metadata).toHaveLength(149);
    expect(new Set(metadata.map((entry) => entry.id))).toHaveLength(149);
    expect(metadata[0]?.id).toBe('Metadata/Items/Gems/SkillGemSoulExtraction');
    expect(metadata.at(-1)?.id).toBe('Metadata/Items/Gem/SupportGemDeatheater');
    expect(catalog.categories.find((group) => group.id === 'renamed-items')?.entries).toHaveLength(59);
    expect(catalog.categories.find((group) => group.id === 'removed-items')?.entries).toHaveLength(91);
    expect(catalog.categories.find((group) => group.id === 'removed-items')).toMatchObject({
      filterField: 'BaseType',
      copyable: false,
    });
    expect(catalog.categories.filter((group) => group.section === 'Item Class Changes'))
      .toMatchObject([
        { category: 'Tower Shields', entries: { length: 17 } },
        { category: 'Targes', entries: { length: 15 } },
        { category: 'Crest Shields', entries: { length: 15 } },
      ]);
  });
});
