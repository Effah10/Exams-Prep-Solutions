import { ArrowLeft, PlayCircle, RotateCcw } from "@/components/ui/server-icons";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { SubjectDetailPin } from "@/components/student/subject-detail-pin";
import { Button } from "@/components/ui/button";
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
import type { SubjectPapersResult } from "@/lib/student/past-papers/queries";
import { StartPaperButton } from "@/components/student/past-papers/start-paper-button";
import { pastPaperAttemptHref } from "@/lib/student/past-papers/links";
import { progressResultsHref } from "@/lib/student/progress/links";
import type { loadLatestPastPaper } from "@/lib/student/past-papers/queries";
import type { loadLatestResumableMock } from "@/lib/student/mock/queries";
import type { SubjectRecentResult } from "@/lib/student/results/unread-queries";
import type { StudentPaper } from "@/lib/student/past-papers/types";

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
  papers?: SubjectPapersResult;
  recentResults?: SubjectRecentResult[];
  latestPaper?: Awaited<ReturnType<typeof loadLatestPastPaper>>;
  latestMock?: Awaited<ReturnType<typeof loadLatestResumableMock>>;
};

function paperRowTitle(paper: StudentPaper, typeLabel: string, yearLabel: string) {
  return `${yearLabel} · ${typeLabel}`;
}

function paperMetaLine(
  paper: StudentPaper,
  labels: {
    theory: (values: { answer: string; count: string; marks: string; duration: string | number }) => string;
    theorySimple: (values: { count: string; duration: string | number }) => string;
    objective: (values: { count: string; duration: string | number }) => string;
  },
  formatValue: (value: number) => string,
) {
  const duration = paper.durationMinutes ?? "—";
  if (paper.paperType === "theory") {
    if (paper.answerCount != null && paper.totalMarks != null) {
      return labels.theory({
        answer: formatValue(paper.answerCount),
        count: formatValue(paper.questionCount),
        marks: formatValue(paper.totalMarks),
        duration,
      });
    }
    return labels.theorySimple({ count: formatValue(paper.questionCount), duration });
  }
  return labels.objective({ count: formatValue(paper.questionCount), duration });
}

export async function StudentSubjectDetailView({
  result,
  returnQuery,
  pinnedSlugs = [],
  practice,
  papers = { status: "unavailable" },
  recentResults = [],
  latestPaper = { status: "empty" },
  latestMock = { status: "empty" },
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
            {t("continueTitle")}
          </h2>
          <div className={styles.practiceBody}>
            <SubjectPracticePanel practice={practice} setupHref={studentPracticeSetupHref(subject.slug)} />
            {latestPaper.status === "ok" ? (
              <div className={styles.practiceBody}>
                <p className={styles.practiceLead}>{t("pastPapersTitle")}</p>
                <p className={styles.practiceNote}>{latestPaper.title ?? t("paperResumeBody")}</p>
                <Button href={pastPaperAttemptHref(latestPaper.attemptId)}>
                  {t("paperResumeYear", { year: latestPaper.year ?? latestPaper.title ?? t("pastPapersTitle") })}
                </Button>
              </div>
            ) : null}
            {latestMock.status === "ok" ? (
              <div className={styles.practiceBody}>
                <p className={styles.practiceLead}>{t("mockTitle")}</p>
                <p className={styles.practiceNote}>{t("mockResumeBody")}</p>
                <Button href={latestMock.href}>{t("mockResumeNamed", { subject: label })}</Button>
              </div>
            ) : null}
            <div className={styles.recentResults} data-testid="subject-recent-results">
              <p className={styles.practiceLead}>{t("recentResultsTitle")}</p>
              {recentResults.length === 0 ? (
                <p className={styles.practiceNote}>{t("recentResultsEmpty")}</p>
              ) : (
                <ul className={styles.recentResultsList}>
                  {recentResults.map((item) => {
                    const typeLabel = item.paperType === "theory" ? t("paperTypeTheory") : t("paperTypeObjective");
                    const year = item.year ?? "—";
                    const score = item.awarded != null && item.maximum != null && item.percentage != null
                      ? t("recentResultScore", {
                          awarded: formatNumber(item.awarded, locale),
                          maximum: formatNumber(item.maximum, locale),
                          percentage: formatNumber(item.percentage, locale),
                        })
                      : null;
                    return (
                      <li key={item.attemptId} className={styles.recentResultRow}>
                        <div className={styles.recentResultCopy}>
                          <p className={styles.topicName}>
                            {t("paperRowTitle", { year, type: typeLabel })}
                            {item.unread ? <span className={styles.recentResultNew}>{t("recentResultNew")}</span> : null}
                          </p>
                          {score ? <p className={styles.topicMeta}>{score}</p> : null}
                        </div>
                        <Button href={progressResultsHref(item.learningMode ?? "past_paper", item.attemptId)} variant="secondary">
                          {t("recentResultView")}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </section>

        <div className={styles.detailMain}>
          <nav className={styles.modeGrid} aria-label={t("modeNavigation")}>
            <div className={styles.modeCard}>
              <strong>{t("learnTitle")}</strong>
              <span>{t("learnDescription")}</span>
              <Button href={practice.state !== "unavailable" && practice.resumeHref ? practice.resumeHref : studentPracticeSetupHref(subject.slug)} variant="secondary">
                {practice.state !== "unavailable" && practice.resumeHref ? t("learnActionContinue") : t("learnActionStart")}
              </Button>
            </div>
            <div className={styles.modeCard}>
              <strong>{t("pastPapersTitle")}</strong>
              <span>{t("pastPapersDescriptionShort")}</span>
              <Button href={`${studentRoutes.exams}?subject=${subject.slug}`} variant="secondary">{t("examsAction")}</Button>
              {latestPaper.status === "ok" ? (
                <Button href={pastPaperAttemptHref(latestPaper.attemptId)}>
                  {t("paperResumeYear", { year: latestPaper.year ?? latestPaper.title ?? t("pastPapersTitle") })}
                </Button>
              ) : null}
            </div>
            <div className={styles.modeCard}>
              <strong>{t("mockTitle")}</strong>
              <span>{t("mockDescription")}</span>
              <Button href={`${studentRoutes.mock}?subject=${subject.slug}`} variant="secondary">{t("mockAction")}</Button>
              {latestMock.status === "ok" ? (
                <Button href={latestMock.href}>{t("mockResumeNamed", { subject: label })}</Button>
              ) : null}
            </div>
          </nav>
          <section className={styles.section} aria-labelledby="past-papers">
            <h2 id="past-papers" className={styles.sectionTitle}>{t("pastPapersTitle")}</h2>
            <p className={styles.practiceNote}>{t("pastPapersDescription")}</p>
            {papers.status === "error" ? <p className={styles.practiceNote}>{t("papersError")}</p> : papers.status !== "ok" ? <p className={styles.practiceNote}>{t("papersUnavailable")}</p> : papers.papers.length === 0 ? <p className={styles.practiceNote}>{t("papersEmpty")}</p> : (
              <ul className={styles.topicList}>{papers.papers.map((paper) => (
                <li key={paper.id} className={styles.topicRow}>
                  <div className={styles.topicInfo}>
                    <p className={styles.topicName}>
                      {paperRowTitle(
                        paper,
                        paper.paperType === "theory" ? t("paperTypeTheory") : t("paperTypeObjective"),
                        String(paper.year ?? "—"),
                      )}
                    </p>
                    <p className={styles.topicMeta}>
                      {paperMetaLine(
                        paper,
                        {
                          theory: (values) => t("paperMetaTheory", values),
                          theorySimple: (values) => t("paperMetaTheorySimple", values),
                          objective: (values) => t("paperMeta", values),
                        },
                        (value) => formatNumber(value, locale),
                      )}
                    </p>
                    {paper.instructions ? <p className={styles.practiceNote}>{paper.instructions}</p> : null}
                  </div>
                  {paper.startable && papers.entitled && paper.durationMinutes ? <StartPaperButton paperId={paper.id} label={t("startPaper")} duration={paper.durationMinutes} instructions={paper.instructions} /> : <span className={styles.practiceNote}>{papers.entitled ? t("paperUnavailable") : t("practiceAccessTitle")}</span>}
                </li>
              ))}</ul>
            )}
          </section>
          <section id="learn" className={styles.section} aria-labelledby="student-subject-summary">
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

          {topics.length > 0 && (subjectCounts?.topicCount ?? 0) > 0 ? <section className={styles.section} aria-labelledby="student-subject-topics">
            <h2 id="student-subject-topics" className={styles.sectionTitle}>
              {t("topicsTitle")}
            </h2>
            {(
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
          </section>:null}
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
          <Button href={practice.resumeHref}>
            <RotateCcw size={16} aria-hidden="true" />
            {t("practiceResume")}
          </Button>
          <Button href={setupHref} variant="secondary">
            {t("practiceStartNew")}
          </Button>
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
          <Button href={setupHref} variant="secondary">
            {t("practiceOpenSetup")}
          </Button>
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
          <Button href={studentRoutes.plans}>
            {t("practiceViewPlans")}
          </Button>
          <Button href={setupHref} variant="secondary">
            {t("practiceOpenSetup")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.practiceBody}>
      <p className={styles.practiceLead}>{t("practiceAvailable", { count: practice.available, formatted: count })}</p>
      <p className={styles.practiceNote}>{t("practiceAvailableBody")}</p>
      <div className={styles.practiceActions}>
        <Button href={setupHref}>
          <PlayCircle size={17} aria-hidden="true" />
          {t("practiceStart")}
        </Button>
      </div>
    </div>
  );
}
