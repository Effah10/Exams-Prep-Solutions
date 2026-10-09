import "server-only";

import type { PublicSubjectCard } from "@/lib/content/public-subject-display";
import { listPublicSubjects } from "@/lib/content/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { studentRoutes } from "@/lib/constants/routes";
import { summarizePercentages } from "@/lib/student/learning-math";
import {
  buildSharedStudentCatalogue,
  sharedCatalogueDashboardPreview,
  type StudentCatalogueSource,
} from "@/lib/student/subjects-catalogue";
import { loadLatestResumablePractice, loadPracticeAvailability } from "@/lib/student/practice/queries";
import { recentActivityDestination } from "@/lib/student/activity-links";
import { loadPinnedSubjectSlugs } from "@/lib/student/subject-pins-queries";
import { loadStudentSubjectsCatalogue } from "@/lib/student/subjects-data";
import {
  rankPracticeCandidates,
  resolveStudyAction,
  type DashboardStudyAction,
  type PracticeCandidate,
  type PracticeRecommendation,
} from "@/lib/student/dashboard-study-action";

export type { DashboardStudyAction, PracticeCandidate, PracticeRecommendation };
export { resolveStudyAction };

export type LearningSummary = {
  completedSessions: number;
  questionsAnswered: number;
  /** Null when no scored completed session exists yet. */
  averageScore: number | null;
};

export type RecentActivityItem = {
  id: string;
  subjectName: string;
  mode: "practice" | "past_paper" | "mock";
  submittedAt: string;
  percentage: number | null;
  href: string;
};

export type DashboardSubjectsResult =
  | {
      status: "ok";
      countryCode: string;
      catalogueSource: StudentCatalogueSource;
      /** Pinned subjects when the student has any; otherwise core suggestions. */
      subjects: PublicSubjectCard[];
      mode: "pinned" | "suggestions";
      pinnedSlugs: string[];
      viewAllHref: string;
    }
  | { status: "error"; code: string };

export type LearningSummaryResult =
  | { status: "ok"; summary: LearningSummary }
  | { status: "error"; code: string };

export type RecentActivityResult =
  | { status: "ok"; items: RecentActivityItem[] }
  | { status: "error"; code: string };

const COMPLETED_STATUSES = ["submitted", "auto_submitted"] as const;

/**
 * Completed sessions = exam attempts with submitted or auto_submitted status.
 * Questions answered = attempt answers with answered_at set (bounded count query).
 * Average score = mean of percentage on completed attempts that have a percentage.
 * Never invents values; returns error status when a query fails.
 */
export async function loadLearningSummary(studentId: string): Promise<LearningSummaryResult> {
  try {
    const supabase = await createSupabaseServerClient();

    const [sessions, questions, scored] = await Promise.all([
      supabase
        .from("exam_attempts")
        .select("id", { count: "exact", head: true })
        .eq("student_id", studentId)
        .in("status", [...COMPLETED_STATUSES]),
      supabase
        .from("attempt_answers")
        .select("id", { count: "exact", head: true })
        .eq("student_id", studentId)
        .not("answered_at", "is", null),
      supabase
        .from("exam_attempts")
        .select("percentage")
        .eq("student_id", studentId)
        .in("status", [...COMPLETED_STATUSES])
        .not("percentage", "is", null),
    ]);

    if (sessions.error || questions.error || scored.error) {
      return { status: "error", code: "learning_summary_query_failed" };
    }

    const percentages = (scored.data ?? [])
      .map((row) => row.percentage)
      .filter((value): value is number => typeof value === "number");

    const averageScore = summarizePercentages(percentages);

    return {
      status: "ok",
      summary: {
        completedSessions: sessions.count ?? 0,
        questionsAnswered: questions.count ?? 0,
        averageScore,
      },
    };
  } catch {
    return { status: "error", code: "learning_summary_query_failed" };
  }
}

/**
 * Recent completed attempts for the activity panel. Bounded to five rows.
 */
export async function loadRecentActivity(studentId: string): Promise<RecentActivityResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("exam_attempts")
      .select("id, mode, learning_mode, submitted_at, percentage, subjects(name)")
      .eq("student_id", studentId)
      .in("status", [...COMPLETED_STATUSES])
      .order("submitted_at", { ascending: false })
      .limit(5);

    if (error) {
      return { status: "error", code: "recent_activity_query_failed" };
    }

    const items: RecentActivityItem[] = (data ?? []).flatMap((row) => {
      if (!row.submitted_at) {
        return [];
      }

      const subjectRelation = row.subjects;
      const subjectName = Array.isArray(subjectRelation)
        ? subjectRelation[0]?.name
        : subjectRelation && typeof subjectRelation === "object" && "name" in subjectRelation
          ? String((subjectRelation as { name?: string }).name ?? "")
          : "";

      const destination = recentActivityDestination(row.id, row.learning_mode, row.mode);
      return [
        {
          id: row.id,
          subjectName: subjectName || "Subject",
          mode: destination.mode,
          submittedAt: row.submitted_at,
          percentage: typeof row.percentage === "number" ? row.percentage : null,
          href: destination.href,
        },
      ];
    });

    return { status: "ok", items };
  } catch {
    return { status: "error", code: "recent_activity_query_failed" };
  }
}

/**
 * Subject preview for the dashboard — pinned subjects when set, otherwise the
 * four core catalogue suggestions. Never auto-pins for the student.
 */
export async function loadDashboardSubjects(countryCode: string): Promise<DashboardSubjectsResult> {
  try {
    const [published, pins] = await Promise.all([listPublicSubjects(), loadPinnedSubjectSlugs()]);
    const publishedIds = published.map((row) => ({ id: row.id, slug: row.slug }));
    const shared = buildSharedStudentCatalogue(countryCode, publishedIds);
    const bySlug = new Map(shared.subjects.map((subject) => [subject.slug, subject]));

    if (pins.status === "error") {
      // Migration 017 may be unapplied; keep the dashboard usable with suggestions.
      return {
        status: "ok",
        countryCode: shared.countryCode,
        catalogueSource: shared.catalogueSource,
        subjects: sharedCatalogueDashboardPreview(shared.subjects),
        mode: "suggestions",
        pinnedSlugs: [],
        viewAllHref: studentRoutes.subjects,
      };
    }

    const pinnedSubjects = pins.slugs
      .map((slug) => bySlug.get(slug))
      .filter((subject): subject is PublicSubjectCard => Boolean(subject));

    if (pinnedSubjects.length > 0) {
      return {
        status: "ok",
        countryCode: shared.countryCode,
        catalogueSource: shared.catalogueSource,
        subjects: pinnedSubjects,
        mode: "pinned",
        pinnedSlugs: pins.slugs,
        viewAllHref: studentRoutes.subjects,
      };
    }

    return {
      status: "ok",
      countryCode: shared.countryCode,
      catalogueSource: shared.catalogueSource,
      subjects: sharedCatalogueDashboardPreview(shared.subjects),
      mode: "suggestions",
      pinnedSlugs: [],
      viewAllHref: studentRoutes.subjects,
    };
  } catch {
    return { status: "error", code: "dashboard_subjects_query_failed" };
  }
}

/** Availability lookups per dashboard view; later candidates keep their aggregate count. */
const CONFIRM_LIMIT = 3;

/**
 * Subjects with published objective questions under active topics (aggregate RPC, no question rows),
 * ranked, with the top candidates confirmed by the same availability check practice uses.
 */
async function loadPracticeRecommendation(countryCode: string, pinnedSlugs: string[]): Promise<PracticeRecommendation> {
  const catalogue = await loadStudentSubjectsCatalogue(countryCode);
  if (catalogue.status !== "ok" || catalogue.counts.status !== "ok") return { status: "error" };
  const counts = catalogue.counts.bySubjectId;

  const ranked = rankPracticeCandidates(
    catalogue.subjects.flatMap((subject, order) =>
      subject.hasLearningSubject && (counts[subject.id]?.objectiveCount ?? 0) > 0
        ? [{ slug: subject.slug, copyKey: subject.copyKey, available: counts[subject.id].objectiveCount, pinned: pinnedSlugs.includes(subject.slug), order, id: subject.id }]
        : [],
    ),
  ) as Array<PracticeCandidate & { id: string }>;

  const confirmed: PracticeCandidate[] = [];
  let failures = 0;
  for (const [index, candidate] of ranked.entries()) {
    if (index >= CONFIRM_LIMIT || confirmed.length > 0) {
      confirmed.push(candidate);
      continue;
    }
    const availability = await loadPracticeAvailability(candidate.id, null);
    if (availability.status !== "ok") {
      failures += 1;
      continue;
    }
    if (availability.data.availableCount > 0) confirmed.push({ ...candidate, available: availability.data.availableCount });
  }
  if (confirmed.length === 0 && failures > 0) return { status: "error" };
  return { status: "ok", candidates: confirmed };
}

export async function resolveStudentStudyAction(
  studentId: string,
  countryCode: string,
  hasPins = false,
  pinnedSlugs: string[] = [],
): Promise<DashboardStudyAction> {
  const resume = await loadLatestResumablePractice(studentId);
  if (resume.status === "ok") {
    return {
      kind: "resume",
      href: resume.href,
      subjectName: resume.subjectName,
      labelKey: "continuePractice",
    };
  }
  return resolveStudyAction(hasPins, await loadPracticeRecommendation(countryCode, pinnedSlugs));
}
