import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { StudentSubjectDetailView, type SubjectPracticeState } from "@/components/student/student-subject-detail-view";
import { loadLatestResumablePractice, loadPracticeAvailability } from "@/lib/student/practice/queries";
import styles from "@/components/student/student-subjects.module.css";
import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { loadStudentSubjectDetail } from "@/lib/student/subjects-data";
import { loadPinnedSubjectSlugs } from "@/lib/student/subject-pins-queries";
import { parseSubjectGroup } from "@/lib/student/subjects-filter";
import { loadLatestResumableMock } from "@/lib/student/mock/queries";
import { loadLatestPastPaper, loadSubjectPapers } from "@/lib/student/past-papers/queries";
import { loadSubjectRecentResults } from "@/lib/student/results/unread-queries";
import { isSubjectLaunched, subjectLaunchAccess } from "@/lib/student/subject-launch";

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; group?: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const t = await getTranslations("meta");
  return { title: t("studentSubjectDetail", { subject: slug.replace(/-/g, " ") }) };
}

export default async function StudentSubjectDetailPage({ params, searchParams }: PageProps) {
  const { user, profile } = await requireStudent();
  const { slug } = await params;
  const query = await searchParams;
  const [result, pins] = await Promise.all([
    loadStudentSubjectDetail(profile.countryCode, slug),
    loadPinnedSubjectSlugs(),
  ]);
  const t = await getTranslations("student.subjects");

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    return (
      <div className={styles.errorPanel} role="alert">
        <h1 className={styles.errorTitle}>{t("errorTitle")}</h1>
        <p className={styles.errorBody}>{t("errorBody")}</p>
        <Link href={studentRoutes.subjects} className={styles.retry}>
          {t("retry")}
        </Link>
      </div>
    );
  }

  if (!isSubjectLaunched(result.subject.slug)) {
    return (
      <div className={styles.detail} role="status">
        <h1 className={styles.heroTitle}>{t("comingSoonSubjectTitle")}</h1>
        <p className={styles.practiceNote}>{t("comingSoonSubjectBody")}</p>
        <Link href={studentRoutes.subjects} className={styles.retry}>
          {t("backToSubjects")}
        </Link>
      </div>
    );
  }

  let practice: SubjectPracticeState = { state: "unavailable" };
  const [papers, latestPaper, latestMock, recentResultsLoad] = result.learningSubjectId
    ? await Promise.all([
        loadSubjectPapers(result.learningSubjectId),
        loadLatestPastPaper(result.learningSubjectId),
        loadLatestResumableMock(user.id, result.learningSubjectId),
        loadSubjectRecentResults(result.learningSubjectId, 3),
      ])
    : [
        { status: "unavailable" as const },
        { status: "empty" as const },
        { status: "empty" as const },
        { status: "unavailable" as const },
      ];
  const recentResults = recentResultsLoad.status === "ok" ? recentResultsLoad.results : [];
  const hasAccessiblePaper = papers.status === "ok" && papers.papers.length > 0;
  const launch = subjectLaunchAccess(result.subject.slug, hasAccessiblePaper);
  if (result.learningSubjectId && launch === "ready") {
    const [availability, resume] = await Promise.all([
      loadPracticeAvailability(result.learningSubjectId, null),
      loadLatestResumablePractice(user.id, result.learningSubjectId),
    ]);
    const resumeHref = resume.status === "ok" ? resume.href : null;
    practice =
      availability.status === "error"
        ? { state: "error", resumeHref }
        : availability.data.availableCount < 1
          ? { state: "empty", resumeHref }
          : { state: "available", available: availability.data.availableCount, access: availability.data.entitled ? "entitled" : "required", resumeHref };
  } else if (launch === "papers_coming_soon") {
    practice = { state: "empty", resumeHref: null };
  }

  return (
    <StudentSubjectDetailView
      result={result}
      practice={practice}
      papers={papers}
      recentResults={recentResults}
      latestPaper={latestPaper}
      latestMock={latestMock}
      pinnedSlugs={pins.status === "ok" ? pins.slugs : []}
      returnQuery={{
        q: query.q,
        group: parseSubjectGroup(query.group),
      }}
    />
  );
}
