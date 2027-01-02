import {
  ArrowRight,
  BarChart3,
  BookOpenText,
  Calculator,
  FileText,
  FlaskConical,
  Landmark,
  Star,
  type LucideIcon,
} from "@/components/ui/server-icons";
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
import type { PracticeLeague } from "@/lib/student/league/league";
import type { RankingBoard, RankingSummary } from "@/lib/student/rankings/types";
import type { MotivationSummary } from "@/lib/student/motivation/types";
import { studentRoutes } from "@/lib/constants/routes";
import type { GhanaWassceIconKind, PublicSubjectCard } from "@/lib/content/public-subject-display";
import { studentFirstName } from "@/lib/student/profile-display";
import { LeaguePreview } from "@/components/student/league/league-preview";
import { DashboardLeaderboard } from "@/components/student/rankings/dashboard-leaderboard";
import { AchievementsCard } from "@/components/student/motivation/achievements-card";
import { MotivationStrip } from "@/components/student/motivation/motivation-strip";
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
  ranking?: RankingSummary | null;
  rankingBoard?: RankingBoard | null;
  rankingHref?: string;
  league?: PracticeLeague | null;
  motivation?: MotivationSummary | null;
};

export async function StudentDashboardView({
  profile,
  studyAction,
  summary,
  subjects,
  activity,
  access,
  unreadTicketCount = 0,
  ranking = null,
  rankingBoard = null,
  rankingHref,
  league = null,
  motivation = null,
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
          ? t("practiseFocusLede")
          : studyAction.kind === "browse"
            ? t("browseLede")
            : t("pinnedLede");
  const studyCta =
    studyAction.kind === "resume"
      ? t("continuePractice")
      : studyAction.kind === "choose"
        ? t("chooseSubjectsCta")
        : studyAction.kind === "practise"
          ? t("practiseCta")
          : studyAction.kind === "browse"
            ? t("browseCta")
            : t("studyCta");
  const studyBadge =
    studyAction.kind === "resume"
      ? t("continueEyebrow")
      : studyAction.kind === "practise"
        ? t("recommendedBadge")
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

      {motivation ? <MotivationStrip summary={motivation} /> : <LearningSummaryBlock result={summary} />}

      <div className={styles.dashLayout}>
        <div className={styles.dashMain}>
          <section
            className={styles.focusSection}
            aria-labelledby="student-study-heading"
            data-tour="study-action"
            data-tour-study-kind={studyAction.kind === "resume" ? "resume" : "explore"}
          >
            <div className={styles.focusHead}>
              <h2 id="student-focus-label" className={styles.focusTitle}>
                {t("todaysFocus")}
              </h2>
              <Link href={studentRoutes.subjects} className={styles.focusViewAll}>
                {t("viewAllSubjects")}
              </Link>
            </div>
            <div className={styles.focusPanel}>
              <div className={styles.studyHead}>
                <span className={styles.studyIcon} aria-hidden="true">
                  <BookOpenText size={20} />
                </span>
                <div className={styles.studyCopy}>
                  <p className={styles.studyEyebrow}>{studyBadge}</p>
                  <h3 id="student-study-heading" className={styles.studyTitle}>
                    {studyTitle}
                  </h3>
                  <p className={styles.studyLede}>{studyLede}</p>
                </div>
              </div>
              <Link href={studyAction.href} className={styles.studyAction}>
                {studyCta}
                <ArrowRight aria-hidden="true" size={16} />
              </Link>
            </div>
          </section>

          <SubjectsBlock result={subjects} />
          <AccessSummaryBlock result={access} horizontal />
        </div>

        <div className={styles.dashSide}>
          {league ? <LeaguePreview league={league} rankingsHref={rankingHref} /> : <DashboardLeaderboard summary={ranking} board={rankingBoard} openHref={rankingHref} />}
          {motivation ? <AchievementsCard summary={motivation} /> : null}
          <ActivityBlock result={activity} compact />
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
    <section className={styles.summaryStrip} aria-label={t("summaryLabel")} data-tour="summary">
      <div className={styles.summaryItem}>
        <span className={cn(styles.summaryIcon, styles.summaryTintBlue)} aria-hidden="true">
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
        <span className={cn(styles.summaryIcon, styles.summaryTintGreen)} aria-hidden="true">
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
        <span className={cn(styles.summaryIcon, styles.summaryTintGold)} aria-hidden="true">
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
      {showHint ? <p className={styles.summaryHint}>{t("averageScoreHint")}</p> : null}
    </section>
  );
}

async function AccessSummaryBlock({
  result,
  horizontal = false,
}: {
  result: StudentAccessSummaryResult;
  horizontal?: boolean;
}) {
  const t = await getTranslations("student.dashboard");
  const locale = await getLocale();
  const panelClass = cn(styles.accessPanel, horizontal && styles.accessPanelHorizontal);

  if (result.status === "error") {
    return (
      <section className={panelClass} aria-labelledby="student-access-heading">
        <div className={styles.accessRow}>
          <div className={styles.accessCopy}>
            <h2 id="student-access-heading" className={styles.accessTitle}>
              {t("accessActiveTitle")}
            </h2>
            <p className={styles.accessBody}>{t("accessErrorBody")}</p>
          </div>
          <Button href={studentRoutes.plans} variant="secondary">
            {t("viewPlans")}
            <ArrowRight aria-hidden="true" size={14} />
          </Button>
        </div>
      </section>
    );
  }

  if (result.access.kind === "none") {
    return (
      <section
        className={cn(panelClass, styles.accessPanelAccent)}
        aria-labelledby="student-access-heading"
      >
        <div className={styles.accessRow}>
          <div className={styles.accessCopy}>
            <h2 id="student-access-heading" className={styles.accessTitle}>
              {t("accessTitle")}
            </h2>
            <p className={styles.accessBody}>{t("accessNoneBody")}</p>
          </div>
          <Button href={studentRoutes.plans}>
            {t("explorePlans")}
            <ArrowRight aria-hidden="true" size={14} />
          </Button>
        </div>
      </section>
    );
  }

  if (result.access.kind === "expired") {
    return (
      <section
        className={cn(panelClass, styles.accessPanelAccent)}
        aria-labelledby="student-access-heading"
      >
        <div className={styles.accessRow}>
          <div className={styles.accessCopy}>
            <h2 id="student-access-heading" className={styles.accessTitle}>
              {result.access.planName}
            </h2>
            <p className={styles.accessBody}>
              {t("accessExpiredBody", { date: formatDate(result.access.expiredAt, locale) })}
            </p>
          </div>
          <span className={styles.accessBadgeMuted}>{t("accessExpiredBadge")}</span>
          <Button href={studentRoutes.plans}>
            {t("explorePlans")}
            <ArrowRight aria-hidden="true" size={14} />
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className={panelClass} aria-labelledby="student-access-heading">
      <div className={styles.accessRow}>
        <div className={styles.accessCopy}>
          <h2 id="student-access-heading" className={styles.accessTitle}>
            {result.access.planName}
          </h2>
          <p className={styles.accessBody}>
            {t("accessExpires", { date: formatDate(result.access.expiresAt, locale) })}
          </p>
        </div>
        <span className={styles.accessBadge}>{t("accessActiveBadge")}</span>
        <Button href={studentRoutes.plans} variant="secondary">
          {t("viewPlans")}
          <ArrowRight aria-hidden="true" size={14} />
        </Button>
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
  const manageLabel = isPinned ? t("manageSubjects") : t("viewAll");
  const subjects = result.subjects.slice(0, 6);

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
        </div>
        <Button href={result.viewAllHref} variant="secondary">
          {manageLabel}
          <ArrowRight aria-hidden="true" size={14} />
        </Button>
      </div>
      {subjects.length === 0 ? (
        <>
          <p className={styles.emptyTitle}>{t("subjectsEmptyTitle")}</p>
          <p className={styles.emptyBody}>{t("subjectsEmptyBody")}</p>
        </>
      ) : (
        <div className={styles.subjectGrid}>
          {subjects.map((subject, index) => {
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

async function ActivityBlock({
  result,
  compact = false,
}: {
  result: RecentActivityResult;
  compact?: boolean;
}) {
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

  const items = compact ? result.items.slice(0, 3) : result.items;

  return (
    <section
      className={cn(styles.panel, styles.activityPanel)}
      aria-labelledby="student-activity-heading"
      data-tour="activity"
    >
      <div className={styles.activityHead}>
        <h2 id="student-activity-heading" className={styles.panelTitle}>
          {t("activityTitle")}
        </h2>
        <Link href={studentRoutes.progress} className={styles.activityViewAll}>
          {t("activityViewAll")}
        </Link>
      </div>
      {items.length === 0 ? (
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
          {items.map((item) => (
            <li key={item.id} className={styles.activityItem}>
              <Link href={item.href} className={styles.activityLink}>
                <p className={styles.activitySubject}>{item.subjectName}</p>
                <p className={styles.activityMeta}>
                  {item.mode === "mock"
                    ? t("modeMock")
                    : item.mode === "past_paper"
                      ? t("modePastPaper")
                      : t("modePractice")}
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
