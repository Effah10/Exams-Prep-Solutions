import { studentRoutes } from "../constants/routes.ts";
import type { SubjectGroupFilter } from "./subjects-filter.ts";

/** Aggregates from student_published_subject_counts. topicCount = published topics. */
export type SubjectContentCounts = {
  /** Active topics that have ≥1 published question. */
  topicCount: number;
  objectiveCount: number;
  theoryCount: number;
};

export type SubjectContentCountsResult =
  | { status: "ok"; bySubjectId: Record<string, SubjectContentCounts> }
  | { status: "error"; code: string };

export type TopicContentCounts = {
  topicId: string;
  objectiveCount: number;
  theoryCount: number;
};

export type TopicContentCountsResult =
  | { status: "ok"; items: TopicContentCounts[] }
  | { status: "error"; code: string };

export type { StudentCatalogueSource } from "./subjects-catalogue.ts";

export function studentSubjectsHref(query?: { q?: string; group?: SubjectGroupFilter }) {
  const params = new URLSearchParams();
  if (query?.q?.trim()) {
    params.set("q", query.q.trim());
  }
  if (query?.group && query.group !== "all") {
    params.set("group", query.group);
  }
  const qs = params.toString();
  return qs ? `${studentRoutes.subjects}?${qs}` : studentRoutes.subjects;
}

export function studentSubjectDetailHref(
  slug: string,
  query?: { q?: string; group?: SubjectGroupFilter },
) {
  const params = new URLSearchParams();
  if (query?.q?.trim()) {
    params.set("q", query.q.trim());
  }
  if (query?.group && query.group !== "all") {
    params.set("group", query.group);
  }
  const qs = params.toString();
  return qs ? `${studentRoutes.subjects}/${slug}?${qs}` : `${studentRoutes.subjects}/${slug}`;
}

export function contentAvailability(
  hasLearningSubject: boolean,
  counts: SubjectContentCounts | null | undefined,
  countsStatus: "ok" | "error" | "missing",
): "has_content" | "no_content" | "counts_unavailable" | "catalogue_only" {
  if (!hasLearningSubject) {
    return "catalogue_only";
  }
  if (countsStatus === "error" || countsStatus === "missing" || !counts) {
    return "counts_unavailable";
  }
  if (counts.topicCount > 0 || counts.objectiveCount > 0 || counts.theoryCount > 0) {
    return "has_content";
  }
  return "no_content";
}
