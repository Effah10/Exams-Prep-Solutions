"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import { startObjectivePracticeAction } from "@/lib/student/practice/actions";
import {
  createFixturePracticeSession,
  assertNoAnswerKeysInSession,
} from "@/lib/student/practice/fixtures";
import { practiceCountChoices } from "@/lib/student/practice/types";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";
import styles from "@/components/student/practice/practice.module.css";

type TopicOption = { id: string; name: string; objectiveCount: number };

type Props = {
  subjectId: string;
  subjectSlug: string;
  subjectName: string;
  topics: TopicOption[];
  availableAllTopics: number;
  entitled: boolean;
  /** Dev-only fixture mode: no live RPC. */
  fixtureMode?: boolean;
};

export function PracticeSetupForm({
  subjectId,
  subjectSlug,
  subjectName,
  topics,
  availableAllTopics,
  entitled,
  fixtureMode = false,
}: Props) {
  const t = useTranslations("student.practice");
  const router = useRouter();
  const topicFieldId = useId();
  const countFieldId = useId();
  const [topicId, setTopicId] = useState<string>("all");
  const [requestedCount, setRequestedCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const selectedTopic = topicId === "all" ? null : topicId;
  const available =
    selectedTopic === null
      ? availableAllTopics
      : (topics.find((topic) => topic.id === selectedTopic)?.objectiveCount ?? 0);
  const countChoices = practiceCountChoices(available);
  const effectiveCount =
    requestedCount && countChoices.includes(requestedCount)
      ? requestedCount
      : (countChoices[countChoices.length - 1] ?? 0);

  const startDisabled =
    pending || effectiveCount < 1 || (!fixtureMode && !entitled);

  const onStart = () => {
    setError(null);
    startTransition(async () => {
      const clientRequestId = crypto.randomUUID();

      if (fixtureMode) {
        const session = createFixturePracticeSession({
          requestedCount: effectiveCount,
          topicId: selectedTopic,
          clientRequestId,
        });
        assertNoAnswerKeysInSession(session);
        sessionStorage.setItem(`eps-fixture-practice:${session.attemptId}`, JSON.stringify(session));
        router.push(`/dev/student-practice/session?attemptId=${session.attemptId}`);
        return;
      }

      const result = await startObjectivePracticeAction({
        subjectId,
        topicId: selectedTopic,
        requestedCount: effectiveCount,
        clientRequestId,
      });

      if (result.status !== "ok" || !result.href) {
        setError(result.status === "error" ? result.code : "start_failed");
        return;
      }

      router.push(result.href);
    });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t("setupTitle", { subject: subjectName })}</h1>
          <p className={styles.meta}>
            <span className={styles.badge}>{t("untimed")}</span>
          </p>
          <p className={styles.meta}>{t("setupLede")}</p>
        </div>
        <Link href={studentSubjectDetailHref(subjectSlug)} className={styles.secondary}>
          {t("backToSubject")}
        </Link>
      </header>

      <section className={styles.panel}>
        {!fixtureMode && !entitled ? (
          <p className={styles.hint} role="status">
            {t("notEntitled")}
          </p>
        ) : null}

        <div className={styles.field}>
          <label className={styles.label} htmlFor={topicFieldId}>
            {t("topicLabel")}
          </label>
          <select
            id={topicFieldId}
            className={styles.select}
            value={topicId}
            onChange={(event) => {
              setTopicId(event.target.value);
              setRequestedCount(null);
            }}
          >
            <option value="all">
              {t("allTopics")} ({availableAllTopics})
            </option>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name} ({topic.objectiveCount})
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor={countFieldId}>
            {t("countLabel")}
          </label>
          {countChoices.length === 0 ? (
            <p className={styles.hint}>{t("noQuestions")}</p>
          ) : (
            <select
              id={countFieldId}
              className={styles.select}
              value={effectiveCount}
              onChange={(event) => setRequestedCount(Number(event.target.value))}
            >
              {countChoices.map((count) => (
                <option key={count} value={count}>
                  {t("countOption", { count })}
                </option>
              ))}
            </select>
          )}
          {available > 0 && effectiveCount < (requestedCount ?? effectiveCount) ? null : null}
          {available > 0 && available < 5 ? (
            <p className={styles.hint}>{t("fewerAvailable", { count: available })}</p>
          ) : null}
          {available >= 5 && effectiveCount < available && countChoices[countChoices.length - 1] === effectiveCount ? (
            <p className={styles.hint}>{t("usingAvailable", { count: effectiveCount, available })}</p>
          ) : null}
        </div>

        <p className={styles.hint}>{t("untimedNote")}</p>

        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={startDisabled} onClick={onStart}>
            {pending ? t("starting") : t("start")}
          </button>
        </div>
        {error ? <p className={styles.error}>{t(`errors.${error}` as "errors.start_failed")}</p> : null}
      </section>
    </div>
  );
}
