import { describe, expect, it } from 'vitest';
import { INITIAL_CAMPAIGN_STEPS, mergeCampaignProgress } from '../src/data/campaignData';
import { CAMPAIGN_ZONE_GUIDES, campaignZonesForAct, findCampaignZone } from '../src/data/campaignZoneGuide';
import { classifyZone } from '../src/engine/clientLogParser';
import { createCompletedMapRun } from '../src/engine/telemetryEngine';
import type { CampaignRewardStep } from '../src/types/poe2';

const note = (id: string, zoneKo: string, act: 5 | 6 = 5): CampaignRewardStep => ({
  ...INITIAL_CAMPAIGN_STEPS[0], id, act, zoneEn: zoneKo, zoneKo, userNote: '도착하면 기록 확인',
});

describe('campaign navigation', () => {
  it('migrates old progress and custom POIs while replacing retired preview rows', () => {
    const clearfell = { ...INITIAL_CAMPAIGN_STEPS[0], completed: true, userNote: '완료 기록' };
    const custom = note('poi-1234', '나의 폐허', 6);
    const retired = { ...clearfell, id: 'a6-spire', zoneEn: 'The Shattered Spire' };
    const migrated = mergeCampaignProgress([clearfell, custom, retired]);
    expect(migrated.find(step => step.id === clearfell.id)).toMatchObject({ completed: true, userNote: '완료 기록' });
    expect(migrated).toContainEqual(custom);
    expect(migrated.some(step => step.id === 'a6-spire')).toBe(false);
    expect(migrated.some(step => step.id === 'a6-beast-book')).toBe(true);
  });

  it('prefers a verified live route when an old Oriath note uses the same zone name', () => {
    const steps = [note('poi-1', '클리어펠')];
    expect(findCampaignZone('Clearfell', steps)?.id).toBe('clearfell');
    expect(campaignZonesForAct(5, steps).map(zone => zone.id)).toContain('poi-1');
  });
  it('resolves the collected EN and KO names to the same zone, independently of checked rewards', () => {
    expect(new Set(CAMPAIGN_ZONE_GUIDES.map(z => z.id)).size).toBe(CAMPAIGN_ZONE_GUIDES.length);
    for (const zone of CAMPAIGN_ZONE_GUIDES) {
      expect(findCampaignZone(zone.zoneEn)?.id).toBe(zone.id);
      expect(findCampaignZone(zone.zoneKo)?.id).toBe(zone.id);
      expect(zone.sourceUrl).toMatch(/^https:/);
      for (const id of zone.rewardIds) expect(INITIAL_CAMPAIGN_STEPS.some(step => step.id === id)).toBe(true);
    }
    expect(findCampaignZone('Clearfell')?.rewardIds).toEqual(['a1-beira']);
    expect(findCampaignZone('Clearfell Encampment')?.rewardIds).toEqual([]);
  });

  it('accepts punctuation, articles and stored KO aliases, without fuzzy matching', () => {
    expect(findCampaignZone(' THE  JIQUANI’S MACHINARIUM. ')).toEqual(findCampaignZone('지쿠아니의 기계실'));
    expect(findCampaignZone('the hunting grounds')).toEqual(findCampaignZone('사냥터'));
    expect(findCampaignZone('오리아스 항구')).toEqual(findCampaignZone('Oriath Harbor'));
    for (const name of ['', '...', 'Clearfell Annex', undefined, '야영지']) expect(findCampaignZone(name)).toBeNull();
  });

  it('filters by actual act while retaining persisted reward IDs', () => {
    const act3 = campaignZonesForAct(3, INITIAL_CAMPAIGN_STEPS);
    expect(act3.every(zone => zone.act === 3)).toBe(true);
    expect(act3.find(zone => zone.zoneEn === 'Aggorat')?.rewardIds).toContain('a4-aggorat');
    expect(campaignZonesForAct(4).some(zone => zone.zoneEn === 'Aggorat')).toBe(false);
    for (const act of [1, 2, 3, 4] as const) {
      expect(campaignZonesForAct(act).at(-1)).toMatchObject({ boss: expect.any(String), resistance: expect.any(String) });
    }
  });

  it('keeps canonical reward rows in the verified route act while preserving legacy progress', () => {
    for (const zone of CAMPAIGN_ZONE_GUIDES) {
      for (const rewardId of zone.rewardIds) {
        expect(INITIAL_CAMPAIGN_STEPS.find(step => step.id === rewardId), rewardId).toMatchObject({ act: zone.act });
      }
    }

    const legacy = {
      ...INITIAL_CAMPAIGN_STEPS.find(step => step.id === 'a4-blackjaw')!,
      act: 4 as const,
      completed: true,
      userNote: '0.5 저장 기록',
    };
    expect(mergeCampaignProgress([legacy]).find(step => step.id === legacy.id)).toMatchObject({
      act: 3,
      completed: true,
      userNote: '0.5 저장 기록',
    });
  });

  it('uses the complete 1.0.0.1 Act 5/6 route and explicit reward records', () => {
    expect(campaignZonesForAct(5)).toHaveLength(18);
    expect(campaignZonesForAct(6)).toHaveLength(8);
    expect(findCampaignZone('The Slums of Theopolis')).toMatchObject({ act: 5, zoneKo: '테오폴리스 빈민가' });
    expect(findCampaignZone('The Cisterns')?.route).toContain(findCampaignZone('Plaza of Patrons')?.zoneKo);
    expect(findCampaignZone('The Den of Pleasure')).toMatchObject({ act: 5, boss: expect.stringContaining('아르만도'), skippable: null });
    expect(findCampaignZone('그랜드 아레나')).toEqual(findCampaignZone('The Grand Arena'));
    expect(findCampaignZone('Blighted Crypt')?.rewardIds).toEqual(['a5-blighted']);
    expect(findCampaignZone('Nexus of Nightmare')?.rewardIds).toEqual(['a6-beast-book']);
  });

  it('does not classify any verified campaign route as an Atlas map', () => {
    for (const zone of CAMPAIGN_ZONE_GUIDES) {
      expect(classifyZone(zone.zoneEn), zone.zoneEn).toMatchObject({ isMap: false });
      expect(classifyZone(zone.zoneKo), zone.zoneKo).toMatchObject({ isMap: false });
    }
    expect(classifyZone('Savannah')).toMatchObject({ isHideout: false, isTown: false, isMap: true });
  });

  it('records only a real map-to-hideout transition without inventing its tier', () => {
    const transition = (zone: string, isTrial = false) => createCompletedMapRun({
      id: 'run-transition', zone, timestamp: '12:34', durationSec: 321, hideoutBeforeSec: 45, deaths: 2, isTrial,
    });
    expect(transition('The Riverbank')).toBeNull();
    expect(transition('Trial of the Sekhemas', true)).toBeNull();
    expect(transition('Savannah')).toEqual({
      id: 'run-transition', zone: 'Savannah', tier: 0, startedAt: '12:34', durationSec: 321,
      hideoutBeforeSec: 45, deaths: 2, completed: true,
    });
  });

  it('includes only recorded POIs in unverified areas, retaining multiple local or shared checks', () => {
    const steps = [...INITIAL_CAMPAIGN_STEPS, note('poi-1234', '나의 폐허', 6), note('poi-sh-1235', '나의 폐허', 6)];
    expect(campaignZonesForAct(6, steps)).toHaveLength(9);
    expect(findCampaignZone('나의 폐허', steps)).toMatchObject({ act: 6, kind: 'custom', route: '도착하면 기록 확인', rewardIds: ['poi-1234', 'poi-sh-1235'] });
    expect(findCampaignZone('나의 폐허', [...steps, note('poi-999', '나의 폐허', 5)])).toBeNull();
    expect(findCampaignZone('Oriath Outer Cove', steps)).toBeNull();
    expect(findCampaignZone('fake', [note('poi-not-an-id', 'fake')])).toBeNull();
  });

  it('merges player checks onto a known zone in both views and keeps the catalog immutable', () => {
    const steps = [note('poi-21', 'Oriath Harbor'), note('poi-sh-22', '오리아스 항구')];
    const known = findCampaignZone('Oriath Harbour', steps);
    expect(known).toMatchObject({ kind: 'verified', rewardIds: ['poi-21', 'poi-sh-22'] });
    expect(campaignZonesForAct(5, steps).filter(z => z.id === known!.id)).toEqual([known]);
    expect(findCampaignZone('Oriath Harbour')?.rewardIds).toEqual([]);
    expect(campaignZonesForAct(6, steps)).toEqual(campaignZonesForAct(6));
  });
});
