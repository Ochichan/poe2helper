const advancedModifierHeader = /^[ \t]*\{[ \t]+((?:\p{L}+[ \t]+)*(?:Modifier|Enhancement|속성|강화))(?=[ \t}])[^{}\n]*\}[ \t]*$/imu;
const inlineRollRange = /(\d)\([+-]?\d+(?:\.\d+)?[ \t]*[-~–][ \t]*[+-]?\d+(?:\.\d+)?\)/g;
const originHeaders = [
  ['implicit', /\bimplicit\b|고정/i],
  ['fractured', /\bfractured\b|분열/i],
  ['enchant', /\benhancement\b|강화/i],
] as const;
const existingOrigin = /\((?:implicit|enchant|rune|crafted|fractured|desecrated|고정|인챈트|룬|분열)\)$/i;

/** Game copies can show a roll followed by its possible range, e.g. 72(50-75)%. */
export function itemCopyForParsing(rawText: string): string {
  const text = rawText.replace(/\r\n/g, '\n');
  const divider = /\n-{4,}\n/.exec(text);
  if (!divider) return text;
  const header = text.slice(0, divider.index);
  const bodyStart = divider.index + divider[0].length;
  const body = text.slice(bodyStart);
  const gameClass = /^(?:Item Class|아이템 종류)[ \t]*:/im.test(header);
  const gameRarity = /^(?:Rarity|아이템 희귀도)[ \t]*:/im.test(header);
  if (!gameClass && !(gameRarity && advancedModifierHeader.test(body))) return text;

  const lines: string[] = [];
  let origin = '';
  for (const rawLine of body.split('\n')) {
    const heading = advancedModifierHeader.exec(rawLine);
    if (heading) {
      origin = originHeaders.find(([, pattern]) => pattern.test(heading[1]))?.[0] ?? '';
      continue;
    }
    if (/^-{4,}$/.test(rawLine.trim())) origin = '';
    let line = rawLine.replace(inlineRollRange, '$1').replace(/[ \t]+[-—] Unscalable Value[ \t]*$/, '');
    const trimmed = line.trim();
    if (origin && trimmed && !trimmed.startsWith('(') && !existingOrigin.test(trimmed)) {
      line = line.trimEnd() + ' (' + origin + ')';
    }
    lines.push(line);
  }
  return text.slice(0, bodyStart) + lines.join('\n');
}
