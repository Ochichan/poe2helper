// The cart and Divine conversions use nine decimal places. Keep sums exact
// even when the scaled price would exceed Number.MAX_SAFE_INTEGER.
export function priceUnits(ex: number): bigint {
  return Number.isInteger(ex) ? BigInt(ex) * 1_000_000_000n : BigInt(ex.toFixed(9).replace('.', ''));
}

export function priceFromUnits(cost: bigint): number {
  const digits = cost.toString().padStart(10, '0');
  return Number(digits.slice(0, -9) + '.' + digits.slice(-9));
}

export function budgetUnits(ex: number): bigint {
  const rounded = priceUnits(Math.min(ex, Number.MAX_VALUE));
  return priceFromUnits(rounded) > ex ? rounded - 1n : rounded;
}
