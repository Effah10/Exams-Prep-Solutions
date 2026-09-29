import { studentRoutes } from "../constants/routes.ts";

export type DashboardStudyAction =
  | {
      kind: "resume";
      href: string;
      subjectName: string;
      labelKey: "continuePractice";
    }
  | {
      /** A subject with confirmed eligible objective practice questions. */
      kind: "practise";
      href: string;
      /** Catalogue copy key of the subject, translated by the view. */
      copyKey: string;
      available: number;
      /** Other subjects that also have eligible practice questions. */
      otherSubjects: number;
    }
  | {
      /** The lookup succeeded and no subject has eligible practice questions yet. */
      kind: "browse";
      href: string;
    }
  | {
      kind: "explore";
      href: string;
      labelKey: "studyCta";
    }
  | {
      kind: "choose";
      href: string;
      labelKey: "chooseSubjectsCta";
    };

/** A subject whose eligible objective question count has been confirmed. */
export type PracticeCandidate = { slug: string; copyKey: string; available: number; pinned: boolean; order: number };

/**
 * `ok`: eligible subjects in ranked order, the first one confirmed (possibly none). `error`: the
 * lookup failed, so nothing specific is recommended.
 */
export type PracticeRecommendation = { status: "ok"; candidates: PracticeCandidate[] } | { status: "error" };

/**
 * There is no publication timestamp in the schema, so "most recently published" cannot be known.
 * Subjects are ranked by how many eligible questions they have; ties prefer the student's pins,
 * then catalogue order.
 */
export function rankPracticeCandidates(candidates: PracticeCandidate[]): PracticeCandidate[] {
  return candidates
    .filter((candidate) => candidate.available > 0)
    .sort((a, b) => b.available - a.available || Number(b.pinned) - Number(a.pinned) || a.order - b.order);
}

export function resolveStudyAction(hasPins = false, recommendation?: PracticeRecommendation): DashboardStudyAction {
  if (recommendation?.status === "ok") {
    const [best, ...rest] = recommendation.candidates.filter((candidate) => candidate.available > 0);
    if (best) {
      return {
        kind: "practise",
        href: `${studentRoutes.subjects}/${best.slug}`,
        copyKey: best.copyKey,
        available: best.available,
        otherSubjects: rest.length,
      };
    }
    return { kind: "browse", href: studentRoutes.subjects };
  }
  if (hasPins) {
    return { kind: "explore", href: studentRoutes.subjects, labelKey: "studyCta" };
  }
  return { kind: "choose", href: studentRoutes.subjects, labelKey: "chooseSubjectsCta" };
}
