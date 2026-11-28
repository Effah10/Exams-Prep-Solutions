import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentSubjectsExplorer } from "@/components/student/student-subjects-explorer";
import styles from "@/components/student/student-subjects.module.css";
import { requireStudent } from "@/lib/auth/require-student";
import { displayCountryName } from "@/i18n/display";
import { loadStudentSubjectsCatalogue } from "@/lib/student/subjects-data";
import { loadPinnedSubjectSlugs } from "@/lib/student/subject-pins-queries";
import { parseSubjectGroup } from "@/lib/student/subjects-filter";
import { loadExamsCatalogue } from "@/lib/student/past-papers/queries";
import { subjectSlugsWithAccessiblePapers } from "@/lib/student/subject-launch";
import { studentRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentSubjects") };
}

export default async function StudentSubjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; group?: string }>;
}) {
  const { profile } = await requireStudent();
  const params = await searchParams;
  const initialQuery = params.q ?? "";
  const initialGroup = parseSubjectGroup(params.group);
  const [result, pins, exams] = await Promise.all([
    loadStudentSubjectsCatalogue(profile.countryCode),
    loadPinnedSubjectSlugs(),
    loadExamsCatalogue(),
  ]);
  const t = await getTranslations("student.subjects");
  const locale = await getLocale();
  const countryName = displayCountryName(profile.countryCode, locale);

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

  const paperSubjectSlugs =
    exams.status === "ok" ? [...subjectSlugsWithAccessiblePapers(exams.papers)] : [];

  return (
    <StudentSubjectsExplorer
      countryCode={result.countryCode}
      countryName={countryName}
      catalogueSource={result.catalogueSource}
      subjects={result.subjects}
      counts={result.counts}
      paperSubjectSlugs={paperSubjectSlugs}
      supportsCoreElectiveFilter={result.supportsCoreElectiveFilter}
      initialQuery={initialQuery}
      initialGroup={initialGroup}
      pinnedSlugs={pins.status === "ok" ? pins.slugs : []}
    />
  );
}
