#!/usr/bin/env node
/**
 * Builds the Lua 5.4 (wasmoon WASM) PoB2 web bundle from the pinned desktop bundle
 * (`src-tauri/pob2/pob2-bundle.bin`) + `sandbox-web.lua` + `bridge.lua` + `wl/*.lua`.
 *
 * Transpiles ONLY LuaJIT compound assignments (`+=`, `-=`, `*=`, `/=`, `%=`, `..=`)
 * using a Lua string/comment-aware lexer so all 1,278 PoB2 files parse cleanly in Lua 5.4
 * without altering runtime semantics.
 *
 * Outputs:
 *   - public/data/pob2/pob2-web-bundle.bin (gzipped WLPK1 container)
 *   - public/data/pob2/web-manifest.json (pinned commit + sha256 + transpilation stats)
 *
 * Usage:
 *   node scripts/build-pob2-web-bundle.mjs
 *   node scripts/build-pob2-web-bundle.mjs --verify
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const pob2Dir = path.join(root, 'src-tauri', 'pob2');
const pinPath = path.join(pob2Dir, 'PIN.json');
const srcBundlePath = path.join(pob2Dir, 'pob2-bundle.bin');
const outDir = path.join(root, 'public', 'data', 'pob2');
const outBundlePath = path.join(outDir, 'pob2-web-bundle.bin');
const outManifestPath = path.join(outDir, 'web-manifest.json');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function unpackWLPK1(gzBuf) {
  const raw = zlib.gunzipSync(gzBuf);
  if (raw.subarray(0, 6).toString('ascii') !== 'WLPK1\n') {
    throw new Error('Invalid WLPK1 container magic');
  }
  const count = raw.readUInt32LE(6);
  let off = 10;
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const plen = raw.readUInt16LE(off);
    off += 2;
    const p = raw.subarray(off, off + plen).toString('utf8');
    off += plen;
    const dlen = raw.readUInt32LE(off);
    off += 4;
    const data = Buffer.from(raw.subarray(off, off + dlen));
    off += dlen;
    entries.push({ path: p, data });
  }
  return entries;
}

function packWLPK1(entries) {
  const parts = [Buffer.from('WLPK1\n', 'ascii')];
  const count = Buffer.alloc(4);
  count.writeUInt32LE(entries.length);
  parts.push(count);
  for (const e of entries) {
    const pBuf = Buffer.from(e.path, 'utf8');
    const plen = Buffer.alloc(2);
    plen.writeUInt16LE(pBuf.length);
    const dlen = Buffer.alloc(4);
    dlen.writeUInt32LE(e.data.length);
    parts.push(plen, pBuf, dlen, e.data);
  }
  return Buffer.concat(parts);
}

/**
 * Lexes Lua source into raw segments so compound-assignment rewriting never touches
 * strings (`'...'`, `"..."`, `[=[...]=]`) or comments (`--...`, `--[=[...]=]`).
 */
function tokenizeLua(src) {
  const tokens = [];
  const n = src.length;
  let i = 0;

  const readLongBracket = (start) => {
    if (src[start] !== '[') return -1;
    let eq = 0;
    let j = start + 1;
    while (j < n && src[j] === '=') {
      eq += 1;
      j += 1;
    }
    if (src[j] !== '[') return -1;
    const close = ']' + '='.repeat(eq) + ']';
    const end = src.indexOf(close, j + 1);
    return end < 0 ? n : end + close.length;
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    // Comments
    if (c === '-' && next === '-') {
      const longEnd = readLongBracket(i + 2);
      if (longEnd >= 0) {
        tokens.push({ type: 'comment', text: src.slice(i, longEnd) });
        i = longEnd;
      } else {
        let j = i + 2;
        while (j < n && src[j] !== '\n') j += 1;
        tokens.push({ type: 'comment', text: src.slice(i, j) });
        i = j;
      }
      continue;
    }

    // Long string
    if (c === '[' && (next === '[' || next === '=')) {
      const longEnd = readLongBracket(i);
      if (longEnd >= 0) {
        tokens.push({ type: 'string', text: src.slice(i, longEnd) });
        i = longEnd;
        continue;
      }
    }

    // Quoted string
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ type: 'string', text: src.slice(i, j) });
      i = j;
      continue;
    }

    // Newlines vs horizontal whitespace
    if (c === '\r' || c === '\n') {
      let j = i + 1;
      while (j < n && (src[j] === '\r' || src[j] === '\n')) j += 1;
      tokens.push({ type: 'newline', text: src.slice(i, j) });
      i = j;
      continue;
    }
    if (c === ' ' || c === '\t') {
      let j = i + 1;
      while (j < n && (src[j] === ' ' || src[j] === '\t')) j += 1;
      tokens.push({ type: 'ws', text: src.slice(i, j) });
      i = j;
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j += 1;
      tokens.push({ type: 'ident', text: src.slice(i, j) });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9A-Fa-fxX._eE]/.test(src[j])) {
        if ((src[j] === 'e' || src[j] === 'E') && (src[j + 1] === '+' || src[j + 1] === '-')) {
          j += 2;
          continue;
        }
        j += 1;
      }
      tokens.push({ type: 'number', text: src.slice(i, j) });
      i = j;
      continue;
    }

    // 3-char operators: ..= or ...
    const three = src.slice(i, i + 3);
    if (three === '..=') {
      tokens.push({ type: 'compound', op: '..', text: '..=' });
      i += 3;
      continue;
    }
    if (three === '...') {
      tokens.push({ type: 'punct', text: '...' });
      i += 3;
      continue;
    }

    // 2-char operators
    const two = src.slice(i, i + 2);
    if (two === '?.') {
      tokens.push({ type: 'optchain', text: '?.' });
      i += 2;
      continue;
    }
    if (two === '->') {
      tokens.push({ type: 'arrow', text: '->' });
      i += 2;
      continue;
    }
    if (two === '+=' || two === '-=' || two === '*=' || two === '/=' || two === '%=') {
      tokens.push({ type: 'compound', op: two[0], text: two });
      i += 2;
      continue;
    }
    if (two === '==' || two === '~=' || two === '<=' || two === '>=' || two === '..' || two === '::') {
      tokens.push({ type: 'punct', text: two });
      i += 2;
      continue;
    }

    tokens.push({ type: 'punct', text: c });
    i += 1;
  }
  return tokens;
}

const STMT_STOP_KEYWORDS = new Set(['elseif', 'else', 'end', 'until']);

function findLvalueRange(tokens, opIdx) {
  let end = opIdx - 1;
  while (end >= 0 && (tokens[end].type === 'ws' || tokens[end].type === 'comment')) end -= 1;
  if (end < 0) throw new Error('Compound operator missing LHS');

  let cur = end;
  while (cur >= 0) {
    const tok = tokens[cur];
    if (tok.type === 'punct' && tok.text === ']') {
      let depth = 1;
      cur -= 1;
      while (cur >= 0 && depth > 0) {
        if (tokens[cur].type === 'punct' && tokens[cur].text === ']') depth += 1;
        else if (tokens[cur].type === 'punct' && tokens[cur].text === '[') depth -= 1;
        cur -= 1;
      }
      while (cur >= 0 && tokens[cur].type === 'ws') cur -= 1;
      continue;
    }
    if (tok.type === 'ident') {
      let prev = cur - 1;
      while (prev >= 0 && tokens[prev].type === 'ws') prev -= 1;
      if (prev >= 0 && tokens[prev].type === 'punct' && tokens[prev].text === '.') {
        cur = prev - 1;
        while (cur >= 0 && tokens[cur].type === 'ws') cur -= 1;
        continue;
      }
      return { start: cur, end };
    }
    break;
  }
  throw new Error(`Unsupported compound assignment LHS near token "${tokens[end].text}"`);
}

function findRhsRange(tokens, opIdx) {
  let start = opIdx + 1;
  while (start < tokens.length && tokens[start].type === 'ws') start += 1;
  let cur = start;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let funcDepth = 0;

  while (cur < tokens.length) {
    const t = tokens[cur];
    if (t.type === 'punct') {
      if (t.text === '(') parenDepth += 1;
      else if (t.text === ')') {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      } else if (t.text === '[') bracketDepth += 1;
      else if (t.text === ']') {
        if (bracketDepth === 0) break;
        bracketDepth -= 1;
      } else if (t.text === '{') braceDepth += 1;
      else if (t.text === '}') {
        if (braceDepth === 0) break;
        braceDepth -= 1;
      } else if (t.text === ';' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && funcDepth === 0) {
        break;
      }
    } else if (t.type === 'ident') {
      if (t.text === 'function') funcDepth += 1;
      else if (t.text === 'end' && funcDepth > 0) funcDepth -= 1;
      else if (STMT_STOP_KEYWORDS.has(t.text) && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && funcDepth === 0) {
        break;
      }
    } else if ((t.type === 'newline' || t.type === 'comment') && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && funcDepth === 0) {
      break;
    }
    cur += 1;
  }

  let end = cur - 1;
  while (end >= start && tokens[end].type === 'ws') end -= 1;
  return { start, end };
}

export function transpileLuaCompoundAssignments(src) {
  const tokens = tokenizeLua(src);
  let count = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].type !== 'compound') continue;
    const op = tokens[i].op;
    const lhs = findLvalueRange(tokens, i);
    const rhs = findRhsRange(tokens, i);
    const lhsText = tokens.slice(lhs.start, lhs.end + 1).map((t) => t.text).join('');
    const rhsText = tokens.slice(rhs.start, rhs.end + 1).map((t) => t.text).join('');
    const replacement = `${lhsText} = ${lhsText} ${op} (${rhsText})`;
    tokens.splice(lhs.start, rhs.end - lhs.start + 1, { type: 'rewritten', text: replacement });
    i = lhs.start;
    count += 1;
  }
  return { source: tokens.map((t) => t.text).join(''), count };
}

function findPrimaryExprStart(tokens, opIdx) {
  let end = opIdx - 1;
  while (end >= 0 && tokens[end].type === 'ws') end -= 1;
  if (end < 0) throw new Error('Optional chaining missing LHS');

  let cur = end;
  while (cur >= 0) {
    const tok = tokens[cur];
    if (tok.type === 'punct' && (tok.text === ']' || tok.text === ')')) {
      const open = tok.text === ']' ? '[' : '(';
      const close = tok.text;
      let depth = 1;
      cur -= 1;
      while (cur >= 0 && depth > 0) {
        if (tokens[cur].type === 'punct' && tokens[cur].text === close) depth += 1;
        else if (tokens[cur].type === 'punct' && tokens[cur].text === open) depth -= 1;
        cur -= 1;
      }
      while (cur >= 0 && tokens[cur].type === 'ws') cur -= 1;
      // Continue backward if prefixed by ident / field / bracket
      if (cur >= 0 && (tokens[cur].type === 'ident' || (tokens[cur].type === 'punct' && (tokens[cur].text === ']' || tokens[cur].text === ')')))) {
        continue;
      }
      return { start: cur + 1, end };
    }
    if (tok.type === 'ident') {
      let prev = cur - 1;
      while (prev >= 0 && tokens[prev].type === 'ws') prev -= 1;
      if (prev >= 0 && tokens[prev].type === 'punct' && (tokens[prev].text === '.' || tokens[prev].text === ':')) {
        cur = prev - 1;
        while (cur >= 0 && tokens[cur].type === 'ws') cur -= 1;
        continue;
      }
      return { start: cur, end };
    }
    break;
  }
  return { start: Math.max(0, cur + 1), end };
}

export function transpileLuaOptionalChaining(src) {
  const tokens = tokenizeLua(src);
  let count = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].type !== 'optchain') continue;
    const lhs = findPrimaryExprStart(tokens, i);
    let expr = tokens.slice(lhs.start, lhs.end + 1).map((t) => t.text).join('');
    let cur = i;

    // Consume `?.field`, `?.[key]`, and any immediately chained `.field` / `[key]` / `?.field` / `?.[key]`
    while (cur < tokens.length) {
      const t = tokens[cur];
      if (t.type === 'optchain' || (cur > i && t.type === 'punct' && t.text === '.')) {
        cur += 1;
        while (cur < tokens.length && tokens[cur].type === 'ws') cur += 1;
        if (cur < tokens.length && tokens[cur].type === 'punct' && tokens[cur].text === '[') {
          let depth = 1;
          const keyStart = cur + 1;
          cur += 1;
          while (cur < tokens.length && depth > 0) {
            if (tokens[cur].type === 'punct' && tokens[cur].text === '[') depth += 1;
            else if (tokens[cur].type === 'punct' && tokens[cur].text === ']') depth -= 1;
            cur += 1;
          }
          const rawKey = tokens.slice(keyStart, cur - 1).map((x) => x.text).join('');
          const keyExpr = transpileLuaOptionalChaining(rawKey).source;
          expr = `__wl_opt(${expr}, ${keyExpr})`;
          continue;
        }
        if (cur < tokens.length && tokens[cur].type === 'ident') {
          const field = tokens[cur].text;
          cur += 1;
          expr = `__wl_opt(${expr}, "${field}")`;
          continue;
        }
        if (cur < tokens.length && tokens[cur].type === 'punct' && tokens[cur].text === ':') {
          cur += 1;
          while (cur < tokens.length && tokens[cur].type === 'ws') cur += 1;
          if (cur < tokens.length && tokens[cur].type === 'ident') {
            const method = tokens[cur].text;
            cur += 1;
            while (cur < tokens.length && tokens[cur].type === 'ws') cur += 1;
            if (cur < tokens.length && tokens[cur].type === 'punct' && tokens[cur].text === '(') {
              let depth = 1;
              const argStart = cur + 1;
              cur += 1;
              while (cur < tokens.length && depth > 0) {
                if (tokens[cur].type === 'punct' && tokens[cur].text === '(') depth += 1;
                else if (tokens[cur].type === 'punct' && tokens[cur].text === ')') depth -= 1;
                cur += 1;
              }
              const rawArgs = tokens.slice(argStart, cur - 1).map((x) => x.text).join('');
              const argsExpr = transpileLuaOptionalChaining(rawArgs).source.trim();
              // Preserve Pluto short-circuit semantics when arguments are present so args are not evaluated if receiver is nil.
              expr = argsExpr
                ? `(function(__wl_o) if __wl_o ~= nil then return __wl_o:${method}(${argsExpr}) end end)(${expr})`
                : `__wl_optcall(${expr}, "${method}")`;
              continue;
            }
          }
        }
        throw new Error(`Unexpected token after optional chain: ${tokens[cur]?.text}`);
      }
      if (cur > i && t.type === 'punct' && t.text === '[') {
        let depth = 1;
        const keyStart = cur + 1;
        cur += 1;
        while (cur < tokens.length && depth > 0) {
          if (tokens[cur].type === 'punct' && tokens[cur].text === '[') depth += 1;
          else if (tokens[cur].type === 'punct' && tokens[cur].text === ']') depth -= 1;
          cur += 1;
        }
        const rawKey = tokens.slice(keyStart, cur - 1).map((x) => x.text).join('');
        const keyExpr = transpileLuaOptionalChaining(rawKey).source;
        expr = `__wl_opt(${expr}, ${keyExpr})`;
        continue;
      }
      break;
    }

    tokens.splice(lhs.start, cur - lhs.start, { type: 'rewritten', text: expr });
    i = lhs.start;
    count += 1;
  }
  return { source: tokens.map((t) => t.text).join(''), count };
}

/**
 * Rewrites bare LuaJIT/Pluto `continue` statements inside `for`/`while`/`repeat` loops
 * to native Lua 5.4 `goto __wl_cont_N` + `::__wl_cont_N::` at loop end.
 */
export function transpileLuaBareContinue(src) {
  const tokens = tokenizeLua(src);
  const stack = [];
  let nextLoopId = 1;
  const inserts = new Map(); // token index -> label string to insert BEFORE that token
  let count = 0;

  const prevNonTrivia = (idx) => {
    let j = idx - 1;
    while (j >= 0 && (tokens[j].type === 'ws' || tokens[j].type === 'newline' || tokens[j].type === 'comment')) j -= 1;
    return j >= 0 ? tokens[j] : null;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type !== 'ident') continue;
    const prev = prevNonTrivia(i);
    // Ignore field names after `.` or `:` (e.g. `foo.end`, `obj:repeat()`)
    if (prev && prev.type === 'punct' && (prev.text === '.' || prev.text === ':')) continue;

    if (t.text === 'for' || t.text === 'while') {
      stack.push({ kind: 'loop', id: nextLoopId++, needsLabel: false, seenDo: false });
    } else if (t.text === 'do') {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'loop' && !top.seenDo) {
        top.seenDo = true;
      } else {
        stack.push({ kind: 'block' });
      }
    } else if (t.text === 'if' || t.text === 'function') {
      stack.push({ kind: 'block' });
    } else if (t.text === 'repeat') {
      stack.push({ kind: 'repeat', id: nextLoopId++, needsLabel: false });
    } else if (t.text === 'continue') {
      const isGotoOrLabel =
        (prev && prev.type === 'ident' && prev.text === 'goto') ||
        (prev && prev.type === 'punct' && prev.text === '::');
      if (isGotoOrLabel) continue;
      // Check next non-trivia isn't `=` or `(` or `.` (variable named continue)
      let nextIdx = i + 1;
      while (nextIdx < tokens.length && tokens[nextIdx].type === 'ws') nextIdx += 1;
      const next = tokens[nextIdx];
      if (next && next.type === 'punct' && (next.text === '=' || next.text === '(' || next.text === '.' || next.text === '[' || next.text === ':')) {
        continue;
      }
      // Find nearest enclosing loop
      let target = null;
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s].kind === 'loop' || stack[s].kind === 'repeat') {
          target = stack[s];
          break;
        }
      }
      if (!target) throw new Error('Bare continue outside loop');
      target.needsLabel = true;
      tokens[i] = { type: 'rewritten', text: `goto __wl_cont_${target.id}` };
      count += 1;
    } else if (t.text === 'end') {
      const popped = stack.pop();
      if (popped && popped.kind === 'loop' && popped.needsLabel) {
        inserts.set(i, `::__wl_cont_${popped.id}:: `);
      }
    } else if (t.text === 'until') {
      const popped = stack.pop();
      if (popped && popped.kind === 'repeat' && popped.needsLabel) {
        inserts.set(i, `::__wl_cont_${popped.id}:: `);
      }
    }
  }

  if (count === 0) return { source: src, count: 0 };
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (inserts.has(i)) out.push(inserts.get(i));
    out.push(tokens[i].text);
  }
  return { source: out.join(''), count };
}

export function transpileLuaArrowLambdas(src) {
  const tokens = tokenizeLua(src);
  let count = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].type !== 'arrow') continue;
    // Scan backwards for closing `|` and matching opening `|`
    let closeBar = i - 1;
    while (closeBar >= 0 && tokens[closeBar].type === 'ws') closeBar -= 1;
    if (closeBar < 0 || tokens[closeBar].type !== 'punct' || tokens[closeBar].text !== '|') continue;
    let openBar = closeBar - 1;
    while (openBar >= 0 && !(tokens[openBar].type === 'punct' && tokens[openBar].text === '|')) {
      openBar -= 1;
    }
    if (openBar < 0) continue;
    const paramsText = tokens.slice(openBar + 1, closeBar).map((t) => t.text).join('');

    // Scan forwards for body expression up to `,`, `}`, `)`, `]`, `;`, newline, or comment at depth 0
    let bodyStart = i + 1;
    while (bodyStart < tokens.length && tokens[bodyStart].type === 'ws') bodyStart += 1;
    let cur = bodyStart;
    let pDepth = 0;
    let bDepth = 0;
    let cDepth = 0;
    while (cur < tokens.length) {
      const t = tokens[cur];
      if (t.type === 'punct') {
        if (t.text === '(') pDepth += 1;
        else if (t.text === ')') {
          if (pDepth === 0) break;
          pDepth -= 1;
        } else if (t.text === '[') bDepth += 1;
        else if (t.text === ']') {
          if (bDepth === 0) break;
          bDepth -= 1;
        } else if (t.text === '{') cDepth += 1;
        else if (t.text === '}') {
          if (cDepth === 0) break;
          cDepth -= 1;
        } else if ((t.text === ',' || t.text === ';') && pDepth === 0 && bDepth === 0 && cDepth === 0) {
          break;
        }
      } else if ((t.type === 'newline' || t.type === 'comment') && pDepth === 0 && bDepth === 0 && cDepth === 0) {
        break;
      }
      cur += 1;
    }
    let bodyEnd = cur - 1;
    while (bodyEnd >= bodyStart && tokens[bodyEnd].type === 'ws') bodyEnd -= 1;
    const bodyText = tokens.slice(bodyStart, bodyEnd + 1).map((t) => t.text).join('');
    const replacement = `function(${paramsText}) return ${bodyText} end`;
    tokens.splice(openBar, bodyEnd - openBar + 1, { type: 'rewritten', text: replacement });
    i = openBar;
    count += 1;
  }
  return { source: tokens.map((t) => t.text).join(''), count };
}

export function transpileLuaConstDeclarations(src) {
  const tokens = tokenizeLua(src);
  let count = 0;
  const prevNonTrivia = (idx) => {
    let j = idx - 1;
    while (j >= 0 && (tokens[j].type === 'ws' || tokens[j].type === 'newline' || tokens[j].type === 'comment')) j -= 1;
    return j >= 0 ? tokens[j] : null;
  };
  const nextNonTrivia = (idx) => {
    let j = idx + 1;
    while (j < tokens.length && (tokens[j].type === 'ws' || tokens[j].type === 'comment')) j += 1;
    return j < tokens.length ? tokens[j] : null;
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type !== 'ident' || t.text !== 'const') continue;
    const prev = prevNonTrivia(i);
    if (prev && prev.type === 'punct' && (prev.text === '.' || prev.text === ':')) continue;
    const next = nextNonTrivia(i);
    if (!next || next.type !== 'ident') continue;
    // Statement-leading `const x = ...` or `const a, b = ...`
    let k = i + 1;
    while (k < tokens.length && (tokens[k].type === 'ws' || tokens[k].type === 'comment')) k += 1;
    let isDecl = false;
    while (k < tokens.length && tokens[k].type === 'ident') {
      k += 1;
      while (k < tokens.length && (tokens[k].type === 'ws' || tokens[k].type === 'comment')) k += 1;
      if (k < tokens.length && tokens[k].type === 'punct' && tokens[k].text === ',') {
        k += 1;
        while (k < tokens.length && (tokens[k].type === 'ws' || tokens[k].type === 'comment')) k += 1;
        continue;
      }
      if (k < tokens.length && tokens[k].type === 'punct' && tokens[k].text === '=') {
        isDecl = true;
      }
      break;
    }
    if (isDecl) {
      tokens[i] = { type: 'rewritten', text: 'local' };
      count += 1;
    }
  }
  return { source: tokens.map((t) => t.text).join(''), count };
}

function buildWebBundle() {
  const pin = JSON.parse(fs.readFileSync(pinPath, 'utf8'));
  const desktopEntries = unpackWLPK1(fs.readFileSync(srcBundlePath));

  let totalCompound = 0;
  let totalOptChain = 0;
  let totalContinue = 0;
  let totalLambda = 0;
  const rewrittenFiles = [];
  const webEntries = desktopEntries.map((entry) => {
    if (!entry.path.endsWith('.lua')) return entry;
    let src = entry.data.toString('utf8');
    let fileCompound = 0;
    let fileOpt = 0;
    let fileCont = 0;
    let fileLambda = 0;
    let fileConst = 0;

    if (entry.path === 'runtime/lua/dkjson.lua' && /local _ENV = nil/.test(src)) {
      // PoB2's patched dkjson.lua adds sortedkeys() using global `table.sort` below `local _ENV = nil`
      // (a no-op in LuaJIT/5.1, fatal in Lua 5.4). Keep _ENV intact in Lua 5.4.
      src = src.replace(/local _ENV = nil/, '-- local _ENV = nil (Lua 5.4 shim for PoB2 sortedkeys)');
      rewrittenFiles.push({ path: entry.path, compound: 0, optChain: 0, bareContinue: 0, arrowLambda: 0, constDecl: 0, envFix: 1 });
      return { path: entry.path, data: Buffer.from(src, 'utf8') };
    }
    if (/[+\-*/%.]=/.test(src)) {
      const r = transpileLuaCompoundAssignments(src);
      src = r.source;
      fileCompound = r.count;
    }
    if (/\?\./.test(src)) {
      const r = transpileLuaOptionalChaining(src);
      src = r.source;
      fileOpt = r.count;
    }
    if (/\bcontinue\b/.test(src)) {
      const r = transpileLuaBareContinue(src);
      src = r.source;
      fileCont = r.count;
    }
    if (/->/.test(src)) {
      const r = transpileLuaArrowLambdas(src);
      src = r.source;
      fileLambda = r.count;
    }
    if (/\bconst\b/.test(src)) {
      const r = transpileLuaConstDeclarations(src);
      src = r.source;
      fileConst = r.count;
    }
    const totalFile = fileCompound + fileOpt + fileCont + fileLambda + fileConst;
    if (totalFile > 0) {
      totalCompound += fileCompound;
      totalOptChain += fileOpt;
      totalContinue += fileCont;
      totalLambda += fileLambda;
      rewrittenFiles.push({
        path: entry.path,
        compound: fileCompound,
        optChain: fileOpt,
        bareContinue: fileCont,
        arrowLambda: fileLambda,
        constDecl: fileConst,
      });
      return { path: entry.path, data: Buffer.from(src, 'utf8') };
    }
    return entry;
  });

  // Append Wraeclast Ledger web sandbox, bridge, and wl/*.lua modules under `__wl_host/`
  const hostFiles = [
    { rel: '__wl_host/sandbox-web.lua', abs: path.join(pob2Dir, 'sandbox-web.lua') },
    { rel: '__wl_host/bridge.lua', abs: path.join(pob2Dir, 'bridge.lua') },
  ];
  const wlDir = path.join(pob2Dir, 'wl');
  const wlModuleNames = fs.readdirSync(wlDir).filter((f) => f.endsWith('.lua')).sort();
  for (const name of wlModuleNames) {
    hostFiles.push({ rel: `__wl_host/wl/${name}`, abs: path.join(wlDir, name) });
  }
  for (const hf of hostFiles) {
    webEntries.push({ path: hf.rel, data: fs.readFileSync(hf.abs) });
  }

  const container = packWLPK1(webEntries);
  const gz = zlib.gzipSync(container, { level: 9 });
  const manifest = {
    version: 1,
    luaRuntime: 'wasmoon-lua5.4',
    repo: pin.repo,
    commit: pin.commit,
    calculation: pin.calculation,
    desktopBundleSha256: pin.bundleSha256,
    files: webEntries.length,
    wlModules: wlModuleNames.map((n) => `__wl_host/wl/${n}`),
    rawBytes: webEntries.reduce((sum, e) => sum + e.data.length, 0),
    bundleBytes: gz.length,
    bundleSha256: sha256(gz),
    containerSha256: sha256(container),
    transpiledCompoundOps: totalCompound,
    transpiledOptChainOps: totalOptChain,
    transpiledBareContinueOps: totalContinue,
    transpiledArrowLambdaOps: totalLambda,
    transpiledFiles: rewrittenFiles,
  };

  return { gz, manifest };
}

function main() {
  const verifyOnly = process.argv.includes('--verify');
  const { gz, manifest } = buildWebBundle();

  if (verifyOnly) {
    if (!fs.existsSync(outBundlePath) || !fs.existsSync(outManifestPath)) {
      console.error('pob2 web bundle missing; run: node scripts/build-pob2-web-bundle.mjs');
      process.exit(1);
    }
    const existingManifest = JSON.parse(fs.readFileSync(outManifestPath, 'utf8'));
    const existingGz = fs.readFileSync(outBundlePath);
    const actualSha = sha256(existingGz);
    if (
      actualSha !== existingManifest.bundleSha256 ||
      manifest.containerSha256 !== existingManifest.containerSha256 ||
      manifest.commit !== existingManifest.commit
    ) {
      console.error('pob2 web bundle mismatch against pinned desktop bundle or sandbox/wl sources');
      console.error({ actualSha, expectedSha: existingManifest.bundleSha256, rebuiltContainer: manifest.containerSha256, manifestContainer: existingManifest.containerSha256 });
      process.exit(1);
    }
    console.log(
      `ok: pob2 web bundle verified (${manifest.files} files, ${(existingGz.length / 1024 / 1024).toFixed(2)} MiB gz, ${manifest.transpiledCompoundOps} compound ops transpiled across ${manifest.transpiledFiles.length} files)`,
    );
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outBundlePath, gz);
  fs.writeFileSync(outManifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(
    `built: ${path.relative(root, outBundlePath)} (${(gz.length / 1024 / 1024).toFixed(2)} MiB gz, ${manifest.files} files, ${manifest.transpiledCompoundOps} compound ops across ${manifest.transpiledFiles.length} files)`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
