import type { CampaignSessionRecord, CampaignSessionSplit, ClientLogEvent } from '../types/poe2';
import { findCampaignZone } from '../data/campaignZoneGuide';
import { parseTradeWhisperMessage } from './tradeLedgerEngine';

const TOWN_KEYWORDS = [
  'clearfell encampment',
  'ardura caravan',
  'ziggurat encampment',
  'kingsmarch',
  'oriath docks',
  'oriath camp',
  '클리어펠 야영지',
  '아르두라 카라반',
  '지구라트 야영지',
  '킹스마치',
  '오리아스 항구',
  '야영지',
  '마을',
];

const HIDEOUT_KEYWORDS = ['hideout', '은신처'];

const CAMPAIGN_ZONE_KEYWORDS = [
  'clearfell',
  'hunting grounds',
  'freythorn',
  'ogham',
  'keth',
  'deshar',
  'sekhemas',
  'jungle ruins',
  'azak bog',
  'molten vault',
  'temple of chaos',
  'jiquani',
  'venom crypts',
  'aggorat',
  'oriath',
  'harbor chainworks',
  'cathedral precinct',
  'high citadel',
  'shattered spire',
  '클리어펠',
  '사냥터',
  '프레이쏜',
  '오검',
  '케스',
  '데샤르',
  '세케마',
  '정글 폐허',
  '아자크',
  '용암 금고',
  '혼돈의 사원',
  '지쿠아니',
  '맹독 납골당',
  '아고라트',
  '오리아스',
  '항구 쇠사슬',
  '대성당 경내',
  '대성채',
  '부서진 첨탑',
];

export function classifyZone(zone: string): {
  isHideout: boolean;
  isTown: boolean;
  isMap: boolean;
} {
  const lower = zone.toLowerCase();
  const isHideout = HIDEOUT_KEYWORDS.some((k) => lower.includes(k));
  const isTown = !isHideout && TOWN_KEYWORDS.some((k) => lower.includes(k));
  const isCampaign = findCampaignZone(zone) !== null || CAMPAIGN_ZONE_KEYWORDS.some((k) => lower.includes(k));
  const isMap = !isHideout && !isTown && !isCampaign;
  return { isHideout, isTown, isMap };
}

export function parseClientLogLine(line: string, idSeed?: string): ClientLogEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const timeMatch = trimmed.match(/^(\d{4}\/\d{2}\/\d{2}\s+(\d{2}:\d{2}:\d{2}))/);
  const timestamp = timeMatch ? timeMatch[2] : new Date().toTimeString().slice(0, 8);
  const loggedAt = timeMatch ? Date.parse(timeMatch[1].replaceAll('/', '-').replace(/\s+/, 'T')) : NaN;
  const time = Number.isFinite(loggedAt) ? { loggedAt } : {};
  const id = idSeed ?? `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // Extract message payload after PoE 2 log prefix: "... [INFO Client PID] : <message>" or "[DEBUG Client PID] Generating level ..."
  const msgMatch = trimmed.match(/\]\s*:?\s*(.+)$/);
  const message = msgMatch ? msgMatch[1].trim() : trimmed;

  // Read-only trade whisper detection (@From / @To / @수신 / @발신)
  if (message.startsWith('@')) {
    const whisper = parseTradeWhisperMessage(message);
    if (whisper) {
      return {
        id,
        timestamp,
        ...time,
        type: 'whisper',
        character: whisper.counterparty,
        whisper,
        raw: trimmed,
      };
    }
  }

  // PoE 2 Area Generation log: Generating level 68 area "G2_Act5_TempleDistrict" with seed ...
  const genMatch = message.match(/^Generating level (\d+) area "([^"]+)"/i);
  if (genMatch) {
    const zone = genMatch[2].trim();
    const flags = classifyZone(zone);
    return { id, timestamp, ...time, generatedArea: true, type: 'zone_enter', zone, level: Number(genMatch[1]), ...flags, raw: trimmed };
  }

  // English zone enter: "You have entered Shoreline Hideout."
  const enZone = message.match(/^You have entered ([^.]+)\.?$/i);
  if (enZone) {
    const zone = enZone[1].trim();
    const flags = classifyZone(zone);
    return { id, timestamp, ...time, type: 'zone_enter', zone, ...flags, raw: trimmed };
  }

  // Korean zone enter: "해안 은신처에 입장했습니다." or "오리아스 사원 구역 지역에 입장했습니다."
  const krZone = message.match(/^(.+?)(?:\s*지역)?에 입장했습니다\.?$/);
  if (krZone) {
    const zone = krZone[1].trim();
    const flags = classifyZone(zone);
    return { id, timestamp, ...time, type: 'zone_enter', zone, ...flags, raw: trimmed };
  }

  // English level up: "CharacterName (Deadeye) is now level 84"
  const enLvl = message.match(/^([^\s(]+)(?:\s*\([^)]+\))?\s+is now level (\d+)/i);
  if (enLvl) {
    return {
      id,
      timestamp,
      type: 'level_up',
      character: enLvl[1],
      level: Number(enLvl[2]),
      raw: trimmed,
    };
  }

  // Korean level up: "캐릭터명님이 84 레벨이 되었습니다."
  const krLvl = message.match(/^([^\s님]+)님이\s*(\d+)\s*레벨이 되었습니다/);
  if (krLvl) {
    return {
      id,
      timestamp,
      type: 'level_up',
      character: krLvl[1],
      level: Number(krLvl[2]),
      raw: trimmed,
    };
  }

  // English death: "CharacterName has been slain."
  const enDeath = message.match(/^([^\s]+)\s+has been slain\.?$/i);
  if (enDeath) {
    return { id, timestamp, type: 'death', character: enDeath[1], raw: trimmed };
  }

  // Korean death: "캐릭터명님이 사망했습니다."
  const krDeath = message.match(/^([^\s님]+)님이\s*사망했습니다/);
  if (krDeath) {
    return { id, timestamp, type: 'death', character: krDeath[1], raw: trimmed };
  }

  return null;
}

export interface CampaignReplayOptions {
  character: string;
  league: string;
  sessionGapSec?: number;
}

function splitKind(event: ClientLogEvent): CampaignSessionSplit['kind'] {
  if (event.isHideout) return 'hideout';
  if (event.isTown) return 'town';
  if (event.isMap) return 'map';
  if (event.zone && findCampaignZone(event.zone)) return 'campaign';
  return 'other';
}

/**
 * Replays read-only zone events into deterministic sessions. The raw line is the
 * durable identity so a rotated/re-read Client.txt does not duplicate a split.
 */
export function replayCampaignSessions(
  events: readonly (ClientLogEvent | null)[],
  options: CampaignReplayOptions,
): CampaignSessionRecord[] {
  const seen = new Set<string>();
  const ordered = events
    .filter((event): event is ClientLogEvent => Boolean(
      event?.type === 'zone_enter' && event.zone && Number.isFinite(event.loggedAt) && !event.generatedArea,
    ))
    .filter(event => {
      const key = event.raw.trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.loggedAt! - b.loggedAt!) || a.id.localeCompare(b.id));

  const gapMs = Math.max(60, options.sessionGapSec ?? 21_600) * 1000;
  const sessions: CampaignSessionRecord[] = [];
  let current: CampaignSessionRecord | null = null;
  let lastAt: number | null = null;

  for (const event of ordered) {
    const at = event.loggedAt!;
    const kind = splitKind(event);
    // A campaign session begins at the first playable campaign/map entry, not
    // at launcher noise or a town line before the character is known.
    if (!current && (kind === 'town' || kind === 'hideout')) continue;
    if (!current || (lastAt !== null && at - lastAt > gapMs)) {
      current = {
        id: `session-${options.character}-${options.league}-${at}`,
        character: options.character,
        league: options.league,
        startedAt: at,
        endedAt: null,
        splits: [],
      };
      sessions.push(current);
    }
    const previous = current.splits.at(-1);
    if (previous) previous.elapsedSec = Math.max(0, Math.floor((at - previous.enteredAt) / 1000));
    current.splits.push({
      id: `split-${sourceKey(event.raw.trim())}`,
      sourceKey: sourceKey(event.raw.trim()),
      zone: event.zone!,
      enteredAt: at,
      elapsedSec: 0,
      kind,
    });
    current.endedAt = at;
    lastAt = at;
  }
  return sessions;
}

export function correctCampaignSplit(
  session: CampaignSessionRecord,
  splitId: string,
  correctedElapsedSec: number,
): CampaignSessionRecord {
  const safe = Math.max(0, Math.floor(Number.isFinite(correctedElapsedSec) ? correctedElapsedSec : 0));
  return {
    ...session,
    splits: session.splits.map(split => split.id === splitId ? { ...split, correctedElapsedSec: safe } : split),
  };
}

function sourceKey(raw: string): string {
  let hash = 2166136261;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function isCampaignSessionEventDuplicate(
  sessions: readonly CampaignSessionRecord[],
  event: ClientLogEvent,
  owner?: CampaignReplayOptions,
): boolean {
  const key = sourceKey(event.raw.trim());
  return sessions.some(session => (!owner || (session.character === owner.character && session.league === owner.league)) &&
    session.splits.some(split => split.sourceKey === key));
}

export function appendCampaignSessionEvent(
  sessions: readonly CampaignSessionRecord[],
  event: ClientLogEvent,
  options: CampaignReplayOptions,
): CampaignSessionRecord[] {
  if (event.type !== 'zone_enter' || !event.zone || event.generatedArea || !Number.isFinite(event.loggedAt)) return [...sessions];
  const key = sourceKey(event.raw.trim());
  if (isCampaignSessionEventDuplicate(sessions, event, options)) return [...sessions];
  const kind = splitKind(event);
  const at = event.loggedAt!;
  const last = sessions.at(-1);
  const lastAt = last?.splits.at(-1)?.enteredAt ?? null;
  const identityMatches = last?.character === options.character && last.league === options.league;
  // The batch replay is sorted separately. A late line must not rewind the live session clock.
  if (identityMatches && lastAt !== null && at < lastAt) return [...sessions];
  const withinGap = lastAt !== null && at >= lastAt && at - lastAt <= Math.max(60, options.sessionGapSec ?? 21_600) * 1000;
  if (!last || !identityMatches || !withinGap) {
    if (kind === 'town' || kind === 'hideout') return [...sessions];
    return [...sessions, {
      id: `session-${options.character}-${options.league}-${at}`,
      character: options.character,
      league: options.league,
      startedAt: at,
      endedAt: at,
      splits: [{ id: `split-${key}`, sourceKey: key, zone: event.zone, enteredAt: at, elapsedSec: 0, kind }],
    }];
  }
  const splits = last.splits.map(split => ({ ...split }));
  const previous = splits.at(-1);
  if (previous) previous.elapsedSec = Math.max(0, Math.floor((at - previous.enteredAt) / 1000));
  splits.push({ id: `split-${key}`, sourceKey: key, zone: event.zone, enteredAt: at, elapsedSec: 0, kind });
  return [...sessions.slice(0, -1), { ...last, endedAt: at, splits }];
}

/** Elapsed time at the first observed playable zone per act. Town time counts between splits. */
export function campaignActEntries(session: CampaignSessionRecord) {
  const entries: Array<{ act: number; zone: string; elapsedSec: number }> = [];
  const seen = new Set<number>();
  let elapsedSec = 0;
  for (const split of session.splits) {
    const act = split.kind === 'campaign' ? findCampaignZone(split.zone)?.act : undefined;
    if (act && !seen.has(act)) {
      entries.push({ act, zone: split.zone, elapsedSec });
      seen.add(act);
    }
    elapsedSec += split.correctedElapsedSec ?? split.elapsedSec;
  }
  return entries;
}
