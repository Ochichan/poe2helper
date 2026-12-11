import type {
  A2uiActionFunction,
  A2uiCallSpec,
  A2uiCatalogId,
  A2uiComponentNode,
  A2uiComponentType,
  A2uiEnvelope,
  A2uiSurfaceState,
} from './types';

export const MAX_A2UI_COMPONENTS_PER_SURFACE = 80;
export const MAX_A2UI_RENDER_DEPTH = 12;

export const ALLOWED_A2UI_COMPONENTS = new Set<A2uiComponentType>([
  'Column',
  'Row',
  'Card',
  'Text',
  'Badge',
  'Divider',
  'MetricGrid',
  'Table',
  'Alert',
  'Button',
  'TextField',
  'Select',
  'ChoiceChips',
  'Toggle',
  'Slider',
  'BuildDiffCard',
  'BuildAuditCard',
  'PassiveNodeCard',
  'SkillLinkCard',
  'TradeSearchCard',
  'RegexCopyCard',
  'CheatsheetAlertCard',
]);

export const ALLOWED_A2UI_ACTIONS = new Set<A2uiActionFunction>([
  'applyProposal',
  'rejectProposal',
  'deleteProposal',
  'rebaseProposal',
  'compareProposal',
  'previewProposalOnTree',
  'undoLastBuildChange',
  'jumpToTreeNode',
  'navigateView',
  'copyText',
  'saveRegexQuickslot',
  'openOfficialTradeUrl',
  'submitFormReply',
  'askFollowUp',
]);

const A2UI_COMPONENT_ALIASES: Record<
  string,
  { type: A2uiComponentType; defaultProps?: Record<string, unknown> }
> = {
  MultipleChoice: { type: 'ChoiceChips' },
  MultiSelect: { type: 'ChoiceChips', defaultProps: { multiple: true } },
  RadioGroup: { type: 'ChoiceChips' },
  SegmentedControl: { type: 'ChoiceChips' },
  CheckBox: { type: 'Toggle' },
  Checkbox: { type: 'Toggle' },
  Switch: { type: 'Toggle' },
  Dropdown: { type: 'Select' },
  TextInput: { type: 'TextField' },
  Input: { type: 'TextField' },
  Stack: { type: 'Column' },
  VStack: { type: 'Column' },
  Form: { type: 'Column' },
  Section: { type: 'Column' },
  Box: { type: 'Column' },
  HStack: { type: 'Row' },
  Heading: { type: 'Text', defaultProps: { variant: 'title' } },
};

const COMPONENT_META_KEYS = new Set([
  'id',
  '@catalogId',
  'catalogId',
  'componentType',
  'component',
  'type',
  'children',
  'child',
  'properties',
  'props',
  'weight',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isSurfaceRenderable(surface: A2uiSurfaceState): boolean {
  return Boolean(surface.ready && surface.components[surface.rootId]);
}

export function parseJsonPointer(pointer: string): string[] {
  const clean = pointer.startsWith('@path:') ? pointer.slice('@path:'.length) : pointer;
  if (!clean || clean === '/') return [];
  const trimmed = clean.startsWith('/') ? clean.slice(1) : clean;
  return trimmed.split('/').map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));
}

export function getByJsonPointer(root: Record<string, unknown>, pointer: string): unknown {
  const segs = parseJsonPointer(pointer);
  let cur: unknown = root;
  for (const seg of segs) {
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else if (isRecord(cur)) {
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
      cur = cur[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function parseArrayIndex(seg: string): number | null {
  if (!/^(0|[1-9]\d*)$/.test(seg)) return null;
  const idx = Number(seg);
  return Number.isSafeInteger(idx) && idx >= 0 && idx < 10_000 ? idx : null;
}

/** Immutable copy-on-write JSON Pointer setter (array-safe and guarded against prototype pollution). */
export function setByJsonPointer(
  root: Record<string, unknown>,
  pointer: string,
  value: unknown,
): Record<string, unknown> {
  const segs = parseJsonPointer(pointer);
  if (segs.length === 0) {
    return isRecord(value) ? { ...value } : root;
  }
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  if (segs.some((s) => forbidden.has(s))) return root;

  const clone = structuredClone(root);
  let cur: unknown = clone;
  for (let i = 0; i < segs.length - 1; i++) {
    const key = segs[i];
    const nextSeg = segs[i + 1];
    const nextWantsArray = parseArrayIndex(nextSeg) !== null || nextSeg === '-';
    if (Array.isArray(cur)) {
      const idx = parseArrayIndex(key);
      if (idx === null) return root;
      const existing = cur[idx];
      if (!Array.isArray(existing) && !isRecord(existing)) {
        cur[idx] = nextWantsArray ? [] : {};
      }
      cur = cur[idx];
    } else if (isRecord(cur)) {
      const existing = cur[key];
      if (!Array.isArray(existing) && !isRecord(existing)) {
        cur[key] = nextWantsArray ? [] : {};
      }
      cur = cur[key];
    } else {
      return root;
    }
  }

  const last = segs[segs.length - 1];
  if (Array.isArray(cur)) {
    if (last === '-') {
      cur.push(value);
    } else {
      const idx = parseArrayIndex(last);
      if (idx === null) return root;
      cur[idx] = value;
    }
  } else if (isRecord(cur)) {
    cur[last] = value;
  } else {
    return root;
  }
  return clone;
}

function isA2uiBoundValueObject(obj: Record<string, unknown>): boolean {
  const keys = Object.keys(obj);
  if (keys.length === 0 || keys.length > 2) return false;
  return keys.every(
    (k) =>
      k === 'path' ||
      k === 'literalString' ||
      k === 'literalNumber' ||
      k === 'literalBoolean' ||
      k === 'literalArray',
  );
}

export function extractBindPointer(rawProps: Record<string, unknown> | undefined, fallback: string): string {
  if (!rawProps) return fallback;
  const candidates = [rawProps.value, rawProps.selections, rawProps.checked];
  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.startsWith('@path:')) {
      return cand;
    }
    if (isRecord(cand) && typeof cand.path === 'string' && cand.path.trim()) {
      return cand.path.trim();
    }
  }
  for (const key of ['bindPath', 'path', 'dataBinding'] as const) {
    const val = rawProps[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return fallback;
}

export function resolveA2uiValue(value: unknown, dataModel: Record<string, unknown>, depth = 0): unknown {
  if (depth > 8) return value;
  if (typeof value === 'string' && value.startsWith('@path:')) {
    return getByJsonPointer(dataModel, value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveA2uiValue(item, dataModel, depth + 1));
  }
  if (isRecord(value)) {
    if (isA2uiBoundValueObject(value)) {
      const literalFallback =
        typeof value.literalString === 'string'
          ? value.literalString
          : typeof value.literalNumber === 'number'
            ? value.literalNumber
            : typeof value.literalBoolean === 'boolean'
              ? value.literalBoolean
              : Array.isArray(value.literalArray)
                ? resolveA2uiValue(value.literalArray, dataModel, depth + 1)
                : undefined;
      if (typeof value.path === 'string' && value.path.trim()) {
        const resolved = getByJsonPointer(dataModel, value.path);
        return resolved !== undefined ? resolved : literalFallback;
      }
      if (literalFallback !== undefined) {
        return literalFallback;
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = resolveA2uiValue(v, dataModel, depth + 1);
    }
    return out;
  }
  return value;
}

export function extractCallSpec(properties?: Record<string, unknown>): A2uiCallSpec | null {
  if (!properties) return null;
  const raw = properties['@call'] ?? properties.action ?? properties.onClick;
  if (!isRecord(raw)) return null;
  const fn = raw.function ?? raw.name ?? raw.type;
  if (typeof fn !== 'string' || !ALLOWED_A2UI_ACTIONS.has(fn as A2uiActionFunction)) {
    return null;
  }
  let args: Record<string, unknown> = {};
  if (isRecord(raw.arguments)) {
    args = raw.arguments;
  } else if (isRecord(raw.args)) {
    args = raw.args;
  } else if (isRecord(raw.context)) {
    args = raw.context;
  } else if (Array.isArray(raw.context)) {
    const mapped: Record<string, unknown> = {};
    for (const item of raw.context) {
      if (isRecord(item) && typeof item.key === 'string' && item.key.trim()) {
        mapped[item.key.trim()] = item.value;
      }
    }
    args = mapped;
  }
  return {
    function: fn as A2uiActionFunction,
    arguments: args,
  };
}

function parseA2uiValueMapEntry(entry: Record<string, unknown>): unknown {
  if ('valueString' in entry && typeof entry.valueString === 'string') return entry.valueString;
  if ('valueNumber' in entry && typeof entry.valueNumber === 'number') return entry.valueNumber;
  if ('valueBoolean' in entry && typeof entry.valueBoolean === 'boolean') return entry.valueBoolean;
  if ('valueMap' in entry && Array.isArray(entry.valueMap)) return parseA2uiValueMapArray(entry.valueMap);
  if ('valueArray' in entry && Array.isArray(entry.valueArray)) {
    return entry.valueArray.map((item) => (isRecord(item) ? parseA2uiValueMapEntry(item) : item));
  }
  if ('value' in entry) return entry.value;
  return undefined;
}

function parseA2uiValueMapArray(entries: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  for (const item of entries) {
    if (!isRecord(item) || typeof item.key !== 'string') continue;
    const key = item.key.trim();
    if (!key || forbidden.has(key)) continue;
    out[key] = parseA2uiValueMapEntry(item);
  }
  return out;
}

function resolveCatalogIds(raw: unknown): A2uiCatalogId[] {
  if (Array.isArray(raw)) {
    const valid = raw.filter((id): id is A2uiCatalogId => id === 'basic' || id === 'wraeclast-poe2');
    if (valid.length > 0) return valid;
  }
  return ['basic', 'wraeclast-poe2'];
}

function resolveComponentTypeAndProps(raw: Record<string, unknown>): {
  componentType: string;
  properties: Record<string, unknown> | undefined;
  embeddedChildren: unknown;
} {
  let rawType = '';
  let explicitProps: Record<string, unknown> | undefined;

  if (typeof raw.componentType === 'string' && raw.componentType.trim()) {
    rawType = raw.componentType.trim();
  } else if (typeof raw.component === 'string' && raw.component.trim()) {
    rawType = raw.component.trim();
  } else if (isRecord(raw.component)) {
    // Official A2UI v0.8 component format: { id, component: { Card: { title, child } } }
    const keys = Object.keys(raw.component);
    if (keys.length > 0) {
      rawType = keys[0].trim();
      const body = raw.component[keys[0]];
      if (isRecord(body)) {
        explicitProps = { ...body };
      }
    }
  } else if (typeof raw.type === 'string' && raw.type.trim()) {
    rawType = raw.type.trim();
  }

  if (!explicitProps) {
    if (isRecord(raw.properties)) {
      explicitProps = { ...raw.properties };
    } else if (isRecord(raw.props)) {
      explicitProps = { ...raw.props };
    }
  }

  // Merge flat A2UI v0.9/v1.0 component properties placed directly on the node.
  const flatExtras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!COMPONENT_META_KEYS.has(k)) {
      flatExtras[k] = v;
    }
  }
  let mergedProps: Record<string, unknown> | undefined =
    explicitProps || Object.keys(flatExtras).length > 0
      ? { ...flatExtras, ...(explicitProps ?? {}) }
      : undefined;

  let embeddedChildren: unknown = undefined;
  if (mergedProps) {
    if ('children' in mergedProps && raw.children === undefined) {
      embeddedChildren = mergedProps.children;
      delete mergedProps.children;
    } else if ('child' in mergedProps && raw.child === undefined && raw.children === undefined) {
      embeddedChildren = mergedProps.child;
      delete mergedProps.child;
    }
    if (Object.keys(mergedProps).length === 0) {
      mergedProps = undefined;
    }
  }

  const alias = A2UI_COMPONENT_ALIASES[rawType];
  if (alias) {
    rawType = alias.type;
    if (alias.defaultProps) {
      mergedProps = { ...alias.defaultProps, ...(mergedProps ?? {}) };
    }
  }

  return { componentType: rawType, properties: mergedProps, embeddedChildren };
}

function collectComponentIntoMap(
  raw: unknown,
  next: Record<string, A2uiComponentNode>,
  fallbackId?: string,
  depth = 0,
): string | null {
  if (depth > MAX_A2UI_RENDER_DEPTH || !isRecord(raw)) return null;
  if (Object.keys(next).length >= MAX_A2UI_COMPONENTS_PER_SURFACE) return null;

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : (fallbackId ?? '');
  const { componentType, properties, embeddedChildren } = resolveComponentTypeAndProps(raw);
  if (!id || !componentType) return null;

  const catalogRaw = raw['@catalogId'] ?? raw.catalogId;
  const catalogId: A2uiCatalogId | undefined =
    catalogRaw === 'basic' || catalogRaw === 'wraeclast-poe2' ? catalogRaw : undefined;

  const rawChildrenSource =
    raw.children !== undefined
      ? raw.children
      : raw.child !== undefined
        ? raw.child
        : embeddedChildren;

  let children: string[] | undefined;
  const pushChildSource = (entry: unknown, idx: number) => {
    if (typeof entry === 'string' && entry.trim()) {
      if (!children) children = [];
      children.push(entry.trim());
    } else if (isRecord(entry)) {
      const childId = collectComponentIntoMap(entry, next, `${id}_c${idx}`, depth + 1);
      if (childId) {
        if (!children) children = [];
        children.push(childId);
      }
    }
  };

  if (Array.isArray(rawChildrenSource)) {
    rawChildrenSource.forEach((entry, idx) => pushChildSource(entry, idx));
  } else if (typeof rawChildrenSource === 'string' && rawChildrenSource.trim()) {
    children = [rawChildrenSource.trim()];
  } else if (isRecord(rawChildrenSource)) {
    if (Array.isArray(rawChildrenSource.explicitList)) {
      rawChildrenSource.explicitList.forEach((entry, idx) => pushChildSource(entry, idx));
    } else if (Array.isArray(rawChildrenSource.list)) {
      rawChildrenSource.list.forEach((entry, idx) => pushChildSource(entry, idx));
    } else {
      pushChildSource(rawChildrenSource, 0);
    }
  }

  if (Object.keys(next).length >= MAX_A2UI_COMPONENTS_PER_SURFACE && !next[id]) {
    return null;
  }

  next[id] = {
    id,
    ...(catalogId ? { '@catalogId': catalogId } : {}),
    componentType,
    ...(children && children.length > 0 ? { children } : {}),
    ...(properties ? { properties } : {}),
  };
  return id;
}

function mergeComponents(
  existing: Record<string, A2uiComponentNode>,
  incoming: unknown[],
): Record<string, A2uiComponentNode> {
  const next = { ...existing };
  for (let i = 0; i < incoming.length; i++) {
    if (Object.keys(next).length >= MAX_A2UI_COMPONENTS_PER_SURFACE) break;
    collectComponentIntoMap(incoming[i], next, undefined, 0);
  }
  return next;
}

function resolveRootId(
  compMap: Record<string, A2uiComponentNode>,
  preferredIds: Array<string | undefined>,
): string {
  for (const cand of preferredIds) {
    if (typeof cand === 'string' && cand.trim() && compMap[cand.trim()]) {
      return cand.trim();
    }
  }
  if (compMap.root) return 'root';
  const firstId = Object.keys(compMap)[0];
  if (firstId) return firstId;
  for (const cand of preferredIds) {
    if (typeof cand === 'string' && cand.trim()) return cand.trim();
  }
  return 'root';
}

function applyDataModelPatch(
  current: Record<string, unknown>,
  patch: {
    path?: unknown;
    value?: unknown;
    dataModel?: unknown;
    contents?: unknown;
  },
): Record<string, unknown> {
  const pathStr = typeof patch.path === 'string' ? patch.path.trim() : '';
  const hasSubPath = pathStr.length > 0 && pathStr !== '/';

  const parseObjectPayload = (raw: unknown): Record<string, unknown> | null => {
    if (isRecord(raw)) return structuredClone(raw);
    if (Array.isArray(raw)) {
      const parsed = parseA2uiValueMapArray(raw);
      return Object.keys(parsed).length > 0 ? parsed : null;
    }
    return null;
  };

  if (hasSubPath) {
    if (patch.value !== undefined) {
      const val = Array.isArray(patch.value) && patch.value.every((v) => isRecord(v) && 'key' in v)
        ? parseA2uiValueMapArray(patch.value)
        : patch.value;
      return setByJsonPointer(current, pathStr, val);
    }
    const obj = parseObjectPayload(patch.contents) ?? parseObjectPayload(patch.dataModel);
    if (obj) {
      return setByJsonPointer(current, pathStr, obj);
    }
    return current;
  }

  const rootPatch =
    parseObjectPayload(patch.dataModel) ??
    parseObjectPayload(patch.contents) ??
    parseObjectPayload(patch.value);
  if (rootPatch) {
    return { ...current, ...rootPatch };
  }
  return current;
}

export type A2uiAppliedOpKind =
  | 'createSurface'
  | 'updateComponents'
  | 'updateDataModel'
  | 'deleteSurface'
  | 'surfaceUpdate'
  | 'dataModelUpdate'
  | 'beginRendering';

export interface A2uiAppliedOp {
  kind: A2uiAppliedOpKind;
  surfaceId: string;
}

function applyA2uiEnvelopeWithOps(
  surfaces: readonly A2uiSurfaceState[],
  envelope: A2uiEnvelope | Record<string, unknown>,
): { surfaces: A2uiSurfaceState[]; ops: A2uiAppliedOp[] } {
  if (!isRecord(envelope)) return { surfaces: [...surfaces], ops: [] };
  const env = envelope as A2uiEnvelope;
  const version =
    typeof env.protocolVersion === 'string'
      ? env.protocolVersion
      : typeof env.version === 'string'
        ? env.version
        : '1.0';
  const next = [...surfaces];
  const ops: A2uiAppliedOp[] = [];

  const upsert = (id: string, updater: (prev: A2uiSurfaceState | null) => A2uiSurfaceState | null) => {
    const idx = next.findIndex((s) => s.surfaceId === id);
    const updated = updater(idx >= 0 ? next[idx] : null);
    if (updated === null) {
      if (idx >= 0) next.splice(idx, 1);
    } else if (idx >= 0) {
      next[idx] = updated;
    } else {
      next.push(updated);
    }
  };

  const applyCreateSurface = (msg: Record<string, unknown>, ver: string) => {
    const sid = typeof msg.surfaceId === 'string' ? msg.surfaceId.trim() : '';
    if (!sid) return;
    ops.push({ kind: 'createSurface', surfaceId: sid });
    const componentsList = Array.isArray(msg.components) ? msg.components : [];
    const compMap = mergeComponents({}, componentsList);
    const explicitRoot =
      typeof msg.rootId === 'string' && msg.rootId.trim()
        ? msg.rootId.trim()
        : typeof msg.root === 'string' && msg.root.trim()
          ? msg.root.trim()
          : undefined;
    upsert(sid, (prev) => {
      const mergedComps = Object.keys(compMap).length > 0 ? compMap : (prev?.components ?? {});
      const rootId = resolveRootId(mergedComps, [explicitRoot, prev?.rootId]);
      const baseData = prev?.dataModel ?? {};
      const nextData = applyDataModelPatch(baseData, {
        dataModel: msg.dataModel,
        contents: msg.contents,
      });
      return {
        surfaceId: sid,
        protocolVersion: ver,
        rootId,
        supportedCatalogIds: resolveCatalogIds(msg.supportedCatalogIds),
        components: mergedComps,
        dataModel: nextData,
        ready: Object.keys(mergedComps).length > 0 && Boolean(mergedComps[rootId]),
      };
    });
  };

  const applyUpdateComponents = (
    msg: Record<string, unknown>,
    ver: string,
    markReadyWhenPopulated: boolean,
    opKind: 'updateComponents' | 'surfaceUpdate',
  ) => {
    const sid = typeof msg.surfaceId === 'string' ? msg.surfaceId.trim() : '';
    if (!sid) return;
    ops.push({ kind: opKind, surfaceId: sid });
    const explicitRoot =
      typeof msg.rootId === 'string' && msg.rootId.trim()
        ? msg.rootId.trim()
        : typeof msg.root === 'string' && msg.root.trim()
          ? msg.root.trim()
          : undefined;
    upsert(sid, (prev) => {
      const compMap = mergeComponents(
        prev?.components ?? {},
        Array.isArray(msg.components) ? msg.components : [],
      );
      const rootId = resolveRootId(compMap, [explicitRoot, prev?.rootId]);
      const hasRenderableRoot = Object.keys(compMap).length > 0 && Boolean(compMap[rootId]);
      return {
        surfaceId: sid,
        protocolVersion: prev?.protocolVersion ?? ver,
        rootId,
        supportedCatalogIds: prev?.supportedCatalogIds ?? ['basic', 'wraeclast-poe2'],
        components: compMap,
        dataModel: prev?.dataModel ?? {},
        ready: Boolean(prev?.ready) || (markReadyWhenPopulated && hasRenderableRoot),
      };
    });
  };

  const applyUpdateDataModel = (
    msg: Record<string, unknown>,
    ver: string,
    opKind: 'updateDataModel' | 'dataModelUpdate',
  ) => {
    const sid = typeof msg.surfaceId === 'string' ? msg.surfaceId.trim() : '';
    if (!sid) return;
    ops.push({ kind: opKind, surfaceId: sid });
    upsert(sid, (prev) => {
      const base: A2uiSurfaceState = prev ?? {
        surfaceId: sid,
        protocolVersion: ver,
        rootId: 'root',
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components: {},
        dataModel: {},
        ready: false,
      };
      const dataModel = applyDataModelPatch(base.dataModel, {
        path: msg.path,
        value: msg.value,
        dataModel: msg.dataModel,
        contents: msg.contents,
      });
      return { ...base, dataModel };
    });
  };

  const applyDeleteSurface = (msg: Record<string, unknown>) => {
    const sid = typeof msg.surfaceId === 'string' ? msg.surfaceId.trim() : '';
    if (!sid) return;
    ops.push({ kind: 'deleteSurface', surfaceId: sid });
    upsert(sid, () => null);
  };

  // 1) Wrapped v1.0 (`agent_to_renderer`) or flat top-level v1.0 (`type: 'createSurface' | ...`)
  const v1Msg =
    env.agent_to_renderer && isRecord(env.agent_to_renderer)
      ? (env.agent_to_renderer as Record<string, unknown>)
      : typeof env.type === 'string' && typeof env.surfaceId === 'string'
        ? (env as unknown as Record<string, unknown>)
        : null;

  if (v1Msg) {
    if (v1Msg.type === 'createSurface') {
      applyCreateSurface(v1Msg, version);
      return { surfaces: next, ops };
    }
    if (v1Msg.type === 'updateComponents') {
      applyUpdateComponents(v1Msg, version, true, 'updateComponents');
      return { surfaces: next, ops };
    }
    if (v1Msg.type === 'updateDataModel') {
      applyUpdateDataModel(v1Msg, version, 'updateDataModel');
      return { surfaces: next, ops };
    }
    if (v1Msg.type === 'deleteSurface') {
      applyDeleteSurface(v1Msg);
      return { surfaces: next, ops };
    }
  }

  // 2) Official A2UI v0.9/v1.0 keyed envelopes (`createSurface`, `updateComponents`, `updateDataModel`)
  if (env.createSurface && isRecord(env.createSurface)) {
    applyCreateSurface(env.createSurface as Record<string, unknown>, version);
  }
  if (env.updateComponents && isRecord(env.updateComponents)) {
    applyUpdateComponents(env.updateComponents as Record<string, unknown>, version, true, 'updateComponents');
  }
  if (env.updateDataModel && isRecord(env.updateDataModel)) {
    applyUpdateDataModel(env.updateDataModel as Record<string, unknown>, version, 'updateDataModel');
  }

  // 3) Official A2UI v0.8 keyed envelopes (`surfaceUpdate`, `dataModelUpdate`, `beginRendering`)
  if (env.surfaceUpdate && isRecord(env.surfaceUpdate)) {
    applyUpdateComponents(env.surfaceUpdate as Record<string, unknown>, '0.8', false, 'surfaceUpdate');
  }
  if (env.dataModelUpdate && isRecord(env.dataModelUpdate)) {
    applyUpdateDataModel(env.dataModelUpdate as Record<string, unknown>, '0.8', 'dataModelUpdate');
  }
  if (env.beginRendering && isRecord(env.beginRendering) && typeof env.beginRendering.surfaceId === 'string') {
    const sid = env.beginRendering.surfaceId.trim();
    if (sid) {
      ops.push({ kind: 'beginRendering', surfaceId: sid });
      const explicitRoot =
        typeof env.beginRendering.root === 'string' && env.beginRendering.root.trim()
          ? env.beginRendering.root.trim()
          : typeof env.beginRendering.rootId === 'string' && env.beginRendering.rootId.trim()
            ? env.beginRendering.rootId.trim()
            : undefined;
      upsert(sid, (prev) => {
        if (!prev) return null;
        const rootId = resolveRootId(prev.components, [explicitRoot, prev.rootId]);
        return {
          ...prev,
          rootId,
          ready: Object.keys(prev.components).length > 0 && Boolean(prev.components[rootId]),
        };
      });
    }
  }

  if (env.deleteSurface && isRecord(env.deleteSurface)) {
    applyDeleteSurface(env.deleteSurface as Record<string, unknown>);
  }

  return { surfaces: next, ops };
}

export function applyA2uiEnvelope(
  surfaces: readonly A2uiSurfaceState[],
  envelope: A2uiEnvelope | Record<string, unknown>,
): A2uiSurfaceState[] {
  return applyA2uiEnvelopeWithOps(surfaces, envelope).surfaces;
}

function applyA2uiEnvelopesWithOps(
  surfaces: readonly A2uiSurfaceState[],
  envelopes: readonly unknown[],
): { surfaces: A2uiSurfaceState[]; ops: A2uiAppliedOp[] } {
  let acc = [...surfaces];
  const ops: A2uiAppliedOp[] = [];
  for (const rawItem of envelopes) {
    let item = rawItem;
    if (typeof item === 'string') {
      try {
        item = JSON.parse(item);
      } catch {
        continue;
      }
    }
    if (isRecord(item)) {
      const step = applyA2uiEnvelopeWithOps(acc, item);
      acc = step.surfaces;
      ops.push(...step.ops);
    }
  }

  // Finalize any batch surface that received components (e.g. v0.8 surfaceUpdate without beginRendering).
  const finalized = acc.map((surface) => {
    if (surface.ready && surface.components[surface.rootId]) return surface;
    const keys = Object.keys(surface.components);
    if (keys.length === 0) return surface;
    const rootId = resolveRootId(surface.components, [surface.rootId]);
    return surface.components[rootId] ? { ...surface, rootId, ready: true } : surface;
  });

  return { surfaces: finalized, ops };
}

export function applyA2uiEnvelopes(
  surfaces: readonly A2uiSurfaceState[],
  envelopes: readonly unknown[],
): A2uiSurfaceState[] {
  return applyA2uiEnvelopesWithOps(surfaces, envelopes).surfaces;
}

export interface A2uiBatchInspection {
  ops: A2uiAppliedOp[];
  recognizedCount: number;
  mountedSurfaces: A2uiSurfaceState[];
  failedRenderSurfaceIds: string[];
  targetSurfaceIds: string[];
}

export function inspectA2uiEnvelopeBatch(envelopes: readonly unknown[]): A2uiBatchInspection {
  const { surfaces, ops } = applyA2uiEnvelopesWithOps([], envelopes);
  const targetSurfaceIds = new Set<string>();
  const pendingRenderSurfaceIds = new Set<string>();

  for (const op of ops) {
    targetSurfaceIds.add(op.surfaceId);
    if (op.kind === 'createSurface' || op.kind === 'updateComponents' || op.kind === 'surfaceUpdate') {
      pendingRenderSurfaceIds.add(op.surfaceId);
    } else if (op.kind === 'deleteSurface') {
      // Only exempt a render op for the exact surface deleted after it in the same batch.
      pendingRenderSurfaceIds.delete(op.surfaceId);
    }
  }

  const mountedSurfaces = surfaces.filter(isSurfaceRenderable);
  const mountedIds = new Set(mountedSurfaces.map((s) => s.surfaceId));
  const failedRenderSurfaceIds = [...pendingRenderSurfaceIds].filter((sid) => !mountedIds.has(sid));

  return {
    ops,
    recognizedCount: ops.length,
    mountedSurfaces,
    failedRenderSurfaceIds,
    targetSurfaceIds: [...targetSurfaceIds],
  };
}

export function extractA2uiFromMarkdown(markdown: string): {
  cleanText: string;
  envelopes: A2uiEnvelope[];
} {
  const envelopes: A2uiEnvelope[] = [];
  const cleanText = markdown
    .replace(/```a2ui\s*\n([\s\S]*?)```/gi, (_full, body: string) => {
      const trimmed = body.trim();
      if (!trimmed) return '';
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (isRecord(item)) envelopes.push(item as A2uiEnvelope);
          }
        } else if (isRecord(parsed)) {
          envelopes.push(parsed as A2uiEnvelope);
        }
        return '';
      } catch {
        for (const line of trimmed.split('\n')) {
          const l = line.trim();
          if (!l) continue;
          try {
            const parsed = JSON.parse(l);
            if (isRecord(parsed)) envelopes.push(parsed as A2uiEnvelope);
          } catch {
          }
        }
        return '';
      }
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, envelopes };
}
