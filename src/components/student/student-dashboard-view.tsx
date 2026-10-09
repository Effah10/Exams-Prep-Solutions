import {
  ArrowRight,
  BarChart3,
  BookOpenText,
  Calculator,
  FileText,
  FlaskConical,
  Landmark,
  LifeBuoy,
  Star,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import {
  type DashboardSubjectsResult,
  type LearningSummaryResult,
  type RecentActivityResult,
  type DashboardStudyAction,
} from "@/lib/student/dashboard-data";
import type { StudentAccessSummaryResult } from "@/lib/student/access-summary";
import { displayCountryName, formatDate, formatNumber } from "@/i18n/display";
import type { AuthProfile } from "@/lib/auth/types";
import { studentRoutes } from "@/lib/constants/routes";
import type { GhanaWassceIconKind, PublicSubjectCard } from "@/lib/content/public-subject-display";
import { studentFirstName } from "@/lib/student/profile-display";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-portal.module.css";

const ICON_BY_KIND: Record<GhanaWassceIconKind, LucideIcon> = {
  language: BookOpenText,
  mathematics: Calculator,
  science: FlaskConical,
  humanities: Landmark,
  agriculture: BookOpenText,
  business: BookOpenText,
  technical: BookOpenText,
  arts: BookOpenText,
  home: BookOpenText,
  religion: BookOpenText,
  ict: BookOpenText,
  geography: Landmark,
  music: BookOpenText,
};

const TINT_BY_SLUG: Record<string, string> = {
  "english-language": styles.iconEnglish,
  mathematics: styles.iconMaths,
  "integrated-science": styles.iconScience,
  "social-studies": styles.iconSocial,
};

const TINT_BY_INDEX = [styles.iconEnglish, styles.iconMaths, styles.iconScience, styles.iconSocial] as const;

const BLURB_BY_SLUG: Record<string, "english" | "mathematics" | "science" | "social"> = {
  "english-language": "english",
  mathematics: "mathematics",
  "integrated-science": "science",
  "social-studies": "social",
};

type DashboardViewProps = {
  profile: AuthProfile;
  studyAction: DashboardStudyAction;
  summary: LearningSummaryResult;
  subjects: DashboardSubjectsResult;
  activity: RecentActivityResult;
  access: StudentAccessSummaryResult;
  unreadTicketCount?: number;
};

export async function StudentDashboardView({
  profile,
  studyAction,
  summary,
  subjects,
  activity,
  access,
  unreadTicketCount = 0,
}: DashboardViewProps) {
  const t = await getTranslations("student.dashboard");
  const tCandidate = await getTranslations("student.candidate");
  const tCommon = await getTranslations("common");
  const locale = await getLocale();
  const firstName = studentFirstName(profile.fullName);
  const country = displayCountryName(profile.countryCode, locale);
  const candidateLabel = profile.candidateType ? tCandidate(profile.candidateType) : null;
  const metaParts = [country, candidateLabel].filter(Boolean);

  const tCatalog = await getTranslations("public.subjects.catalog");
  const pinnedName =
    studyAction.kind === "practise" ? tCatalog(`${studyAction.copyKey}.name` as Parameters<typeof tCatalog>[0]) : "";
  const studyTitle =
    studyAction.kind === "resume"
      ? t("continueTitle")
      : studyAction.kind === "choose"
        ? t("chooseTitle")
        : studyAction.kind === "practise"
          ? t("practiseTitle", { subject: pinnedName })
          : studyAction.kind === "browse"
            ? t("browseTitle")
            : t("pinnedTitle");
  const studyLede =
    studyAction.kind === "resume"
      ? t("continueLede", { subject: studyAction.subjectName })
      : studyAction.kind === "choose"
        ? t("chooseLede")
        : studyAction.kind === "practise"
          ? `${t("practiseReady", { count: studyAction.available })}${studyAction.otherSubjects > 0 ? ` ${t("practiseOtherSubjects", { count: studyAction.otherSubjects })}` : ""}`
          : studyAction.kind === "browse"
            ? t("browseLede")
            : t("pinnedLede");
  const studyCta =
    studyAction.kind === "resume"
      ? t("continuePractice")
      : studyAction.kind === "choose"
        ? t("chooseSubjectsCta")
        : studyAction.kind === "practise"
          ? t("practiseCta", { subject: pinnedName })
          : studyAction.kind === "browse"
            ? t("browseCta")
            : t("studyCta");
  const studyEyebrow =
    studyAction.kind === "resume"
      ? t("continueEyebrow")
      : studyAction.kind === "practise"
        ? t("practiceAvailableEyebrow")
        : studyAction.kind === "browse"
          ? t("nextStepEyebrow")
          : t("studyEyebrow");

  return (
    <div>
      <div className={styles.welcome}>
        <div>
          <h1 className={styles.welcomeTitle}>{t("welcome", { name: firstName })}</h1>
          <p className={styles.welcomeLede}>{t("lede")}</p>
        </div>
        {metaParts.length > 0 ? <p className={styles.welcomeMeta}>{metaParts.join(" • ")}</p> : null}
      </div>

      {unreadTicketCount > 0 ? (
        <section className={styles.supportNotice} aria-labelledby="support-replies-heading">
          <div>
            <h2 id="support-replies-heading" className={styles.supportNoticeTitle}>
              {t("supportRepliedTitle", { count: unreadTicketCount })}
            </h2>
            <p className={styles.supportNoticeBody}>{t("supportRepliedBody")}</p>
          </div>
          <Link href={`${studentRoutes.helpTickets}?status=unread`} className={styles.supportNoticeAction}>
            {t("viewReplies")}
            <ArrowRight aria-hidden="true" size={14} />
          </Link>
        </section>
      ) : null}

      <section
        className={styles.studyCard}
        aria-labelledby="student-study-heading"
        data-tour="study-action"
        data-tour-study-kind={studyAction.kind === "resume" ? "resume" : "explore"}
      >
        <div className={styles.studyHead}>
          <span className={styles.studyIcon} aria-hidden="true">
            <BookOpenText size={20} />
          </span>
          <div className={styles.studyCopy}>
            <p className={styles.studyEyebrow}>{studyEyebrow}</p>
            <h2 id="student-study-heading" className={styles.studyTitle}>
              {studyTitle}
            </h2>
            <p className={styles.studyLede}>{studyLede}</p>
          </div>
        </div>
        <Link href={studyAction.href} className={styles.studyAction}>
          {studyCta}
          <ArrowRight aria-hidden="true" size={16} />
        </Link>
      </section>

      <LearningSummaryBlock result={summary} />

      <div className={styles.grid}>
        <SubjectsBlock result={subjects} />
        <div className={styles.sideStack}>
          <AccessSummaryBlock result={access} />
          <ActivityBlock result={activity} />
          <section
            className={cn(styles.panel, styles.dashboardHelp)}
            aria-labelledby="student-help-heading"
            data-tour="help"
          >
            <div className={styles.helpRow}>
              <span className={styles.helpIcon} aria-hidden="true">
                <LifeBuoy size={18} />
              </span>
              <div>
                <h2 id="student-help-heading" className={styles.helpTitle}>
                  {t("helpTitle")}
                </h2>
                <p className={styles.helpBody}>{t("helpBody")}</p>
                <Link href={studentRoutes.help} className={styles.helpLink}>
                  {t("helpCta")}
                  <ArrowRight aria-hidden="true" size={14} />
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>

      <p className={styles.tagline}>{tCommon("tagline")}</p>
    </div>
  );
}

async function LearningSummaryBlock({ result }: { result: LearningSummaryResult }) {
  const t = await getTranslations("student.dashboard");
  const locale = await getLocale();

  if (result.status === "error") {
    return (
      <div className={styles.errorPanel} role="alert">
        <h2 className={styles.errorTitle}>{t("summaryErrorTitle")}</h2>
        <p className={styles.errorBody}>{t("summaryErrorBody")}</p>
        <Link href={studentDashboardHref()} className={styles.retry}>
          {t("retry")}
        </Link>
      </div>
    );
  }

  const { completedSessions, questionsAnswered, averageScore } = result.summary;
  const showHint = averageScore === null;

  return (
    <section className={styles.summary} aria-label={t("summaryLabel")} data-tour="summary">
      <div className={styles.summaryMetrics}>
        <div className={styles.summaryItem}>
          <span className={styles.summaryIcon} aria-hidden="true">
            <FileText size={18} />
          </span>
          <div>
            <p className={styles.summaryLabel}>
              <span className={styles.summaryLabelFull}>{t("completedSessions")}</span>
              <span className={styles.summaryLabelShort}>{t("completedSessionsShort")}</span>
            </p>
            <p className={styles.summaryValue}>{formatNumber(completedSessions, locale)}</p>
          </div>
        </div>
        <div className={styles.summaryItem}>
          <span className={styles.summaryIcon} aria-hidden="true">
            <BarChart3 size={18} />
          </span>
          <div>
            <p className={styles.summaryLabel}>
              <span className={styles.summaryLabelFull}>{t("questionsAnswered")}</span>
              <span className={styles.summaryLabelShort}>{t("questionsAnsweredShort")}</span>
            </p>
            <p className={styles.summaryValue}>{formatNumber(questionsAnswered, locale)}</p>
          </div>
        </div>
        <div className={styles.summaryItem}>
          <span className={styles.summaryIcon} aria-hidden="true">
            <Star size={18} />
          </span>
          <div>
            <p className={styles.summaryLabel}>
              <span className={styles.summaryLabelFull}>{t("averageScore")}</span>
              <span className={styles.summaryLabelShort}>{t("averageScoreShort")}</span>
            </p>
            <p className={styles.summaryValue}>
              {averageScore === null ? "—" : `${formatNumber(averageScore, locale)}%`}
            </p>
          </div>
        </div>
      </div>
      {showHint ? <p className={styles.summaryHint}>{t("averageScoreHint")}</p> : null}
    </section>
  );
}

async function AccessSummaryBlock({ result }: { result: StudentAccessSummaryResult }) {
  const t = await getTranslations("student.dashboard");
  const locale = await getLocale();

  if (result.status === "error") {
    return (
      <section className={styles.accessPanel} aria-labelledby="student-access-heading">
        <div className={styles.accessRow}>
          <span className={styles.accessIcon} aria-hidden="true">
            <BookOpenText size={18} />
          </span>
          <div className={styles.accessCopy}>
            <h2 id="student-access-heading" className={styles.accessTitle}>
              {t("accessActiveTitle")}
            </h2>
            <p className={styles.accessBody}>{t("accessErrorBody")}</p>
            <Button href={studentRoutes.plans} variant="secondary">
              {t("viewPlans")}
              <ArrowRight aria-hidden="true" size={14} />
            </Button>
          </div>
        </div>
      </section>
    );
  }

  if (result.access.kind === "none") {
    return (
      <section
        className={cn(styles.accessPanel, styles.accessPanelAccent)}
        aria-labelledby="student-access-heading"
      >
        <div className={styles.accessRow}>
          <span className={styles.accessIcon} aria-hidden="true">
            <BookOpenText size={18} />
          </span>
          <div className={styles.accessCopy}>
            <h2 id="student-access-heading" className={styles.accessTitle}>
              {t("accessTitle")}
            </h2>
            <p className={styles.accessBody}>{t("accessNoneBody")}</p>
            <Button href={studentRoutes.plans}>
              {t("explorePlans")}
              <ArrowRight aria-hidden="true" size={14} />
            </Button>
          </div>
        </div>
      </section>
    );
  }

  if (result.access.kind === "expired") {
    return (
      <section
        className={cn(styles.accessPanel, styles.accessPanelAccent)}
        aria-labelledby="student-access-heading"
      >
        <div className={styles.accessRow}>
          <span className={styles.accessIcon} aria-hidden="true">
            <BookOpenText size={18} />
          </span>
          <div className={styles.accessCopy}>
            <h2 id="student-access-heading" className={styles.accessTitle}>
              {t("accessActiveTitle")}
            </h2>
            <p className={styles.accessPlan}>{result.access.planName}</p>
            <p className={styles.accessBody}>
              {t("accessExpiredBody", { date: formatDate(result.access.expiredAt, locale) })}
            </p>
            <Button href={studentRoutes.plans}>
              {t("explorePlans")}
              <ArrowRight aria-hidden="true" size={14} />
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.accessPanel} aria-labelledby="student-access-heading">
      <div className={styles.accessRow}>
        <span className={styles.accessIconMuted} aria-hidden="true">
          <BookOpenText size={18} />
        </span>
        <div className={styles.accessCopy}>
          <h2 id="student-access-heading" className={styles.accessTitle}>
            {t("accessActiveTitle")}
          </h2>
          <p className={styles.accessPlan}>{result.access.planName}</p>
          <p className={styles.accessBody}>
            {t("accessExpires", { date: formatDate(result.access.expiresAt, locale) })}
          </p>
          <Button href={studentRoutes.plans} variant="secondary">
            {t("viewPlans")}
            <ArrowRight aria-hidden="true" size={14} />
          </Button>
        </div>
      </div>
    </section>
  );
}

async function SubjectsBlock({ result }: { result: DashboardSubjectsResult }) {
  const t = await getTranslations("student.dashboard");

  if (result.status === "error") {
    return (
      <div className={styles.errorPanel} role="alert">
        <h2 className={styles.errorTitle}>{t("subjectsErrorTitle")}</h2>
        <p className={styles.errorBody}>{t("subjectsErrorBody")}</p>
        <Link href={studentDashboardHref()} className={styles.retry}>
          {t("retry")}
        </Link>
      </div>
    );
  }

  const isPinned = result.mode === "pinned";
  const title = isPinned ? t("mySubjectsTitle") : t("subjectsTitle");
  const lede = isPinned ? t("mySubjectsLede") : t("subjectsLede");
  const ledeSupport = t("subjectsLedeSupport");
  const manageLabel = isPinned ? t("manageSubjects") : t("viewAll");

  return (
    <section
      className={styles.subjectsPanel}
      aria-labelledby="student-subjects-heading"
    >
      <div className={styles.sectionHead} data-tour="subjects">
        <div>
          <h2 id="student-subjects-heading" className={styles.sectionTitle}>
            {title}
          </h2>
          <p className={styles.sectionLede}>{lede}</p>
          {!isPinned ? <p className={styles.sectionHint}>{t("pinHint")}</p> : null}
          <p className={styles.sectionLedeSupport}>{ledeSupport}</p>
          <details className={styles.sectionDetails}>
            <summary className={styles.sectionDetailsSummary}>{t("subjectsSyllabusDetails")}</summary>
            <p className={styles.sectionLede}>{ledeSupport}</p>
          </details>
        </div>
        <Button href={result.viewAllHref} variant="secondary">
          {manageLabel}
          <ArrowRight aria-hidden="true" size={14} />
        </Button>
      </div>
      {result.subjects.length === 0 ? (
        <>
          <p className={styles.emptyTitle}>{t("subjectsEmptyTitle")}</p>
          <p className={styles.emptyBody}>{t("subjectsEmptyBody")}</p>
        </>
      ) : (
        <div className={styles.subjectGrid}>
          {result.subjects.map((subject, index) => {
            const blurbKey = BLURB_BY_SLUG[subject.slug];
            const label = blurbKey
              ? t(`blurb.${blurbKey}.name` as "blurb.english.name")
              : subject.name;
            const focus = blurbKey
              ? t(`blurb.${blurbKey}.focus` as "blurb.english.focus")
              : t("publishedSubjectFocus");

            return (
              <SubjectCard
                key={subject.id}
                subject={subject}
                index={index}
                label={label}
                focus={focus}
                viewLabel={t("viewSubject")}
                coreLabel={t("coreBadge")}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}

function SubjectCard({
  subject,
  index,
  label,
  focus,
  viewLabel,
  coreLabel,
}: {
  subject: PublicSubjectCard;
  index: number;
  label: string;
  focus: string;
  viewLabel: string;
  coreLabel: string;
}) {
  const Icon = ICON_BY_KIND[subject.icon] ?? BookOpenText;
  const tint = TINT_BY_SLUG[subject.slug] ?? TINT_BY_INDEX[index % TINT_BY_INDEX.length];

  return (
    <Link
      href={`${studentRoutes.subjects}/${subject.slug}`}
      className={styles.subjectCard}
      aria-label={`${label}${subject.isCore ? `, ${coreLabel}` : ""}`}
    >
      <span className={cn(styles.subjectIcon, tint)} aria-hidden="true">
        <Icon size={18} />
      </span>
      <div className={styles.subjectBody}>
        {subject.isCore ? <span className={styles.badge}>{coreLabel}</span> : null}
        <h3 className={styles.subjectName}>{label}</h3>
        <p className={styles.subjectFocus}>{focus}</p>
        <span className={styles.subjectLink}>
          {viewLabel}
          <ArrowRight aria-hidden="true" size={14} />
        </span>
      </div>
    </Link>
  );
}

async function ActivityBlock({ result }: { result: RecentActivityResult }) {
  const t = await getTranslations("student.dashboard");
  const locale = await getLocale();

  if (result.status === "error") {
    return (
      <div className={styles.errorPanel} role="alert">
        <h2 className={styles.errorTitle}>{t("activityErrorTitle")}</h2>
        <p className={styles.errorBody}>{t("activityErrorBody")}</p>
        <Link href={studentDashboardHref()} className={styles.retry}>
          {t("retry")}
        </Link>
      </div>
    );
  }

  return (
    <section
      className={cn(styles.panel, styles.activityPanel)}
      aria-labelledby="student-activity-heading"
      data-tour="activity"
    >
      <h2 id="student-activity-heading" className={styles.panelTitle}>
        {t("activityTitle")}
      </h2>
      {result.items.length === 0 ? (
        <div className={styles.emptyActivity}>
          <span className={styles.emptyIcon} aria-hidden="true">
            <FileText size={18} />
          </span>
          <div className={styles.emptyActivityCopy}>
            <p className={styles.emptyTitle}>{t("activityEmptyTitle")}</p>
            <p className={styles.emptyBody}>{t("activityEmptyBody")}</p>
          </div>
        </div>
      ) : (
        <ul className={styles.activityList} tabIndex={0}>
          {result.items.map((item) => (
            <li key={item.id} className={styles.activityItem}>
              <Link href={item.href} className={styles.activityLink}>
                <p className={styles.activitySubject}>{item.subjectName}</p>
                <p className={styles.activityMeta}>
                  {item.mode === "mock" ? t("modeMock") : item.mode === "past_paper" ? t("modePastPaper") : t("modePractice")}
                  {" · "}
                  {formatDate(item.submittedAt, locale)}
                  {item.percentage !== null ? ` · ${formatNumber(item.percentage, locale)}%` : ""}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function studentDashboardHref() {
  return "/student/dashboard";
}
