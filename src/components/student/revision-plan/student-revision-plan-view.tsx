import { ArrowLeft } from "@/components/ui/server-icons";
import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { studentRoutes } from "@/lib/constants/routes";
import type { RevisionPlan, RevisionPlanActivity } from "@/lib/student/revision-plan/types";
import { RevisionActivityActions, RevisionPlanRefreshButton } from "./revision-plan-actions";
import styles from "./revision-plan.module.css";

export function StudentRevisionPlanView({
  plan,
  status,
}: {
  plan: RevisionPlan | null;
  status: "ok" | "unavailable" | "error" | "forbidden";
}) {
  return <RevisionPlanBody plan={plan} status={status} />;
}

async function RevisionPlanBody({
  plan,
  status,
}: {
  plan: RevisionPlan | null;
  status: "ok" | "unavailable" | "error" | "forbidden";
}) {
  const t = await getTranslations("student.revisionPlan");

  if (status !== "ok" || !plan) {
    const key = status === "unavailable" ? "unavailable" : status === "forbidden" ? "forbidden" : "error";
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <div className={styles.headRow}>
            <h1>{t("title")}</h1>
            <Button href={studentRoutes.progress} variant="secondary" className={`${styles.back} !min-h-9`}>
              <ArrowLeft aria-hidden="true" size={15} />
              {t("backToProgress")}
            </Button>
          </div>
        </header>
        <section className={styles.state} role={status === "error" ? "alert" : "status"}>
          <h2>{t(`${key}Title`)}</h2>
          <p>{t(`${key}Body`)}</p>
          {status === "unavailable" ? null : (
            <Button href={studentRoutes.progress} variant="secondary" className={`${styles.back} !min-h-9`}>
              <ArrowLeft aria-hidden="true" size={15} />
              {t("backToProgress")}
            </Button>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.headRow}>
          <div>
            <h1>{t("title")}</h1>
            <p>{t("description")}</p>
          </div>
          <Button href={studentRoutes.progress} variant="secondary" className={`${styles.back} !min-h-9`}>
            <ArrowLeft aria-hidden="true" size={15} />
            {t("backToProgress")}
          </Button>
        </div>
        <details className={styles.about}>
          <summary>{t("aboutTitle")}</summary>
          <ul>
            <li>{t("aboutWeak", { minimum: plan.minimumEvidence, weak: plan.weakAccuracyBelow })}</li>
            <li>{t("aboutGeneral")}</li>
            <li>{t("aboutComplete")}</li>
          </ul>
        </details>
      </header>

      {!plan.entitled ? (
        <section className={styles.state} role="status">
          <h2>{t("accessTitle")}</h2>
          <p>{t("accessBody")}</p>
          <div className={styles.toolbar}>
            <Button href={studentRoutes.plans}>{t("viewPlans")}</Button>
          </div>
        </section>
      ) : null}

      <section className={styles.panel} aria-label={t("activitiesLabel")}>
        <div className={styles.cardHead}>
          <h2>{t("activitiesTitle")}</h2>
          <RevisionPlanRefreshButton />
        </div>
        {plan.activities.length === 0 ? (
          <p className={styles.note}>{t("activitiesEmpty")}</p>
        ) : (
          <ul className={styles.list} data-count={plan.activities.length}>
            {plan.activities.map((activity) => (
              <li key={activity.id}>
                <ActivityCard activity={activity} entitled={plan.entitled} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {plan.completed.length > 0 ? (
        <section className={styles.completed} aria-label={t("completedLabel")}>
          <h2>{t("completedTitle")}</h2>
          <p className={styles.note}>{t("completedHint")}</p>
          <ul className={styles.completedList}>
            {plan.completed.map((activity) => (
              <li key={activity.id} className={styles.completedItem}>
                <div>
                  <h3>
                    {activity.kind === "weak_topic"
                      ? t("weakTitle", {
                          topic: activity.topicName ?? t("untitledTopic"),
                          subject: activity.subjectName,
                        })
                      : t("generalTitle", { subject: activity.subjectName })}
                  </h3>
                  <p className={styles.meta}>
                    {activity.kind === "weak_topic" &&
                    activity.evidenceCorrect != null &&
                    activity.evidenceScored != null
                      ? t("weakReason", {
                          correct: activity.evidenceCorrect,
                          scored: activity.evidenceScored,
                        })
                      : t("generalReason")}
                  </p>
                </div>
                <span className={styles.status} data-state="completed">
                  {t("status.completed")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

    </div>
  );
}

async function ActivityCard({ activity, entitled }: { activity: RevisionPlanActivity; entitled: boolean }) {
  const t = await getTranslations("student.revisionPlan");
  const count =
    activity.availableCount == null
      ? activity.recommendedCount
      : Math.min(activity.recommendedCount, Math.max(0, activity.availableCount));
  const title =
    activity.kind === "weak_topic"
      ? t("weakTitle", {
          topic: activity.topicName ?? t("untitledTopic"),
          subject: activity.subjectName,
        })
      : t("generalTitle", { subject: activity.subjectName });
  const reason =
    activity.kind === "weak_topic" &&
    activity.evidenceCorrect != null &&
    activity.evidenceScored != null
      ? t("weakReason", {
          correct: activity.evidenceCorrect,
          scored: activity.evidenceScored,
        })
      : t("generalReason");

  return (
    <article className={styles.card}>
      <div className={styles.cardHead}>
        <h3>{title}</h3>
        <span className={styles.status} data-state={activity.status}>
          {t(`status.${activity.status}`)}
        </span>
      </div>
      <p className={styles.reason}>{reason}</p>
      <p className={styles.meta}>{t("questionCount", { count })}</p>
      {entitled ? <RevisionActivityActions activity={activity} /> : <p className={styles.note}>{t("accessGate")}</p>}
    </article>
  );
}
