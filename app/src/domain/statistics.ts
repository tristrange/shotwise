export function quantile(values: number[], p: number): number | null {
  return sortedQuantile([...values].sort((a, b) => a - b), p);
}

/** Same interpolation as quantile for values already sorted ascending. */
export function sortedQuantile(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null;
  const offset = (sorted.length - 1) * p;
  const left = sorted[Math.floor(offset)];
  const right = sorted[Math.ceil(offset)];
  return left === undefined || right === undefined
    ? null
    : left + (right - left) * (offset % 1);
}
