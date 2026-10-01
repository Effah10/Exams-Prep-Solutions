"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, Inbox, Loader2, Lock, PlayCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { Button } from "@/components/ui/button";
import { studentRoutes } from "@/lib/constants/routes";
import { practiceAvailabilityAction, startObjectivePracticeAction } from "@/lib/student/practice/actions";
import { startFixturePracticeAction } from "@/lib/student/practice/fixture-actions";
import { practiceCountChoices } from "@/lib/student/practice/types";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";
import { cn } from "@/utils/cn";
import styles from "@/components/student/practice/practice.module.css";

type TopicOption = { id: string; name: string; objectiveCount: number };

/** `unknown`: the access lookup failed, which is not the same as having no trial or subscription. */
export type PracticeAccess = "entitled" | "required" | "unknown";

type Props = {
  subjectId: string;
  subjectSlug: string;
  subjectName: string;
  topics: TopicOption[];
  /** Eligible questions across all topics; null when the count could not be loaded. */
  availableAllTopics: number | null;
  access: PracticeAccess;
  /** From `?topic=`; ignored unless it names a topic with questions. */
  initialTopicId?: string;
  /** Eligible counts per topic loaded with the page (the requested topic and a sole eligible topic). */
  topicCounts?: Record<string, number>;
  /** An unfinished practice attempt for this subject. */
  resumeHref?: string | null;
  /** Dev-only fixture mode: no live RPC. */
  fixtureMode?: boolean;
};

type Availability = { state: "ready"; count: number } | { state: "loading" } | { state: "error" };

const ALL = "all";

export function PracticeSetupForm({
  subjectId,
  subjectSlug,
  subjectName,
  topics,
  availableAllTopics,
  access,
  initialTopicId,
  topicCounts = {},
  resumeHref,
  fixtureMode = false,
}: Props) {
  const t = useTranslations("student.practice");
  const tNav = useTranslations("student.nav");
  const router = useRouter();
  const topicFieldId = useId();
  const countFieldId = useId();
  const reasonId = useId();
  const eligibleTopics = topics.filter((topic) => topic.objectiveCount > 0);
  const hiddenTopics = topics.length - eligibleTopics.length;
  const soleTopic = eligibleTopics.length === 1 ? eligibleTopics[0] : null;
  const soleTopicCount = soleTopic ? (topicCounts[soleTopic.id] ?? (fixtureMode ? soleTopic.objectiveCount : null)) : null;
  // General practice also includes questions without a topic, so one topic is only the whole subject when it holds every eligible question.
  const singleTopic = soleTopic && soleTopicCount !== null && soleTopicCount === availableAllTopics ? soleTopic : null;
  const topiclessOnly = eligibleTopics.length === 0 && availableAllTopics !== null && availableAllTopics > 0;
  const preselected = eligibleTopics.find((topic) => topic.id === initialTopicId) ?? singleTopic;
  const subjectHref = fixtureMode ? `/dev/student-subjects?slug=${subjectSlug}` : studentSubjectDetailHref(subjectSlug);
  const subjectsHref = fixtureMode ? "/dev/student-subjects" : studentRoutes.subjects;

  const [topicId, setTopicId] = useState<string>(preselected?.id ?? ALL);
  const [requestedCount, setRequestedCount] = useState<number | null>(null);
  const [availability, setAvailability] = useState<Record<string, Availability>>(() => {
    const seed: Record<string, Availability> = {
      [ALL]: availableAllTopics === null ? { state: "error" } : { state: "ready", count: availableAllTopics },
    };
    for (const [id, count] of Object.entries(topicCounts)) seed[id] = { state: "ready", count };
    return seed;
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [refreshing, startRefresh] = useTransition();
  const requestId = useRef<{ key: string; id: string } | null>(null);

  const selectedTopic = topicId === ALL ? null : topicId;
  const selectedTopicName = selectedTopic ? topics.find((topic) => topic.id === selectedTopic)?.name ?? "" : t("allTopics");
  const topicAvailability: Availability =
    availability[topicId] ??
    (fixtureMode ? { state: "ready", count: topics.find((topic) => topic.id === selectedTopic)?.objectiveCount ?? 0 } : { state: "loading" });
  const available = topicAvailability.state === "ready" ? topicAvailability.count : 0;
  const countChoices = practiceCountChoices(available);
  const effectiveCount = requestedCount && countChoices.includes(requestedCount) ? requestedCount : (countChoices[countChoices.length - 1] ?? 0);
  const noQuestions = eligibleTopics.length === 0 && availableAllTopics !== null && availableAllTopics < 1;

  const entitled = access === "entitled";
  // Access problems are explained once, by the notice under the Start button.
  const blockedReason: string | null = !entitled
    ? null
    : topicAvailability.state === "loading"
      ? t("availabilityLoading")
      : topicAvailability.state === "error"
        ? t("reasonAvailability")
        : effectiveCount < 1
          ? t("reasonNoQuestions")
          : null;
  const startDisabled = pending || blockedReason !== null || !entitled;

  const loadAvailability = (key: string) => {
    if (fixtureMode || key === ALL) {
      if (key === ALL) startRefresh(() => router.refresh());
      return;
    }
    setAvailability((prev) => ({ ...prev, [key]: { state: "loading" } }));
    void practiceAvailabilityAction({ subjectId, topicId: key }).then((result) => {
      setAvailability((prev) => ({
        ...prev,
        [key]: result.status === "ok" ? { state: "ready", count: result.data.availableCount } : { state: "error" },
      }));
    });
  };

  const onStart = () => {
    setError(null);
    // The same request id is reused for retries of one choice, so a lost response never starts twice.
    const key = `${topicId}:${effectiveCount}`;
    if (requestId.current?.key !== key) requestId.current = { key, id: crypto.randomUUID() };
    const clientRequestId = requestId.current.id;

    startTransition(async () => {
      if (fixtureMode) {
        const session = await startFixturePracticeAction({ requestedCount: effectiveCount, topicId: selectedTopic, clientRequestId });
        sessionStorage.setItem(`eps-fixture-practice:${session.attemptId}`, JSON.stringify(session));
        router.push(`/dev/student-practice/session?attemptId=${session.attemptId}`);
        return;
      }

      const result = await startObjectivePracticeAction({ subjectId, topicId: selectedTopic, requestedCount: effectiveCount, clientRequestId });
      if (result.status !== "ok" || !result.href) {
        setError(result.status === "error" ? result.code : "start_failed");
        return;
      }
      router.push(result.href);
    });
  };

  return (
    <div className={styles.page}>
      <StudentBreadcrumb
        items={[
          { label: tNav("subjects"), href: subjectsHref },
          { label: subjectName, href: subjectHref },
          { label: t("crumbSetup") },
        ]}
      />
      <header className={styles.pageHead}>
        <Link href={subjectHref} className={styles.backLink}>
          <ArrowLeft size={14} aria-hidden="true" />
          {t("backToSubject")}
        </Link>
        <h1 className={styles.title}>{t("setupTitle", { subject: subjectName })}</h1>
        <p className={styles.lede}>{t("setupLede")}</p>
      </header>

      {noQuestions ? (
        <section className={cn(styles.panel, styles.emptyState)} aria-labelledby="practice-empty" data-testid="practice-empty">
          <span className={styles.emptyIcon} aria-hidden="true">
            <Inbox size={20} />
          </span>
          <h2 id="practice-empty" className={styles.panelTitle}>
            {t("emptyTitle")}
          </h2>
          <p className={styles.hint}>{t("emptyBody")}</p>
          <Button href={subjectHref} variant="secondary">
            <ArrowLeft size={16} aria-hidden="true" />
            {t("backToSubject")}
          </Button>
        </section>
      ) : (
        <div className={styles.layout}>
          <div className={styles.main}>
            {resumeHref ? (
              <section className={cn(styles.panel, styles.resumePanel)} aria-labelledby="practice-resume">
                <div className={styles.resumeCopy}>
                  <h2 id="practice-resume" className={styles.panelTitle}>
                    {t("resumeTitle")}
                  </h2>
                  <p className={styles.hint}>{t("resumeBody")}</p>
                </div>
                <Link href={resumeHref} className={styles.primary}>
                  <RotateCcw size={16} aria-hidden="true" />
                  {t("resume")}
                </Link>
              </section>
            ) : null}

            <section className={styles.panel} aria-labelledby="practice-choose">
              <div className={styles.panelHead}>
                <h2 id="practice-choose" className={styles.panelTitle}>
                  {t("chooseTitle")}
                </h2>
              </div>
              <div className={styles.groups}>
                <div className={styles.group} role="group" aria-labelledby={`${topicFieldId}-label`}>
                  <h3 className={styles.groupTitle} id={`${topicFieldId}-label`}>
                    {t("topicLabel")}
                  </h3>
                  {singleTopic || topiclessOnly ? (
                    <p className={styles.staticValue} data-testid="topic-static">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {singleTopic ? singleTopic.name : t("allTopics")}
                    </p>
                  ) : (
                    <AdminSelect
                      id={topicFieldId}
                      labelId={`${topicFieldId}-label`}
                      allValue={ALL}
                      value={topicId}
                      search={{ label: t("searchTopics"), noMatches: t("noTopicMatches") }}
                      onChange={(next) => {
                        setTopicId(next);
                        setRequestedCount(null);
                        setError(null);
                        if (!availability[next]) loadAvailability(next);
                      }}
                      options={[
                        { value: ALL, label: t("allTopics") },
                        ...eligibleTopics.map((topic) => ({ value: topic.id, label: topic.name, tag: String(topic.objectiveCount) })),
                      ]}
                    />
                  )}
                  {singleTopic ? <p className={styles.hint}>{t("onlyTopic")}</p> : null}
                  {topiclessOnly ? <p className={styles.hint}>{t("noTopicsYet")}</p> : null}
                  {soleTopic && !singleTopic && !topiclessOnly ? <p className={styles.hint}>{t("someWithoutTopic")}</p> : null}
                  {hiddenTopics > 0 && eligibleTopics.length > 0 ? <p className={styles.hint}>{t("hiddenTopics", { count: hiddenTopics })}</p> : null}
                </div>

                <div className={styles.group} role="group" aria-labelledby={`${countFieldId}-label`}>
                  <h3 className={styles.groupTitle} id={`${countFieldId}-label`}>
                    {t("countLabel")}
                  </h3>
                  {topicAvailability.state === "loading" ? (
                    <p className={cn(styles.staticValue, styles.loadingValue)} role="status">
                      <Loader2 size={16} aria-hidden="true" className={styles.spin} />
                      {t("availabilityLoading")}
                    </p>
                  ) : topicAvailability.state === "error" ? (
                    <div className={styles.notice} data-tone="error" role="alert">
                      <AlertTriangle size={18} aria-hidden="true" />
                      <div className={styles.noticeBody}>
                        <p className={styles.noticeTitle}>{t("errors.availability_failed")}</p>
                        <div className={styles.noticeActions}>
                          <button type="button" className={styles.secondary} onClick={() => loadAvailability(topicId)} disabled={refreshing}>
                            {refreshing ? t("retrying") : t("retry")}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : countChoices.length === 0 ? (
                    <p className={styles.staticValue}>{t("noQuestions")}</p>
                  ) : countChoices.length === 1 ? (
                    <p className={styles.staticValue} data-testid="count-static">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {t("countOption", { count: countChoices[0] })}
                    </p>
                  ) : (
                    <AdminSelect
                      id={countFieldId}
                      labelId={`${countFieldId}-label`}
                      allValue={null}
                      value={String(effectiveCount)}
                      onChange={(next) => setRequestedCount(Number(next))}
                      options={countChoices.map((count) => ({ value: String(count), label: t("countOption", { count }) }))}
                    />
                  )}
                  {topicAvailability.state === "ready" && available > 0 ? <p className={styles.hint}>{t("availableCount", { count: available })}</p> : null}
                </div>
              </div>
            </section>
          </div>

          <aside className={styles.rail} aria-labelledby="practice-summary">
            <section className={styles.panel}>
              <div className={styles.panelHead}>
                <h2 id="practice-summary" className={styles.panelTitle}>
                  {t("summaryTitle")}
                </h2>
              </div>
              <dl className={styles.summaryList}>
                <div className={styles.summaryRow}>
                  <dt>{t("topicLabel")}</dt>
                  <dd>{selectedTopicName}</dd>
                </div>
                <div className={styles.summaryRow}>
                  <dt>{t("countLabel")}</dt>
                  <dd>{effectiveCount > 0 ? t("countOption", { count: effectiveCount }) : "—"}</dd>
                </div>
                <div className={styles.summaryRow}>
                  <dt>{t("timingLabel")}</dt>
                  <dd>{t("untimed")}</dd>
                </div>
              </dl>
              <div className={styles.startBlock}>
                <button
                  type="button"
                  className={cn(styles.primary, styles.block)}
                  disabled={startDisabled}
                  aria-busy={pending}
                  aria-describedby={!entitled || blockedReason ? reasonId : undefined}
                  onClick={onStart}
                >
                  <PlayCircle size={17} aria-hidden="true" />
                  {pending ? t("starting") : error ? t("retryStart") : resumeHref ? t("startNew") : t("start")}
                </button>
                {access === "required" ? (
                  <div id={reasonId} className={styles.notice} data-tone="access" role="status" data-testid="access-notice">
                    <Lock size={18} aria-hidden="true" />
                    <div className={styles.noticeBody}>
                      <p className={styles.noticeTitle}>{t("accessTitle")}</p>
                      <p className={styles.hint}>{t("accessBody")}</p>
                      <div className={styles.noticeActions}>
                        <Button href={studentRoutes.plans} variant="secondary">
                          {t("viewPlans")}
                        </Button>
                        <Link href={studentRoutes.help} className={styles.quietLink}>
                          {t("contactSupport")}
                        </Link>
                      </div>
                    </div>
                  </div>
                ) : access === "unknown" ? (
                  <div id={reasonId} className={styles.notice} data-tone="error" role="alert" data-testid="access-unknown">
                    <AlertTriangle size={18} aria-hidden="true" />
                    <div className={styles.noticeBody}>
                      <p className={styles.noticeTitle}>{t("accessUnknownTitle")}</p>
                      <p className={styles.hint}>{t("accessUnknownBody")}</p>
                      <div className={styles.noticeActions}>
                        <button type="button" className={styles.secondary} onClick={() => startRefresh(() => router.refresh())} disabled={refreshing}>
                          {refreshing ? t("retrying") : t("retry")}
                        </button>
                        <Link href={studentRoutes.help} className={styles.quietLink}>
                          {t("contactSupport")}
                        </Link>
                      </div>
                    </div>
                  </div>
                ) : blockedReason ? (
                  <p id={reasonId} className={styles.hint}>
                    {blockedReason}
                  </p>
                ) : (
                  <p className={styles.hint}>{t("untimedNote")}</p>
                )}
                {error ? (
                  <p className={styles.error} role="alert">
                    {t(`errors.${error}` as "errors.start_failed")}
                  </p>
                ) : null}
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
