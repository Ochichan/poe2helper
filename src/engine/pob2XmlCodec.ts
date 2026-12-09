import { createInitialPob2State } from '../data/pob2Defaults';
import { GEAR_SLOT_LABELS_KO, extractPoe2ItemNumbers } from '../data/poe2ItemCatalog';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { GearSlotId, Pob2BuildState, SkillLinkSetup } from '../types/pob2';
import { isCompleteBuildState } from './buildStateGuard';
import { decodePob2BuildCode } from './pob2Engine';

const SLOT_TO_POB_NAME: Record<GearSlotId, string> = {
  weapon: 'Weapon 1',
  offhand: 'Weapon 2',
  helmet: 'Helmet',
  body_armour: 'Body Armour',
  gloves: 'Gloves',
  boots: 'Boots',
  amulet: 'Amulet',
  ring_1: 'Ring 1',
  ring_2: 'Ring 2',
  belt: 'Belt',
};

const POB_NAME_TO_SLOT: Record<string, GearSlotId> = {
  'weapon 1': 'weapon',
  'weapon 2': 'offhand',
  helmet: 'helmet',
  'body armour': 'body_armour',
  gloves: 'gloves',
  boots: 'boots',
  amulet: 'amulet',
  'ring 1': 'ring_1',
  'ring 2': 'ring_2',
  belt: 'belt',
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(text: string): string {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

/**
 * Exports a Wraeclast Ledger build state into standard Path of Building 2 XML format.
 */
export function exportPob2Xml(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): string {
  const activeIdx = Math.max(
    1,
    state.skills.findIndex((s) => s.id === state.activeSkillSetupId) + 1,
  );
  const nodesCsv = state.allocatedNodeIds.filter((id) => /^\d+$/.test(id)).join(',');
  const ws1Csv = (state.weaponSetNodes?.set1 ?? []).filter((id) => /^\d+$/.test(id)).join(',');
  const ws2Csv = (state.weaponSetNodes?.set2 ?? []).filter((id) => /^\d+$/.test(id)).join(',');

  const skillXml = state.skills
    .map((setup) => {
      const act = bundle?.gems.activeSkills.find((g) => g.id === setup.activeSkillId);
      const actName = act?.name ?? setup.activeSkillId;
      const disabled = new Set(setup.disabledSupportIndices ?? []);
      const gemsXml = [
        `      <Gem nameSpec="${escapeXml(actName)}" skillId="${escapeXml(setup.activeSkillId)}" level="${setup.gemLevel}" quality="${setup.quality}" enabled="${setup.enabled ? 'true' : 'false'}" count="${setup.count ?? 1}"/>`,
        ...setup.supportIds.slice(0, Math.max(0, setup.linkSockets - 1)).flatMap((sid, idx) => {
          if (!sid) return [];
          const sup = bundle?.gems.supportGems.find((g) => g.id === sid);
          const supName = sup?.name ?? sid;
          return [
            `      <Gem nameSpec="${escapeXml(supName)}" skillId="${escapeXml(sid)}" level="20" quality="0" enabled="${!disabled.has(idx) ? 'true' : 'false'}"/>`,
          ];
        }),
      ].join('\n');
      return `    <Skill enabled="${setup.enabled ? 'true' : 'false'}" label="${escapeXml(setup.nameKo)}" includeInFullDPS="${setup.includeInFullDps ? 'true' : 'false'}">\n${gemsXml}\n    </Skill>`;
    })
    .join('\n');

  const slots = Object.keys(SLOT_TO_POB_NAME) as GearSlotId[];
  const itemsXml = slots
    .map((slotId, index) => {
      const item = state.gear[slotId];
      const itemId = index + 1;
      const lines = [
        'Rarity: RARE',
        item.nameKo,
        item.baseType,
        `Item Level: ${item.itemLevel}`,
        ...(item.armour ? [`Armour: ${item.armour}`] : []),
        ...(item.evasion ? [`Evasion: ${item.evasion}`] : []),
        ...(item.energyShield ? [`Energy Shield: ${item.energyShield}`] : []),
        ...(item.physMin && item.physMax ? [`Physical Damage: ${item.physMin}-${item.physMax}`] : []),
        ...(item.attacksPerSec ? [`Attacks per Second: ${item.attacksPerSec}`] : []),
        ...(item.weaponCritPct ? [`Critical Hit Chance: ${item.weaponCritPct}%`] : []),
        ...item.modLines,
      ].join('\n');
      return `    <Item id="${itemId}">\n${escapeXml(lines)}\n    </Item>`;
    })
    .join('\n');

  const slotRefsXml = slots
    .map((slotId, index) => `      <Slot name="${SLOT_TO_POB_NAME[slotId]}" itemId="${index + 1}"/>`)
    .join('\n');

  const notesXml = state.notes ? `\n  <Notes>${escapeXml(state.notes)}</Notes>` : '';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<PathOfBuilding>',
    `  <Build level="${state.level}" targetVersion="0_1" className="${escapeXml(state.classId)}" ascendClassName="${escapeXml(state.ascendancyId)}" mainSocketGroup="${activeIdx}" buildName="${escapeXml(state.buildName)}"/>`,
    '  <Tree activeSpec="1">',
    `    <Spec title="Default" nodes="${nodesCsv}"${ws1Csv ? ` weaponSet1Nodes="${ws1Csv}"` : ''}${ws2Csv ? ` weaponSet2Nodes="${ws2Csv}"` : ''}${state.anointedNodeId ? ` anointedNode="${escapeXml(state.anointedNodeId)}"` : ''}/>`,
    '  </Tree>',
    '  <Skills>',
    skillXml,
    '  </Skills>',
    '  <Items activeItemSet="1">',
    itemsXml,
    '    <ItemSet id="1">',
    slotRefsXml,
    '    </ItemSet>',
    '  </Items>' + notesXml,
    '</PathOfBuilding>',
  ].join('\n');
}

async function compressZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  await writer.write(bytes as BufferSource);
  await writer.close();
  const chunks: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function decompressZlib(bytes: Uint8Array): Promise<Uint8Array> {
  // Quick zlib header sanity check before streaming: CMF low nibble must be 8 (deflate) and (CMF*256+FLG)%31===0.
  if (bytes.length < 2 || (bytes[0] & 0x0f) !== 8 || ((bytes[0] << 8) | bytes[1]) % 31 !== 0) {
    throw new Error('Invalid zlib header');
  }
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(bytes as BufferSource)
    .then(() => writer.close())
    .catch(() => {
      // Errors are surfaced cleanly by the reader side below.
    });
  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
  } finally {
    await writePromise;
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const b64 = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Encodes a build state into a standard PoB2 / pobb.in deflate+base64url code.
 */
export async function encodePob2XmlCode(state: Pob2BuildState, bundle?: LoadedPob2Bundle | null): Promise<string> {
  const xml = exportPob2Xml(state, bundle);
  const compressed = await compressZlib(new TextEncoder().encode(xml));
  return bytesToBase64Url(compressed);
}

function readAttr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
  return m ? unescapeXml(m[1]) : null;
}

/**
 * Parses Path of Building 2 XML into a complete Wraeclast Ledger `Pob2BuildState`.
 */
export function parsePob2Xml(xml: string, bundle?: LoadedPob2Bundle | null): Pob2BuildState | null {
  if (!/<PathOfBuilding\b/i.test(xml)) return null;

  const base = createInitialPob2State();
  const buildTag = xml.match(/<Build\b[^>]*>/i)?.[0] ?? '';
  const rawClass = readAttr(buildTag, 'className') ?? base.classId;
  const rawAsc = readAttr(buildTag, 'ascendClassName') ?? '';
  const rawLevel = Number(readAttr(buildTag, 'level') ?? base.level);
  const rawBuildName = readAttr(buildTag, 'buildName');
  const mainGroupIdx = Math.max(1, Number(readAttr(buildTag, 'mainSocketGroup') ?? 1));

  // Match class & ascendancy against tree data when loaded
  let classId = rawClass;
  let ascendancyId = rawAsc;
  if (bundle) {
    const cls =
      bundle.tree.classes.find(
        (c) => c.id.toLowerCase() === rawClass.toLowerCase() || c.name.toLowerCase() === rawClass.toLowerCase(),
      ) ?? bundle.tree.classes[0];
    classId = cls.id;
    const asc = cls.ascendancies.find(
      (a) => a.id.toLowerCase() === rawAsc.toLowerCase() || a.name.toLowerCase() === rawAsc.toLowerCase(),
    );
    ascendancyId = asc?.id ?? cls.ascendancies[0]?.id ?? '';
  }

  // Tree spec
  const specTag = xml.match(/<Spec\b[^>]*>/i)?.[0] ?? '';
  const nodesRaw = readAttr(specTag, 'nodes') ?? '';
  const parsedNodes = nodesRaw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && (!bundle || Boolean(bundle.tree.nodes[s])));
  const ws1Raw = (readAttr(specTag, 'weaponSet1Nodes') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 24);
  const ws2Raw = (readAttr(specTag, 'weaponSet2Nodes') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 24);
  const anointedRaw = readAttr(specTag, 'anointedNode');

  // Skills
  const skillBlocks = [...xml.matchAll(/<Skill\b([^>]*)>([\s\S]*?)<\/Skill>/gi)];
  const parsedSkills: SkillLinkSetup[] = [];
  for (let i = 0; i < skillBlocks.length; i++) {
    const attrs = skillBlocks[i][1];
    const body = skillBlocks[i][2];
    const enabled = readAttr(attrs, 'enabled') !== 'false';
    const label = readAttr(attrs, 'label') ?? '';
    const includeInFullDps = readAttr(attrs, 'includeInFullDPS') === 'true';
    const gemTags = [...body.matchAll(/<Gem\b[^>]*>/gi)].map((m) => m[0]);
    if (gemTags.length === 0) continue;

    let activeSkillId: string | null = null;
    let activeGemLevel = 20;
    let activeQuality = 0;
    let count = 1;
    const supportIds: string[] = [];
    const disabledSupportIndices: number[] = [];

    for (const gemTag of gemTags) {
      const nameSpec = readAttr(gemTag, 'nameSpec') ?? '';
      const skillIdAttr = readAttr(gemTag, 'skillId') ?? '';
      const gemEnabled = readAttr(gemTag, 'enabled') !== 'false';
      const gemLevel = Math.max(1, Math.min(40, Number(readAttr(gemTag, 'level') ?? 20) || 20));
      const quality = Math.max(0, Math.min(40, Number(readAttr(gemTag, 'quality') ?? 0) || 0));
      const gemCount = Math.max(1, Math.min(50, Number(readAttr(gemTag, 'count') ?? 1) || 1));

      const matchedSupport = bundle?.gems.supportGems.find(
        (g) =>
          g.id === skillIdAttr ||
          g.name.toLowerCase() === nameSpec.toLowerCase() ||
          g.nameKo.toLowerCase() === nameSpec.toLowerCase(),
      );
      if (matchedSupport) {
        const supIdx = supportIds.length;
        if (supIdx < 5) {
          supportIds.push(matchedSupport.id);
          if (!gemEnabled) disabledSupportIndices.push(supIdx);
        }
        continue;
      }

      const matchedActive = bundle?.gems.activeSkills.find(
        (g) =>
          g.id === skillIdAttr ||
          g.name.toLowerCase() === nameSpec.toLowerCase() ||
          g.nameKo.toLowerCase() === nameSpec.toLowerCase(),
      );
      if (matchedActive && !activeSkillId) {
        activeSkillId = matchedActive.id;
        activeGemLevel = gemLevel;
        activeQuality = quality;
        count = gemCount;
      } else if (!activeSkillId && skillIdAttr) {
        activeSkillId = skillIdAttr;
        activeGemLevel = gemLevel;
        activeQuality = quality;
        count = gemCount;
      }
    }

    if (!activeSkillId) continue;
    const linkSockets = Math.max(2, Math.min(6, supportIds.length + 1)) as 2 | 3 | 4 | 5 | 6;
    parsedSkills.push({
      id: `sk-pob-${i + 1}`,
      nameKo: label || bundle?.gems.activeSkills.find((g) => g.id === activeSkillId)?.nameKo || activeSkillId,
      activeSkillId,
      gemLevel: activeGemLevel,
      quality: activeQuality,
      linkSockets,
      supportIds,
      enabled,
      includeInFullDps: includeInFullDps || undefined,
      disabledSupportIndices: disabledSupportIndices.length > 0 ? disabledSupportIndices : undefined,
      count: count > 1 ? count : undefined,
    });
  }

  // Items
  const itemTextById = new Map<string, string>();
  for (const m of xml.matchAll(/<Item\b[^>]*\bid="(\d+)"[^>]*>([\s\S]*?)<\/Item>/gi)) {
    itemTextById.set(m[1], unescapeXml(m[2]).trim());
  }
  const gear = structuredClone(base.gear);
  for (const m of xml.matchAll(/<Slot\b[^>]*>/gi)) {
    const tag = m[0];
    const slotName = (readAttr(tag, 'name') ?? '').toLowerCase();
    const itemId = readAttr(tag, 'itemId') ?? '';
    const slotId = POB_NAME_TO_SLOT[slotName];
    if (!slotId || !itemId || itemId === '0') continue;
    const rawItem = itemTextById.get(itemId);
    if (!rawItem) continue;
    const lines = rawItem
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const nonMeta = lines.filter(
      (l) =>
        !/^(Rarity|Unique ID|Item Level|LevelReq|Implicits|Quality|Sockets|Armour|Evasion|Energy Shield|Physical Damage|Elemental Damage|Attacks per Second|Critical Hit Chance|ArmourBasePercentile|EvasionBasePercentile|EnergyShieldBasePercentile|Radius|Crafted|Prefix|Suffix)\b/i.test(
          l,
        ),
    );
    const nameKo = nonMeta[0] ?? gear[slotId].nameKo;
    const baseType = nonMeta[1] ?? gear[slotId].baseType;
    const modLines = nonMeta.slice(2);
    const ilvlM = rawItem.match(/Item Level:\s*(\d+)/i);
    const socketsM = rawItem.match(/^Sockets:\s*(.+)$/im);
    const parsedSockets = socketsM ? (socketsM[1].match(/[SRGBW]/gi) ?? []).length : 0;
    const nums = extractPoe2ItemNumbers(rawItem);
    gear[slotId] = {
      slotId,
      slotKo: GEAR_SLOT_LABELS_KO[slotId],
      runeSlotKeys: [...gear[slotId].runeSlotKeys],
      nameKo,
      baseType,
      itemLevel: ilvlM ? Number(ilvlM[1]) : 80,
      ...(slotId === 'weapon'
        ? {
            physMin: nums.physMin ?? 0,
            physMax: nums.physMax ?? 0,
            eleMin: nums.eleMin ?? 0,
            eleMax: nums.eleMax ?? 0,
          }
        : {
            physMin: nums.physMin,
            physMax: nums.physMax,
            eleMin: nums.eleMin,
            eleMax: nums.eleMax,
          }),
      attacksPerSec: nums.attacksPerSec,
      weaponCritPct: nums.weaponCritPct,
      armour: nums.armour,
      evasion: nums.evasion,
      energyShield: nums.energyShield,
      runicWard: nums.runicWard,
      spirit: nums.spirit,
      maxSockets: parsedSockets,
      socketedIds: [],
      modLines,
    };
  }

  const notesM = xml.match(/<Notes>([\s\S]*?)<\/Notes>/i);
  const notes = notesM ? unescapeXml(notesM[1]).trim().slice(0, 20000) : undefined;

  const finalSkills = parsedSkills.length > 0 ? parsedSkills : base.skills;
  const activeSkillSetupId = finalSkills[Math.min(mainGroupIdx - 1, finalSkills.length - 1)]?.id ?? finalSkills[0].id;

  const state: Pob2BuildState = {
    ...base,
    buildName: rawBuildName?.trim() || `PoB2 가져온 빌드 (${ascendancyId || classId})`,
    classId,
    ascendancyId,
    level: Number.isFinite(rawLevel) ? Math.max(1, Math.min(100, Math.round(rawLevel))) : 84,
    allocatedNodeIds: parsedNodes,
    socketedJewels: {},
    gear,
    skills: finalSkills,
    activeSkillSetupId,
    ...(notes ? { notes } : {}),
    ...(ws1Raw.length > 0 || ws2Raw.length > 0 ? { weaponSetNodes: { set1: ws1Raw, set2: ws2Raw } } : {}),
    ...(anointedRaw ? { anointedNodeId: anointedRaw } : {}),
  };

  return isCompleteBuildState(state) ? state : null;
}

/**
 * Universal build code importer: accepts WLP2: share codes, raw PoB2 XML, or PoB2 deflate+base64 codes.
 */
export async function importUniversalBuildCode(
  input: string,
  bundle?: LoadedPob2Bundle | null,
): Promise<{ format: 'wlp2' | 'pob2_xml' | 'pob2_code'; state: Pob2BuildState } | null> {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('WLP2:')) {
    const decoded = decodePob2BuildCode(trimmed);
    if (isCompleteBuildState(decoded)) return { format: 'wlp2', state: decoded };
    return null;
  }

  if (trimmed.startsWith('<')) {
    const parsed = parsePob2Xml(trimmed, bundle);
    return parsed ? { format: 'pob2_xml', state: parsed } : null;
  }

  // Try PoB2 zlib-deflated base64url code
  try {
    const rawBytes = base64UrlToBytes(trimmed);
    const inflated = await decompressZlib(rawBytes);
    const xml = new TextDecoder().decode(inflated);
    const parsed = parsePob2Xml(xml, bundle);
    return parsed ? { format: 'pob2_code', state: parsed } : null;
  } catch {
    return null;
  }
}
