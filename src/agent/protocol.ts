import type { AppStore } from '../store/useAppStore';
import type { AgentEventLog } from './eventLog';

export type ArgType = 'string' | 'number' | 'boolean' | 'json';

export interface ArgSpec {
  name: string;
  type: ArgType;
  required?: boolean;
  help?: string;
  choices?: readonly string[];
}

export interface AgentRequest {
  command?: unknown;
  args?: unknown;
  positional?: unknown;
}

export type AgentReply =
  | { ok: true; result: unknown; retry?: true }
  | { ok: false; error: { code: string; message: string } };

/** A failure the caller can act on. `code` is stable; `message` says how to fix the call. */
export class AgentError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface AgentContext {
  /** The store from the latest render. Read it again after `settle()` to see an action's effect. */
  store(): AppStore;
  /** Resolves once React has rendered the state changes made so far. */
  settle(): Promise<void>;
  events: AgentEventLog;
}

type ValueOf<T extends ArgType> = T extends 'string'
  ? string
  : T extends 'number'
    ? number
    : T extends 'boolean'
      ? boolean
      : unknown;

export type ArgsOf<S extends readonly ArgSpec[]> = {
  [A in S[number] as A['name']]: A extends { required: true } ? ValueOf<A['type']> : ValueOf<A['type']> | undefined;
};

export interface AgentCommand {
  name: string;
  group: string;
  summary: string;
  args: readonly ArgSpec[];
  /** True when the command changes app state. Read-only commands never do. */
  mutates: boolean;
  /** With `--wait`, the caller asks again while this returns true for the result. */
  pendingWhen?: (result: unknown) => boolean;
  run(args: Record<string, unknown>, ctx: AgentContext): unknown;
}

/** Declares a command. The handler's `args` type follows from the argument specs. */
export function command<const S extends readonly ArgSpec[]>(def: {
  name: string;
  group: string;
  summary: string;
  args: S;
  mutates?: boolean;
  pendingWhen?: (result: unknown) => boolean;
  run(args: ArgsOf<S>, ctx: AgentContext): unknown;
}): AgentCommand {
  return {
    name: def.name,
    group: def.group,
    summary: def.summary,
    args: def.args,
    mutates: def.mutates ?? false,
    pendingWhen: def.pendingWhen,
    run: (args, ctx) => def.run(args as ArgsOf<S>, ctx),
  };
}

function coerce(spec: ArgSpec, value: unknown): unknown {
  const fail = (expected: string) =>
    new AgentError('bad_argument', `--${spec.name} must be ${expected}, got ${JSON.stringify(value)}`);

  switch (spec.type) {
    case 'string': {
      if (typeof value === 'string') return value;
      if (typeof value === 'number') return String(value);
      // A flag written without a value arrives as `true`; that is a missing value, not the text "true".
      throw fail('text');
    }
    case 'number': {
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
      throw fail('a number');
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string') {
        const lower = value.trim().toLowerCase();
        if (['true', '1', 'on', 'yes'].includes(lower)) return true;
        if (['false', '0', 'off', 'no'].includes(lower)) return false;
      }
      throw fail('true or false');
    }
    case 'json': {
      // Text that is not JSON stays text: some commands also accept a short form such as "a,b".
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
  }
}

/** Maps a request's named and positional values onto a command's argument specs and validates them. */
export function resolveArgs(cmd: AgentCommand, request: AgentRequest): Record<string, unknown> {
  const named =
    request.args && typeof request.args === 'object' && !Array.isArray(request.args)
      ? (request.args as Record<string, unknown>)
      : {};
  const positional = Array.isArray(request.positional) ? request.positional : [];
  const usage = `Arguments of ${cmd.name}: ${cmd.args.map((a) => `--${a.name}${a.required ? '' : '?'}`).join(' ') || '(none)'}`;

  for (const key of Object.keys(named)) {
    if (!cmd.args.some((a) => a.name === key)) {
      throw new AgentError('unknown_argument', `${cmd.name} has no argument --${key}. ${usage}`);
    }
  }

  const free = cmd.args.filter((a) => !(a.name in named));
  if (positional.length > free.length) {
    throw new AgentError('too_many_arguments', `${cmd.name} got ${positional.length - free.length} value(s) too many. ${usage}`);
  }

  const raw: Record<string, unknown> = { ...named };
  positional.forEach((value, index) => {
    raw[free[index].name] = value;
  });

  const resolved: Record<string, unknown> = {};
  for (const spec of cmd.args) {
    const value = raw[spec.name];
    if (value === undefined || value === null) {
      if (spec.required) throw new AgentError('missing_argument', `${cmd.name} needs --${spec.name}. ${usage}`);
      continue;
    }
    const coerced = coerce(spec, value);
    if (spec.choices && !spec.choices.includes(coerced as string)) {
      throw new AgentError('bad_argument', `--${spec.name} must be one of: ${spec.choices.join(', ')}`);
    }
    resolved[spec.name] = coerced;
  }
  return resolved;
}

export type FieldKind = 'string' | 'number' | 'boolean' | 'string[]' | 'json';

/**
 * Checks a partial update sent by an agent against the fields it may change, so a typo or a
 * wrong type is reported instead of being written into saved state.
 */
export function checkPatch<T extends object>(
  patch: unknown,
  allowed: { [K in keyof T]?: FieldKind },
  label: string,
): Partial<T> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new AgentError('bad_argument', `${label} must be a JSON object such as {"${Object.keys(allowed)[0]}": ...}`);
  }
  const kinds = allowed as Record<string, FieldKind | undefined>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const kind = kinds[key];
    if (!kind) {
      throw new AgentError('bad_argument', `${label} cannot change "${key}". Allowed fields: ${Object.keys(allowed).join(', ')}`);
    }
    const valid =
      kind === 'json' ||
      (kind === 'string[]'
        ? Array.isArray(value) && value.every((item) => typeof item === 'string')
        : kind === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : typeof value === kind);
    if (!valid) {
      throw new AgentError('bad_argument', `${label}.${key} must be ${kind === 'string[]' ? 'an array of text' : `a ${kind}`}`);
    }
    out[key] = value;
  }
  return out as Partial<T>;
}
