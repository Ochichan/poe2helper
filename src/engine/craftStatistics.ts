export interface ProbabilityInterval {
  low: number;
  high: number;
  halfWidth: number;
}

/** Wilson score interval. Stable for zero/all hits unlike the naive normal interval. */
export function binomialWilsonInterval(hits: number, trials: number, z = 1.959963984540054): ProbabilityInterval {
  if (!Number.isInteger(hits) || !Number.isInteger(trials) || trials <= 0 || hits < 0 || hits > trials) {
    throw new Error('성공 수와 시행 수가 올바르지 않습니다.');
  }
  const p = hits / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const halfWidth = z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials) / denominator;
  return {
    low: Math.max(0, center - halfWidth),
    high: Math.min(1, center + halfWidth),
    halfWidth,
  };
}

/** Roadmap validation tolerance: the larger of four standard errors and 0.1 percentage point. */
export function craftValidationTolerance(expectedProbability: number, trials: number): number {
  if (!Number.isFinite(expectedProbability) || expectedProbability < 0 || expectedProbability > 1 ||
      !Number.isInteger(trials) || trials <= 0) {
    throw new Error('기대 확률과 시행 수가 올바르지 않습니다.');
  }
  const fourStandardErrors = 4 * Math.sqrt(expectedProbability * (1 - expectedProbability) / trials);
  return Math.max(0.001, fourStandardErrors);
}
