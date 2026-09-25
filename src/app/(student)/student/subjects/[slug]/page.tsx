import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { StudentSubjectDetailView } from "@/components/student/student-subject-detail-view";
import styles from "@/components/student/student-subjects.module.css";
import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { loadStudentSubjectDetail } from "@/lib/student/subjects-data";
import { loadPinnedSubjectSlugs } from "@/lib/student/subject-pins-queries";
import { parseSubjectGroup } from "@/lib/student/subjects-filter";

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
  const { profile } = await requireStudent();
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

  return (
    <StudentSubjectDetailView
      result={result}
      pinnedSlugs={pins.status === "ok" ? pins.slugs : []}
      returnQuery={{
        q: query.q,
        group: parseSubjectGroup(query.group),
      }}
    />
  );
}
