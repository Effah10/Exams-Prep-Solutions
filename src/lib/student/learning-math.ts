/** Pure learning-summary helpers — safe for tests without server-only. */

export function summarizePercentages(percentages: number[]): number | null {
  if (percentages.length === 0) {
    return null;
  }

  return Math.round((percentages.reduce((sum, value) => sum + value, 0) / percentages.length) * 10) / 10;
}
