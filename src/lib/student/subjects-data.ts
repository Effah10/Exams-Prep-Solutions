import "server-only";

import { cache } from "react";

import { listPublicSubjects, listTopics, type TopicRecord } from "@/lib/content/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildSharedStudentCatalogue,
  type StudentCatalogueSource,
} from "@/lib/student/subjects-catalogue";
import type { PublicSubjectCard } from "@/lib/content/public-subject-display";
import type {
  SubjectContentCounts,
  SubjectContentCountsResult,
  TopicContentCounts,
  TopicContentCountsResult,
} from "@/lib/student/subjects-links";

export type { StudentCatalogueSource };

export type StudentSubjectsCatalogueResult =
  | {
      status: "ok";
      countryCode: string;
      catalogueSource: StudentCatalogueSource;
      subjects: PublicSubjectCard[];
      counts: SubjectContentCountsResult;
      supportsCoreElectiveFilter: boolean;
    }
  | { status: "error"; code: string };

export type StudentSubjectDetailResult =
  | {
      status: "ok";
      countryCode: string;
      catalogueSource: StudentCatalogueSource;
      subject: PublicSubjectCard;
      learningSubjectId: string | null;
      topics: TopicRecord[];
      subjectCounts: SubjectContentCounts | null;
      topicCounts: TopicContentCountsResult;
      countsAvailable: boolean;
    }
  | { status: "not_found" }
  | { status: "error"; code: string };

/**
 * Shared Ghana WASSCE catalogue for every supported WAEC candidate country.
 * `countryCode` is the student's profile country only — not a content filter.
 * Catalogue discovery stays separate from published question availability.
 *
 * Public published subjects + aggregate counts are request-deduped via React
 * `cache()` (safe across layout/page within one RSC render). Not cross-user
 * profile data — never cache private entitlement/attempt rows here.
 */
export const loadStudentSubjectsCatalogue = cache(
  async (countryCode: string): Promise<StudentSubjectsCatalogueResult> => {
    try {
      const [published, counts] = await Promise.all([
        listPublicSubjects(),
        loadPublishedSubjectCounts(),
      ]);
      const publishedIds = published.map((row) => ({ id: row.id, slug: row.slug }));
      const shared = buildSharedStudentCatalogue(countryCode, publishedIds);

      return {
        status: "ok",
        ...shared,
        counts,
      };
    } catch {
      return { status: "error", code: "student_subjects_query_failed" };
    }
  },
);

export async function loadStudentSubjectDetail(
  countryCode: string,
  slug: string,
): Promise<StudentSubjectDetailResult> {
  try {
    const catalogue = await loadStudentSubjectsCatalogue(countryCode);
    if (catalogue.status === "error") {
      return { status: "error", code: catalogue.code };
    }

    const subject = catalogue.subjects.find((entry) => entry.slug === slug);
    if (!subject) {
      return { status: "not_found" };
    }

    const learningSubjectId =
      subject.hasLearningSubject && !subject.id.startsWith("catalogue:") ? subject.id : null;

    // topicCount from RPC = active topics with ≥1 published question (not all active topics).
    const subjectCounts =
      learningSubjectId && catalogue.counts.status === "ok"
        ? (catalogue.counts.bySubjectId[learningSubjectId] ?? {
            topicCount: 0,
            objectiveCount: 0,
            theoryCount: 0,
          })
        : learningSubjectId
          ? null
          : { topicCount: 0, objectiveCount: 0, theoryCount: 0 };

    const [topics, topicCounts] = await Promise.all([
      learningSubjectId
        ? listTopics(learningSubjectId).then((rows) => rows.filter((topic) => topic.isActive))
        : Promise.resolve([] as TopicRecord[]),
      learningSubjectId
        ? loadPublishedTopicCounts(learningSubjectId)
        : Promise.resolve({ status: "ok" as const, items: [] }),
    ]);

    return {
      status: "ok",
      countryCode,
      catalogueSource: catalogue.catalogueSource,
      subject,
      learningSubjectId,
      topics,
      subjectCounts,
      topicCounts,
      countsAvailable: catalogue.counts.status === "ok",
    };
  } catch {
    return { status: "error", code: "student_subject_detail_failed" };
  }
}

const loadPublishedSubjectCounts = cache(async (): Promise<SubjectContentCountsResult> => {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_published_subject_counts");

    if (error) {
      return { status: "error", code: error.code ?? "counts_unavailable" };
    }

    const rows = (data ?? []) as Array<{
      subject_id: string;
      topic_count: number | string;
      objective_count: number | string;
      theory_count: number | string;
    }>;

    const bySubjectId: Record<string, SubjectContentCounts> = {};
    for (const row of rows) {
      bySubjectId[row.subject_id] = {
        topicCount: Number(row.topic_count) || 0,
        objectiveCount: Number(row.objective_count) || 0,
        theoryCount: Number(row.theory_count) || 0,
      };
    }

    return { status: "ok", bySubjectId };
  } catch {
    return { status: "error", code: "counts_unavailable" };
  }
});

async function loadPublishedTopicCounts(subjectId: string): Promise<TopicContentCountsResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_published_topic_counts", {
      p_subject_id: subjectId,
    });

    if (error) {
      return { status: "error", code: error.code ?? "topic_counts_unavailable" };
    }

    const rows = (data ?? []) as Array<{
      topic_id: string;
      objective_count: number | string;
      theory_count: number | string;
    }>;

    return {
      status: "ok",
      items: rows.map((row) => ({
        topicId: row.topic_id,
        objectiveCount: Number(row.objective_count) || 0,
        theoryCount: Number(row.theory_count) || 0,
      })),
    };
  } catch {
    return { status: "error", code: "topic_counts_unavailable" };
  }
}

export type { SubjectContentCounts, SubjectContentCountsResult, TopicContentCounts, TopicContentCountsResult };
