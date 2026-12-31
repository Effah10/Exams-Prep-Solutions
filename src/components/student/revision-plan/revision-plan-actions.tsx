"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { refreshRevisionPlanAction, startRevisionActivityAction } from "@/lib/student/revision-plan/actions";
import type { RevisionPlanActivity } from "@/lib/student/revision-plan/types";
import styles from "./revision-plan.module.css";

function errorMessage(t: ReturnType<typeof useTranslations>, code: string) {
  if (code === "not_entitled") return t("errors.notEntitled");
  if (code === "content_unavailable") return t("errors.contentUnavailable");
  if (code === "already_completed") return t("errors.alreadyCompleted");
  if (code === "start_limit") return t("errors.startLimit");
  if (code === "busy") return t("errors.busy");
  if (code === "forbidden") return t("errors.forbidden");
  if (code === "conflict" || code === "request_mismatch") return t("errors.conflict");
  return t("errors.generic");
}

export function RevisionActivityActions({ activity }: { activity: RevisionPlanActivity }) {
  const t = useTranslations("student.revisionPlan");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);

  if (activity.status === "unavailable") {
    return <p className={styles.note}>{t("unavailableNote")}</p>;
  }

  if (activity.status === "completed") {
    return null;
  }

  const label = activity.status === "in_progress" ? t("resume") : t("start");
  const working = activity.status === "in_progress" ? t("resuming") : t("starting");

  return (
    <div className={styles.actions}>
      <Button
        type="button"
        className="!min-h-10"
        disabled={pending || activity.recommendedCount < 1}
        onClick={() => {
          setError(null);
          if (!requestId.current) requestId.current = crypto.randomUUID();
          const clientRequestId = requestId.current;
          startTransition(async () => {
            const result = await startRevisionActivityAction({
              activityId: activity.id,
              clientRequestId,
            });
            if (result.status === "unavailable") {
              setError(errorMessage(t, "content_unavailable"));
              router.refresh();
              return;
            }
            if (result.status !== "ok" || !result.href) {
              setError(errorMessage(t, result.status === "error" ? result.code : "start_failed"));
              return;
            }
            router.push(result.href);
            router.refresh();
          });
        }}
      >
        {pending ? working : label}
      </Button>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function RevisionPlanRefreshButton() {
  const t = useTranslations("student.revisionPlan");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className={styles.toolbar}>
      <Button
        type="button"
        variant="secondary"
        className={`${styles.compact} !min-h-9`}
        disabled={pending}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const result = await refreshRevisionPlanAction();
            if (result.status !== "ok") {
              setError(errorMessage(t, result.code));
              return;
            }
            router.refresh();
          });
        }}
      >
        {pending ? t("refreshing") : t("refresh")}
      </Button>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
