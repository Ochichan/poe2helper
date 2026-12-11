const advancedModifierHeader = /^[ \t]*\{[ \t]+(?:(?:Prefix|Suffix|Unique) Modifier\b|(?:접두어?|접미어?|고유) 속성)[^{}\n]*\}[ \t]*$/im;
const inlineRollRange = /(\d)\([+-]?\d+(?:\.\d+)?[ \t]*[-~–][ \t]*[+-]?\d+(?:\.\d+)?\)/g;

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

  const lines = body.split('\n').filter(line => !advancedModifierHeader.test(line));
  return text.slice(0, bodyStart) + lines.map(line =>
    line.replace(inlineRollRange, '$1').replace(/[ \t]+— Unscalable Value[ \t]*$/, ''),
  ).join('\n');
}
