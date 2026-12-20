import rows from './campaignAreaFacts.json';
import releaseRows from './campaignAreaFacts10.json';
import { CAMPAIGN_ZONE_GUIDES, type CampaignZoneGuide } from './campaignZoneGuide';

const key = (act: number, name: string) => act + '/' + name.trim().toLowerCase().replace(/^the /, '');
const byName = new Map<string, (typeof rows)[number] | null>();
for (const row of [...rows, ...releaseRows]) {
  const k = key(row.act, row.name);
  byName.set(k, byName.has(k) ? null : row);
}
const localized = new Map(CAMPAIGN_ZONE_GUIDES.map(g => [key(g.act, g.zoneEn), g.zoneKo]));

export function campaignFactsForZone(zone: Pick<CampaignZoneGuide, 'act' | 'zoneEn' | 'kind'>) {
  return zone.kind === 'verified' ? byName.get(key(zone.act, zone.zoneEn)) ?? null : null;
}
export function localizedExit(name: string, act: number) {
  return localized.get(key(act, name)) ?? name;
}
