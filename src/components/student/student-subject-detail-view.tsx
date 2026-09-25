import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { SubjectDetailPin } from "@/components/student/subject-detail-pin";
import {
  STUDENT_SUBJECT_ICON_BY_KIND,
  subjectTintClass,
} from "@/lib/student/subject-icons";
import {
  contentAvailability,
  studentSubjectsHref,
} from "@/lib/student/subjects-links";
import { studentPracticeSetupHref } from "@/lib/student/practice/links";
import type { SubjectGroupFilter } from "@/lib/student/subjects-filter";
import type { StudentSubjectDetailResult } from "@/lib/student/subjects-data";
import { displayCountryName, formatNumber } from "@/i18n/display";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-subjects.module.css";

type Props = {
  result: Extract<StudentSubjectDetailResult, { status: "ok" }>;
  returnQuery?: { q?: string; group?: SubjectGroupFilter };
  pinnedSlugs?: string[];
};

export async function StudentSubjectDetailView({
  result,
  returnQuery,
  pinnedSlugs = [],
}: Props) {
  const t = await getTranslations("student.subjects");
  const tCatalog = await getTranslations("public.subjects.catalog");
  const locale = await getLocale();
  const countryName = displayCountryName(result.countryCode, locale);
  const { subject, topics, subjectCounts, topicCounts, countsAvailable } = result;

  const label = tCatalog(`${subject.copyKey}.name` as `${typeof subject.copyKey}.name`);
  const focus = tCatalog(`${subject.copyKey}.focus` as `${typeof subject.copyKey}.focus`);

  const Icon = STUDENT_SUBJECT_ICON_BY_KIND[subject.icon] ?? STUDENT_SUBJECT_ICON_BY_KIND.mathematics;
  const tintClasses = {
    english: styles.tintEnglish,
    maths: styles.tintMaths,
    science: styles.tintScience,
    social: styles.tintSocial,
    language: styles.tintLanguage,
    agriculture: styles.tintAgriculture,
    business: styles.tintBusiness,
    technical: styles.tintTechnical,
    arts: styles.tintArts,
    home: styles.tintHome,
    religion: styles.tintReligion,
    ict: styles.tintIct,
    geography: styles.tintGeography,
    music: styles.tintMusic,
    humanities: styles.tintHumanities,
  };
  const tint = subjectTintClass(subject.slug, subject.icon, tintClasses);

  const availability = contentAvailability(
    subject.hasLearningSubject,
    subjectCounts,
    countsAvailable ? "ok" : "error",
  );

  const topicCountById = new Map(
    topicCounts.status === "ok"
      ? topicCounts.items.map((item) => [item.topicId, item] as const)
      : [],
  );

  return (
    <div className={styles.detail}>
      <Link href={studentSubjectsHref(returnQuery)} className={styles.backLink}>
        <ArrowLeft size={14} aria-hidden="true" />
        {t("backToSubjects")}
      </Link>

      <section className={styles.hero} aria-labelledby="student-subject-heading">
        <span className={cn(styles.icon, tint)} aria-hidden="true">
          <Icon size={20} />
        </span>
        <div className={styles.heroCopy}>
          <div className={styles.cardMeta}>
            <span className={styles.badge}>{subject.isCore ? t("core") : t("elective")}</span>
            <span className={styles.badge}>{countryName}</span>
          </div>
          <h1 id="student-subject-heading" className={styles.heroTitle}>
            {label}
          </h1>
          <p className={styles.heroFocus}>{focus}</p>
          <p className={styles.ledeSupport}>{t("ledeSupport")}</p>
        </div>
        <SubjectDetailPin
          slug={subject.slug}
          subjectLabel={label}
          initialPinned={pinnedSlugs.includes(subject.slug)}
          initialPinnedCount={pinnedSlugs.length}
        />
      </section>

      <section className={styles.section} aria-labelledby="student-subject-summary">
        <h2 id="student-subject-summary" className={styles.sectionTitle}>
          {t("contentSummary")}
        </h2>
        {availability === "catalogue_only" ? (
          <p className={styles.practiceNote}>{t("availabilityCatalogueOnly")}</p>
        ) : availability === "counts_unavailable" ? (
          <p className={styles.practiceNote}>{t("summaryCountsUnavailable")}</p>
        ) : availability === "no_content" ? (
          <p className={styles.practiceNote}>{t("availabilityNone")}</p>
        ) : (
          <p className={styles.summaryLine}>
            {t("summaryTopics", { count: formatNumber(subjectCounts?.topicCount ?? 0, locale) })}
            <span> · </span>
            {t("summaryObjective", {
              count: formatNumber(subjectCounts?.objectiveCount ?? 0, locale),
            })}
            <span> · </span>
            {t("summaryTheory", { count: formatNumber(subjectCounts?.theoryCount ?? 0, locale) })}
          </p>
        )}
      </section>

      <section className={styles.section} aria-labelledby="student-subject-topics">
        <h2 id="student-subject-topics" className={styles.sectionTitle}>
          {t("topicsTitle")}
        </h2>
        {!subject.hasLearningSubject ? (
          <p className={styles.practiceNote}>{t("topicsCatalogueOnly")}</p>
        ) : topics.length === 0 ? (
          <p className={styles.practiceNote}>{t("topicsEmpty")}</p>
        ) : (
          <ul className={styles.topicList}>
            {topics.map((topic) => {
              const counts = topicCountById.get(topic.id);
              return (
                <li key={topic.id} className={styles.topicRow}>
                  <p className={styles.topicName}>{topic.name}</p>
                  <p className={styles.topicMeta}>
                    {topicCounts.status === "error"
                      ? t("topicCountsUnavailable")
                      : t("topicCounts", {
                          objective: formatNumber(counts?.objectiveCount ?? 0, locale),
                          theory: formatNumber(counts?.theoryCount ?? 0, locale),
                        })}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-labelledby="student-subject-practice">
        <h2 id="student-subject-practice" className={styles.sectionTitle}>
          {t("practiceTitle")}
        </h2>
        {(subjectCounts?.objectiveCount ?? 0) > 0 && subject.hasLearningSubject ? (
          <>
            <p className={styles.practiceNote}>{t("practiceReady")}</p>
            <p className={styles.practiceNote}>
              <Link href={studentPracticeSetupHref(subject.slug)} className={styles.backLink}>
                {t("practiceStart")}
              </Link>
            </p>
          </>
        ) : (
          <p className={styles.practiceNote}>{t("practiceUnavailable")}</p>
        )}
      </section>
    </div>
  );
}
