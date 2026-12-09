// Turns dependency-cruiser JSON into reviewdog errorformat lines.
// Each violation is pinned to the import that caused it, not to line 1.
import fs from 'node:fs';

const raw = fs.readFileSync(0, 'utf8').trim();
if (!raw) process.exit(0);

const report = JSON.parse(raw);
const modules = new Map((report.modules ?? []).map((mod) => [mod.source, mod]));

function importPosition(file, specifiers) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { line: 1, column: 1 };
  }
  const lines = text.split('\n');
  const needles = [...new Set(specifiers.filter((item) => typeof item === 'string' && item.length > 0))];
  for (const needle of needles) {
    for (let index = 0; index < lines.length; index += 1) {
      const column = lines[index].indexOf(needle);
      if (column >= 0) return { line: index + 1, column: column + 1 };
    }
  }
  return { line: 1, column: 1 };
}

for (const violation of report.summary?.violations ?? []) {
  const mod = modules.get(violation.from);
  const dep = mod?.dependencies?.find(
    (item) => item.resolved === violation.to || item.module === violation.unresolvedTo,
  );
  const position = importPosition(violation.from, [dep?.module, violation.unresolvedTo]);
  const severity = violation.rule?.severity ?? 'error';
  const name = violation.rule?.name ?? 'dependency';
  const cycle = Array.isArray(violation.cycle)
    ? violation.cycle.map((step) => step.name ?? step).join(' → ')
    : '';
  const detail = cycle || `${violation.from} → ${violation.to}`;
  const file = violation.from || 'package.json';
  process.stdout.write(`${file}:${position.line}:${position.column}: ${severity} ${name}: ${detail}\n`);
}
