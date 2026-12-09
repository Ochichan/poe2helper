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
  'PassiveNodeCard',
  'SkillLinkCard',
  'TradeSearchCard',
  'RegexCopyCard',
  'CheatsheetAlertCard',
]);

export const ALLOWED_A2UI_ACTIONS = new Set<A2uiActionFunction>([
  'applyProposal',
  'rejectProposal',
  'undoLastBuildChange',
  'jumpToTreeNode',
  'navigateView',
  'copyText',
  'saveRegexQuickslot',
  'openOfficialTradeUrl',
  'submitFormReply',
  'askFollowUp',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parses RFC 6901 JSON Pointer (`/a/b/0`) into path segments. */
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

/** Resolves `@path:/...` values recursively against a surface's `dataModel`. */
export function resolveA2uiValue(value: unknown, dataModel: Record<string, unknown>, depth = 0): unknown {
  if (depth > 8) return value;
  if (typeof value === 'string' && value.startsWith('@path:')) {
    return getByJsonPointer(dataModel, value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveA2uiValue(item, dataModel, depth + 1));
  }
  if (isRecord(value)) {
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
  const raw = properties['@call'] ?? properties.action;
  if (!isRecord(raw)) return null;
  const fn = raw.function ?? raw.name;
  if (typeof fn !== 'string' || !ALLOWED_A2UI_ACTIONS.has(fn as A2uiActionFunction)) {
    return null;
  }
  const args = isRecord(raw.arguments) ? raw.arguments : isRecord(raw.context) ? raw.context : {};
  return {
    function: fn as A2uiActionFunction,
    arguments: args,
  };
}

function normalizeComponent(raw: unknown): A2uiComponentNode | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const componentType =
    typeof raw.componentType === 'string'
      ? raw.componentType.trim()
      : typeof raw.component === 'string'
        ? raw.component.trim()
        : '';
  if (!id || !componentType) return null;

  const catalogRaw = raw['@catalogId'];
  const catalogId: A2uiCatalogId | undefined =
    catalogRaw === 'basic' || catalogRaw === 'wraeclast-poe2' ? catalogRaw : undefined;
  const children = Array.isArray(raw.children)
    ? raw.children.filter((c): c is string => typeof c === 'string')
    : undefined;
  const properties = isRecord(raw.properties)
    ? raw.properties
    : isRecord(raw.props)
      ? raw.props
      : undefined;

  return {
    id,
    ...(catalogId ? { '@catalogId': catalogId } : {}),
    componentType,
    ...(children ? { children } : {}),
    ...(properties ? { properties } : {}),
  };
}

function mergeComponents(
  existing: Record<string, A2uiComponentNode>,
  incoming: unknown[],
): Record<string, A2uiComponentNode> {
  const next = { ...existing };
  for (const raw of incoming) {
    if (Object.keys(next).length >= MAX_A2UI_COMPONENTS_PER_SURFACE) break;
    const norm = normalizeComponent(raw);
    if (norm) next[norm.id] = norm;
  }
  return next;
}

/**
 * Pure reducer that applies an A2UI v1.0 (or v0.8/v0.9) message envelope to an array of surfaces.
 */
export function applyA2uiEnvelope(
  surfaces: readonly A2uiSurfaceState[],
  envelope: A2uiEnvelope | Record<string, unknown>,
): A2uiSurfaceState[] {
  if (!isRecord(envelope)) return [...surfaces];
  const env = envelope as A2uiEnvelope;
  const version = typeof env.protocolVersion === 'string' ? env.protocolVersion : '1.0';
  const next = [...surfaces];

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

  // A2UI v1.0 envelope
  if (env.agent_to_renderer && isRecord(env.agent_to_renderer)) {
    const msg = env.agent_to_renderer;
    if (msg.type === 'createSurface' && typeof msg.surfaceId === 'string' && msg.surfaceId.trim()) {
      const componentsList = Array.isArray(msg.components) ? msg.components : [];
      const compMap = mergeComponents({}, componentsList);
      const firstId = Object.keys(compMap)[0] ?? 'root';
      const rootId = typeof msg.rootId === 'string' && compMap[msg.rootId] ? msg.rootId : compMap.root ? 'root' : firstId;
      upsert(msg.surfaceId, () => ({
        surfaceId: msg.surfaceId,
        protocolVersion: version,
        rootId,
        supportedCatalogIds: Array.isArray(msg.supportedCatalogIds) && msg.supportedCatalogIds.length > 0
          ? msg.supportedCatalogIds
          : ['basic', 'wraeclast-poe2'],
        components: compMap,
        dataModel: isRecord(msg.dataModel) ? structuredClone(msg.dataModel) : {},
        ready: Object.keys(compMap).length > 0,
      }));
      return next;
    }

    if (msg.type === 'updateComponents' && typeof msg.surfaceId === 'string') {
      upsert(msg.surfaceId, (prev) => {
        const compMap = mergeComponents(prev?.components ?? {}, Array.isArray(msg.components) ? msg.components : []);
        const firstId = Object.keys(compMap)[0] ?? 'root';
        const rootId = prev?.rootId && compMap[prev.rootId] ? prev.rootId : compMap.root ? 'root' : firstId;
        return {
          surfaceId: msg.surfaceId,
          protocolVersion: prev?.protocolVersion ?? version,
          rootId,
          supportedCatalogIds: prev?.supportedCatalogIds ?? ['basic', 'wraeclast-poe2'],
          components: compMap,
          dataModel: prev?.dataModel ?? {},
          ready: prev?.ready ?? Object.keys(compMap).length > 0,
        };
      });
      return next;
    }

    if (msg.type === 'updateDataModel' && typeof msg.surfaceId === 'string') {
      upsert(msg.surfaceId, (prev) => {
        if (!prev) return null;
        let dataModel = prev.dataModel;
        if (typeof msg.path === 'string' && msg.path.trim()) {
          dataModel = setByJsonPointer(dataModel, msg.path, msg.value);
        } else if (isRecord(msg.dataModel)) {
          dataModel = { ...dataModel, ...structuredClone(msg.dataModel) };
        }
        return { ...prev, dataModel };
      });
      return next;
    }

    if (msg.type === 'deleteSurface' && typeof msg.surfaceId === 'string') {
      upsert(msg.surfaceId, () => null);
      return next;
    }
  }

  // v0.8 / v0.9 backward compatibility: surfaceUpdate / dataModelUpdate / beginRendering / deleteSurface
  if (env.surfaceUpdate && isRecord(env.surfaceUpdate) && typeof env.surfaceUpdate.surfaceId === 'string') {
    const sid = env.surfaceUpdate.surfaceId;
    upsert(sid, (prev) => {
      const compMap = mergeComponents(
        prev?.components ?? {},
        Array.isArray(env.surfaceUpdate?.components) ? env.surfaceUpdate.components : [],
      );
      const firstId = Object.keys(compMap)[0] ?? 'root';
      return {
        surfaceId: sid,
        protocolVersion: prev?.protocolVersion ?? '0.8',
        rootId: prev?.rootId ?? (compMap.root ? 'root' : firstId),
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components: compMap,
        dataModel: prev?.dataModel ?? {},
        ready: prev?.ready ?? false,
      };
    });
  }

  if (env.dataModelUpdate && isRecord(env.dataModelUpdate) && typeof env.dataModelUpdate.surfaceId === 'string') {
    const sid = env.dataModelUpdate.surfaceId;
    upsert(sid, (prev) => {
      const base: A2uiSurfaceState = prev ?? {
        surfaceId: sid,
        protocolVersion: '0.8',
        rootId: 'root',
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components: {},
        dataModel: {},
        ready: false,
      };
      let dataModel = base.dataModel;
      if (typeof env.dataModelUpdate?.path === 'string' && env.dataModelUpdate.path.trim()) {
        dataModel = setByJsonPointer(dataModel, env.dataModelUpdate.path, env.dataModelUpdate.value);
      } else if (isRecord(env.dataModelUpdate?.contents)) {
        dataModel = { ...dataModel, ...structuredClone(env.dataModelUpdate.contents) };
      }
      return { ...base, dataModel };
    });
  }

  if (env.beginRendering && isRecord(env.beginRendering) && typeof env.beginRendering.surfaceId === 'string') {
    const sid = env.beginRendering.surfaceId;
    upsert(sid, (prev) =>
      prev
        ? {
            ...prev,
            rootId: typeof env.beginRendering?.root === 'string' ? env.beginRendering.root : prev.rootId,
            ready: true,
          }
        : null,
    );
  }

  if (env.deleteSurface && isRecord(env.deleteSurface) && typeof env.deleteSurface.surfaceId === 'string') {
    upsert(env.deleteSurface.surfaceId, () => null);
  }

  return next;
}

export function applyA2uiEnvelopes(
  surfaces: readonly A2uiSurfaceState[],
  envelopes: readonly unknown[],
): A2uiSurfaceState[] {
  let acc = [...surfaces];
  for (const item of envelopes) {
    if (isRecord(item)) {
      acc = applyA2uiEnvelope(acc, item);
    }
  }
  return acc;
}

/**
 * Extracts fenced ```a2ui ... ``` JSON or JSONL blocks from assistant markdown text,
 * returning cleaned markdown and parsed A2UI envelopes.
 */
export function extractA2uiFromMarkdown(markdown: string): {
  cleanText: string;
  envelopes: A2uiEnvelope[];
} {
  const envelopes: A2uiEnvelope[] = [];
  const cleanText = markdown
    .replace(/```a2ui\s*\n([\s\S]*?)```/gi, (_full, body: string) => {
      const trimmed = body.trim();
      if (!trimmed) return '';
      // Try full JSON (object or array) first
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
        // Fallback: JSONL line-by-line
        for (const line of trimmed.split('\n')) {
          const l = line.trim();
          if (!l) continue;
          try {
            const parsed = JSON.parse(l);
            if (isRecord(parsed)) envelopes.push(parsed as A2uiEnvelope);
          } catch {
            // ignore malformed lines
          }
        }
        return '';
      }
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, envelopes };
}
