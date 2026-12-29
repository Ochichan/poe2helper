import { enabledLinkedSockets } from '../engine/pobIntegrity';
import { calculationEvidence, currentResults, preciseSummary } from '../engine/calculationEvidence';
import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import { displayedEquipmentDefences } from '../engine/displayedEquipmentDefences';
import { selectedSpellIntrinsic } from '../engine/spellIntrinsics';
import { cachedExchangeHour } from '../services/gggExchange';
import { DISPATCH_PRESETS } from '../data/conquestData';
import { BLOODVIALS, BUILD_REFORGE_PRESETS } from '../data/reforgeData';
import { REGEX_OPTIONS } from '../data/regexData';
import { CHEAT_SHEETS } from '../data/cheatsheetData';
import type { OfficialBuildGuide } from '../data/buildData';
import { BUILD_PRESETS } from '../data/buildPresets';
import {
  ATLAS_TREE_BRANCHES,
  POE2_ATLAS_NODES,
  migrateAtlasNodeIds,
  resolveAtlasNodeId,
  summarizeAtlasBonuses,
  tryToggleAtlasNodeWithDeps,
} from '../data/poe2AtlasTree';
import {
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  applyPob2PatchModeTransition,
  legacyModeUnavailable,
  craftGearSlotFromBase,
  createDefaultCharms,
  createDefaultFlasks,
  equipUniqueToSlot,
} from '../data/poe2ItemCatalog';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../engine/buildCalcEngine';
import { calculatePob2Breakdown } from '../engine/buildCalcBreakdown';
import { BUILD_NOTES_LIMIT, compareBuildReports, compareBuildStructure } from '../engine/buildCompareEngine';
import {
  COMBAT_CONDITIONS,
  CONFIG_LIMITS,
  CUSTOM_MOD_LINES_MAX,
  CUSTOM_MOD_LINE_MAX_CHARS,
  QUEST_REWARDS_ALL_DONE,
  RESIST_PENALTY_MAX_ACTS,
  resolveBuildConfig,
  sameBuildConfig,
  DEFAULT_BUILD_CONFIG,
  type Pob2BuildConfigPatch,
} from '../engine/buildConfigEngine';
import { findCustomLinesWithoutEffect } from '../engine/buildConfigInsight';
import { resolveBuildPreset } from '../engine/buildPresetEngine';
import { evaluateAllSkillSetups } from '../engine/buildSkillsEngine';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import {
  buildVendorRegexFromBuild,
  comparePastedItemAgainstSlot,
  computeSlotStatWeights,
  type TradeWeightObjective,
} from '../engine/buildTradeEngine';
import {
  getAnointRecipeForNode,
  normalizeWeaponSetNodes,
  planPassiveAllocation,
  planPassiveUnallocation,
} from '../engine/buildTreeExtras';
import { parseClientLogLine } from '../engine/clientLogParser';
import { parsePoe2ItemText } from '../engine/itemParser';
import {
  computeTopNodePower,
  decodePob2BuildCode,
  getSocketableModsForGearSlot,
  isSocketableCompatibleWithSlot,
  resolveEffectiveGear,
} from '../engine/pob2Engine';
import { encodePob2XmlCode, exportPob2Xml, importUniversalBuildCode } from '../engine/pob2XmlCodec';
import { buildPoe2Regex } from '../engine/regexEngine';
import { buildOfficialTradeUrl, evaluateGoldImpact } from '../engine/tradeEngine';
import { parseAuthoredBuildGuide, prepareBuildDownloads } from '../engine/buildGuideDownloads';
import { downloadBuildFiles, writeClipboard } from '../services/nativeBridge';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import { BUILD_TAG_LABEL, DAMAGE_KINDS, GENERIC_DEATH_CONTENTS, type BuildTag, type DamageKind, type DeathDamageType } from '../types/cheatsheet';
import type {
  DisplayPreferences,
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  Pob2PatchMode,
  SkillLinkSetup,
} from '../types/pob2';
import type { BloodvialId, MarketCategory, SquadSharedItem, TradePreset, ViewId } from '../types/poe2';
import { ALLOWED_A2UI_ACTIONS } from '../ai/a2ui/processor';
import type { A2uiActionFunction } from '../ai/a2ui/types';
import { AI_TOOL_DEFS } from '../ai/toolDefinitions';
import {
  isValidModelId,
  type AiProviderId,
  type AiReasoningEffort,
  type AiWebSearchMode,
} from '../types/ai';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { AgentError, checkPatch, command, type AgentCommand, type AgentContext } from './protocol';
import { describeCommander, readAllSections, readSection, STATE_SECTIONS, type StateSection } from './snapshot';

const VIEW_TABS: Record<Exclude<ViewId, 'hud'>, readonly string[]> = {
  shop: [],
  command: ['dispatch', 'trade'],
  campaign: ['campaign', 'atlas', 'deaths'],
  cheatsheet: [],
  build: ['vault', 'tree', 'simulator', 'skills', 'gear', 'config', 'calcs', 'trade', 'guide', 'compare', 'history'],
  ai: [],
  reforge: ['guide', 'appraise', 'market', 'bridge', 'db', 'craft'],
  regex: [],
  squad: [],
};
const VIEWS = Object.keys(VIEW_TABS) as Exclude<ViewId, 'hud'>[];
const GEAR_SLOTS: readonly GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];
const DAMAGE_TYPES: readonly DamageKind[] = DAMAGE_KINDS;
const DEATH_TYPES: readonly DeathDamageType[] = [...DAMAGE_KINDS, '미분류'];
const DEATH_CONTENTS: readonly string[] = [
  ...CHEAT_SHEETS.filter((sheet) => sheet.category !== 'basics').map((sheet) => sheet.id),
  ...Object.keys(GENERIC_DEATH_CONTENTS),
];
const BUILD_TAGS = Object.keys(BUILD_TAG_LABEL) as BuildTag[];
const MARKET_CATEGORIES: readonly MarketCategory[] = ['currency', 'conquest', 'essence_rune', 'omen_frag', 'unique'];
const REGEX_MODES = ['waystone', 'vendor', 'tablet'] as const;
const SHARED_KINDS: readonly SquadSharedItem['kind'][] = ['poi', 'regex', 'build', 'snapshot', 'cheat'];

function findById<T extends { id: string }>(list: readonly T[], id: string, what: string): T {
  const found = list.find((item) => item.id === id);
  if (found) return found;
  const ids = list.slice(0, 30).map((item) => item.id);
  throw new AgentError('not_found', `No ${what} "${id}". Valid ids: ${ids.join(', ')}${list.length > ids.length ? ', ...' : ''}`);
}

const POB_ITEM_TEXT_MAX_CHARS = 8000;
const POB_CONFIG_MAX_KEYS = 200;

const PRECISE_STAT_KEYS = [
  'TotalDPS',
  'CombinedDPS',
  'TotalDot',
  'AverageDamage',
  'Speed',
  'CritChance',
  'CritMultiplier',
  'HitChance',
  'Life',
  'LifeUnreserved',
  'EnergyShield',
  'Mana',
  'ManaUnreserved',
  'Spirit',
  'SpiritUnreserved',
  'Str',
  'Dex',
  'Int',
  'Armour',
  'Evasion',
  'BlockChance',
  'FireResist',
  'ColdResist',
  'LightningResist',
  'ChaosResist',
  'TotalEHP',
  'PhysicalMaximumHitTaken',
  'FireMaximumHitTaken',
  'ColdMaximumHitTaken',
  'LightningMaximumHitTaken',
  'ChaosMaximumHitTaken',
] as const;

function parsePobConfigValues(value: unknown): Record<string, number | boolean | string | null> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AgentError('bad_argument', 'values must be a JSON object of PoB2 option names, for example {"enemyLevel":82}.');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > POB_CONFIG_MAX_KEYS) {
    throw new AgentError('bad_argument', `values needs between 1 and ${POB_CONFIG_MAX_KEYS} options.`);
  }
  const out: Record<string, number | boolean | string | null> = {};
  for (const [key, raw] of entries) {
    if (
      !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
      key === '__proto__' ||
      key === 'prototype' ||
      Object.prototype.hasOwnProperty.call(Object.prototype, key)
    ) {
      throw new AgentError('bad_argument', `"${key.slice(0, 40)}" is not a PoB2 option name. Names are letters, digits and underscores.`);
    }
    const ok =
      raw === null ||
      typeof raw === 'boolean' ||
      (typeof raw === 'number' && Number.isFinite(raw)) ||
      (typeof raw === 'string' && raw.length <= 200);
    if (!ok) throw new AgentError('bad_argument', `${key} must be a number, true or false, a string of at most 200 characters, or null.`);
    out[key] = raw as number | boolean | string | null;
  }
  return out;
}

function requireItemText(text: string, store: AppStore): void {
  const hasHeader = /^\s*(Item Class|아이템 종류|Rarity|아이템 희귀도)\s*:/im.test(text);
  if (!hasHeader || !parsePoe2ItemText(text, store.selectedBuild)) {
    throw new AgentError('bad_argument', 'This is not PoE 2 item text. Copy the item in game with Ctrl+C and pass that text.');
  }
}

function requireDeathMods(value: unknown, store: AppStore): string[] | undefined {
  if (value === undefined) return undefined;
  const valid = Object.keys(store.deathModLabels);
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string' && valid.includes(id))) {
    throw new AgentError('bad_argument', `mods is a JSON array of modifier ids. Valid ids: ${valid.join(', ')}`);
  }
  return value as string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string';

function requireGuide(value: unknown, bundle: AppStore['pob2Bundle'] = null): OfficialBuildGuide {
  const fail = () =>
    new AgentError(
      'bad_argument',
      'Supply an official .build guide object (name, ascendancy, skills, inventory_slots, passives) or the editor object from build.guide.get.',
    );
  if (!isRecord(value)) throw fail();
  if (value.level_intervals === undefined) {
    try { return parseAuthoredBuildGuide(value, bundle); }
    catch (error) { throw new AgentError('bad_argument', error instanceof Error ? error.message : String(error)); }
  }
  if (!Array.isArray(value.level_intervals) || value.level_intervals.length === 0) throw fail();
  const { name, class: className, ascendancy, version } = value;
  if (!isText(name) || !isText(className) || !isText(ascendancy) || !isText(version)) throw fail();
  const intervals = value.level_intervals.map((item: unknown) => {
    if (!isRecord(item)) throw fail();
    const { id, min_level, max_level, title, skills_note, weapon_note, armour_note, ring_amulet_note } = item;
    const levelsValid =
      Number.isInteger(min_level) && Number.isInteger(max_level) && (min_level as number) >= 1 && (min_level as number) <= (max_level as number) && (max_level as number) <= 100;
    if (!levelsValid || ![id, title, skills_note, weapon_note, armour_note, ring_amulet_note].every(isText)) throw fail();
    return { id, min_level, max_level, title, skills_note, weapon_note, armour_note, ring_amulet_note } as OfficialBuildGuide['level_intervals'][number];
  });
  if (new Set(intervals.map((interval) => interval.id)).size !== intervals.length) throw fail();
  const base = { name, class: className, ascendancy, version, level_intervals: intervals,
    ...(value.sourceFormat === 'ggg-v1' ? { sourceFormat: 'ggg-v1' as const } : {}) };
  const hasOfficialFields = ['author', 'link', 'description', 'passives', 'skills', 'inventory_slots']
    .some((field) => Object.hasOwn(value, field));
  if (!hasOfficialFields) return base;
  const official = parseOfficialBuildJson(JSON.stringify({
    name, author: value.author, link: value.link, description: value.description, ascendancy,
    passives: value.passives, skills: value.skills, inventory_slots: value.inventory_slots,
  }));
  if (!official) throw fail();
  return {
    ...base,
    ...(official.author === undefined ? {} : { author: official.author }),
    ...(official.link === undefined ? {} : { link: official.link }),
    ...(official.description === undefined ? {} : { description: official.description }),
    ...(official.passives === undefined ? {} : { passives: official.passives }),
    ...(official.skills === undefined ? {} : { skills: official.skills }),
    ...(official.inventory_slots === undefined ? {} : { inventory_slots: official.inventory_slots }),
  };
}

function requireSharedPayload(kind: SquadSharedItem['kind'], payload: unknown, use: 'publish' | 'import'): Record<string, unknown> {
  if (!isRecord(payload)) throw new AgentError('bad_argument', 'The payload must be a JSON object.');
  if (kind === 'snapshot' && !isCompleteBuildState(payload.pob2State)) {
    throw new AgentError(
      'bad_argument',
      use === 'publish'
        ? 'A snapshot payload is {"pob2State": <complete build>}. Omit --payload to share the current build.'
        : 'This snapshot does not hold a complete build (it is in an older format or damaged), so it is not imported.',
    );
  }
  if (kind === 'build') requireGuide(payload.guide);
  if (kind === 'regex') {
    const modeValid = payload.mode === undefined || (REGEX_MODES as readonly unknown[]).includes(payload.mode);
    if (!isText(payload.regex) || payload.regex === '' || !modeValid) {
      throw new AgentError('bad_argument', 'A regex payload is {nameKo, mode: waystone|vendor|tablet, clientLang: ko|en, regex}.');
    }
  }
  if (kind === 'cheat') {
    const sheetKnown = CHEAT_SHEETS.some((sheet) => sheet.id === payload.sheetId);
    if (!sheetKnown || !isText(payload.note) || payload.note.trim() === '') {
      throw new AgentError(
        'bad_argument',
        use === 'publish'
          ? `A cheat payload is {sheetId, note}. sheetId is one of: ${CHEAT_SHEETS.map((sheet) => sheet.id).join(', ')}. note is the text to share.`
          : 'This cheat sheet note names a sheet this version does not have, or its note is empty, so it is not imported.',
      );
    }
  }
  return payload;
}

/** Refuse changing server URL while a session token is active. */
function requireNoSession(store: AppStore, what: string): void {
  if (store.hasSquadSession) {
    throw new AgentError('bad_state', `${what} is refused while a squad session is held. Sign out first with squad.logout.`);
  }
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function requireBundle(store: AppStore): LoadedPob2Bundle {
  if (!store.pob2Bundle) {
    throw new AgentError('not_ready', 'Build data is still loading. Try again in a second.');
  }
  return store.pob2Bundle;
}

function matches(query: string | undefined, ...fields: (string | undefined)[]): boolean {
  const q = query?.trim().toLowerCase();
  return !q || fields.some((field) => field?.toLowerCase().includes(q));
}

function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  return Math.max(1, Math.min(max, Math.floor(limit ?? fallback)));
}

function requireCompleteCalculation(store: AppStore) {
  if (store.pob2Report?.calculation.completeDpsAvailable === false) {
    throw new AgentError('bad_state', 'Full DPS is unavailable for the selected calculation version.');
  }
}


function buildNumbers(store: AppStore) {
  const report = store.pob2Report;
  const measured = preciseSummary(store.pobPrecise?.view);
  return {
    allocatedNodes: store.pob2State.allocatedNodeIds.length,
    dps: measured ? measured.combinedDps : report?.calculation.completeDpsAvailable ? report.effectiveDps : null,
    ehp: measured ? measured.ehp : report?.calculation.completeDpsAvailable ? report.overallEhp : null,
    survival: report?.calculation.completeDpsAvailable ? report.survivalGrade : null,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkLimitedNumber(field: string, value: unknown, [min, max]: readonly [number, number]): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new AgentError('bad_argument', `${field} must be a number from ${min} to ${max}.`);
  }
  return value;
}

/** Checks a settings patch exactly, because `mergeBuildConfig` clamps silently and the CLI must report a bad value. */
function parseConfigPatch(raw: unknown): Pob2BuildConfigPatch {
  if (!isPlainObject(raw)) throw new AgentError('bad_argument', 'patch must be a JSON object.');
  const allowed = ['resistPenaltyActs', 'quest', 'conditions', 'customModLines', 'enemyDamageTakenIncPct', 'enemyHitDamage'];
  const unknownKey = Object.keys(raw).find((key) => !allowed.includes(key));
  if (unknownKey !== undefined) {
    throw new AgentError('bad_argument', `Unknown key "${unknownKey}" in patch. Allowed keys: ${allowed.join(', ')}.`);
  }
  const patch: Pob2BuildConfigPatch = {};

  if ('resistPenaltyActs' in raw) {
    const acts = raw.resistPenaltyActs;
    if (acts !== null && !(typeof acts === 'number' && Number.isInteger(acts) && acts >= 0 && acts <= RESIST_PENALTY_MAX_ACTS)) {
      throw new AgentError('bad_argument', `resistPenaltyActs must be null or an integer from 0 to ${RESIST_PENALTY_MAX_ACTS}.`);
    }
    patch.resistPenaltyActs = acts;
  }

  if ('quest' in raw) {
    const quest = raw.quest;
    if (!isPlainObject(quest)) throw new AgentError('bad_argument', 'quest must be an object with any of spirit, life, fireResPct, coldResPct, lightningResPct.');
    const limits = {
      spirit: CONFIG_LIMITS.questSpirit,
      life: CONFIG_LIMITS.questLife,
      fireResPct: CONFIG_LIMITS.questResPct,
      coldResPct: CONFIG_LIMITS.questResPct,
      lightningResPct: CONFIG_LIMITS.questResPct,
    } as const;
    const checked: Record<string, number> = {};
    for (const [key, value] of Object.entries(quest)) {
      if (!Object.hasOwn(limits, key)) {
        throw new AgentError('bad_argument', `Unknown quest field "${key}". Allowed fields: ${Object.keys(limits).join(', ')}.`);
      }
      checked[key] = checkLimitedNumber(`quest.${key}`, value, limits[key as keyof typeof limits]);
    }
    patch.quest = checked;
  }

  if ('conditions' in raw) {
    const conditions = raw.conditions;
    if (conditions === null) {
      patch.conditions = null;
    } else if (isPlainObject(conditions)) {
      const ids = COMBAT_CONDITIONS.map((condition) => condition.id as string);
      const checked: Record<string, boolean> = {};
      for (const [id, value] of Object.entries(conditions)) {
        if (!ids.includes(id)) {
          throw new AgentError('bad_argument', `Unknown condition id "${id}". Run build.config.get to list the ids.`);
        }
        if (typeof value !== 'boolean') throw new AgentError('bad_argument', `conditions.${id} must be true or false.`);
        checked[id] = value;
      }
      patch.conditions = checked;
    } else {
      throw new AgentError('bad_argument', 'conditions must be null or an object of condition id to true or false.');
    }
  }

  if ('customModLines' in raw) {
    const lines = raw.customModLines;
    if (!Array.isArray(lines) || lines.length > CUSTOM_MOD_LINES_MAX || !lines.every((line) => typeof line === 'string')) {
      throw new AgentError('bad_argument', `customModLines must be an array of at most ${CUSTOM_MOD_LINES_MAX} strings.`);
    }
    const multiLine = (lines as string[]).findIndex((line) => /[\r\n]/.test(line));
    if (multiLine >= 0) {
      throw new AgentError('bad_argument', `customModLines[${multiLine}] holds a line break. Give each stat line as its own array item.`);
    }
    const tooLong = (lines as string[]).findIndex((line) => line.length > CUSTOM_MOD_LINE_MAX_CHARS);
    if (tooLong >= 0) {
      throw new AgentError('bad_argument', `customModLines[${tooLong}] is longer than ${CUSTOM_MOD_LINE_MAX_CHARS} characters.`);
    }
    patch.customModLines = lines as string[];
  }

  if ('enemyDamageTakenIncPct' in raw) {
    patch.enemyDamageTakenIncPct = checkLimitedNumber('enemyDamageTakenIncPct', raw.enemyDamageTakenIncPct, CONFIG_LIMITS.enemyDamageTakenIncPct);
  }
  if ('enemyHitDamage' in raw) {
    patch.enemyHitDamage = checkLimitedNumber('enemyHitDamage', raw.enemyHitDamage, CONFIG_LIMITS.enemyHitDamage);
  }
  return patch;
}

async function settled(ctx: AgentContext): Promise<AppStore> {
  await ctx.settle();
  return ctx.store();
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const AGENT_COMMANDS: AgentCommand[] = [
  command({
    name: 'commands',
    group: 'general',
    summary: 'List the commands the app accepts, with their arguments.',
    args: [{ name: 'filter', type: 'string', help: 'only commands whose name or group contains this text' }],
    run: ({ filter }) =>
      AGENT_COMMANDS.filter((cmd) => matches(filter, cmd.name, cmd.group)).map((cmd) => ({
        name: cmd.name,
        group: cmd.group,
        summary: cmd.summary,
        mutates: cmd.mutates,
        args: cmd.args,
      })),
  }),
  command({
    name: 'state',
    group: 'general',
    summary: 'Read what the app shows now. Without a section: a short summary of everything.',
    args: [{ name: 'section', type: 'string', choices: [...STATE_SECTIONS, 'all'] }],
    run: ({ section }, ctx) =>
      section === 'all'
        ? readAllSections(ctx.store(), Date.now())
        : readSection(ctx.store(), (section ?? 'summary') as StateSection, Date.now()),
  }),
  command({
    name: 'events',
    group: 'general',
    summary:
      'Events since a sequence number: zone changes, deaths, level ups, finished dispatches, app notices. Add --wait to block until one arrives.',
    args: [
      { name: 'since', type: 'number', help: 'the lastSeq of your previous call. Omit to get the most recent events' },
      { name: 'limit', type: 'number', help: 'at most this many events (default 50)' },
    ],
    pendingWhen: (result) => (result as { events: unknown[] }).events.length === 0,
    run: ({ since, limit }, ctx) => ctx.events.page(since, limit ?? 50),
  }),
  command({
    name: 'say',
    group: 'general',
    summary: 'Show a short message to the player inside the app (also visible on the mini overlay).',
    args: [
      { name: 'text', type: 'string', required: true },
      { name: 'title', type: 'string', help: 'bold first line (default "AI 에이전트")' },
      { name: 'tone', type: 'string', choices: ['gold', 'jade', 'crimson'], help: 'gold = info, jade = good, crimson = warning' },
    ],
    mutates: true,
    run: ({ text, title, tone }, ctx) => {
      ctx.store().pushToast((tone ?? 'gold') as 'gold' | 'jade' | 'crimson', title ?? 'AI 에이전트', text);
      return { shown: true };
    },
  }),
  command({
    name: 'toast.dismiss',
    group: 'general',
    summary: 'Hide the message currently shown to the player.',
    args: [],
    mutates: true,
    run: (_args, ctx) => {
      ctx.store().dismissToast();
      return { dismissed: true };
    },
  }),
  command({
    name: 'clipboard.copy',
    group: 'general',
    summary: 'Put text on the clipboard so the player can paste it into the game with Ctrl+V. The clipboard is never read.',
    args: [{ name: 'text', type: 'string', required: true }],
    mutates: true,
    run: async ({ text }) => {
      if (!(await writeClipboard(text))) throw new AgentError('failed', 'The clipboard is not available.');
      return { copied: true, length: text.length };
    },
  }),

  command({
    name: 'view.set',
    group: 'view',
    summary: 'Switch the screen the player sees, and optionally its tab.',
    args: [
      { name: 'view', type: 'string', required: true, choices: VIEWS },
      { name: 'tab', type: 'string', help: 'command: dispatch|trade, campaign: campaign|atlas|deaths, build: vault|tree|simulator|skills|gear|config|calcs|trade|guide|compare|history, reforge: guide|appraise|market|bridge|db|craft' },
    ],
    mutates: true,
    run: async ({ view, tab }, ctx) => {
      const target = view as Exclude<ViewId, 'hud'>;
      if (tab !== undefined && !VIEW_TABS[target].includes(tab)) {
        throw new AgentError('bad_argument', `${target} has ${VIEW_TABS[target].length ? `tabs: ${VIEW_TABS[target].join(', ')}` : 'no tabs'}`);
      }
      // Leaving the mini overlay has to restore the window size first.
      if (ctx.store().isCompactHud) await ctx.store().toggleCompactHud();
      const store = await settled(ctx);
      store.setActiveView(target);
      if (tab !== undefined) {
        if (target === 'command') store.setCommandSubTab(tab as 'dispatch' | 'trade');
        if (target === 'campaign') store.setCampaignSubTab(tab as 'campaign' | 'atlas' | 'deaths');
        if (target === 'build')
          store.setBuildSubTab(
            tab as 'vault' | 'tree' | 'simulator' | 'skills' | 'gear' | 'config' | 'calcs' | 'trade' | 'guide' | 'compare' | 'history',
          );
        if (target === 'reforge') store.setReforgeSubTab(tab as 'guide' | 'appraise' | 'market' | 'bridge' | 'db' | 'craft');
      }
      return { view: target, tab: tab ?? null };
    },
  }),
  command({
    name: 'ui.prefs.get',
    group: 'view',
    summary: 'Read display preferences (fontScale, density, uiMode, showStickyBuildSummary, showEnglishNames).',
    args: [],
    run: (_args, ctx) => ctx.store().displayPrefs,
  }),
  command({
    name: 'ui.prefs.set',
    group: 'view',
    summary: 'Update display preferences (fontScale: compact|normal|large, density: comfortable|compact, uiMode: simple|expert, showStickyBuildSummary, showEnglishNames).',
    args: [{ name: 'patch', type: 'json', required: true }],
    mutates: true,
    run: async ({ patch }, ctx) => {
      const changes = checkPatch<DisplayPreferences>(
        patch,
        {
          fontScale: 'string',
          density: 'string',
          uiMode: 'string',
          showStickyBuildSummary: 'boolean',
          showEnglishNames: 'boolean',
        },
        '--patch',
      );
      if (changes.fontScale !== undefined && !['compact', 'normal', 'large'].includes(changes.fontScale)) {
        throw new AgentError('bad_argument', '--patch.fontScale must be compact, normal or large.');
      }
      if (changes.density !== undefined && !['comfortable', 'compact'].includes(changes.density)) {
        throw new AgentError('bad_argument', '--patch.density must be comfortable or compact.');
      }
      if (changes.uiMode !== undefined && !['simple', 'expert'].includes(changes.uiMode)) {
        throw new AgentError('bad_argument', '--patch.uiMode must be simple or expert.');
      }
      ctx.store().updateDisplayPrefs(changes);
      return (await settled(ctx)).displayPrefs;
    },
  }),
  command({
    name: 'hud.set',
    group: 'view',
    summary: 'Turn the always-on-top mini overlay on or off.',
    args: [{ name: 'enabled', type: 'boolean', required: true }],
    mutates: true,
    run: async ({ enabled }, ctx) => {
      if (ctx.store().isCompactHud !== enabled) await ctx.store().toggleCompactHud();
      return { compactHud: enabled };
    },
  }),

  command({
    name: 'log.watch',
    group: 'log',
    summary: 'Start or stop following the game log file (Client.txt).',
    args: [{ name: 'enabled', type: 'boolean', required: true }],
    mutates: true,
    run: async ({ enabled }, ctx) => {
      if (ctx.store().logWatchActive !== enabled) await ctx.store().toggleLogWatcher();
      const store = await settled(ctx);
      if (enabled && !store.logWatchActive) {
        throw new AgentError('failed', `Cannot follow "${store.clientLogPath}". Set the right file with log.path.set.`);
      }
      return { logWatchActive: store.logWatchActive, path: store.clientLogPath };
    },
  }),
  command({
    name: 'log.path.set',
    group: 'log',
    summary: 'Set the path of the game log file. Takes effect the next time log.watch starts.',
    args: [{ name: 'path', type: 'string', required: true }],
    mutates: true,
    run: ({ path }, ctx) => {
      ctx.store().setClientLogPath(path);
      return { path };
    },
  }),
  command({
    name: 'log.ingest',
    group: 'log',
    summary: 'Feed one Client.txt line to the app as if the game had written it. For rehearsals and tests.',
    args: [{ name: 'line', type: 'string', required: true }],
    mutates: true,
    run: ({ line }, ctx) => {
      const event = parseClientLogLine(line);
      if (!event) {
        throw new AgentError('bad_argument', 'The line is not a zone change, level up or death in Client.txt format.');
      }
      ctx.store().ingestLogLine(line);
      return { type: event.type, zone: event.zone ?? null, level: event.level ?? null };
    },
  }),
  command({
    name: 'sound.set',
    group: 'log',
    summary: 'Turn the chime played on returning to the hideout with finished dispatches on or off.',
    args: [{ name: 'enabled', type: 'boolean', required: true }],
    mutates: true,
    run: ({ enabled }, ctx) => {
      ctx.store().setHideoutSoundEnabled(enabled);
      return { hideoutSound: enabled };
    },
  }),

  command({
    name: 'commander.dispatch',
    group: 'commander',
    summary: 'Send an idle commander on a dispatch preset. Gold upkeep is deducted from the reserve.',
    args: [
      { name: 'commander', type: 'string', required: true, help: 'commander id from `state commanders`' },
      { name: 'preset', type: 'string', required: true, help: 'preset id from `state commanders`' },
    ],
    mutates: true,
    run: async ({ commander, preset }, ctx) => {
      const store = ctx.store();
      const target = findById(store.commanders, commander, 'commander');
      const chosen = findById(DISPATCH_PRESETS, preset, 'dispatch preset');
      const status = describeCommander(target, Date.now()).status;
      if (status !== 'idle') {
        throw new AgentError(
          'bad_state',
          status === 'active' ? `${target.name} is already on a dispatch.` : `${target.name} has a reward waiting. Claim it first.`,
        );
      }
      store.dispatchCommander(target.id, chosen.id);
      const next = await settled(ctx);
      return {
        commander: describeCommander(findById(next.commanders, target.id, 'commander'), Date.now()),
        goldReserve: next.fortressGoldReserve,
      };
    },
  }),
  command({
    name: 'commander.claim',
    group: 'commander',
    summary: 'Record the reward of a finished dispatch in the ledger and free the commander.',
    args: [
      { name: 'commander', type: 'string', required: true },
      { name: 'gold', type: 'number', required: true, help: 'gold returned' },
      { name: 'exalt', type: 'number', required: true, help: 'value of the drops in exalted orbs' },
      { name: 'note', type: 'string', help: 'notable drop' },
    ],
    mutates: true,
    run: async ({ commander, gold, exalt, note }, ctx) => {
      const store = ctx.store();
      const target = findById(store.commanders, commander, 'commander');
      if (describeCommander(target, Date.now()).status !== 'ready_to_claim') {
        throw new AgentError('bad_state', `${target.name} has no finished dispatch to claim.`);
      }
      if (gold < 0 || exalt < 0) throw new AgentError('bad_argument', '--gold and --exalt cannot be negative.');
      store.claimCommander(target.id, Math.round(gold), exalt, note ?? '');
      const next = await settled(ctx);
      return { ledgerEntry: next.ledger[0] ?? null, goldReserve: next.fortressGoldReserve };
    },
  }),
  command({
    name: 'commander.complete',
    group: 'commander',
    summary: 'Mark an active dispatch as finished now, for when the in-game dispatch ended early.',
    args: [{ name: 'commander', type: 'string', required: true }],
    mutates: true,
    run: ({ commander }, ctx) => {
      const store = ctx.store();
      const target = findById(store.commanders, commander, 'commander');
      if (target.status !== 'active') throw new AgentError('bad_state', `${target.name} is not on a dispatch.`);
      store.completeCommanderNow(target.id);
      return { id: target.id, status: 'ready_to_claim' };
    },
  }),
  command({
    name: 'gold.set',
    group: 'commander',
    summary: 'Set the fortress gold reserve to the amount shown in game.',
    args: [{ name: 'amount', type: 'number', required: true }],
    mutates: true,
    run: ({ amount }, ctx) => {
      if (amount < 0) throw new AgentError('bad_argument', '--amount cannot be negative.');
      ctx.store().setFortressGoldReserve(Math.round(amount));
      return { goldReserve: Math.round(amount) };
    },
  }),
  command({
    name: 'gold.impact',
    group: 'commander',
    summary: 'Judge whether paying a gold fee now would endanger the fortress upkeep.',
    args: [{ name: 'fee', type: 'number', required: true }],
    run: ({ fee }, ctx) => {
      const store = ctx.store();
      return evaluateGoldImpact(fee, store.fortressGoldReserve, store.goldStats.activeHourlyUpkeep);
    },
  }),

  command({
    name: 'trade.select',
    group: 'trade',
    summary: 'Choose the trade preset shown on the trade tab. "all" shows every preset.',
    args: [{ name: 'preset', type: 'string', required: true }],
    mutates: true,
    run: ({ preset }, ctx) => {
      const store = ctx.store();
      if (preset !== 'all') findById(store.tradePresets, preset, 'trade preset');
      store.setSelectedTradePresetId(preset);
      return { selectedPresetId: preset };
    },
  }),
  command({
    name: 'trade.preset.update',
    group: 'trade',
    summary: 'Change fields of a trade search preset.',
    args: [
      { name: 'preset', type: 'string', required: true },
      { name: 'patch', type: 'json', required: true, help: 'for example {"maxExaltPrice":40,"instantBuyoutOnly":true}' },
    ],
    mutates: true,
    run: ({ preset, patch }, ctx) => {
      const store = ctx.store();
      const current = findById(store.tradePresets, preset, 'trade preset');
      const changes = checkPatch<TradePreset>(
        patch,
        {
          nameKo: 'string',
          nameEn: 'string',
          category: 'string',
          league: 'string',
          instantBuyoutOnly: 'boolean',
          maxExaltPrice: 'number',
          maxGoldFee: 'number',
          requireOpenSuffix: 'boolean',
          requireFractured: 'boolean',
          minWeightedSum: 'number',
          terms: 'json',
        },
        '--patch',
      );
      if (changes.terms !== undefined) {
        const termsValid =
          Array.isArray(changes.terms) &&
          changes.terms.every(
            (term) => term && typeof term.id === 'string' && typeof term.statId === 'string' && typeof term.weight === 'number',
          );
        if (!termsValid) throw new AgentError('bad_argument', '--patch.terms must be an array of {id, statId, labelKo, labelEn, weight}.');
      }
      const updated = { ...current, ...changes };
      store.updateTradePreset(updated);
      return updated;
    },
  }),
  command({
    name: 'trade.url',
    group: 'trade',
    summary: 'Build the official trade site link for a preset, for the player to open. The app itself queries the trade site only when the player clicks.',
    args: [
      { name: 'preset', type: 'string', required: true },
      { name: 'site', type: 'string', choices: ['kr', 'global'], help: 'kr = Kakao Games site (default)' },
    ],
    run: ({ preset, site }, ctx) => ({
      url: buildOfficialTradeUrl(findById(ctx.store().tradePresets, preset, 'trade preset'), site !== 'global'),
    }),
  }),

  command({
    name: 'item.appraise',
    group: 'reforge',
    summary: 'Appraise copied item text and return its verified Forgemark eligibility and Bloodvial candidates.',
    args: [{ name: 'text', type: 'string', required: true, help: 'item text. Use @file or @- to pass several lines' }],
    mutates: true,
    run: async ({ text }, ctx) => {
      const store = ctx.store();
      requireItemText(text, store);
      store.ingestClipboardItem(text);
      return readSection(await settled(ctx), 'reforge', Date.now());
    },
  }),
  command({
    name: 'reforge.build.set',
    group: 'reforge',
    summary: 'Choose the build that decides which item mods count as wanted.',
    args: [{ name: 'build', type: 'string', required: true, choices: BUILD_REFORGE_PRESETS.map((b) => b.id) }],
    mutates: true,
    run: ({ build }, ctx) => {
      ctx.store().setSelectedBuildId(build);
      return { selectedBuildId: build };
    },
  }),
  command({
    name: 'reforge.bloodvial.set',
    group: 'reforge',
    summary: 'Record a bloodvial name for candidate review; odds are unavailable.',
    args: [{ name: 'bloodvial', type: 'string', required: true, choices: BLOODVIALS.map((v) => v.id) }],
    mutates: true,
    run: ({ bloodvial }, ctx) => {
      ctx.store().setSelectedBloodvial(bloodvial as BloodvialId);
      return { bloodvial };
    },
  }),
  command({
    name: 'reforge.mod.mark',
    group: 'reforge',
    summary: 'Choose which mod of the appraised item the reforge would replace. "none" clears the choice.',
    args: [{ name: 'mod', type: 'string', required: true, help: 'mod id from `state reforge`' }],
    mutates: true,
    run: ({ mod }, ctx) => {
      const store = ctx.store();
      if (mod === 'none') {
        store.setMarkedModId(null);
        return { markedModId: null };
      }
      findById(store.parsedItem?.mods ?? [], mod, 'mod on the appraised item');
      store.setMarkedModId(mod);
      return { markedModId: mod };
    },
  }),
  command({
    name: 'market.refresh',
    group: 'market',
    summary: 'Fetch current market rates from the squad server, optionally for another league.',
    args: [{ name: 'league', type: 'string' }],
    mutates: true,
    run: async ({ league }, ctx) => {
      const before = ctx.store().marketRates.items;
      await ctx.store().refreshMarketRates(league);
      const next = await settled(ctx);
      // On a failed fetch the store keeps the price list it had and only relabels the league.
      if (next.marketRates.items === before) {
        throw new AgentError('failed', `The squad server at ${next.serverUrl} did not answer. The prices shown are still the earlier ones.`);
      }
      return readSection(next, 'market', Date.now());
    },
  }),
  command({
    name: 'market.rates',
    group: 'market',
    summary: 'Price list in exalted orbs, filtered by name or category.',
    args: [
      { name: 'query', type: 'string' },
      { name: 'category', type: 'string', choices: MARKET_CATEGORIES },
      { name: 'limit', type: 'number', help: 'default 30' },
    ],
    run: ({ query, category, limit }, ctx) =>
      ctx
        .store()
        .marketRates.items.filter((item) => !category || item.category === category)
        .filter((item) => matches(query, item.id, item.nameKo, item.nameEn))
        .slice(0, clampLimit(limit, 30, 500))
        .map(({ trend: _trend, ...item }) => item),
  }),
  command({
    name: 'market.craft-prices',
    group: 'market',
    summary: 'Choose current prices or a GGG hour already loaded in the market tab for this league.',
    args: [{ name: 'source', type: 'string', choices: ['current', 'history'], required: true },
      { name: 'hour', type: 'number', help: 'UTC Unix timestamp in seconds for a previously viewed hour' }],
    mutates: true,
    run: ({ source, hour }, ctx) => {
      const store = ctx.store();
      const digest = source === 'history' && hour !== undefined ? cachedExchangeHour(store.selectedLeague, hour) : null;
      if (source === 'history' && !digest) throw new AgentError('bad_argument', 'Open that hourly digest in the market tab first.');
      if (digest && !Object.keys(digest.quotes).length) throw new AgentError('bad_argument', 'That hour has no crafting currency trades.');
      store.setCraftExchange(digest);
      return { source, league: store.selectedLeague, hour: digest?.hour ?? null };
    },
  }),
  command({
    name: 'market.alert.add',
    group: 'market',
    summary: 'Highlight a market item once its price crosses a target.',
    args: [
      { name: 'item', type: 'string', required: true, help: 'item id from `market.rates`' },
      { name: 'direction', type: 'string', required: true, choices: ['below', 'above'] },
      { name: 'target', type: 'number', required: true, help: 'price in exalted orbs' },
    ],
    mutates: true,
    run: async ({ item, direction, target }, ctx) => {
      const store = ctx.store();
      const entry = findById(store.marketRates.items, item, 'market item');
      if (target <= 0) throw new AgentError('bad_argument', '--target must be above 0.');
      store.addPriceAlert(entry.id, entry.nameKo, direction as 'below' | 'above', target);
      return { alerts: (await settled(ctx)).priceAlerts };
    },
  }),
  command({
    name: 'market.alert.delete',
    group: 'market',
    summary: 'Remove a price alert.',
    args: [{ name: 'alert', type: 'string', required: true }],
    mutates: true,
    run: ({ alert }, ctx) => {
      const store = ctx.store();
      findById(store.priceAlerts, alert, 'price alert');
      store.deletePriceAlert(alert);
      return { deleted: alert };
    },
  }),

  command({
    name: 'campaign.step.set',
    group: 'campaign',
    summary: 'Mark a campaign reward step as done or not done.',
    args: [
      { name: 'step', type: 'string', required: true, help: 'step id from `state campaign`' },
      { name: 'completed', type: 'boolean', required: true },
    ],
    mutates: true,
    run: ({ step, completed }, ctx) => {
      const store = ctx.store();
      const target = findById(store.campaignSteps, step, 'campaign step');
      if (target.completed !== completed) store.toggleCampaignStep(target.id);
      return { id: target.id, title: target.titleKo, completed };
    },
  }),
  command({
    name: 'campaign.note.set',
    group: 'campaign',
    summary: 'Write the player note of a campaign step.',
    args: [
      { name: 'step', type: 'string', required: true },
      { name: 'note', type: 'string', required: true },
    ],
    mutates: true,
    run: ({ step, note }, ctx) => {
      const store = ctx.store();
      const target = findById(store.campaignSteps, step, 'campaign step');
      store.updateCampaignNote(target.id, note);
      return { id: target.id, note };
    },
  }),
  command({
    name: 'campaign.poi.add',
    group: 'campaign',
    summary: 'Add a custom point of interest to the act 5 or act 6 checklist.',
    args: [
      { name: 'act', type: 'number', required: true, help: '5 or 6' },
      { name: 'zone', type: 'string', required: true },
      { name: 'title', type: 'string', required: true },
      { name: 'note', type: 'string' },
    ],
    mutates: true,
    run: async ({ act, zone, title, note }, ctx) => {
      if (act !== 5 && act !== 6) throw new AgentError('bad_argument', '--act must be 5 or 6.');
      ctx.store().addCustomPoiStep(act, zone, title, note ?? '');
      const steps = (await settled(ctx)).campaignSteps;
      return { id: steps[steps.length - 1]?.id ?? null };
    },
  }),
  command({
    name: 'death.add',
    group: 'campaign',
    summary: 'Record a death in the current zone with the damage type that caused it.',
    args: [
      { name: 'type', type: 'string', required: true, choices: DAMAGE_TYPES },
      { name: 'note', type: 'string', help: 'what happened' },
      { name: 'content', type: 'string', choices: DEATH_CONTENTS, help: 'default: guessed from the current zone' },
      { name: 'mods', type: 'json', help: 'array of waystone modifier ids, see `state deaths` modifiers' },
    ],
    mutates: true,
    run: async ({ type, note, content, mods }, ctx) => {
      const store = ctx.store();
      store.addDeathLog(type as DamageKind, note ?? '', { contentId: content, modIds: requireDeathMods(mods, store) });
      return (await settled(ctx)).deathLogs[0] ?? null;
    },
  }),
  command({
    name: 'death.update',
    group: 'campaign',
    summary: 'Classify or correct a recorded death: its damage type, content, map modifiers or note.',
    args: [
      { name: 'death', type: 'string', required: true, help: 'death id from `state deaths`' },
      { name: 'type', type: 'string', choices: DEATH_TYPES },
      { name: 'content', type: 'string', choices: DEATH_CONTENTS },
      { name: 'mods', type: 'json', help: 'array of waystone modifier ids, see `state deaths` modifiers' },
      { name: 'note', type: 'string' },
    ],
    mutates: true,
    run: async ({ death, type, content, mods, note }, ctx) => {
      const store = ctx.store();
      const target = findById(store.deathLogs, death, 'death');
      const patch: Parameters<AppStore['updateDeathLog']>[1] = {};
      if (type !== undefined) patch.damageType = type as DeathDamageType;
      if (content !== undefined) patch.contentId = content;
      if (mods !== undefined) patch.modIds = requireDeathMods(mods, store);
      if (note !== undefined) patch.mapModNote = note;
      if (Object.keys(patch).length === 0) throw new AgentError('bad_argument', 'Pass at least one of type, content, mods, note.');
      store.updateDeathLog(target.id, patch);
      return (await settled(ctx)).deathLogs.find((entry) => entry.id === target.id) ?? null;
    },
  }),
  command({
    name: 'death.delete',
    group: 'campaign',
    summary: 'Remove a recorded death.',
    args: [{ name: 'death', type: 'string', required: true }],
    mutates: true,
    run: ({ death }, ctx) => {
      const store = ctx.store();
      const target = findById(store.deathLogs, death, 'death');
      store.deleteDeathLog(target.id);
      return { deleted: target.id };
    },
  }),
  command({
    name: 'death.regex.save',
    group: 'campaign',
    summary: 'Save a waystone exclude regex quickslot for the map modifiers that keep showing up in deaths.',
    args: [{ name: 'mods', type: 'json', required: true, help: 'array of waystone modifier ids, see `state deaths` modifiers' }],
    mutates: true,
    run: async ({ mods }, ctx) => {
      const store = ctx.store();
      const ids = requireDeathMods(mods, store) ?? [];
      if (ids.length === 0) throw new AgentError('bad_argument', 'Pass at least one modifier id.');
      const regex = store.saveDeathRegexSlot(ids);
      if (regex === null) throw new AgentError('failed', 'No regex could be built for those modifier ids.');
      // The same modifiers saved twice keep the first quickslot, so look it up by its regex.
      return (await settled(ctx)).savedRegexSlots.find((slot) => slot.mode === 'waystone' && slot.regex === regex) ?? null;
    },
  }),

  command({
    name: 'cheat.get',
    group: 'cheatsheet',
    summary: 'One league content cheat sheet in full: rules, dangers, rewards, sources, plus the player note and pins.',
    args: [{ name: 'sheet', type: 'string', required: true, choices: CHEAT_SHEETS.map((sheet) => sheet.id) }],
    run: ({ sheet }, ctx) => {
      const store = ctx.store();
      const target = findById(store.cheatSheets, sheet, 'cheat sheet');
      return {
        ...target,
        note: store.cheatNotes[target.id] ?? '',
        pins: store.cheatPins.filter((key) => key.startsWith(`${target.id}:`)).map((key) => key.slice(target.id.length + 1)),
      };
    },
  }),
  command({
    name: 'cheat.open',
    group: 'cheatsheet',
    summary: 'Show a cheat sheet on screen.',
    args: [{ name: 'sheet', type: 'string', required: true, choices: CHEAT_SHEETS.map((sheet) => sheet.id) }],
    mutates: true,
    run: ({ sheet }, ctx) => {
      const store = ctx.store();
      const target = findById(store.cheatSheets, sheet, 'cheat sheet');
      store.setCheatSheetId(target.id);
      store.setActiveView('cheatsheet');
      return { view: 'cheatsheet', sheet: target.id };
    },
  }),
  command({
    name: 'cheat.note.set',
    group: 'cheatsheet',
    summary: 'Write the player note of a cheat sheet. An empty note clears it.',
    args: [
      { name: 'sheet', type: 'string', required: true, choices: CHEAT_SHEETS.map((sheet) => sheet.id) },
      { name: 'note', type: 'string', required: true },
    ],
    mutates: true,
    run: ({ sheet, note }, ctx) => {
      const store = ctx.store();
      const target = findById(store.cheatSheets, sheet, 'cheat sheet');
      store.setCheatNote(target.id, note);
      return { sheet: target.id, note };
    },
  }),
  command({
    name: 'cheat.pin',
    group: 'cheatsheet',
    summary: 'Pin or unpin a cheat sheet row. Pinned rows show on the mini overlay while the player is in that content.',
    args: [
      { name: 'sheet', type: 'string', required: true, choices: CHEAT_SHEETS.map((sheet) => sheet.id) },
      { name: 'entry', type: 'string', required: true, help: 'entry id from `cheat.get`' },
      { name: 'pinned', type: 'boolean', required: true },
    ],
    mutates: true,
    run: ({ sheet, entry, pinned }, ctx) => {
      const store = ctx.store();
      const target = findById(store.cheatSheets, sheet, 'cheat sheet');
      const entries = target.sections.flatMap((section) => section.entries ?? []);
      const row = findById(entries, entry, 'cheat sheet entry');
      const key = `${target.id}:${row.id}`;
      if (store.cheatPins.includes(key) !== pinned) store.toggleCheatPin(key);
      return { sheet: target.id, entry: row.id, pinned };
    },
  }),
  command({
    name: 'build.profile.set',
    group: 'cheatsheet',
    summary: 'Say what the build leans on, so cheat sheets flag the rows that are most dangerous for it.',
    args: [
      { name: 'tag', type: 'string', required: true, choices: BUILD_TAGS },
      { name: 'enabled', type: 'boolean', required: true },
    ],
    mutates: true,
    run: async ({ tag, enabled }, ctx) => {
      const store = ctx.store();
      if (store.buildProfile.includes(tag as BuildTag) !== enabled) store.toggleBuildTag(tag as BuildTag);
      return { profile: (await settled(ctx)).buildProfile };
    },
  }),

  command({
    name: 'build.class.list',
    group: 'build',
    summary: 'Classes and their ascendancies.',
    args: [],
    run: (_args, ctx) =>
      requireBundle(ctx.store()).tree.classes.map((cls) => ({
        id: cls.id,
        name: cls.nameKo,
        ascendancies: cls.ascendancies.map((asc) => ({ id: asc.id, name: asc.nameKo })),
      })),
  }),
  command({
    name: 'build.class.set',
    group: 'build',
    summary: 'Switch class and ascendancy. This replaces the passive tree with the class starting path.',
    args: [
      { name: 'class', type: 'string', required: true },
      { name: 'ascendancy', type: 'string' },
    ],
    mutates: true,
    run: async ({ class: classId, ascendancy }, ctx) => {
      const store = ctx.store();
      const cls = findById(requireBundle(store).tree.classes, classId, 'class');
      if (ascendancy !== undefined) findById(cls.ascendancies, ascendancy, `ascendancy of ${cls.id}`);
      store.setPob2ClassAndAscendancy(cls.id, ascendancy);
      const next = await settled(ctx);
      return { classId: next.pob2State.classId, ascendancyId: next.pob2State.ascendancyId, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.set',
    group: 'build',
    summary: 'Change build settings: name, level, enemy assumptions, rule switches, active skill setup, patchMode, activeWeaponSet.',
    args: [{ name: 'patch', type: 'json', required: true, help: 'for example {"level":90,"buildName":"...","patchMode":"1.0"}' }],
    mutates: true,
    run: async ({ patch }, ctx) => {
      const store = ctx.store();
      const changes = checkPatch<Pob2BuildState>(
        patch,
        {
          buildName: 'string',
          level: 'number',
          enemyResPct: 'number',
          enemyLevel: 'number',
          rule10ZeroTreeCrit: 'boolean',
          rule10AllowDupSupports: 'boolean',
          activeSkillSetupId: 'string',
          patchMode: 'string',
          activeWeaponSet: 'number',
        },
        '--patch',
      );
      if (changes.level !== undefined && (changes.level < 1 || changes.level > 100)) {
        throw new AgentError('bad_argument', '--patch.level must be between 1 and 100.');
      }
      if (changes.patchMode !== undefined && changes.patchMode !== '0.5' && changes.patchMode !== '1.0') {
        throw new AgentError('bad_argument', '--patch.patchMode must be "0.5" or "1.0".');
      }
      if (changes.patchMode === '0.5' && legacyModeUnavailable(store.pob2State)) {
        throw new AgentError('bad_argument', '이 빌드의 패시브 ID는 1.0 트리에 속합니다. 보관함에서 0.5 빌드를 여세요.');
      }
      if (changes.activeWeaponSet !== undefined && changes.activeWeaponSet !== 1 && changes.activeWeaponSet !== 2 && !(changes.activeWeaponSet === 3 && hasThirdWeaponSet(store.pob2State) && changes.patchMode !== '0.5')) {
        throw new AgentError('bad_argument', '--patch.activeWeaponSet must be an unlocked weapon set (1, 2, or 3).');
      }
      if (changes.activeSkillSetupId !== undefined) findById(store.pob2State.skills, changes.activeSkillSetupId, 'skill setup');
      store.setPob2State((prev) => {
        const { patchMode, ...rest } = changes;
        const transitioned =
          patchMode !== undefined
            ? applyPob2PatchModeTransition(prev, patchMode as Pob2PatchMode)
            : prev;
        return { ...transitioned, ...rest, ...(rest.activeSkillSetupId ? {activeGrantedSkillId: undefined} : {}) };
      });
      const next = await settled(ctx);
      return { ...changes, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.node.search',
    group: 'build',
    summary: 'Find passive tree nodes by name, stat text or id.',
    args: [
      { name: 'query', type: 'string', required: true },
      { name: 'limit', type: 'number', help: 'default 15' },
    ],
    run: ({ query, limit }, ctx) => {
      const store = ctx.store();
      const allocated = new Set(store.pob2State.allocatedNodeIds);
      const found = [];
      const max = clampLimit(limit, 15, 100);
      for (const node of Object.values(requireBundle(store).tree.nodes)) {
        const nameKo = localizePoe2NodeNameKo(node);
        if (!matches(query, node.id, node.name, nameKo, node.stats.join(' '))) continue;
        found.push({
          id: node.id,
          name: nameKo,
          nameEn: node.name,
          kind: node.kind,
          ascendancy: node.asc ?? null,
          stats: node.stats.map(localizePoe2StatKo),
          allocated: allocated.has(node.id),
        });
        if (found.length >= max) break;
      }
      return found;
    },
  }),
  command({
    name: 'build.node.allocate',
    group: 'build',
    summary: 'Allocate a passive node together with the shortest path that reaches it.',
    args: [
      { name: 'node', type: 'string', required: true },
      { name: 'scope', type: 'string', choices: ['shared', 'set1', 'set2', 'set3'], help: 'ownership (default shared)' },
      { name: 'budget', type: 'number', help: 'explicit ordinary-point budget when progression is unknown' },
      { name: 'setBudget', type: 'number', help: 'explicit target weapon-set point limit' },
    ],
    mutates: true,
    run: async ({ node, scope, budget, setBudget }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      if (!bundle.tree.nodes[node]) throw new AgentError('not_found', `No passive node "${node}". Find ids with build.node.search.`);
      const targetScope = (scope ?? 'shared') as 'shared' | 'set1' | 'set2' | 'set3';
      const explicitBudget = budget === undefined && setBudget === undefined ? undefined : {
        ...(budget === undefined ? {} : { ordinaryPoints: Math.max(0, Math.floor(budget)) }),
        ...(setBudget === undefined || targetScope === 'shared' ? {} : {
          weaponSetPoints: { [targetScope]: Math.max(0, Math.floor(setBudget)) },
        }),
      };
      const plan = planPassiveAllocation(bundle.tree, store.pob2State, { scope: targetScope, targetNodeId: node, budget: explicitBudget });
      if (!plan.ok) throw new AgentError('bad_state', plan.errorKo ?? `Node "${node}" cannot be reached.`);
      store.setPob2State(plan.nextState);
      return {
        scope: targetScope,
        path: plan.path,
        added: plan.added,
        promotions: plan.promotions,
        pointUsage: plan.usageAfter,
        ...buildNumbers(await settled(ctx)),
      };
    },
  }),
  command({
    name: 'build.node.unallocate',
    group: 'build',
    summary: 'Remove a passive node. Nodes that lose their connection to the start are removed too.',
    args: [
      { name: 'node', type: 'string', required: true },
      { name: 'scope', type: 'string', choices: ['shared', 'set1', 'set2', 'set3'], help: 'ownership (default shared)' },
    ],
    mutates: true,
    run: async ({ node, scope }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      const targetScope = (scope ?? 'shared') as 'shared' | 'set1' | 'set2' | 'set3';
      const plan = planPassiveUnallocation(bundle.tree, store.pob2State, { scope: targetScope, targetNodeId: node });
      if (!plan.ok) throw new AgentError('bad_state', plan.errorKo ?? `Node "${node}" is not allocated in ${targetScope}.`);
      store.setPob2State(plan.nextState);
      const next = await settled(ctx);
      return { scope: targetScope, removed: plan.removed, pointUsage: plan.usageAfter, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.tree.reset',
    group: 'build',
    summary: 'Return every passive point and unsocket all jewels. Only the start nodes stay.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      requireBundle(ctx.store());
      ctx.store().resetPob2PassiveTree();
      return buildNumbers(await settled(ctx));
    },
  }),
  command({
    name: 'build.node.power',
    group: 'build',
    summary: 'Rank nearby unallocated notables and keystones by DPS, EHP, Life or ES gained per point.',
    args: [
      { name: 'limit', type: 'number', help: 'default 6' },
      { name: 'metric', type: 'string', choices: ['dps', 'ehp', 'life', 'es'], help: 'ranking metric (default dps)' },
    ],
    run: ({ limit, metric }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      requireCompleteCalculation(store);
      return computeTopNodePower(
        bundle.tree,
        bundle.gems,
        bundle.socketables,
        store.pob2State,
        clampLimit(limit, 6, 20),
        (metric ?? 'dps') as 'dps' | 'ehp' | 'life' | 'es',
      );
    },
  }),
  command({
    name: 'build.tree.weaponset.allocate',
    group: 'build',
    summary: 'Allocate a passive node and its legal path into a selected weapon set.',
    args: [
      { name: 'set', type: 'number', required: true, help: '1, 2, or 3' },
      { name: 'node', type: 'string', required: true },
      { name: 'budget', type: 'number', help: 'explicit ordinary-point budget when progression is unknown' },
      { name: 'setBudget', type: 'number', help: 'explicit limit for this weapon set' },
    ],
    mutates: true,
    run: async ({ set, node, budget, setBudget }, ctx) => {
      if (set !== 1 && set !== 2 && set !== 3) throw new AgentError('bad_argument', '--set must be 1, 2, or 3.');
      const store = ctx.store();
      const bundle = requireBundle(store);
      const plan = planPassiveAllocation(bundle.tree, store.pob2State, {
        scope: set === 3 ? 'set3' : set === 1 ? 'set1' : 'set2',
        targetNodeId: node,
        budget: budget === undefined && setBudget === undefined ? undefined : {
          ...(budget === undefined ? {} : { ordinaryPoints: Math.max(0, Math.floor(budget)) }),
          ...(setBudget === undefined ? {} : {
            weaponSetPoints: { [set === 3 ? 'set3' : set === 1 ? 'set1' : 'set2']: Math.max(0, Math.floor(setBudget)) },
          }),
        },
      });
      if (!plan.ok) throw new AgentError('bad_state', plan.errorKo ?? 'Weapon-set allocation failed.');
      store.setPob2State(plan.nextState);
      const next = await settled(ctx);
      return {
        set,
        path: plan.path,
        added: plan.added,
        promotions: plan.promotions,
        pointUsage: plan.usageAfter,
        weaponSetNodes: normalizeWeaponSetNodes(next.pob2State.weaponSetNodes),
        ...buildNumbers(next),
      };
    },
  }),
  command({
    name: 'build.tree.weaponset.unallocate',
    group: 'build',
    summary: 'Remove a passive node from a selected weapon set (and prune disconnected weapon-set nodes).',
    args: [
      { name: 'set', type: 'number', required: true, help: '1, 2, or 3' },
      { name: 'node', type: 'string', required: true },
    ],
    mutates: true,
    run: async ({ set, node }, ctx) => {
      if (set !== 1 && set !== 2 && set !== 3) throw new AgentError('bad_argument', '--set must be 1, 2, or 3.');
      const store = ctx.store();
      requireBundle(store);
      const cur = normalizeWeaponSetNodes(store.pob2State.weaponSetNodes);
      const list = set === 3 ? cur.set3 ?? [] : set === 1 ? cur.set1 : cur.set2;
      if (!list.includes(node)) throw new AgentError('bad_state', `Node "${node}" is not allocated in weapon set ${set}.`);
      const plan = planPassiveUnallocation(requireBundle(store).tree, store.pob2State, {
        scope: set === 3 ? 'set3' : set === 1 ? 'set1' : 'set2',
        targetNodeId: node,
      });
      if (!plan.ok) throw new AgentError('bad_state', plan.errorKo ?? 'Weapon-set unallocation failed.');
      store.setPob2State(plan.nextState);
      const next = await settled(ctx);
      return {
        set,
        removed: plan.removed,
        pointUsage: plan.usageAfter,
        weaponSetNodes: normalizeWeaponSetNodes(next.pob2State.weaponSetNodes),
        ...buildNumbers(next),
      };
    },
  }),
  command({
    name: 'build.tree.weaponset.clear',
    group: 'build',
    summary: 'Clear one or all weapon-set passive allocations.',
    args: [{ name: 'set', type: 'number', help: '1, 2, or 3; omit to clear all sets' }],
    mutates: true,
    run: async ({ set }, ctx) => {
      if (set !== undefined && set !== 1 && set !== 2 && set !== 3) throw new AgentError('bad_argument', '--set must be 1, 2, or 3.');
      ctx.store().clearPob2WeaponSetNodes(set as 1 | 2 | 3 | undefined);
      const next = await settled(ctx);
      return { weaponSetNodes: normalizeWeaponSetNodes(next.pob2State.weaponSetNodes), ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.tree.anoint.set',
    group: 'build',
    summary: 'Anoint a non-ascendancy notable onto the amulet using Distilled Emotions, or "none" to clear.',
    args: [{ name: 'node', type: 'string', required: true, help: 'notable node id from build.node.search, or none' }],
    mutates: true,
    run: async ({ node }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      if (node === 'none') {
        store.setPob2AnointedNode(null);
        return { anointedNodeId: null, ...buildNumbers(await settled(ctx)) };
      }
      const target = bundle.tree.nodes[node];
      if (!target) throw new AgentError('not_found', `No passive node "${node}".`);
      if (target.kind !== 'notable' || target.asc) {
        throw new AgentError('bad_argument', `"${node}" is not a main-tree notable. Only non-ascendancy notables can be anointed.`);
      }
      store.setPob2AnointedNode(node);
      const next = await settled(ctx);
      const recipe = getAnointRecipeForNode(target, bundle.tree);
      return {
        anointedNodeId: node,
        name: localizePoe2NodeNameKo(target),
        recipe,
        recipeStatus: recipe ? (bundle.tree.version === '1_0' ? 'verified_ggg_1.0' : 'verified_ggg_0.5.5') : 'unverified',
        recipeTreeVersion: bundle.tree.version,
        ...buildNumbers(next),
      };
    },
  }),
  command({
    name: 'build.tree.spec.list',
    group: 'build',
    summary: 'List saved passive tree specs (loadouts) on this build.',
    args: [],
    run: (_args, ctx) => ({
      activeTreeSpecId: ctx.store().pob2State.activeTreeSpecId ?? null,
      specs: (ctx.store().pob2State.treeSpecs ?? []).map((s) => ({
        id: s.id,
        nameKo: s.nameKo,
        nodes: s.allocatedNodeIds.length,
        anointedNodeId: s.anointedNodeId ?? null,
      })),
    }),
  }),
  command({
    name: 'build.tree.spec.save',
    group: 'build',
    summary: 'Save the current passive tree, jewels, weapon-set nodes and anoint as a named tree spec.',
    args: [{ name: 'name', type: 'string', required: true }],
    mutates: true,
    run: async ({ name }, ctx) => {
      if (!name.trim()) throw new AgentError('bad_argument', '--name cannot be empty.');
      ctx.store().savePob2TreeSpec(name.trim());
      const next = await settled(ctx);
      const specs = next.pob2State.treeSpecs ?? [];
      return { spec: specs[specs.length - 1] ?? null, count: specs.length };
    },
  }),
  command({
    name: 'build.tree.spec.switch',
    group: 'build',
    summary: 'Switch the active passive tree to a saved tree spec.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().pob2State.treeSpecs ?? [], id, 'tree spec');
      ctx.store().switchPob2TreeSpec(id);
      const next = await settled(ctx);
      return { activeTreeSpecId: next.pob2State.activeTreeSpecId ?? null, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.tree.spec.delete',
    group: 'build',
    summary: 'Delete a saved passive tree spec.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: ({ id }, ctx) => {
      findById(ctx.store().pob2State.treeSpecs ?? [], id, 'tree spec');
      ctx.store().deletePob2TreeSpec(id);
      return { deleted: id };
    },
  }),
  command({
    name: 'build.atlas.list',
    group: 'build',
    summary: 'List the sourced PoE 2 0.5.5.10 Atlas passive branches, graph nodes and allocated state.',
    args: [{ name: 'branch', type: 'string', choices: ATLAS_TREE_BRANCHES.map((b) => b.id) }],
    run: ({ branch }, ctx) => {
      const savedIds = ctx.store().pob2State.atlasNodeIds ?? [];
      const migration = migrateAtlasNodeIds(savedIds);
      const selected = new Set(migration.canonicalIds);
      return {
        summary: summarizeAtlasBonuses(savedIds),
        migratedIds: migration.migratedIds,
        unmappedLegacyIds: migration.unmappedLegacyIds,
        nodes: POE2_ATLAS_NODES.filter((n) => !branch || n.branch === branch).map((n) => ({
          ...n,
          allocated: selected.has(n.id),
        })),
      };
    },
  }),
  command({
    name: 'build.atlas.toggle',
    group: 'build',
    summary: 'Allocate or unallocate a sourced PoE 2 Atlas node along legal graph edges.',
    args: [{ name: 'node', type: 'string', required: true, help: 'numeric hash from build.atlas.list' }],
    mutates: true,
    run: async ({ node }, ctx) => {
      const resolvedNode = resolveAtlasNodeId(node);
      if (!resolvedNode) throw new AgentError('not_found', `No sourced Atlas node "${node}".`);
      findById(POE2_ATLAS_NODES, resolvedNode, 'atlas node');
      const check = tryToggleAtlasNodeWithDeps(ctx.store().pob2State.atlasNodeIds ?? [], resolvedNode);
      if (check.errorKo) throw new AgentError('bad_state', check.errorKo);
      ctx.store().togglePob2AtlasNode(resolvedNode);
      const next = await settled(ctx);
      return {
        action: check.action,
        addedIds: check.addedIds,
        removedIds: check.removedIds,
        atlasNodeIds: next.pob2State.atlasNodeIds ?? [],
        summary: summarizeAtlasBonuses(next.pob2State.atlasNodeIds ?? []),
      };
    },
  }),
  command({
    name: 'build.atlas.reset',
    group: 'build',
    summary: 'Clear all allocated PoE 2 Atlas passive nodes.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      ctx.store().resetPob2AtlasTree();
      await settled(ctx);
      return { atlasNodeIds: [], totalPoints: 0 };
    },
  }),
  command({
    name: 'build.jewel.list',
    group: 'build',
    summary: 'Jewel sockets on the allocated tree and the jewels that can go in them.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      const allocated = new Set(store.pob2State.allocatedNodeIds);
      return {
        sockets: bundle.tree.jewelSocketIds
          .filter((id) => allocated.has(id))
          .map((id) => ({ socket: id, jewel: store.pob2State.socketedJewels[id] ?? null })),
        jewels: bundle.socketables.jewels.map((jewel) => ({
          id: jewel.id,
          name: jewel.nameKo,
          rarity: jewel.rarity,
          radius: jewel.radius,
          stats: jewel.stats,
        })),
      };
    },
  }),
  command({
    name: 'build.jewel.socket',
    group: 'build',
    summary: 'Put a jewel into an allocated jewel socket. "none" empties the socket.',
    args: [
      { name: 'socket', type: 'string', required: true, help: 'socket node id from build.jewel.list' },
      { name: 'jewel', type: 'string', required: true },
    ],
    mutates: true,
    run: async ({ socket, jewel }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      if (!bundle.tree.jewelSocketIds.includes(socket) || !store.pob2State.allocatedNodeIds.includes(socket)) {
        throw new AgentError('bad_state', `"${socket}" is not an allocated jewel socket. See build.jewel.list.`);
      }
      if (jewel !== 'none') findById(bundle.socketables.jewels, jewel, 'jewel');
      store.socketPob2Jewel(socket, jewel === 'none' ? null : jewel);
      return { socket, jewel: jewel === 'none' ? null : jewel, ...buildNumbers(await settled(ctx)) };
    },
  }),
  command({
    name: 'build.skill.search',
    group: 'build',
    summary: 'Find skill gems or support gems by name or tag.',
    args: [
      { name: 'query', type: 'string' },
      { name: 'kind', type: 'string', choices: ['active', 'support'], help: 'default active' },
      { name: 'limit', type: 'number', help: 'default 20' },
    ],
    run: ({ query, kind, limit }, ctx) => {
      const gems = requireBundle(ctx.store()).gems;
      const max = clampLimit(limit, 20, 200);
      if (kind === 'support') {
        return gems.supportGems
          .filter((gem) => matches(query, gem.id, gem.name, gem.nameKo, gem.tagString))
          .slice(0, max)
          .map((gem) => ({ id: gem.id, name: gem.nameKo, nameEn: gem.name, tags: gem.tagString, desc: gem.desc }));
      }
      return gems.activeSkills
        .filter((gem) => matches(query, gem.id, gem.name, gem.nameKo, gem.tagString))
        .slice(0, max)
        .map((gem) => ({
          id: gem.id,
          name: gem.nameKo,
          nameEn: gem.name,
          tags: gem.tagString,
          spiritCost: gem.spiritCost,
          isBuff: gem.isBuff,
        }));
    },
  }),
  command({
    name: 'build.skill.add',
    group: 'build',
    summary: 'Add a skill setup for an active skill gem (optionally setting groupName or grantedBySlot).',
    args: [
      { name: 'skill', type: 'string', required: true, help: 'active skill id from build.skill.search' },
      { name: 'group', type: 'string', help: 'group label such as 주력, 보스, 부여 스킬' },
      { name: 'grantedBySlot', type: 'string', choices: GEAR_SLOTS, help: 'gear slot granting this skill' },
    ],
    mutates: true,
    run: async ({ skill, group, grantedBySlot }, ctx) => {
      const store = ctx.store();
      findById(requireBundle(store).gems.activeSkills, skill, 'active skill');
      const extra: Partial<SkillLinkSetup> = {};
      if (group !== undefined) extra.groupName = group;
      if (grantedBySlot !== undefined) extra.grantedBySlot = grantedBySlot as GearSlotId;
      store.addPob2SkillSetup(skill, Object.keys(extra).length > 0 ? extra : undefined);
      const next = await settled(ctx);
      return { setup: next.pob2State.skills[next.pob2State.skills.length - 1], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.skill.update',
    group: 'build',
    summary: 'Change a skill setup: activeSkillId, gemLevel, quality, corruptLevel, linkSockets, supportIds (including linked spells), activeGemEnabled, mainActiveSkill, supportLevels, supportQualities, supportCorruptLevels, disabledSupportIndices, enabled, groupName, includeInFullDps, count, weaponSet or allowedWeaponSets.',
    args: [
      { name: 'setup', type: 'string', required: true, help: 'setup id from `state build`' },
      { name: 'patch', type: 'json', required: true, help: 'for example {"linkSockets":5,"includeInFullDps":true,"disabledSupportIndices":[1]}' },
    ],
    mutates: true,
    run: async ({ setup, patch }, ctx) => {
      const store = ctx.store();
      const gems = requireBundle(store).gems;
      const current = findById(store.pob2State.skills, setup, 'skill setup');
      const changes = checkPatch<SkillLinkSetup>(
        patch,
        {
          nameKo: 'string',
          activeSkillId: 'string',
          gemLevel: 'number',
          quality: 'number',
          linkSockets: 'number',
          supportIds: 'string[]',
          activeGemEnabled: 'boolean',
          mainActiveSkill: 'number',
          supportLevels: 'json',
          supportQualities: 'json',
          supportCorruptLevels: 'json',
          corruptLevel: 'number',
          allowedWeaponSets: 'json',
          weaponSetExcluded: 'boolean',
          enabled: 'boolean',
          groupName: 'string',
          includeInFullDps: 'boolean',
          weaponSet: 'json',
          disabledSupportIndices: 'json',
          grantedBySlot: 'string',
          count: 'number',
        },
        '--patch',
      );
      if (changes.activeSkillId !== undefined) findById(gems.activeSkills, changes.activeSkillId, 'active skill');
      if (changes.linkSockets !== undefined && ![2, 3, 4, 5, 6].includes(changes.linkSockets)) {
        throw new AgentError('bad_argument', '--patch.linkSockets must be 2, 3, 4, 5 or 6.');
      }
      if (changes.gemLevel !== undefined && (changes.gemLevel < 1 || changes.gemLevel > 40)) {
        throw new AgentError('bad_argument', '--patch.gemLevel must be between 1 and 40.');
      }
      if (changes.quality !== undefined && (changes.quality < 0 || changes.quality > 40)) {
        throw new AgentError('bad_argument', '--patch.quality must be between 0 and 40.');
      }
      if (changes.weaponSet !== undefined && changes.weaponSet !== 'both' && changes.weaponSet !== 1 && changes.weaponSet !== 2 && !(changes.weaponSet === 3 && hasThirdWeaponSet(store.pob2State))) {
        throw new AgentError('bad_argument', '--patch.weaponSet must be "both" or an unlocked weapon set.');
      }
      if (changes.allowedWeaponSets !== undefined) {
        const sets = changes.allowedWeaponSets;
        if (!Array.isArray(sets) || !sets.length || new Set(sets).size !== sets.length ||
            !sets.every(set => set === 1 || set === 2 || (set === 3 && hasThirdWeaponSet(store.pob2State)))) {
          throw new AgentError('bad_argument', '--patch.allowedWeaponSets must list distinct unlocked weapon sets.');
        }
        changes.weaponSet = sets.length === 1 ? sets[0] : 'both';
        changes.weaponSetExcluded ??= false;
      } else if (changes.weaponSet !== undefined) {
        changes.allowedWeaponSets = undefined;
        changes.weaponSetExcluded ??= false;
      }
      if (changes.corruptLevel !== undefined && !Number.isInteger(changes.corruptLevel)) {
        throw new AgentError('bad_argument', '--patch.corruptLevel must be an integer.');
      }
      if (changes.disabledSupportIndices !== undefined) {
        const list = changes.disabledSupportIndices;
        if (!Array.isArray(list) || !list.every((n) => Number.isInteger(n) && n >= 0 && n <= 4)) {
          throw new AgentError('bad_argument', '--patch.disabledSupportIndices must be an array of integers 0..4.');
        }
      }
      if (changes.grantedBySlot !== undefined && !GEAR_SLOTS.includes(changes.grantedBySlot as GearSlotId)) {
        throw new AgentError('bad_argument', `--patch.grantedBySlot must be one of: ${GEAR_SLOTS.join(', ')}.`);
      }
      if (changes.count !== undefined && (!Number.isInteger(changes.count) || changes.count < 1 || changes.count > 50)) {
        throw new AgentError('bad_argument', '--patch.count must be a whole number from 1 to 50.');
      }
      const supports = changes.supportIds ?? current.supportIds;
      if (changes.supportIds) {
        const parent = gems.activeSkills.find(g => g.id === (changes.activeSkillId ?? current.activeSkillId));
        const linked: number[] = [];
        changes.supportIds.forEach((id, index) => {
          if (parent?.tags.includes('meta') && gems.activeSkills.some(g => g.id === id && !g.id.startsWith('Support'))) {
            linked.push(index);
          } else if (id) findById(gems.supportGems, id, 'support gem');
        });
        changes.linkedActiveIndices = linked.length ? linked : undefined;
      }
      const usedSockets = new Set<number>();
      const previousSockets = changes.supportIds?.map(id => {
        const index = current.supportIds.findIndex((old, i) => old === id && !usedSockets.has(i));
        usedSockets.add(index);
        return index;
      });
      for (const key of ['supportLevels', 'supportQualities', 'supportCorruptLevels'] as const) {
        const values = changes[key];
        if (values !== undefined && (!Array.isArray(values) || values.length !== supports.length ||
            !values.every(n => Number.isInteger(n) && (key === 'supportCorruptLevels' || (n >= (key === 'supportLevels' ? 1 : 0) && n <= 40))))) {
          throw new AgentError('bad_argument', `--patch.${key} must provide one valid integer per support gem.`);
        }
        // A positional value belongs to the gem, even if it moves to another socket.
        if (previousSockets && values === undefined && current[key]) {
          changes[key] = previousSockets.map(index => current[key]?.[index] ?? (key === 'supportLevels' ? 20 : 0));
        }
      }
      if (previousSockets && changes.disabledSupportIndices === undefined && current.disabledSupportIndices) {
        changes.disabledSupportIndices = previousSockets.flatMap((previous, i) => current.disabledSupportIndices!.includes(previous) ? [i] : []);
      }
      if (previousSockets) {
        changes.linkedGemSettings = Object.fromEntries(previousSockets.flatMap((previous, i) => {
          const settings = current.linkedGemSettings?.[previous];
          return settings ? [[i, settings]] : [];
        }));
      }
      if (changes.mainActiveSkill !== undefined) {
        const merged = { ...current, ...changes };
        const max = enabledLinkedSockets(merged).length + Number(merged.activeGemEnabled !== false);
        if (!Number.isInteger(changes.mainActiveSkill) || changes.mainActiveSkill < 1 || changes.mainActiveSkill > max) {
          throw new AgentError('bad_argument', 'Choose an enabled active skill in this socket group.');
        }
        changes.mainActiveSkillCalcs = changes.mainActiveSkill;
      } else if (current.linkedActiveIndices?.length) {
        const next = { ...current, ...changes };
        const oldSlots = enabledLinkedSockets(current);
        const newSlots = enabledLinkedSockets(next);
        const remap = (number = 1) => {
          const old = oldSlots[number - (current.activeGemEnabled === false ? 1 : 2)];
          const slot = previousSockets ? previousSockets.indexOf(old) : old;
          const idx = newSlots.indexOf(slot);
          return idx < 0 ? 1 : idx + (next.activeGemEnabled === false ? 1 : 2);
        };
        changes.mainActiveSkill = remap(current.mainActiveSkill);
        changes.mainActiveSkillCalcs = remap(current.mainActiveSkillCalcs);
      }
      const links = changes.linkSockets ?? current.linkSockets;
      if (supports.slice(links - 1).some(Boolean) || supports.length > 5) {
        throw new AgentError('bad_argument', `${links} links hold ${links - 1} support gem(s), but ${supports.length} are set.`);
      }
      store.updatePob2SkillSetup(current.id, changes.weaponSet === undefined ? changes : { ...changes, allowedWeaponSets: undefined });
      const next = await settled(ctx);
      return { setup: findById(next.pob2State.skills, current.id, 'skill setup'), ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.skill.duplicate',
    group: 'build',
    summary: 'Duplicate an existing skill setup.',
    args: [{ name: 'setup', type: 'string', required: true }],
    mutates: true,
    run: async ({ setup }, ctx) => {
      const store = ctx.store();
      findById(store.pob2State.skills, setup, 'skill setup');
      store.duplicatePob2SkillSetup(setup);
      const next = await settled(ctx);
      return { activeSkillSetupId: next.pob2State.activeSkillSetupId, count: next.pob2State.skills.length };
    },
  }),
  command({
    name: 'build.skill.reorder',
    group: 'build',
    summary: 'Move a skill setup up or down in the skill group list.',
    args: [
      { name: 'setup', type: 'string', required: true },
      { name: 'direction', type: 'string', required: true, choices: ['up', 'down'] },
    ],
    mutates: true,
    run: async ({ setup, direction }, ctx) => {
      const store = ctx.store();
      findById(store.pob2State.skills, setup, 'skill setup');
      store.reorderPob2SkillSetup(setup, direction as 'up' | 'down');
      const next = await settled(ctx);
      return { order: next.pob2State.skills.map((s) => ({ id: s.id, nameKo: s.nameKo })) };
    },
  }),
  command({
    name: 'build.skill.summary',
    group: 'build',
    summary: 'Compute per-skill DPS, Full DPS aggregate, DoT preview and detected item-granted skills.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      requireCompleteCalculation(store);
      return evaluateAllSkillSetups(bundle.tree, bundle.gems, bundle.socketables, store.pob2State);
    },
  }),
  command({
    name: 'build.skill.delete',
    group: 'build',
    summary: 'Remove a skill setup. The last one cannot be removed.',
    args: [{ name: 'setup', type: 'string', required: true }],
    mutates: true,
    run: async ({ setup }, ctx) => {
      const store = ctx.store();
      findById(store.pob2State.skills, setup, 'skill setup');
      if (store.pob2State.skills.length <= 1) throw new AgentError('bad_state', 'A build needs at least one skill setup.');
      store.deletePob2SkillSetup(setup);
      return { deleted: setup, ...buildNumbers(await settled(ctx)) };
    },
  }),
  command({
    name: 'build.gear.update',
    group: 'build',
    summary: 'Change the stats of an equipped item by hand.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'patch', type: 'json', required: true, help: 'for example {"itemLevel":82,"modLines":["+120 to maximum Life"]}' },
    ],
    mutates: true,
    run: async ({ slot, patch }, ctx) => {
      const changes = checkPatch<EquippedGearSlot>(
        patch,
        {
          nameKo: 'string',
          baseType: 'string',
          itemLevel: 'number',
          physMin: 'number',
          physMax: 'number',
          eleMin: 'number',
          eleMax: 'number',
          attacksPerSec: 'number',
          weaponCritPct: 'number',
          armour: 'number',
          evasion: 'number',
          energyShield: 'number',
          runicWard: 'number',
          spirit: 'number',
          maxSockets: 'number',
          modLines: 'string[]',
        },
        '--patch',
      );
      if (changes.maxSockets !== undefined && (!Number.isInteger(changes.maxSockets) || changes.maxSockets < 0 || changes.maxSockets > 6)) {
        throw new AgentError('bad_argument', '--patch.maxSockets must be a whole number from 0 to 6.');
      }
      ctx.store().updatePob2GearSlot(slot as GearSlotId, changes);
      const next = await settled(ctx);
      return { slot: resolveEffectiveGear(next.pob2State)[slot as GearSlotId], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.equip',
    group: 'build',
    summary: 'Equip an item into a gear slot from the text the game copies with Ctrl+C.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'text', type: 'string', required: true, help: 'item text. Use @file or @- to pass several lines' },
    ],
    mutates: true,
    run: async ({ slot, text }, ctx) => {
      const store = ctx.store();
      requireItemText(text, store);
      store.equipPastedItemToGearSlot(slot as GearSlotId, text);
      const next = await settled(ctx);
      return { slot: resolveEffectiveGear(next.pob2State)[slot as GearSlotId], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.equip-text',
    group: 'build',
    summary:
      'Equip an item given as Path of Building 2 item text (English, starting with "Rarity:"). The text is kept as written and the PoB2 precise engine calculates from it.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'text', type: 'string', required: true, help: 'PoB2 item text. Use @file or @- to pass several lines' },
    ],
    mutates: true,
    run: async ({ slot, text }, ctx) => {
      if (!/^\s*Rarity\s*:/i.test(text) || text.length > POB_ITEM_TEXT_MAX_CHARS) {
        throw new AgentError(
          'bad_argument',
          `This is not Path of Building 2 item text. It starts with "Rarity:" and is at most ${POB_ITEM_TEXT_MAX_CHARS} characters.`,
        );
      }
      ctx.store().equipPobItemText(slot as GearSlotId, text);
      const next = await settled(ctx);
      return { slot: resolveEffectiveGear(next.pob2State)[slot as GearSlotId], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.rune.search',
    group: 'build',
    summary: 'Runes and soul cores that fit a gear slot, with the mods they give there.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'query', type: 'string' },
      { name: 'limit', type: 'number', help: 'default 20' },
    ],
    run: ({ slot, query, limit }, ctx) => {
      const store = ctx.store();
      const gear = resolveEffectiveGear(store.pob2State)[slot as GearSlotId];
      return requireBundle(store)
        .socketables.socketables.filter((rune) => isSocketableCompatibleWithSlot(rune, gear))
        .map((rune) => ({
          id: rune.id,
          name: rune.nameKo,
          nameEn: rune.name,
          kind: rune.kind,
          levelReq: rune.levelReq,
          mods: getSocketableModsForGearSlot(rune, gear),
        }))
        .filter((rune) => matches(query, rune.id, rune.name, rune.nameEn, rune.mods.join(' ')))
        .slice(0, clampLimit(limit, 20, 200));
    },
  }),
  command({
    name: 'build.gear.rune',
    group: 'build',
    summary: 'Put a rune or soul core into a socket of an equipped item. "none" empties the socket.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'socket', type: 'number', required: true, help: '1 is the first socket' },
      { name: 'rune', type: 'string', required: true, help: 'id from build.rune.search, or none' },
    ],
    mutates: true,
    run: async ({ slot, socket, rune }, ctx) => {
      const store = ctx.store();
      const gear = resolveEffectiveGear(store.pob2State)[slot as GearSlotId];
      if (!Number.isInteger(socket) || socket < 1 || socket > gear.maxSockets) {
        throw new AgentError('bad_argument', `${slot} has ${gear.maxSockets} socket(s). --socket must be 1 to ${gear.maxSockets}.`);
      }
      if (rune !== 'none') {
        const item = findById(requireBundle(store).socketables.socketables, rune, 'rune or soul core');
        if (!isSocketableCompatibleWithSlot(item, gear)) {
          throw new AgentError('bad_state', `${item.name} does not fit ${slot}. See build.rune.search --slot ${slot}.`);
        }
      }
      store.socketPob2GearRune(slot as GearSlotId, socket - 1, rune === 'none' ? '' : rune);
      const next = await settled(ctx);
      return { slot, socketedIds: resolveEffectiveGear(next.pob2State)[slot as GearSlotId].socketedIds, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.weaponset.set',
    group: 'build',
    summary: 'Select a weapon set. Manifold Master unlocks set III.',
    args: [{ name: 'set', type: 'number', required: true, help: '1, 2, or 3 with Manifold Master' }],
    mutates: true,
    run: async ({ set }, ctx) => {
      if (set !== 1 && set !== 2 && !(set === 3 && hasThirdWeaponSet(ctx.store().pob2State))) throw new AgentError('bad_argument', '--set must be an unlocked weapon set.');
      ctx.store().setPob2ActiveWeaponSet(set);
      const next = await settled(ctx);
      return { activeWeaponSet: activeGearSet(next.pob2State), ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.bases',
    group: 'build',
    summary: 'List craftable PoE 2 item bases, optionally filtered by gear slot or search query.',
    args: [
      { name: 'slot', type: 'string', choices: GEAR_SLOTS },
      { name: 'query', type: 'string' },
    ],
    run: ({ slot, query }) =>
      POE2_ITEM_BASES.filter((b) => {
        if (slot) {
          const ringMatch = (slot === 'ring_1' || slot === 'ring_2') && (b.slotId === 'ring_1' || b.slotId === 'ring_2');
          if (!ringMatch && b.slotId !== slot) return false;
        }
        return matches(query, b.id, b.nameKo, b.nameEn, b.implicitMods.join(' '));
      }),
  }),
  command({
    name: 'build.gear.craft',
    group: 'build',
    summary: 'Craft an item from a base template and equip it to a slot (or store it in stash with --stash).',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'base', type: 'string', required: true, help: 'base id from build.gear.bases' },
      { name: 'name', type: 'string' },
      { name: 'mods', type: 'json', help: 'JSON array of mod strings' },
      { name: 'stash', type: 'boolean', help: 'save to stash instead of equipping' },
    ],
    mutates: true,
    run: async ({ slot, base, name, mods, stash }, ctx) => {
      const tpl = findById(POE2_ITEM_BASES, base, 'item base');
      if (mods !== undefined && (!Array.isArray(mods) || !mods.every(isText))) {
        throw new AgentError('bad_argument', '--mods must be a JSON array of strings.');
      }
      const crafted = craftGearSlotFromBase(tpl, slot as GearSlotId, name, (mods as string[] | undefined) ?? []);
      if (stash) {
        ctx.store().addPob2StashItem(slot as GearSlotId, crafted, 'CLI 제작');
        const next = await settled(ctx);
        return { stashed: next.pob2State.itemStash?.[0] ?? null };
      }
      ctx.store().updatePob2GearSlot(slot as GearSlotId, crafted);
      const next = await settled(ctx);
      return { slot: resolveEffectiveGear(next.pob2State)[slot as GearSlotId], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.uniques',
    group: 'build',
    summary: 'Search the bundled PoE 2 unique items catalog.',
    args: [
      { name: 'slot', type: 'string', choices: GEAR_SLOTS },
      { name: 'query', type: 'string' },
    ],
    run: ({ slot, query }) =>
      POE2_UNIQUE_ITEMS.filter((u) => {
        if (slot) {
          const ringMatch = (slot === 'ring_1' || slot === 'ring_2') && (u.slotId === 'ring_1' || u.slotId === 'ring_2');
          if (!ringMatch && u.slotId !== slot) return false;
        }
        return matches(query, u.id, u.nameKo, u.nameEn, u.baseTypeKo, u.tagsKo.join(' '), u.modLines.join(' '));
      }),
  }),
  command({
    name: 'build.gear.unique.equip',
    group: 'build',
    summary: 'Equip a PoE 2 unique item into its gear slot (or save it to stash with --stash).',
    args: [
      { name: 'unique', type: 'string', required: true, help: 'unique id from build.gear.uniques' },
      { name: 'slot', type: 'string', choices: GEAR_SLOTS, help: 'optional override (e.g. ring_1 vs ring_2)' },
      { name: 'stash', type: 'boolean' },
    ],
    mutates: true,
    run: async ({ unique, slot, stash }, ctx) => {
      const def = findById(POE2_UNIQUE_ITEMS, unique, 'unique item');
      const targetSlot = (slot ?? def.slotId) as GearSlotId;
      const item = equipUniqueToSlot(def, targetSlot);
      if (stash) {
        ctx.store().addPob2StashItem(targetSlot, item, '고유 도감');
        return { stashed: (await settled(ctx)).pob2State.itemStash?.[0] ?? null };
      }
      ctx.store().updatePob2GearSlot(targetSlot, item);
      const next = await settled(ctx);
      return { slot: resolveEffectiveGear(next.pob2State)[targetSlot], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.stash.list',
    group: 'build',
    summary: 'List items stored in this build item stash.',
    args: [],
    run: (_args, ctx) => ctx.store().pob2State.itemStash ?? [],
  }),
  command({
    name: 'build.gear.stash.add',
    group: 'build',
    summary: 'Copy an currently equipped gear slot into this build item stash.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'source', type: 'string' },
    ],
    mutates: true,
    run: async ({ slot, source }, ctx) => {
      const item = resolveEffectiveGear(ctx.store().pob2State)[slot as GearSlotId];
      ctx.store().addPob2StashItem(slot as GearSlotId, item, source ?? '장착 복사');
      const next = await settled(ctx);
      return { entry: next.pob2State.itemStash?.[0] ?? null, count: next.pob2State.itemStash?.length ?? 0 };
    },
  }),
  command({
    name: 'build.gear.stash.equip',
    group: 'build',
    summary: 'Equip an item from this build item stash into its slot.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().pob2State.itemStash ?? [], id, 'stash item');
      ctx.store().equipPob2StashItem(id);
      return { equipped: id, ...buildNumbers(await settled(ctx)) };
    },
  }),
  command({
    name: 'build.gear.stash.delete',
    group: 'build',
    summary: 'Remove an item from this build item stash.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: ({ id }, ctx) => {
      findById(ctx.store().pob2State.itemStash ?? [], id, 'stash item');
      ctx.store().deletePob2StashItem(id);
      return { deleted: id };
    },
  }),
  command({
    name: 'build.gear.set.list',
    group: 'build',
    summary: 'List saved gear sets on this build.',
    args: [],
    run: (_args, ctx) => ({
      activeGearSetId: ctx.store().pob2State.activeGearSetId ?? null,
      sets: (ctx.store().pob2State.gearSets ?? []).map((gs) => ({ id: gs.id, nameKo: gs.nameKo })),
    }),
  }),
  command({
    name: 'build.gear.set.save',
    group: 'build',
    summary: 'Save the current equipped gear, weapon set II, flasks and charms as a named gear set.',
    args: [{ name: 'name', type: 'string', required: true }],
    mutates: true,
    run: async ({ name }, ctx) => {
      if (!name.trim()) throw new AgentError('bad_argument', '--name cannot be empty.');
      ctx.store().savePob2GearSet(name.trim());
      const next = await settled(ctx);
      const sets = next.pob2State.gearSets ?? [];
      return { set: sets[sets.length - 1] ?? null, count: sets.length };
    },
  }),
  command({
    name: 'build.gear.set.switch',
    group: 'build',
    summary: 'Load a saved gear set.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().pob2State.gearSets ?? [], id, 'gear set');
      ctx.store().switchPob2GearSet(id);
      const next = await settled(ctx);
      return { activeGearSetId: next.pob2State.activeGearSetId ?? null, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.gear.set.delete',
    group: 'build',
    summary: 'Delete a saved gear set.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: ({ id }, ctx) => {
      findById(ctx.store().pob2State.gearSets ?? [], id, 'gear set');
      ctx.store().deletePob2GearSet(id);
      return { deleted: id };
    },
  }),
  command({
    name: 'build.flask.list',
    group: 'build',
    summary: 'List the 2 equipped PoE 2 flask slots (Life and Mana).',
    args: [],
    run: (_args, ctx) => ctx.store().pob2State.flasks ?? createDefaultFlasks(),
  }),
  command({
    name: 'build.flask.update',
    group: 'build',
    summary: 'Toggle or edit a flask slot (enabled, nameKo, baseType, recoveryAmount, chargesMax, modLines).',
    args: [
      { name: 'flask', type: 'string', required: true, help: 'flask id from build.flask.list (e.g. flask-life)' },
      { name: 'patch', type: 'json', required: true },
    ],
    mutates: true,
    run: async ({ flask, patch }, ctx) => {
      const list = ctx.store().pob2State.flasks ?? createDefaultFlasks();
      findById(list, flask, 'flask');
      const changes = checkPatch<Pob2FlaskSlot>(
        patch,
        {
          nameKo: 'string',
          baseType: 'string',
          enabled: 'boolean',
          recoveryAmount: 'number',
          chargesMax: 'number',
          modLines: 'string[]',
        },
        '--patch',
      );
      ctx.store().updatePob2Flask(flask, changes);
      const next = await settled(ctx);
      return {
        flask: (next.pob2State.flasks ?? createDefaultFlasks()).find((f) => f.id === flask),
        ...buildNumbers(next),
      };
    },
  }),
  command({
    name: 'build.charm.list',
    group: 'build',
    summary: 'List the equipped PoE 2 charm slots.',
    args: [],
    run: (_args, ctx) =>
      ctx.store().pob2State.charms ?? createDefaultCharms(ctx.store().pob2State.patchMode === '1.0' ? 6 : 3),
  }),
  command({
    name: 'build.charm.update',
    group: 'build',
    summary: 'Toggle or edit a charm slot (enabled, nameKo, baseType, triggerKo, modLines).',
    args: [
      { name: 'charm', type: 'string', required: true, help: 'charm id from build.charm.list (e.g. charm-1)' },
      { name: 'patch', type: 'json', required: true },
    ],
    mutates: true,
    run: async ({ charm, patch }, ctx) => {
      const list = ctx.store().pob2State.charms ?? createDefaultCharms(ctx.store().pob2State.patchMode === '1.0' ? 6 : 3);
      findById(list, charm, 'charm');
      const changes = checkPatch<Pob2CharmSlot>(
        patch,
        {
          nameKo: 'string',
          baseType: 'string',
          enabled: 'boolean',
          triggerKo: 'string',
          modLines: 'string[]',
        },
        '--patch',
      );
      ctx.store().updatePob2Charm(charm, changes);
      const next = await settled(ctx);
      return {
        charm: (next.pob2State.charms ?? list).find((c) => c.id === charm),
        ...buildNumbers(next),
      };
    },
  }),
  command({
    name: 'build.trade.weights',
    group: 'build',
    summary: 'Rank affix DPS/EHP contributions for a gear slot and generate official PoE 2 weighted-sum trade URLs.',
    args: [
      { name: 'slot', type: 'string', required: true, choices: GEAR_SLOTS },
      { name: 'objective', type: 'string', choices: ['balanced', 'dps', 'ehp'], help: 'default balanced' },
      { name: 'maxExalt', type: 'number', help: 'default 80' },
      { name: 'league', type: 'string' },
    ],
    run: ({ slot, objective, maxExalt, league }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      requireCompleteCalculation(store);
      return computeSlotStatWeights(
        bundle.tree,
        bundle.gems,
        bundle.socketables,
        store.pob2State,
        slot as GearSlotId,
        (objective ?? 'balanced') as TradeWeightObjective,
        maxExalt ?? 80,
        league ?? store.selectedLeague,
      );
    },
  }),
  command({
    name: 'build.trade.compare',
    group: 'build',
    summary: 'Compare a pasted PoE 2 trade listing or item text against the currently equipped slot without changing the build.',
    args: [
      { name: 'text', type: 'string', required: true, help: 'item text (use @file or @- for multi-line)' },
      { name: 'slot', type: 'string', choices: GEAR_SLOTS, help: 'optional override; auto-detected when omitted' },
    ],
    run: ({ text, slot }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      requireItemText(text, store);
      requireCompleteCalculation(store);
      const res = comparePastedItemAgainstSlot(
        bundle.tree,
        bundle.gems,
        bundle.socketables,
        store.pob2State,
        text,
        slot as GearSlotId | undefined,
      );
      if (!res) throw new AgentError('bad_argument', 'Could not parse item text for comparison.');
      return res;
    },
  }),
  command({
    name: 'build.trade.regex',
    group: 'build',
    summary: 'Generate a vendor/stash search regex derived from this build stat priorities and resistance gaps.',
    args: [
      { name: 'lang', type: 'string', choices: ['ko', 'en'], help: 'default ko' },
      { name: 'save', type: 'boolean', help: 'also save to regex quickslots' },
    ],
    mutates: true,
    run: async ({ lang, save }, ctx) => {
      const store = ctx.store();
      if (!store.pob2Report) throw new AgentError('not_ready', 'Build report is still calculating.');
      requireCompleteCalculation(store);
      const clientLang = (lang ?? 'ko') as 'ko' | 'en';
      const result = buildVendorRegexFromBuild(store.pob2State, store.pob2Report, clientLang);
      if (save) {
        store.saveRegexQuickslot({
          nameKo: `${store.pob2State.buildName.slice(0, 18)} 장비 탐색`,
          mode: 'vendor',
          clientLang,
          regex: result.regex,
        });
        await settled(ctx);
      }
      return { ...result, saved: Boolean(save) };
    },
  }),
  command({
    name: 'build.xml.export',
    group: 'build',
    summary: 'Export the current build as Path of Building 2 XML (raw XML with --raw, or PoB2/pobb.in zlib code by default).',
    args: [{ name: 'raw', type: 'boolean', help: 'return plain <PathOfBuilding> XML instead of compressed code' }],
    run: async ({ raw }, ctx) => {
      const store = ctx.store();
      if (raw) return { format: 'pob2_xml', xml: exportPob2Xml(store.pob2State, store.pob2Bundle) };
      return { format: 'pob2_code', code: await encodePob2XmlCode(store.pob2State, store.pob2Bundle) };
    },
  }),
  command({
    name: 'build.xml.import',
    group: 'build',
    summary: 'Import a build from WLP2: code, PoB2/pobb.in compressed code, or raw <PathOfBuilding> XML.',
    args: [{ name: 'code', type: 'string', required: true, help: 'code or XML (use @file or @- for large XML)' }],
    mutates: true,
    run: async ({ code }, ctx) => {
      const store = ctx.store();
      const imported = await importUniversalBuildCode(code, store.pob2Bundle);
      if (!imported) {
        throw new AgentError('bad_argument', 'Not a valid WLP2 code, PoB2 share code, or <PathOfBuilding> XML.');
      }
      store.setPob2State(imported.state);
      const next = await settled(ctx);
      return { format: imported.format, name: next.pob2State.buildName, warnings: imported.warnings ?? [], ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.vault.list',
    group: 'build',
    summary: 'List all locally saved builds in the Build Vault.',
    args: [],
    run: (_args, ctx) => ({
      activeSavedBuildId: ctx.store().activeSavedBuildId || null,
      builds: ctx.store().savedBuilds.map((b) => ({
        id: b.id,
        nameKo: b.nameKo,
        tags: b.tags,
        classId: b.state.classId,
        ascendancyId: b.state.ascendancyId,
        level: b.state.level,
        patchMode: b.state.patchMode ?? '0.5',
        updatedAt: b.updatedAt,
      })),
    }),
  }),
  command({
    name: 'build.vault.save',
    group: 'build',
    summary: 'Save the current build as a new entry in the local Build Vault.',
    args: [
      { name: 'name', type: 'string', required: true },
      { name: 'tags', type: 'json', help: 'array of tags or comma-separated text' },
    ],
    mutates: true,
    run: async ({ name, tags }, ctx) => {
      if (!name.trim()) throw new AgentError('bad_argument', '--name cannot be empty.');
      const tagList = parseIdList(tags);
      const id = ctx.store().saveCurrentBuildToVault(name.trim(), tagList);
      if (!id) throw new AgentError('bad_state', 'The build vault is full.');
      const next = await settled(ctx);
      return { id, count: next.savedBuilds.length };
    },
  }),
  command({
    name: 'build.vault.overwrite',
    group: 'build',
    summary: 'Overwrite an existing Build Vault entry with the current build state.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().savedBuilds, id, 'saved build');
      ctx.store().overwriteSavedBuild(id);
      await settled(ctx);
      return { updated: id };
    },
  }),
  command({
    name: 'build.vault.new',
    group: 'build',
    summary: 'Create a new blank PoE 2 build in the Build Vault and switch to it.',
    args: [{ name: 'name', type: 'string' }],
    mutates: true,
    run: async ({ name }, ctx) => {
      const id = ctx.store().createBlankBuildInVault(name);
      if (!id) throw new AgentError('bad_state', 'Could not create a build. Check vault capacity and data availability.');
      const next = await settled(ctx);
      return { id, name: next.pob2State.buildName, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.vault.load',
    group: 'build',
    summary: 'Switch the active build to a saved entry from the Build Vault.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().savedBuilds, id, 'saved build');
      if (!ctx.store().loadSavedBuildFromVault(id)) throw new AgentError('bad_state', 'Could not load saved build.');
      const next = await settled(ctx);
      return { activeSavedBuildId: id, name: next.pob2State.buildName, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.vault.duplicate',
    group: 'build',
    summary: 'Duplicate a saved build in the Build Vault.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().savedBuilds, id, 'saved build');
      const copyId = ctx.store().duplicateSavedBuildInVault(id);
      if (!copyId) throw new AgentError('bad_state', 'Could not duplicate the build. Check vault capacity.');
      const next = await settled(ctx);
      return { id: copyId, count: next.savedBuilds.length };
    },
  }),
  command({
    name: 'build.vault.delete',
    group: 'build',
    summary: 'Delete a saved build from the Build Vault.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: ({ id }, ctx) => {
      findById(ctx.store().savedBuilds, id, 'saved build');
      ctx.store().deleteSavedBuildFromVault(id);
      return { deleted: id };
    },
  }),
  command({
    name: 'build.code.export',
    group: 'build',
    summary: 'Export the whole build as a share code.',
    args: [],
    run: (_args, ctx) => ({ code: ctx.store().exportPob2ShareCode() }),
  }),
  command({
    name: 'build.code.import',
    group: 'build',
    summary: 'Replace the whole build with one from a share code (starts with WLP2:).',
    args: [{ name: 'code', type: 'string', required: true }],
    mutates: true,
    run: async ({ code }, ctx) => {
      const invalid = () => new AgentError('bad_argument', 'Not a valid build share code. It starts with WLP2: and holds a complete build.');
      if (!isCompleteBuildState(decodePob2BuildCode(code))) throw invalid();
      if (!ctx.store().importPob2ShareCode(code.trim())) throw invalid();
      const next = await settled(ctx);
      return { name: next.pob2State.buildName, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.preset.list',
    group: 'build',
    summary: 'List the ready-made 1.0 builds with their ratings and what the bundled data cannot model yet.',
    args: [],
    run: () =>
      BUILD_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.nameKo,
        tagline: preset.taglineKo,
        class: preset.classId,
        ascendancy: preset.ascendancyId,
        level: preset.level,
        ratings: preset.ratings,
        pending: preset.pendingKo,
      })),
  }),
  command({
    name: 'build.preset.apply',
    group: 'build',
    summary: 'Replace the whole build and the leveling guide with a ready-made build. See build.preset.list.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      const preset = findById(BUILD_PRESETS, id, 'build preset');
      const { missingPassives, missingAscendancy } = resolveBuildPreset(requireBundle(ctx.store()).tree, preset);
      if (!ctx.store().applyBuildPreset(preset.id)) throw new AgentError('bad_state', 'The build preset could not be applied.');
      const next = await settled(ctx);
      return { name: next.pob2State.buildName, ...buildNumbers(next), missingPassives, missingAscendancy };
    },
  }),
  command({
    name: 'build.undo',
    group: 'build',
    summary: 'Undo the last change to the build. Notes are not part of the history.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      const entry = ctx.store().pob2History[ctx.store().pob2History.length - 1];
      if (!entry || !ctx.store().undoPob2Build()) throw new AgentError('bad_state', 'There is no build change to undo.');
      return { undone: entry.labelKo, ...buildNumbers(await settled(ctx)) };
    },
  }),
  command({
    name: 'build.redo',
    group: 'build',
    summary: 'Redo the build change that build.undo took back.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      const before = ctx.store();
      if (before.pob2RedoCount === 0 || !before.redoPob2Build()) throw new AgentError('bad_state', 'There is no build change to redo.');
      const next = await settled(ctx);
      return { redone: next.pob2History[next.pob2History.length - 1]?.labelKo ?? null, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.history',
    group: 'build',
    summary: 'List the build changes of this session, oldest first. redoCount is how many undone changes can be redone.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      return { entries: store.pob2History.map((entry) => ({ id: entry.id, at: entry.at, label: entry.labelKo })), redoCount: store.pob2RedoCount };
    },
  }),
  command({
    name: 'build.history.restore',
    group: 'build',
    summary: 'Return the build to the state before one history entry. See build.history for ids.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      const store = ctx.store();
      const entry = findById(store.pob2History, id, 'history entry');
      if (!store.restorePob2History(entry.id)) throw new AgentError('bad_state', 'The history entry could not be restored.');
      return { restoredBefore: entry.labelKo, ...buildNumbers(await settled(ctx)) };
    },
  }),
  command({
    name: 'build.notes.set',
    group: 'build',
    summary: `Replace the build notes (free text, at most ${BUILD_NOTES_LIMIT} characters, longer text is cut).`,
    args: [{ name: 'text', type: 'string', required: true }],
    mutates: true,
    run: async ({ text }, ctx) => {
      ctx.store().setPob2Notes(text);
      const next = await settled(ctx);
      return { length: next.pob2State.notes?.length ?? 0 };
    },
  }),
  command({
    name: 'build.config.get',
    group: 'build',
    summary: 'Show the per-build settings (resistance penalty, quest rewards, combat conditions, custom lines, enemy numbers) with their limits.',
    args: [],
    mutates: false,
    run: async (_args, ctx) => {
      const store = ctx.store();
      const config = resolveBuildConfig(store.pob2State.config);
      const report = store.pob2Report;
      const bundle = store.pob2Bundle;
      const customLinesWithoutEffect =
        config.customModLines.length === 0
          ? []
          : bundle
            ? findCustomLinesWithoutEffect(bundle.tree, bundle.gems, bundle.socketables, store.pob2State)
            : null;
      return {
        config,
        isDefault: sameBuildConfig(store.pob2State.config, DEFAULT_BUILD_CONFIG),
        limits: CONFIG_LIMITS,
        questAllDone: QUEST_REWARDS_ALL_DONE,
        conditions: COMBAT_CONDITIONS.map(({ id, group, labelKo, termEn, defaultOn }) => ({
          id,
          group,
          labelKo,
          termEn,
          defaultOn,
          on: config.conditions === null ? null : (config.conditions[id] ?? defaultOn),
        })),
        resistPenaltyPct: report?.resistPenaltyPct ?? null,
        conditionalLinesSkipped: report?.conditionalLinesSkipped ?? null,
        customLinesWithoutEffect,
      };
    },
  }),
  command({
    name: 'build.config.set',
    group: 'build',
    summary:
      'Change per-build settings. Quest rewards and conditions merge field by field, "conditions":null turns condition filtering off. build.config.get shows the current values and limits; setting the defaults resets.',
    args: [
      {
        name: 'patch',
        type: 'json',
        required: true,
        help: 'for example {"resistPenaltyActs":6,"quest":{"life":20},"conditions":{"lowLife":true},"enemyHitDamage":5000}',
      },
    ],
    mutates: true,
    run: async ({ patch }, ctx) => {
      const checked = parseConfigPatch(patch);
      ctx.store().updatePob2Config(checked);
      const next = await settled(ctx);
      return { config: resolveBuildConfig(next.pob2State.config), ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.pob.config.set',
    group: 'build',
    summary:
      'Set Path of Building 2 calculation options by their PoB2 variable name, for the precise engine only. A null value removes the override. These win over the values build.config.set maps to PoB2.',
    args: [
      {
        name: 'values',
        type: 'json',
        required: true,
        help: 'for example {"enemyIsBoss":"Pinnacle","conditionEnemyShocked":true,"enemyLevel":82,"usePowerCharges":null}',
      },
    ],
    mutates: true,
    run: async ({ values }, ctx) => {
      ctx.store().setPobConfigValues(parsePobConfigValues(values));
      const next = await settled(ctx);
      return { pobConfig: next.pob2State.pobConfig ?? {} };
    },
  }),
  command({
    name: 'build.node.attribute',
    group: 'build',
    summary:
      'Choose which attribute "+5 to any Attribute" passives grant. Path of Building 2 counts only the nodes that have a choice. "all" targets every allocated attribute node without one.',
    args: [
      { name: 'nodes', type: 'string', required: true, help: 'node ids separated by commas, or "all"' },
      { name: 'attr', type: 'string', required: true, choices: ['str', 'dex', 'int', 'none'] },
    ],
    mutates: true,
    run: async ({ nodes, attr }, ctx) => {
      const store = ctx.store();
      const tree = requireBundle(store).tree;
      const isAttributeNode = (id: string) =>
        Object.prototype.hasOwnProperty.call(tree.nodes, id) &&
        Array.isArray(tree.nodes[id]?.stats) &&
        tree.nodes[id].stats.includes('+5 to any Attribute');
      const choices = store.pob2State.attributeNodeChoices ?? {};
      const allMode = nodes.trim().toLowerCase() === 'all';
      const ids = allMode
        ? store.pob2State.allocatedNodeIds.filter((id) => isAttributeNode(id) && (attr === 'none' || !choices[id]))
        : nodes
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean);
      if (!allMode && ids.length === 0) {
        throw new AgentError('bad_argument', 'Provide at least one node id or "all".');
      }
      const wrong = ids.filter((id) => !isAttributeNode(id));
      if (wrong.length > 0) {
        throw new AgentError('bad_argument', `Not a "+5 to any Attribute" node: ${wrong.slice(0, 5).join(', ')}. build.node.search finds node ids.`);
      }
      store.setPob2AttributeNodeChoice(ids, attr === 'none' ? null : (attr as 'str' | 'dex' | 'int'));
      const next = await settled(ctx);
      const after = next.pob2State.attributeNodeChoices ?? {};
      const count = { str: 0, dex: 0, int: 0 };
      for (const choice of Object.values(after)) count[choice] += 1;
      return { changed: ids.length, count, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'build.precise.get',
    group: 'build',
    summary:
      'Numbers from the embedded Path of Building 2 engine for the build on screen: DPS, pools, resistances, max hits, warnings and the item lines it could not read. Desktop app only; the web build answers available:false.',
    args: [],
    mutates: false,
    run: async (_args, ctx) => {
      if (!ctx.store().pobPrecise.view.available) {
        return { available: false, engine: 'pob2', reason: 'The PoB2 engine runs in the desktop app only.' };
      }
      // Wait up to 11s (< 15s shell reply timeout) for lazy PoB2 calculation.
      const initial = ctx.store().pobPrecise.view;
      if (initial.state === 'idle' || initial.stale || initial.state === 'error') {
        ctx.store().pobPrecise.refresh();
        await ctx.settle();
      }
      const needsRun = () => {
        const v = ctx.store().pobPrecise.view;
        return v.state === 'idle' || v.state === 'calculating' || (v.state === 'ready' && v.stale);
      };
      for (let waited = 0; waited < 11_000 && needsRun(); waited += 100) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const view = ctx.store().pobPrecise.view;
      const outputs = currentResults(view);
      const player = outputs?.player ?? null;
      const num = (key: string) => {
        const value = player?.[key];
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
      };
      return {
        available: true,
        engine: 'pob2',
        evidence: calculationEvidence(ctx.store().pob2State, ctx.store().pob2Bundle?.tree, view),
        metrics: preciseSummary(view),
        pobCommit: view.pobCommit,
        state: view.state,
        stale: view.stale,
        calcMs: view.calcMs,
        error: view.error,
        mainSkill: outputs?.mainSkill ?? null,
        fullDps: outputs?.fullDps?.combinedDPS ?? null,
        stats: player
          ? Object.fromEntries(PRECISE_STAT_KEYS.map((key) => [key, num(key)]))
          : null,
        minion: outputs?.minion
          ? { CombinedDPS: outputs.minion.CombinedDPS ?? null, Life: outputs.minion.Life ?? null }
          : null,
        warnings: [...new Set([...view.loadWarnings, ...(outputs?.warnings ?? [])])],
        notCounted: outputs?.notCounted ?? [],
      };
    },
  }),
  command({
    name: 'build.calcs',
    group: 'build',
    summary:
      'Break down Life, ES, Armour, Evasion, Resistances, per-damage-type Max Hits, EHP, Spirit, Attributes and active skill DPS into Base, Increased, More and per-source contributions.',
    args: [
      {
        name: 'section',
        type: 'string',
        choices: ['all', 'equipment', 'maxhit', 'ehp', 'pools', 'resistances', 'deflect', 'block', 'spirit', 'attributes', 'offense'],
        help: 'return only one part of the breakdown (default all)',
      },
    ],
    run: ({ section }, ctx) => {
      const store = ctx.store();
      const bundle = requireBundle(store);
      if (section === 'equipment') return { displayedEquipmentDefences: displayedEquipmentDefences(store.pob2State) };
      if (bundle.tree.version === '1_0') {
        const calc = store.pob2Report?.calculation;
        if (!calc || calc.dataVersion !== '1_0') throw new AgentError('bad_state', '1.0 계산 데이터가 준비되지 않았습니다.');
        if (section && section !== 'all' && section !== 'offense') throw new AgentError('bad_state', '이 전체 캐릭터 수치는 1.0에서 검증되지 않았습니다. 장비 방어 소계는 --section equipment로 조회하세요.');
        return { calculation: calc, scopedDps: calc.scopedDps, spellIntrinsic: selectedSpellIntrinsic(store.pob2State, calc.gameVersion),
          ...(section === 'offense' ? {} : { displayedEquipmentDefences: displayedEquipmentDefences(store.pob2State) }), fullCharacterMetricsAvailable: false };
      }
      const breakdown = calculatePob2Breakdown(bundle.tree, bundle.gems, bundle.socketables, store.pob2State);
      if (!section || section === 'all') return breakdown;
      if (section === 'maxhit') return { assumptions: breakdown.assumptions, maxHits: breakdown.maxHits };
      if (section === 'ehp') return { assumptions: breakdown.assumptions, ehp: breakdown.ehp };
      if (section === 'pools') return { assumptions: breakdown.assumptions, pools: breakdown.pools };
      if (section === 'resistances') return { assumptions: breakdown.assumptions, resistances: breakdown.resistances };
      if (section === 'deflect') return { assumptions: breakdown.assumptions, deflect: breakdown.deflect };
      if (section === 'block') return { assumptions: breakdown.assumptions, block: breakdown.block };
      if (section === 'spirit') return { assumptions: breakdown.assumptions, spirit: breakdown.spirit };
      if (section === 'attributes') return { assumptions: breakdown.assumptions, attributes: breakdown.attributes };
      return { assumptions: breakdown.assumptions, offense: breakdown.offense };
    },
  }),
  command({
    name: 'build.compare.set',
    group: 'build',
    summary: 'Pick the build to compare the current one with. Give exactly one of --code, --preset, --vault, --proposal or --current.',
    args: [
      { name: 'code', type: 'string', help: 'a share code (WLP2:...)' },
      { name: 'preset', type: 'string', help: 'a preset id, see build.preset.list' },
      { name: 'vault', type: 'string', help: 'a saved build id, see build.vault.list' },
      { name: 'proposal', type: 'string', help: 'an AI proposal id, see ai.proposal.list' },
      { name: 'current', type: 'boolean', help: 'pin the current build as it is now' },
    ],
    mutates: true,
    run: async ({ code, preset, vault, proposal, current }, ctx) => {
      const given = [
        code !== undefined,
        preset !== undefined,
        vault !== undefined,
        proposal !== undefined,
        current !== undefined && current !== false,
      ].filter(Boolean).length;
      if (given !== 1) throw new AgentError('bad_argument', 'Give exactly one of --code, --preset, --vault, --proposal or --current.');
      const store = ctx.store();
      if (code !== undefined) {
        if (!isCompleteBuildState(decodePob2BuildCode(code))) {
          throw new AgentError('bad_argument', 'Not a valid build share code. It starts with WLP2: and holds a complete build.');
        }
        if (!store.setPob2CompareFromCode(code.trim())) throw new AgentError('bad_argument', 'The share code could not be used as a comparison.');
      } else if (preset !== undefined) {
        const found = findById(BUILD_PRESETS, preset, 'build preset');
        requireBundle(store);
        if (!store.setPob2CompareFromPreset(found.id)) throw new AgentError('bad_state', 'The build preset could not be used as a comparison.');
      } else if (vault !== undefined) {
        findById(store.savedBuilds, vault, 'saved build');
        if (!store.setPob2CompareFromVault(vault)) throw new AgentError('bad_state', 'The saved build could not be used as a comparison.');
      } else if (proposal !== undefined) {
        findById(store.aiProposals, proposal, 'AI proposal');
        requireBundle(store);
        if (!store.setPob2CompareFromProposal(proposal)) throw new AgentError('bad_state', 'The AI proposal could not be used as a comparison.');
      } else {
        store.pinPob2CompareFromCurrent();
      }
      const next = await settled(ctx);
      return { reference: next.pob2CompareRef?.labelKo ?? null };
    },
  }),
  command({
    name: 'build.compare.get',
    group: 'build',
    summary: 'Compare the current build with the one picked by build.compare.set. Returns stat rows and structure differences.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      const reference = store.pob2CompareRef;
      if (!reference) throw new AgentError('bad_state', 'No comparison build is set. Use build.compare.set first.');
      const bundle = requireBundle(store);
      if (!store.pob2Report || !store.pob2CompareReport) throw new AgentError('bad_state', 'The comparison is not calculated yet. Try again in a second.');
      return {
        reference: reference.labelKo,
        rows: store.pob2Report.calculation.completeDpsAvailable && store.pob2CompareReport.calculation.completeDpsAvailable
          ? compareBuildReports(store.pob2Report, store.pob2CompareReport)
          : null,
        calculationScope: store.pob2Report.calculation.scope,
        structure: compareBuildStructure(bundle.tree, store.pob2State, reference.state, {
          skill: (id) => bundle.gems.activeSkills.find((gem) => gem.id === id)?.name ?? id,
        }),
      };
    },
  }),
  command({
    name: 'build.compare.clear',
    group: 'build',
    summary: 'Stop comparing the build.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      ctx.store().clearPob2Compare();
      await settled(ctx);
      return { cleared: true };
    },
  }),
  command({
    name: 'build.workspace.get',
    group: 'build',
    summary: 'Read the active build, skill setup IDs and equipped items before editing.',
    args: [],
    run: (_args, ctx) => readSection(ctx.store(), 'build', Date.now()),
  }),
  command({
    name: 'build.guide.export',
    group: 'build',
    summary: 'Export official .build files to the OS Downloads folder. Existing files keep their names and contents. Returns saved paths and any unmapped skills.',
    args: [
      { name: 'source', type: 'string', choices: ['editor', 'workstation'], help: 'Choose the guide editor (default) or convert the current build, including skills and equipment.' },
      { name: 'file', type: 'string', help: 'Optional single file name; defaults to the guide title.' },
      { name: 'guides', type: 'json', help: 'Instead of source/file, send [{file,guide}] for one or several new official guides (for example Acts 1–6 and final).' },
    ],
    mutates: true,
    run: async (args, ctx) => {
      const store = ctx.store();
      const batch = prepareBuildDownloads(args, store.officialBuildGuide, store.pob2State, store.pob2Bundle);
      const result = await downloadBuildFiles(batch.files);
      return { ...result, warnings: batch.warnings };
    },
  }),
  command({
    name: 'build.guide.get',
    group: 'build',
    summary: 'Read the leveling guide that is written to the in-game build planner.',
    args: [],
    run: (_args, ctx) => ctx.store().officialBuildGuide,
  }),
  command({
    name: 'build.guide.set',
    group: 'build',
    summary: 'Replace the leveling guide with an official .build JSON object or the complete guide from build.guide.get.',
    args: [{ name: 'guide', type: 'json', required: true }],
    mutates: true,
    run: ({ guide }, ctx) => {
      const checked = requireGuide(guide, ctx.store().pob2Bundle);
      ctx.store().setOfficialBuildGuide(checked);
      return { name: checked.name, intervals: checked.level_intervals.length };
    },
  }),
  command({
    name: 'build.guide.save',
    group: 'build',
    summary: 'Write the leveling guide as a .build file into the game build planner folder, where the game shows it.',
    args: [{ name: 'file', type: 'string', required: true, help: 'file name without folders, for example my-starter.build' }],
    mutates: true,
    run: async ({ file }, ctx) => {
      if (/[\\/]|\.\./.test(file) || file.trim() === '') {
        throw new AgentError('bad_argument', '--file is a plain file name. Set the folder with build.guide.dir.set.');
      }
      const store = ctx.store();
      const name = file.endsWith('.build') ? file : `${file}.build`;
      const savedPath = await store.saveOfficialBuildToDisk(name);
      if (savedPath === null) throw new AgentError('failed', 'Could not save this guide. Check the planner folder.');
      const next = await settled(ctx);
      // Verify write via readback; case-insensitive lookup for Windows/macOS.
      const written = next.localBuildFiles.find((path) => fileName(path).toLowerCase() === fileName(savedPath || name).toLowerCase());
      const content = written ? await next.loadLocalBuildFile(written) : null;
      if (content !== serializeOfficialBuildJson(next.officialBuildGuide)) {
        throw new AgentError('failed', `Could not write ${name} into "${next.buildPlannerDir}". Check the folder with build.guide.dir.set.`);
      }
      return { file: written, folder: next.buildPlannerDir };
    },
  }),
  command({
    name: 'build.guide.dir.set',
    group: 'build',
    summary: 'Set the game build planner folder used by build.guide.save.',
    args: [{ name: 'path', type: 'string', required: true }],
    mutates: true,
    run: async ({ path }, ctx) => {
      await ctx.store().setBuildPlannerDir(path);
      return { buildPlannerDir: (await settled(ctx)).buildPlannerDir };
    },
  }),
  command({
    name: 'build.file.list',
    group: 'build',
    summary: 'Scan the selected BuildPlanner folder for official .build files.',
    args: [],
    run: async (_args, ctx) => {
      await ctx.store().refreshLocalBuildFiles();
      const store = await settled(ctx);
      return { folder: store.buildPlannerDir, files: store.localBuildFiles };
    },
  }),
  command({
    name: 'build.file.read',
    group: 'build',
    summary: 'Read a .build file from the build planner folder. Files are listed in `state build` under guide.localFiles.',
    args: [{ name: 'path', type: 'string', required: true }],
    run: async ({ path }, ctx) => {
      const store = ctx.store();
      if (!store.localBuildFiles.includes(path)) {
        throw new AgentError('not_found', `"${path}" is not in the build planner folder. Listed files: ${store.localBuildFiles.join(', ') || '(none)'}`);
      }
      const raw = await store.loadLocalBuildFile(path);
      if (raw === null) throw new AgentError('failed', `Cannot read "${path}".`);
      const guide = parseOfficialBuildJson(raw);
      return guide ? { path, guide } : { path, guide: null, raw };
    },
  }),

  command({
    name: 'regex.options',
    group: 'regex',
    summary: 'Filter options a stash or vendor search regex can be built from.',
    args: [{ name: 'mode', type: 'string', choices: REGEX_MODES }],
    run: ({ mode }) =>
      REGEX_OPTIONS.filter((option) => !mode || option.mode === mode).map((option) => ({
        id: option.id,
        mode: option.mode,
        kind: option.kind,
        label: option.labelKo,
        severity: option.severity ?? null,
      })),
  }),
  command({
    name: 'regex.build',
    group: 'regex',
    summary: 'Build an in-game search regex (250 characters at most) from option ids and thresholds.',
    args: [
      { name: 'mode', type: 'string', required: true, choices: REGEX_MODES },
      { name: 'ids', type: 'json', help: 'option ids from regex.options, as ["ws-pen","ws-burn"] or ws-pen,ws-burn' },
      { name: 'lang', type: 'string', choices: ['ko', 'en'], help: 'game client language (default ko)' },
      { name: 'minPackSize', type: 'number' },
      { name: 'minRarity', type: 'number' },
      { name: 'minWaystoneDrop', type: 'number' },
      { name: 'include', type: 'string', help: 'extra text that must match' },
      { name: 'exclude', type: 'string', help: 'extra text that must not match' },
      { name: 'copy', type: 'boolean', help: 'also put the regex on the clipboard' },
    ],
    run: async ({ mode, ids, lang, minPackSize, minRarity, minWaystoneDrop, include, exclude, copy }) => {
      const selectedIds = parseIdList(ids);
      for (const id of selectedIds) {
        const option = findById(REGEX_OPTIONS, id, 'regex option');
        if (option.mode !== mode) throw new AgentError('bad_argument', `Option "${id}" belongs to mode ${option.mode}, not ${mode}.`);
      }
      const result = buildPoe2Regex({
        mode: mode as (typeof REGEX_MODES)[number],
        clientLang: (lang ?? 'ko') as 'ko' | 'en',
        selectedIds,
        minPackSize: minPackSize ?? 0,
        minRarity: minRarity ?? 0,
        minWaystoneDrop: minWaystoneDrop ?? 0,
        customInclude: include ?? '',
        customExclude: exclude ?? '',
      });
      return copy ? { ...result, copied: await writeClipboard(result.regex) } : result;
    },
  }),
  command({
    name: 'regex.save',
    group: 'regex',
    summary: 'Save a regex into the quick slots of the regex screen.',
    args: [
      { name: 'name', type: 'string', required: true },
      { name: 'regex', type: 'string', required: true },
      { name: 'mode', type: 'string', choices: REGEX_MODES, help: 'default waystone' },
      { name: 'lang', type: 'string', choices: ['ko', 'en'], help: 'default ko' },
    ],
    mutates: true,
    run: async ({ name, regex, mode, lang }, ctx) => {
      ctx.store().saveRegexQuickslot({
        nameKo: name,
        mode: (mode ?? 'waystone') as (typeof REGEX_MODES)[number],
        clientLang: (lang ?? 'ko') as 'ko' | 'en',
        regex,
      });
      return (await settled(ctx)).savedRegexSlots[0] ?? null;
    },
  }),
  command({
    name: 'regex.delete',
    group: 'regex',
    summary: 'Delete a saved regex quick slot.',
    args: [{ name: 'slot', type: 'string', required: true }],
    mutates: true,
    run: ({ slot }, ctx) => {
      const store = ctx.store();
      findById(store.savedRegexSlots, slot, 'regex slot');
      store.deleteRegexQuickslot(slot);
      return { deleted: slot };
    },
  }),

  command({
    name: 'squad.server.set',
    group: 'squad',
    summary: 'Set the address of the self-hosted squad server.',
    args: [{ name: 'url', type: 'string', required: true }],
    mutates: true,
    run: ({ url }, ctx) => {
      if (!/^https?:\/\//.test(url.trim())) throw new AgentError('bad_argument', '--url must start with http:// or https://.');
      requireNoSession(ctx.store(), 'squad.server.set');
      ctx.store().setServerUrl(url);
      return { serverUrl: url.trim().replace(/\/+$/, '') };
    },
  }),
  command({
    name: 'squad.auth.open',
    group: 'squad',
    summary: 'Open or close the sign-in window, so the player types the password instead of the agent.',
    args: [{ name: 'open', type: 'boolean', help: 'default true' }],
    mutates: true,
    run: ({ open }, ctx) => {
      ctx.store().setAuthModalOpen(open ?? true);
      return { open: open ?? true };
    },
  }),
  command({
    name: 'squad.login',
    group: 'squad',
    summary: 'Sign in to the squad server. Prefer squad.auth.open, which keeps the password out of the command line.',
    args: [
      { name: 'username', type: 'string', required: true },
      { name: 'password', type: 'string', required: true },
      { name: 'url', type: 'string', help: 'server address, when it differs from the saved one' },
    ],
    mutates: true,
    run: async ({ username, password, url }, ctx) => {
      if (url !== undefined) requireNoSession(ctx.store(), 'squad.login --url');
      try {
        await ctx.store().loginSquad(username, password, url);
      } catch (err) {
        throw new AgentError('failed', `Sign-in failed: ${errorText(err)}`);
      }
      return readSection(await settled(ctx), 'squad', Date.now());
    },
  }),
  command({
    name: 'squad.register',
    group: 'squad',
    summary: 'Create an account on the squad server with an invite code.',
    args: [
      { name: 'username', type: 'string', required: true },
      { name: 'displayName', type: 'string', required: true },
      { name: 'password', type: 'string', required: true },
      { name: 'inviteCode', type: 'string', required: true },
      { name: 'starterBuild', type: 'string' },
      { name: 'url', type: 'string' },
    ],
    mutates: true,
    run: async ({ username, displayName, password, inviteCode, starterBuild, url }, ctx) => {
      const store = ctx.store();
      if (url !== undefined) requireNoSession(store, 'squad.register --url');
      try {
        await store.registerSquad({
          username,
          displayName,
          password,
          inviteCode,
          starterBuild: starterBuild ?? store.pob2State.buildName,
          serverUrlOverride: url,
        });
      } catch (err) {
        throw new AgentError('failed', `Registration failed: ${errorText(err)}`);
      }
      return readSection(await settled(ctx), 'squad', Date.now());
    },
  }),
  command({
    name: 'squad.logout',
    group: 'squad',
    summary: 'Sign out of the squad server and go back to local-only data.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      await ctx.store().logoutSquad();
      return { user: null };
    },
  }),
  command({
    name: 'squad.dataset.switch',
    group: 'squad',
    summary: 'Load another saved dataset of the signed-in player. This replaces the current app data.',
    args: [{ name: 'dataset', type: 'string', required: true }],
    mutates: true,
    run: ({ dataset }, ctx) => {
      const store = ctx.store();
      const target = findById(store.datasets, dataset, 'dataset');
      store.switchDataset(target.id);
      return { activeDatasetId: target.id, name: target.name };
    },
  }),
  command({
    name: 'squad.dataset.create',
    group: 'squad',
    summary: 'Save the current app data as a new dataset on the squad server.',
    args: [{ name: 'name', type: 'string', required: true }],
    mutates: true,
    run: async ({ name }, ctx) => {
      const store = ctx.store();
      if (!store.squadUser) throw new AgentError('bad_state', 'Sign in first (squad.auth.open or squad.login).');
      let created: boolean | undefined;
      try {
        created = await store.createNewDataset(name);
      } catch (err) {
        throw new AgentError('failed', `Could not create the dataset: ${errorText(err)}`);
      }
      if (created === false) {
        throw new AgentError('failed', 'Could not create the dataset.');
      }
      const next = await settled(ctx);
      return { activeDatasetId: next.activeDatasetId, datasets: next.datasets.map((d) => ({ id: d.id, name: d.name })) };
    },
  }),
  command({
    name: 'squad.publish',
    group: 'squad',
    summary: 'Post to the squad share board. snapshot and build default to the current build and guide.',
    args: [
      { name: 'kind', type: 'string', required: true, choices: SHARED_KINDS },
      { name: 'title', type: 'string', required: true },
      { name: 'subtitle', type: 'string' },
      { name: 'payload', type: 'json', help: 'poi: {act, zoneKo, note}. regex: {nameKo, mode, clientLang, regex}. cheat: {sheetId, note}' },
    ],
    mutates: true,
    run: async ({ kind, title, subtitle, payload }, ctx) => {
      const store = ctx.store();
      const sharedKind = kind as SquadSharedItem['kind'];
      let body: Record<string, unknown>;
      if (payload !== undefined) {
        body = requireSharedPayload(sharedKind, payload, 'publish');
      } else if (sharedKind === 'snapshot') {
        body = { pob2State: store.pob2State };
      } else if (sharedKind === 'build') {
        body = { guide: store.officialBuildGuide };
      } else {
        throw new AgentError('missing_argument', `squad.publish --kind ${sharedKind} needs --payload.`);
      }
      let published = false;
      try {
        published = (await store.publishSharedItem(sharedKind, title, subtitle ?? '', body)) !== false;
      } catch (err) {
        throw new AgentError('failed', `Could not publish: ${errorText(err)}`);
      }
      if (!published) {
        throw new AgentError('failed', 'Could not publish shared item to the squad server.');
      }
      const { payload: _payload, ...item } = (await settled(ctx)).sharedItems[0];
      return item;
    },
  }),
  command({
    name: 'squad.import',
    group: 'squad',
    summary: 'Apply an item from the squad share board to the app: a campaign note, regex, build snapshot, guide or cheat sheet note.',
    args: [{ name: 'item', type: 'string', required: true, help: 'shared item id from `state squad`' }],
    mutates: true,
    run: ({ item }, ctx) => {
      const store = ctx.store();
      const target = findById(store.sharedItems, item, 'shared item');
      requireSharedPayload(target.kind, target.payload, 'import');
      if (store.importSharedItem(target) === false) {
        throw new AgentError('failed', 'Nothing was imported: the note of that cheat sheet is full. Shorten it with cheat.note.set, then import again.');
      }
      return { imported: target.id, kind: target.kind, title: target.title };
    },
  }),
  command({
    name: 'checklist.set',
    group: 'squad',
    summary: 'Mark a launch checklist item as done or not done.',
    args: [
      { name: 'item', type: 'string', required: true, help: 'item id from `state checklist`' },
      { name: 'completed', type: 'boolean', required: true },
    ],
    mutates: true,
    run: ({ item, completed }, ctx) => {
      const store = ctx.store();
      const target = findById(store.launchChecklist, item, 'checklist item');
      if (target.completed !== completed) store.toggleLaunchCheck(target.id);
      return { id: target.id, title: target.titleKo, completed };
    },
  }),
  command({
    name: 'ai.status',
    group: 'ai',
    summary: 'Show active AI provider, subscription/API auth status, active thread, and pending proposals.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      return {
        settings: store.aiSettings,
        auth: store.aiAuthStatus,
        drawerOpen: store.aiDrawerOpen,
        connectionModalOpen: store.aiConnectionModalOpen,
        streaming: store.aiStreaming,
        activeThreadId: store.activeAiThreadId,
        threadCount: store.aiThreads.length,
        pendingProposals: store.aiProposals.filter((p) => p.status === 'pending').length,
      };
    },
  }),
  command({
    name: 'ai.provider.list',
    group: 'ai',
    summary: 'List supported AI providers and live-synced models with current readiness.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      const auth = store.aiAuthStatus;
      return {
        updatedAt: store.aiModelsUpdatedAt,
        models: store.aiModels.map((m) => ({
          ...m,
          ready:
            m.provider === 'local_coach'
              ? true
              : m.provider === 'openai_siwc'
                ? auth.openaiSiwcConnected && auth.openaiSiwcPlanUsageGranted
                : m.provider === 'openai_api'
                  ? auth.openaiApiKeySet
                  : m.provider === 'anthropic_api'
                    ? auth.anthropicApiKeySet
                    : m.provider === 'claude_cli'
                      ? auth.claudeCli.installed && auth.claudeCli.loggedIn
                      : false,
        })),
      };
    },
  }),
  command({
    name: 'ai.models.refresh',
    group: 'ai',
    summary: 'Fetch the latest live model list from connected AI providers (/v1/models).',
    args: [
      {
        name: 'provider',
        type: 'string',
        choices: ['openai_siwc', 'openai_api', 'anthropic_api', 'claude_cli', 'local_coach'],
      },
    ],
    mutates: true,
    run: async ({ provider }, ctx) => {
      const res = await ctx.store().refreshAiModels(provider as AiProviderId | undefined);
      await settled(ctx);
      return {
        updatedProviders: res.updatedProviders,
        count: res.models.length,
        models: res.models,
      };
    },
  }),
  command({
    name: 'ai.provider.select',
    group: 'ai',
    summary: 'Select AI provider, model, reasoning effort, web search mode, or context slices.',
    args: [
      { name: 'provider', type: 'string', choices: ['openai_siwc', 'openai_api', 'anthropic_api', 'claude_cli', 'local_coach'] },
      { name: 'model', type: 'string' },
      { name: 'reasoningEffort', type: 'string', choices: ['low', 'medium', 'high'] },
      { name: 'webSearchMode', type: 'string', choices: ['auto', 'on', 'off'] },
      { name: 'contextSlices', type: 'json' },
    ],
    mutates: true,
    run: async ({ provider, model, reasoningEffort, webSearchMode, contextSlices }, ctx) => {
      const patch: Record<string, unknown> = {};
      if (provider !== undefined) patch.provider = provider as AiProviderId;
      if (model !== undefined) {
        const cleaned = String(model).trim();
        if (!isValidModelId(cleaned)) {
          throw new AgentError(
            'bad_argument',
            '모델 ID는 영문·숫자·(-_.:)만 사용한 1~80자여야 하며 선행 하이픈(-)과 `::`를 쓸 수 없습니다.',
          );
        }
        patch.model = cleaned;
      }
      if (reasoningEffort !== undefined) patch.reasoningEffort = reasoningEffort as AiReasoningEffort;
      if (webSearchMode !== undefined) patch.webSearchMode = webSearchMode as AiWebSearchMode;
      if (contextSlices !== undefined) {
        patch.contextSlices = checkPatch(
          contextSlices,
          {
            buildSummary: 'boolean',
            gearAndGaps: 'boolean',
            recentDeaths: 'boolean',
            appraisedItem: 'boolean',
          },
          '--contextSlices',
        );
      }
      ctx.store().updateAiSettings(patch);
      const next = await settled(ctx);
      return next.aiSettings;
    },
  }),
  command({
    name: 'ai.auth.probe',
    group: 'ai',
    summary: 'Re-check OpenAI SIWC OAuth, OS keychain API keys, and local Claude CLI status.',
    args: [],
    run: async (_args, ctx) => ctx.store().refreshAiAuthStatus(),
  }),
  command({
    name: 'ai.auth.disconnect',
    group: 'ai',
    summary: 'Remove stored OAuth session or API key for a provider from the OS keychain.',
    args: [
      { name: 'provider', type: 'string', required: true, choices: ['openai_siwc', 'openai_api', 'anthropic_api'] },
    ],
    mutates: true,
    run: async ({ provider }, ctx) =>
      ctx.store().disconnectAiProviderAccount(provider as 'openai_siwc' | 'openai_api' | 'anthropic_api'),
  }),
  command({
    name: 'ai.drawer.toggle',
    group: 'ai',
    summary: 'Open, close, or toggle the global Ctrl+L AI Coach right slide-over drawer.',
    args: [{ name: 'open', type: 'boolean', help: 'omit to toggle' }],
    mutates: true,
    run: async ({ open }, ctx) => {
      const store = ctx.store();
      const target = typeof open === 'boolean' ? open : !store.aiDrawerOpen;
      store.setAiDrawerOpen(target);
      const next = await settled(ctx);
      return { drawerOpen: next.aiDrawerOpen };
    },
  }),
  command({
    name: 'ai.connection.open',
    group: 'ai',
    summary: 'Open or close the AI provider OAuth / API key connection modal.',
    args: [{ name: 'open', type: 'boolean', help: 'default true' }],
    mutates: true,
    run: async ({ open }, ctx) => {
      const target = typeof open === 'boolean' ? open : true;
      ctx.store().setAiConnectionModalOpen(target);
      const next = await settled(ctx);
      return { connectionModalOpen: next.aiConnectionModalOpen };
    },
  }),
  command({
    name: 'ai.thread.list',
    group: 'ai',
    summary: 'List saved AI Build Coach conversation threads.',
    args: [],
    run: (_args, ctx) => {
      const store = ctx.store();
      return {
        activeThreadId: store.activeAiThreadId,
        threads: store.aiThreads.map((t) => ({
          id: t.id,
          titleKo: t.titleKo,
          buildNameTag: t.buildNameTag,
          messageCount: t.messages.length,
          updatedAt: t.updatedAt,
        })),
      };
    },
  }),
  command({
    name: 'ai.thread.new',
    group: 'ai',
    summary: 'Create and switch to a new AI Build Coach thread.',
    args: [{ name: 'title', type: 'string' }],
    mutates: true,
    run: async ({ title }, ctx) => {
      const id = ctx.store().createAiThread(title);
      const next = await settled(ctx);
      return { id, thread: next.aiThreads.find((t) => t.id === id) ?? null };
    },
  }),
  command({
    name: 'ai.thread.select',
    group: 'ai',
    summary: 'Switch active AI Build Coach conversation thread.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().aiThreads, id, 'AI thread');
      ctx.store().selectAiThread(id);
      const next = await settled(ctx);
      return { activeThreadId: next.activeAiThreadId };
    },
  }),
  command({
    name: 'ai.thread.delete',
    group: 'ai',
    summary: 'Delete an AI Build Coach conversation thread.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().aiThreads, id, 'AI thread');
      ctx.store().deleteAiThread(id);
      const next = await settled(ctx);
      return { deleted: id, activeThreadId: next.activeAiThreadId, remaining: next.aiThreads.length };
    },
  }),
  command({
    name: 'ai.thread.export',
    group: 'ai',
    summary: 'Export an AI conversation thread as Markdown or JSON.',
    args: [
      { name: 'id', type: 'string', help: 'default active thread' },
      { name: 'format', type: 'string', choices: ['markdown', 'json'], help: 'default markdown' },
    ],
    run: ({ id, format }, ctx) => {
      const store = ctx.store();
      const targetId = id ?? store.activeAiThreadId;
      const thread = findById(store.aiThreads, targetId, 'AI thread');
      if (format === 'json') {
        return { id: thread.id, format: 'json', thread };
      }
      const lines = [
        `# ${thread.titleKo}`,
        `> 빌드: ${thread.buildNameTag} · 메시지 ${thread.messages.length}건`,
        '',
        ...thread.messages.flatMap((m) => [
          `## ${m.role === 'user' ? '유저' : 'AI 빌드 코치'}`,
          m.content,
          '',
        ]),
      ];
      return { id: thread.id, format: 'markdown', content: lines.join('\n') };
    },
  }),
  command({
    name: 'ai.ask',
    group: 'ai',
    summary: 'Send a prompt to the AI Build Coach and return assistant prose, tool traces, A2UI surfaces, and build proposals.',
    args: [
      { name: 'prompt', type: 'string', required: true },
      { name: 'openDrawer', type: 'boolean' },
    ],
    mutates: true,
    run: async ({ prompt, openDrawer }, ctx) => {
      const msg = await ctx.store().sendAiMessage(prompt, { openDrawer: Boolean(openDrawer) });
      const next = await settled(ctx);
      return {
        threadId: next.activeAiThreadId,
        message: msg,
        proposals: next.aiProposals
          .filter((p) => msg?.proposalIds.includes(p.id))
          .map(({ simulatedState: _sim, ...rest }) => rest),
      };
    },
  }),
  command({
    name: 'ai.cancel',
    group: 'ai',
    summary: 'Cancel any currently streaming AI response.',
    args: [],
    mutates: true,
    run: async (_args, ctx) => {
      ctx.store().cancelAiMessage();
      await settled(ctx);
      return { cancelled: true };
    },
  }),
  command({
    name: 'ai.proposal.list',
    group: 'ai',
    summary: 'List AI-simulated build change proposals with verified Before/After metric deltas.',
    args: [{ name: 'status', type: 'string', choices: ['pending', 'applied', 'rejected'] }],
    run: ({ status }, ctx) => {
      const list = ctx
        .store()
        .aiProposals.filter((p) => !status || p.status === status)
        .map(({ simulatedState: _sim, ...rest }) => rest);
      return { count: list.length, proposals: list };
    },
  }),
  command({
    name: 'ai.proposal.apply',
    group: 'ai',
    summary: 'Apply a verified AI build proposal in a single undoable transaction.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      const res = ctx.store().applyAiProposal(id);
      if (!res.ok) throw new AgentError('bad_state', res.errorKo ?? '제안을 적용할 수 없습니다.');
      const next = await settled(ctx);
      return { applied: id, ...buildNumbers(next) };
    },
  }),
  command({
    name: 'ai.proposal.reject',
    group: 'ai',
    summary: 'Reject a pending AI build proposal.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().aiProposals, id, 'AI proposal');
      ctx.store().rejectAiProposal(id);
      await settled(ctx);
      return { rejected: id };
    },
  }),
  command({
    name: 'ai.proposal.delete',
    group: 'ai',
    summary: 'Delete one AI proposal record and its preview/chat references without undoing applied build changes.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      const proposal = findById(ctx.store().aiProposals, id, 'AI proposal');
      const res = ctx.store().deleteAiProposal(id);
      if (!res.ok) throw new AgentError('bad_state', res.errorKo ?? '제안을 삭제할 수 없습니다.');
      const next = await settled(ctx);
      if (next.aiProposals.some((candidate) => candidate.id === id)) {
        throw new AgentError('failed', 'The AI proposal was not removed.');
      }
      return {
        deleted: id,
        status: proposal.status,
        buildChangesPreserved: true,
        hadAppliedChanges: proposal.status === 'applied',
      };
    },
  }),
  command({
    name: 'ai.proposal.rebase',
    group: 'ai',
    summary: 'Re-simulate an AI build proposal against the current build state so stale sibling proposals can be compared or applied cleanly.',
    args: [{ name: 'id', type: 'string', required: true }],
    mutates: true,
    run: async ({ id }, ctx) => {
      findById(ctx.store().aiProposals, id, 'AI proposal');
      const res = await ctx.store().rebaseAiProposal(id);
      if (!res.ok) throw new AgentError('bad_state', res.errorKo ?? '제안을 재계산할 수 없습니다.');
      const next = await settled(ctx);
      const updated = next.aiProposals.find((p) => p.id === id);
      return {
        rebased: id,
        deltas: updated?.deltas ?? [],
        changesKo: updated?.changesKo ?? [],
      };
    },
  }),
  command({
    name: 'ai.proposal.preview',
    group: 'ai',
    summary: 'Highlight an AI build proposal on the passive tree preview overlay, or clear preview when omitted.',
    args: [{ name: 'id', type: 'string', help: 'AI proposal id, omit to clear preview' }],
    mutates: true,
    run: async ({ id }, ctx) => {
      if (id) findById(ctx.store().aiProposals, id, 'AI proposal');
      ctx.store().setPreviewAiProposalId(id ?? null);
      const next = await settled(ctx);
      return { previewProposalId: next.previewAiProposalId };
    },
  }),
  command({
    name: 'ai.tool.list',
    group: 'ai',
    summary: 'List curated read/compute/proposal/A2UI PoE 2 tools exposed over the MCP sandbox bridge.',
    args: [],
    run: () => ({
      count: AI_TOOL_DEFS.length,
      tools: AI_TOOL_DEFS,
    }),
  }),
  command({
    name: 'ai.tool.exec',
    group: 'ai',
    summary: 'Execute one allowlisted read/compute/proposal PoE 2 MCP tool (used by wl mcp-bridge and automation).',
    args: [
      { name: 'name', type: 'string', required: true, choices: AI_TOOL_DEFS.map((t) => t.name) },
      { name: 'args', type: 'json' },
    ],
    mutates: true,
    run: async ({ name, args }, ctx) => {
      const parsedArgs =
        args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
      const res = await ctx.store().executeAiToolCommand(name, parsedArgs);
      if (res.proposalId || (res.a2uiSurfaceCount ?? 0) > 0) {
        await settled(ctx);
      }
      return res;
    },
  }),
  command({
    name: 'ai.a2ui.dispatch',
    group: 'ai',
    summary: 'Dispatch a whitelisted A2UI v1.0 @call action (applyProposal, jumpToTreeNode, saveRegexQuickslot, submitFormReply, etc.).',
    args: [
      { name: 'surfaceId', type: 'string', required: true },
      { name: 'fn', type: 'string', required: true, choices: [...ALLOWED_A2UI_ACTIONS] },
      { name: 'args', type: 'json' },
    ],
    mutates: true,
    run: async ({ surfaceId, fn, args }, ctx) => {
      const resolvedArgs =
        args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
      const res = await ctx.store().dispatchA2uiAction({
        surfaceId,
        call: { function: fn as A2uiActionFunction, arguments: resolvedArgs },
        resolvedArgs,
      });
      await settled(ctx);
      return res;
    },
  }),
];

function parseIdList(value: unknown): string[] {
  if (value === undefined) return [];
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value) && value.every((id) => typeof id === 'string')) return value;
  throw new AgentError('bad_argument', '--ids must be a list of option ids such as ["ws-pen","ws-burn"] or ws-pen,ws-burn.');
}

export const COMMANDS_BY_NAME = new Map(AGENT_COMMANDS.map((cmd) => [cmd.name, cmd]));

type StoreActionName = {
  [K in keyof AppStore]-?: AppStore[K] extends (...args: never[]) => unknown ? K : never;
}[keyof AppStore];

/** Exhaustive AppStore action -> CLI command map (checked by tsc). */
export const STORE_ACTION_COMMANDS: Record<StoreActionName, string | { notExposed: string }> = {
  setActiveView: 'view.set',
  setCommandSubTab: 'view.set',
  setCampaignSubTab: 'view.set',
  setBuildSubTab: 'view.set',
  setReforgeSubTab: 'view.set',
  toggleCompactHud: 'hud.set',
  loadDemoData: { notExposed: 'UI demo data toggle for first-time players exploring the app.' },
  clearDemoData: { notExposed: 'UI demo data reset for first-time players exploring the app.' },
  setServerUrl: 'squad.server.set',
  setAuthModalOpen: 'squad.auth.open',
  loginSquad: 'squad.login',
  registerSquad: 'squad.register',
  logoutSquad: 'squad.logout',
  createSquadRoom: { notExposed: 'UI party room creation control for multi-room squad hosting.' },
  joinSquadRoom: { notExposed: 'UI party room join control for multi-room squad hosting.' },
  syncSquadProgressFromClient: { notExposed: 'User-initiated opt-in button syncing Client.txt act/level to squad profile.' },
  dismissPublicShare: { notExposed: 'UI banner dismiss control for /b/<id> public share viewer.' },
  createPublicShortLink: { notExposed: 'User-initiated UI button publishing a public /b/<id> share snapshot.' },
  switchDataset: 'squad.dataset.switch',
  createNewDataset: 'squad.dataset.create',
  deleteDataset: { notExposed: 'Destructive UI cloud profile deletion requires explicit confirmation in AuthModal.' },
  publishSharedItem: 'squad.publish',
  importSharedItem: 'squad.import',
  setClientLogPath: 'log.path.set',
  setBuildPlannerDir: 'build.guide.dir.set',
  refreshLocalBuildFiles: 'build.file.list',
  toggleLogWatcher: 'log.watch',
  setHideoutSoundEnabled: 'sound.set',
  dismissToast: 'toast.dismiss',
  pushToast: 'say',
  ingestLogLine: 'log.ingest',
  ingestClipboardItem: 'item.appraise',
  setFortressGoldReserve: 'gold.set',
  dispatchCommander: 'commander.dispatch',
  claimCommander: 'commander.claim',
  completeCommanderNow: 'commander.complete',
  setSelectedTradePresetId: 'trade.select',
  updateTradePreset: 'trade.preset.update',
  toggleTradeLedgerEntry: { notExposed: 'UI confirm/exclude toggle for local Client.txt trade whisper profit ledger.' },
  removeTradeLedgerEntry: { notExposed: 'UI row delete control for local Client.txt trade whisper profit ledger.' },
  clearTradeLedger: { notExposed: 'UI session reset control for local Client.txt trade whisper profit ledger.' },
  addManualTradeLedgerEntry: { notExposed: 'UI manual trade entry form for local profit ledger.' },
  setSelectedBuildId: 'reforge.build.set',
  setSelectedBloodvial: 'reforge.bloodvial.set',
  setActiveItemText: 'item.appraise',
  setMarkedModId: 'reforge.mod.mark',
  refreshMarketRates: 'market.refresh',
  setCraftExchange: 'market.craft-prices',
  addListingCandidate: { notExposed: 'The player records an observed quote in their local listing collection.' },
  addListingCandidates: { notExposed: 'The player imports a batch of observed quotes in the trade panel.' },
  removeListingCandidate: { notExposed: 'The player manages their local listing collection in the trade panel.' },
  addPriceAlert: 'market.alert.add',
  deletePriceAlert: 'market.alert.delete',
  toggleCampaignStep: 'campaign.step.set',
  updateCampaignNote: 'campaign.note.set',
  addCustomPoiStep: 'campaign.poi.add',
  correctCampaignSessionSplit: { notExposed: 'UI-only manual correction for a persisted read-only Client.txt campaign split.' },
  setMapRunPlan: { notExposed: 'UI-only next-run cost and strategy preset editor.' },
  setMapRunPlanPresets: { notExposed: 'UI-only persistent named next-run strategy presets.' },
  updateMapRun: { notExposed: 'UI-only editor for per-run costs, loot and session notes.' },
  addManualMapRun: { notExposed: 'UI-only explicit creation of a manual map ledger run.' },
  deleteMapRun: { notExposed: 'UI-only explicit deletion of a manual map ledger run.' },
  addDeathLog: 'death.add',
  updateDeathLog: 'death.update',
  deleteDeathLog: 'death.delete',
  saveDeathRegexSlot: 'death.regex.save',
  setCheatSheetId: 'cheat.open',
  setCheatNote: 'cheat.note.set',
  toggleCheatPin: 'cheat.pin',
  toggleBuildTag: 'build.profile.set',
  togglePassiveNode: { notExposed: 'Belongs to the earlier small tree, which no screen shows.' },
  setBuildCalc: { notExposed: 'Belongs to the earlier calculator, which no screen shows.' },
  getCurrentPob2State: 'state',
  pob2BundleForState: { notExposed: 'Internal version-aware runtime selection for saved-build previews.' },
  setPob2PassiveVariantChoice: { notExposed: 'UI selection for versioned passive choice effects.' },
  setPob2State: 'build.set',
  setPob2ClassAndAscendancy: 'build.class.set',
  allocatePob2PassivePath: 'build.node.allocate',
  unallocatePob2PassiveNode: 'build.node.unallocate',
  resetPob2PassiveTree: 'build.tree.reset',
  socketPob2Jewel: 'build.jewel.socket',
  setPob2TimelessOverride: { notExposed: 'Engine state action for PoE 2 Timeless Jewels; UI and CLI commands follow in PR 2.' },
  updatePob2SkillSetup: 'build.skill.update',
  addPob2SkillSetup: 'build.skill.add',
  duplicatePob2SkillSetup: 'build.skill.duplicate',
  reorderPob2SkillSetup: 'build.skill.reorder',
  deletePob2SkillSetup: 'build.skill.delete',
  setPob2ActiveWeaponSet: 'build.gear.weaponset.set',
  updatePob2GearSlot: 'build.gear.update',
  socketPob2GearRune: 'build.gear.rune',
  equipPastedItemToGearSlot: 'build.gear.equip',
  updatePob2Flask: 'build.flask.update',
  updatePob2Charm: 'build.charm.update',
  addPob2StashItem: 'build.gear.stash.add',
  equipPob2StashItem: 'build.gear.stash.equip',
  deletePob2StashItem: 'build.gear.stash.delete',
  savePob2GearSet: 'build.gear.set.save',
  switchPob2GearSet: 'build.gear.set.switch',
  deletePob2GearSet: 'build.gear.set.delete',
  allocatePob2WeaponSetNode: 'build.tree.weaponset.allocate',
  unallocatePob2WeaponSetNode: 'build.tree.weaponset.unallocate',
  clearPob2WeaponSetNodes: 'build.tree.weaponset.clear',
  setPob2AnointedNode: 'build.tree.anoint.set',
  savePob2TreeSpec: 'build.tree.spec.save',
  switchPob2TreeSpec: 'build.tree.spec.switch',
  deletePob2TreeSpec: 'build.tree.spec.delete',
  togglePob2AtlasNode: 'build.atlas.toggle',
  resetPob2AtlasTree: 'build.atlas.reset',
  exportPob2ShareCode: 'build.code.export',
  importPob2ShareCode: 'build.code.import',
  applyBuildPreset: 'build.preset.apply',
  saveCurrentBuildToVault: 'build.vault.save',
  overwriteSavedBuild: 'build.vault.overwrite',
  canCreateBuildInVault: { notExposed: 'UI preflight helper checking vault capacity before exiting demo mode' },
  createBlankBuildInVault: 'build.vault.new',
  loadSavedBuildFromVault: 'build.vault.load',
  duplicateSavedBuildInVault: 'build.vault.duplicate',
  deleteSavedBuildFromVault: 'build.vault.delete',
  setPob2CompareFromVault: 'build.compare.set',
  updateDisplayPrefs: 'ui.prefs.set',
  undoPob2Build: 'build.undo',
  redoPob2Build: 'build.redo',
  restorePob2History: 'build.history.restore',
  setPob2CompareFromCode: 'build.compare.set',
  setPob2CompareFromPreset: 'build.compare.set',
  setPob2CompareFromProposal: 'build.compare.set',
  pinPob2CompareFromCurrent: 'build.compare.set',
  clearPob2Compare: 'build.compare.clear',
  setPob2Notes: 'build.notes.set',
  updatePob2Config: 'build.config.set',
  setPobConfigValues: 'build.pob.config.set',
  setPob2AttributeNodeChoice: 'build.node.attribute',
  equipPobItemText: 'build.gear.equip-text',
  setOfficialBuildGuide: 'build.guide.set',
  saveOfficialBuildToDisk: 'build.guide.save',
  loadLocalBuildFile: 'build.file.read',
  saveRegexQuickslot: 'regex.save',
  deleteRegexQuickslot: 'regex.delete',
  toggleLaunchCheck: 'checklist.set',
  setAiDrawerOpen: 'ai.drawer.toggle',
  setAiConnectionModalOpen: 'ai.connection.open',
  updateAiSettings: 'ai.provider.select',
  refreshAiAuthStatus: 'ai.auth.probe',
  refreshAiModels: 'ai.models.refresh',
  loginAiOpenAiSiwc: {
    notExposed: 'Interactive OpenAI Sign in with ChatGPT OAuth requires explicit browser consent by the user.',
  },
  saveAiProviderApiKey: {
    notExposed: 'API keys are saved directly into the OS keychain via the desktop connection modal and never sent over the local CLI.',
  },
  disconnectAiProviderAccount: 'ai.auth.disconnect',
  createAiThread: 'ai.thread.new',
  selectAiThread: 'ai.thread.select',
  deleteAiThread: 'ai.thread.delete',
  sendAiMessage: 'ai.ask',
  cancelAiMessage: 'ai.cancel',
  applyAiProposal: 'ai.proposal.apply',
  rejectAiProposal: 'ai.proposal.reject',
  deleteAiProposal: 'ai.proposal.delete',
  rebaseAiProposal: 'ai.proposal.rebase',
  setPreviewAiProposalId: 'ai.proposal.preview',
  updateA2uiSurfaceDataModel: {
    notExposed: 'UI-only local draft sync for interactive A2UI form controls before dispatching an action.',
  },
  executeAiToolCommand: 'ai.tool.exec',
  dispatchA2uiAction: 'ai.a2ui.dispatch',
};
