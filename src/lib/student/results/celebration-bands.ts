/** High-achievement band used by the approved celebration reference (80%). */
export const CELEBRATION_HIGH_SCORE_PERCENT = 80;

export type CelebrationScoreBand = "high" | "ready";

export function celebrationScoreBand(percentage: number | null | undefined): CelebrationScoreBand {
  if (percentage == null || !Number.isFinite(percentage)) return "ready";
  return percentage >= CELEBRATION_HIGH_SCORE_PERCENT ? "high" : "ready";
}
