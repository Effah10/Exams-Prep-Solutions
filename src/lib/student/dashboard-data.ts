import "server-only";

import {
  buildPublicCatalogue,
  type PublicSubjectCard,
} from "@/lib/content/public-subject-display";
import { listPublicSubjects } from "@/lib/content/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { publicRoutes } from "@/lib/constants/routes";
import { summarizePercentages } from "@/lib/student/learning-math";

export type LearningSummary = {
  completedSessions: number;
  questionsAnswered: number;
  /** Null when no scored completed session exists yet. */
  averageScore: number | null;
};

export type RecentActivityItem = {
  id: string;
  subjectName: string;
  mode: "practice" | "mock";
  submittedAt: string;
  percentage: number | null;
};

export type DashboardStudyAction = {
  kind: "explore" | "resume";
  href: string;
};

export type DashboardSubjectsResult =
  | {
      status: "ok";
      countryCode: string;
      catalogueSource: "ghana-wassce" | "published-learning";
      subjects: PublicSubjectCard[];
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
      .select("id, mode, submitted_at, percentage, subjects(name)")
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

      return [
        {
          id: row.id,
          subjectName: subjectName || "Subject",
          mode: row.mode === "mock" ? "mock" : "practice",
          submittedAt: row.submitted_at,
          percentage: typeof row.percentage === "number" ? row.percentage : null,
        },
      ];
    });

    return { status: "ok", items };
  } catch {
    return { status: "error", code: "recent_activity_query_failed" };
  }
}

/**
 * Subject preview for the dashboard.
 * Ghana candidates see the Ghana WASSCE catalogue (cores first).
 * Other countries see published learning subjects only — never Ghana catalogue by default.
 */
export async function loadDashboardSubjects(countryCode: string): Promise<DashboardSubjectsResult> {
  try {
    const published = await listPublicSubjects();
    const publishedIds = published.map((row) => ({ id: row.id, slug: row.slug }));

    if (countryCode === "GH") {
      const catalogue = buildPublicCatalogue(publishedIds);
      const cores = catalogue.filter((subject) => subject.isCore).slice(0, 4);

      return {
        status: "ok",
        countryCode,
        catalogueSource: "ghana-wassce",
        subjects: cores,
        viewAllHref: publicRoutes.subjects,
      };
    }

    const subjects: PublicSubjectCard[] = published.slice(0, 4).map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      isCore: row.isCore,
      copyKey: "mathematics",
      icon: "mathematics",
      hasLearningSubject: true,
    }));

    return {
      status: "ok",
      countryCode,
      catalogueSource: "published-learning",
      subjects,
      viewAllHref: publicRoutes.subjects,
    };
  } catch {
    return { status: "error", code: "dashboard_subjects_query_failed" };
  }
}

export function resolveStudyAction(): DashboardStudyAction {
  return { kind: "explore", href: publicRoutes.subjects };
}
