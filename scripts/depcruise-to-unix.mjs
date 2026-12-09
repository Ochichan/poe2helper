// Turns dependency-cruiser JSON into reviewdog's unix format.
// Reads stdin. Writes one `path:1:1: severity name: detail` line per violation.
import fs from 'node:fs';

const raw = fs.readFileSync(0, 'utf8').trim();
if (!raw) process.exit(0);

const report = JSON.parse(raw);
const violations = report.summary?.violations ?? [];
for (const violation of violations) {
  const severity = violation.rule?.severity ?? 'error';
  const name = violation.rule?.name ?? 'dependency';
  const cycle = Array.isArray(violation.cycle) ? violation.cycle.map((step) => step.name ?? step).join(' → ') : '';
  const detail = cycle || `${violation.from} → ${violation.to}`;
  const file = violation.from || 'package.json';
  process.stdout.write(`${file}:1:1: ${severity} ${name}: ${detail}\n`);
}
