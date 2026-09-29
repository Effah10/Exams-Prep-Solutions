import { ArrowLeft, PlayCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { SubjectDetailPin } from "@/components/student/subject-detail-pin";
import {
  STUDENT_SUBJECT_ICON_BY_KIND,
  subjectTintClass,
} from "@/lib/student/subject-icons";
import {
  contentAvailability,
  studentSubjectsHref,
} from "@/lib/student/subjects-links";
import { studentRoutes } from "@/lib/constants/routes";
import { studentPracticeSetupHref } from "@/lib/student/practice/links";
import type { SubjectGroupFilter } from "@/lib/student/subjects-filter";
import type { StudentSubjectDetailResult } from "@/lib/student/subjects-data";
import { displayCountryName, formatNumber } from "@/i18n/display";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-subjects.module.css";

/**
 * unavailable: no learning subject. empty: no eligible objective questions. error: the practice
 * lookup failed. available: questions exist; `access` says whether the student may start.
 */
export type SubjectPracticeState =
  | { state: "unavailable" }
  | { state: "empty"; resumeHref: string | null }
  | { state: "error"; resumeHref: string | null }
  | { state: "available"; available: number; access: "entitled" | "required"; resumeHref: string | null };

type Props = {
  result: Extract<StudentSubjectDetailResult, { status: "ok" }>;
  returnQuery?: { q?: string; group?: SubjectGroupFilter };
  pinnedSlugs?: string[];
  practice: SubjectPracticeState;
};

export async function StudentSubjectDetailView({
  result,
  returnQuery,
  pinnedSlugs = [],
  practice,
}: Props) {
  const t = await getTranslations("student.subjects");
  const tCatalog = await getTranslations("public.subjects.catalog");
  const tNav = await getTranslations("student.nav");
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
  const practisableTopics = topics.filter((topic) => (topicCountById.get(topic.id)?.objectiveCount ?? 0) > 0);
  const singleTopicId = practisableTopics.length === 1 ? practisableTopics[0].id : null;

  return (
    <div className={styles.detail}>
      <StudentBreadcrumb items={[{ label: tNav("subjects"), href: studentSubjectsHref(returnQuery) }, { label }]} />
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

      <div className={styles.detailLayout}>
        <section className={cn(styles.section, styles.detailRail)} aria-labelledby="student-subject-practice">
          <h2 id="student-subject-practice" className={styles.sectionTitle}>
            {t("practiceTitle")}
          </h2>
          <SubjectPracticePanel practice={practice} setupHref={studentPracticeSetupHref(subject.slug, singleTopicId ?? undefined)} />
        </section>

        <div className={styles.detailMain}>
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
                  const practisable = practice.state === "available" && (counts?.objectiveCount ?? 0) > 0;
                  return (
                    <li key={topic.id} className={styles.topicRow}>
                      <div className={styles.topicInfo}>
                        <p className={styles.topicName}>{topic.name}</p>
                        <p className={styles.topicMeta}>
                          {topicCounts.status === "error"
                            ? t("topicCountsUnavailable")
                            : t("topicCounts", {
                                objective: formatNumber(counts?.objectiveCount ?? 0, locale),
                                theory: formatNumber(counts?.theoryCount ?? 0, locale),
                              })}
                        </p>
                      </div>
                      {practisable ? (
                        <Link href={studentPracticeSetupHref(subject.slug, topic.id)} className={styles.topicPractice}>
                          <PlayCircle size={15} aria-hidden="true" />
                          {t("practiseTopic")}
                          <span className={styles.srOnly}>: {topic.name}</span>
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

async function SubjectPracticePanel({ practice, setupHref }: { practice: SubjectPracticeState; setupHref: string }) {
  const t = await getTranslations("student.subjects");
  const locale = await getLocale();

  if (practice.state === "unavailable") return <p className={styles.practiceNote}>{t("practiceUnavailable")}</p>;

  if (practice.resumeHref) {
    return (
      <div className={styles.practiceBody}>
        <p className={styles.practiceLead}>{t("practiceResumeLead")}</p>
        <p className={styles.practiceNote}>{t("practiceResumeBody")}</p>
        <div className={styles.practiceActions}>
          <Link href={practice.resumeHref} className={styles.practicePrimary}>
            <RotateCcw size={16} aria-hidden="true" />
            {t("practiceResume")}
          </Link>
          <Link href={setupHref} className={styles.practiceSecondary}>
            {t("practiceStartNew")}
          </Link>
        </div>
      </div>
    );
  }

  if (practice.state === "empty") return <p className={styles.practiceNote}>{t("practiceNoQuestions")}</p>;

  if (practice.state === "error") {
    return (
      <div className={styles.practiceBody}>
        <p className={styles.practiceNote}>{t("practiceCheckFailed")}</p>
        <div className={styles.practiceActions}>
          <Link href={setupHref} className={styles.practiceSecondary}>
            {t("practiceOpenSetup")}
          </Link>
        </div>
      </div>
    );
  }

  const count = formatNumber(practice.available, locale);
  if (practice.access === "required") {
    return (
      <div className={styles.practiceBody}>
        <p className={styles.practiceLead}>{t("practiceAccessTitle")}</p>
        <p className={styles.practiceNote}>{t("practiceAccessBody", { count: practice.available, formatted: count })}</p>
        <div className={styles.practiceActions}>
          <Link href={studentRoutes.plans} className={styles.practicePrimary}>
            {t("practiceViewPlans")}
          </Link>
          <Link href={setupHref} className={styles.practiceSecondary}>
            {t("practiceOpenSetup")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.practiceBody}>
      <p className={styles.practiceLead}>{t("practiceAvailable", { count: practice.available, formatted: count })}</p>
      <p className={styles.practiceNote}>{t("practiceAvailableBody")}</p>
      <div className={styles.practiceActions}>
        <Link href={setupHref} className={styles.practicePrimary}>
          <PlayCircle size={17} aria-hidden="true" />
          {t("practiceStart")}
        </Link>
      </div>
    </div>
  );
}
