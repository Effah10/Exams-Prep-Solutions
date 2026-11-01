import { studentRoutes } from "../../constants/routes.ts";
import { studentPracticeSetupHref } from "../practice/links.ts";
import { revisionPlanHref } from "../revision-plan/links.ts";
import type { MotivationSummary } from "../motivation/types.ts";
import type { RankingBoard, RankingOverview, RankingPaperStanding } from "./types.ts";

export type RankingChallengeAction = "continuePractice" | "reviewFeedback" | "practiseSubject";

export type RankingChallengeKind = "weeklyGoal" | "personalBest" | "waitingRanks" | "startPractice";

export type RankingChallenge = {
  kind: RankingChallengeKind;
  /** 0–1 progress toward the stated target (real activity only). */
  progress: number;
  action: RankingChallengeAction;
  href: string;
  weekly?: { met: number; target: number };
  personalBest?: { score: number; subjectName: string; title: string | null };
  waiting?: { participants: number; needed: number };
  practiseSubjectSlug?: string;
  practiseSubjectName?: string;
};

const RANK_VISIBLE_AT = 5;

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Builds a compact Rankings engagement challenge from real motivation + ranking data.
 * Never invents participants, scores, or rivals. Official leaderboards are untouched.
 */
export function buildRankingChallenge(input: {
  motivation: MotivationSummary | null;
  overview: RankingOverview | null;
  board: RankingBoard | null;
  papers: RankingPaperStanding[];
}): RankingChallenge {
  const motivation = input.motivation?.available ? input.motivation : null;
  const weekly = motivation?.weeklyGoal;
  const board = input.board;
  const overview = input.overview;
  const subjectSlug = board?.subjectSlug ?? input.papers[0]?.subjectSlug ?? null;
  const subjectName = board?.subjectName ?? input.papers[0]?.subjectName ?? null;

  if (weekly && weekly.targetDays > 0 && weekly.daysMet < weekly.targetDays) {
    return {
      kind: "weeklyGoal",
      progress: clamp01(weekly.progress),
      action: "continuePractice",
      href: revisionPlanHref(),
      weekly: { met: weekly.daysMet, target: weekly.targetDays },
    };
  }

  if (board?.you && board.you.visibility === "visible" && !board.ready) {
    const participants = Math.max(0, board.participants);
    return {
      kind: "waitingRanks",
      progress: clamp01(participants / RANK_VISIBLE_AT),
      action: subjectSlug ? "practiseSubject" : "continuePractice",
      href: subjectSlug ? studentPracticeSetupHref(subjectSlug) : revisionPlanHref(),
      waiting: { participants, needed: RANK_VISIBLE_AT },
      personalBest: {
        score: board.you.score,
        subjectName: board.subjectName,
        title: board.title,
      },
      practiseSubjectSlug: subjectSlug ?? undefined,
      practiseSubjectName: subjectName ?? undefined,
    };
  }

  const bestScore =
    board?.you && board.you.visibility === "visible"
      ? { score: board.you.score, subjectName: board.subjectName, title: board.title }
      : overview?.best
        ? {
            score: overview.best.score,
            subjectName: overview.best.subjectName,
            title: overview.best.title,
          }
        : input.papers[0]
          ? {
              score: input.papers[0].score,
              subjectName: input.papers[0].subjectName,
              title: input.papers[0].title,
            }
          : null;

  if (bestScore) {
    const practiseSlug =
      subjectSlug ??
      overview?.best?.subjectSlug ??
      input.papers[0]?.subjectSlug ??
      null;
    return {
      kind: "personalBest",
      progress: 1,
      action: practiseSlug ? "practiseSubject" : "reviewFeedback",
      href: practiseSlug ? studentPracticeSetupHref(practiseSlug) : studentRoutes.progress,
      personalBest: bestScore,
      practiseSubjectSlug: practiseSlug ?? undefined,
      practiseSubjectName: bestScore.subjectName,
    };
  }

  if (weekly && weekly.targetDays > 0 && weekly.daysMet >= weekly.targetDays) {
    return {
      kind: "weeklyGoal",
      progress: 1,
      action: "reviewFeedback",
      href: studentRoutes.progress,
      weekly: { met: weekly.daysMet, target: weekly.targetDays },
    };
  }

  return {
    kind: "startPractice",
    progress: 0,
    action: "continuePractice",
    href: studentRoutes.exams,
  };
}
