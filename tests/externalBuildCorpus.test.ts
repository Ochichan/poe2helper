import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { EXTERNAL_BUILD_CORPUS } from './fixtures/official-build/external-corpus';

const online = process.env.EXTERNAL_GUIDE_CORPUS === '1';

describe('external public .build corpus manifest', () => {
  it('keeps published, 1.0-prepared and synthetic counts explicit with unique provenance pins', () => {
    expect(EXTERNAL_BUILD_CORPUS).toHaveLength(42);
    expect(EXTERNAL_BUILD_CORPUS.filter(entry => entry.kind === 'published-build')).toHaveLength(38);
    expect(EXTERNAL_BUILD_CORPUS.filter(entry => entry.kind === 'synthetic-example')).toHaveLength(4);
    expect(EXTERNAL_BUILD_CORPUS.filter(entry => entry.kind === 'published-build' && entry.contentVersion === '1.0')).toHaveLength(4);
    expect(new Set(EXTERNAL_BUILD_CORPUS.map(entry => entry.id))).toHaveProperty('size', 42);
    expect(new Set(EXTERNAL_BUILD_CORPUS.map(entry => entry.url))).toHaveProperty('size', 42);
    expect(new Set(EXTERNAL_BUILD_CORPUS.map(entry => entry.sha256))).toHaveProperty('size', 42);
  });
});

describe.runIf(online)('external public .build corpus', () => {
  it('contains 37 distinct published JSON values across the recorded authors and ascendancies', async () => {
    const entries = EXTERNAL_BUILD_CORPUS.filter(entry => entry.kind === 'published-build');
    const builds = await Promise.all(entries.map(async entry => JSON.parse(await (await fetch(entry.url)).text())));
    const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonical(child)]))
        : value;
    const semanticHashes = builds.map(build => createHash('sha256').update(JSON.stringify(canonical(build))).digest('hex'));
    expect(new Set(semanticHashes)).toHaveProperty('size', 37);
    expect(new Set(builds.map(build => build.author))).toHaveProperty('size', 7);
    expect(new Set(builds.map(build => build.ascendancy))).toHaveProperty('size', 8);
    expect(builds.reduce((sum, build) => sum + (build.passives?.length ?? 0), 0)).toBe(4391);
    expect(builds.reduce((sum, build) => sum + (build.skills?.length ?? 0), 0)).toBe(392);
    expect(builds.reduce((sum, build) => sum + (build.inventory_slots?.length ?? 0), 0)).toBe(491);
  });

  it.each(EXTERNAL_BUILD_CORPUS)('$id downloads from its original URL and round-trips losslessly', async (entry) => {
    const response = await fetch(entry.url);
    expect(response.status, entry.url).toBe(200);
    const raw = await response.text();
    expect(createHash('sha256').update(raw).digest('hex')).toBe(entry.sha256);

    const source = JSON.parse(raw) as Record<string, unknown>;
    expect(source.author).toBe(entry.expected.author);
    expect(source.ascendancy).toBe(entry.expected.ascendancy);
    expect(source.passives ?? []).toHaveLength(entry.expected.passives);
    expect(source.skills ?? []).toHaveLength(entry.expected.skills);
    expect(source.inventory_slots ?? []).toHaveLength(entry.expected.inventorySlots);

    const parsed = parseOfficialBuildJson(raw);
    expect(parsed, `${entry.id} should be accepted by the production importer`).not.toBeNull();
    expect(JSON.parse(serializeOfficialBuildJson(parsed!))).toEqual(source);
  });
});
