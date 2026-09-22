import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PracticeSetupForm } from "@/components/student/practice/practice-setup-form";
import { requireStudent } from "@/lib/auth/require-student";
import { loadStudentSubjectDetail } from "@/lib/student/subjects-data";
import { loadPracticeAvailability } from "@/lib/student/practice/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentPracticeSetup") };
}

export default async function StudentPracticeSetupPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { profile } = await requireStudent();
  const { slug } = await params;
  const detail = await loadStudentSubjectDetail(profile.countryCode, slug);
  const t = await getTranslations("student.practice");
  const tSubjects = await getTranslations("student.subjects");
  const tCatalog = await getTranslations("public.subjects.catalog");

  if (detail.status === "not_found") {
    notFound();
  }
  if (detail.status === "error") {
    return (
      <p role="alert">{t("errors.availability_failed")}</p>
    );
  }

  if (!detail.learningSubjectId) {
    return <p role="status">{tSubjects("practiceUnavailable")}</p>;
  }

  const availability = await loadPracticeAvailability(detail.learningSubjectId, null);
  if (availability.status === "error") {
    return <p role="alert">{t("errors.availability_failed")}</p>;
  }

  const subjectName = tCatalog(
    `${detail.subject.copyKey}.name` as `${typeof detail.subject.copyKey}.name`,
  );

  const topics = detail.topics.map((topic) => {
    const counts = detail.topicCounts.status === "ok"
      ? detail.topicCounts.items.find((item) => item.topicId === topic.id)
      : undefined;
    return {
      id: topic.id,
      name: topic.name,
      objectiveCount: counts?.objectiveCount ?? 0,
    };
  });

  return (
    <PracticeSetupForm
      subjectId={detail.learningSubjectId}
      subjectSlug={detail.subject.slug}
      subjectName={subjectName}
      topics={topics}
      availableAllTopics={availability.data.availableCount}
      entitled={availability.data.entitled}
    />
  );
}
