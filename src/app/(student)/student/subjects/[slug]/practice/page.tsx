import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PracticeErrorState } from "@/components/student/practice/practice-error-state";
import { PracticeSetupForm } from "@/components/student/practice/practice-setup-form";
import { studentRoutes } from "@/lib/constants/routes";
import { requireStudent } from "@/lib/auth/require-student";
import { loadStudentSubjectDetail } from "@/lib/student/subjects-data";
import { loadLatestResumablePractice, loadPracticeAvailability } from "@/lib/student/practice/queries";
import { loadSubjectPapers } from "@/lib/student/past-papers/queries";
import { canStartSubjectLearning, isSubjectLaunched } from "@/lib/student/subject-launch";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentPracticeSetup") };
}

export default async function StudentPracticeSetupPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ topic?: string }>;
}) {
  const { user, profile } = await requireStudent();
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const detail = await loadStudentSubjectDetail(profile.countryCode, slug);
  const tSubjects = await getTranslations("student.subjects");
  const tCatalog = await getTranslations("public.subjects.catalog");

  if (detail.status === "not_found") {
    notFound();
  }
  if (detail.status === "error") {
    return <PracticeErrorState code="availability_failed" backHref={studentRoutes.subjects} />;
  }

  if (!detail.learningSubjectId) {
    return <p role="status">{tSubjects("practiceUnavailable")}</p>;
  }

  if (!isSubjectLaunched(detail.subject.slug)) {
    return (
      <PracticeErrorState code="availability_failed" backHref={studentRoutes.subjects} />
    );
  }

  const papers = await loadSubjectPapers(detail.learningSubjectId);
  const hasPaper = papers.status === "ok" && papers.papers.length > 0;
  if (!canStartSubjectLearning(detail.subject.slug, hasPaper)) {
    return (
      <div role="status">
        <h1>{tSubjects("availabilityPapersComingSoon")}</h1>
        <p>{tSubjects("papersEmpty")}</p>
        <a href={studentSubjectDetailHref(detail.subject.slug)}>{tSubjects("backToSubjects")}</a>
      </div>
    );
  }

  const topics = detail.topics.map((topic) => {
    const counts = detail.topicCounts.status === "ok" ? detail.topicCounts.items.find((item) => item.topicId === topic.id) : undefined;
    return { id: topic.id, name: topic.name, objectiveCount: counts?.objectiveCount ?? 0 };
  });
  const eligibleTopics = topics.filter((topic) => topic.objectiveCount > 0);
  const soleTopic = eligibleTopics.length === 1 ? eligibleTopics[0].id : null;
  const requestedTopic = detail.topics.find((topic) => topic.id === query.topic)?.id ?? null;
  const countedTopics = [...new Set([requestedTopic, soleTopic].filter((id): id is string => id !== null))];

  const [availability, resume, ...topicAvailability] = await Promise.all([
    loadPracticeAvailability(detail.learningSubjectId, null),
    loadLatestResumablePractice(user.id, detail.learningSubjectId),
    ...countedTopics.map((id) => loadPracticeAvailability(detail.learningSubjectId!, id)),
  ]);
  if (availability.status === "error" && availability.code === "forbidden") {
    return <PracticeErrorState code="forbidden" backHref={studentRoutes.subjects} />;
  }

  const subjectName = tCatalog(`${detail.subject.copyKey}.name` as `${typeof detail.subject.copyKey}.name`);
  const topicCounts: Record<string, number> = {};
  topicAvailability.forEach((result, index) => {
    if (result.status === "ok") topicCounts[countedTopics[index]] = result.data.availableCount;
  });

  return (
    <PracticeSetupForm
      subjectId={detail.learningSubjectId}
      subjectSlug={detail.subject.slug}
      subjectName={subjectName}
      topics={topics}
      availableAllTopics={availability.status === "ok" ? availability.data.availableCount : null}
      access={availability.status === "ok" ? (availability.data.entitled ? "entitled" : "required") : "unknown"}
      initialTopicId={requestedTopic ?? undefined}
      topicCounts={topicCounts}
      resumeHref={resume.status === "ok" ? resume.href : null}
    />
  );
}
