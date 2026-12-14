import type { ClientLogEvent } from '../types/poe2';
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
