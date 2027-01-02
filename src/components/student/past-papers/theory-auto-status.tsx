"use client";

import { Check, Circle, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { theoryAutoPollDelay } from "@/lib/ai/theory-assessment/auto-config";
import { loadTheoryAutoState } from "@/lib/student/past-papers/auto-actions";
import { theoryAutoInFlight, type TheoryAutoStudentState } from "@/lib/student/past-papers/auto-state";

import styles from "./theory-feedback.module.css";

const SLOW_AFTER_MS = 120_000;

/**
 * Marking progress. It keeps itself up to date and opens the result when marking is
 * complete, so there is nothing for the student to press.
 */
export function TheoryAutoStatus({ attemptId, initial }: { attemptId: string; initial: TheoryAutoStudentState }) {
  const t = useTranslations("student.pastPapers.auto");
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [slow, setSlow] = useState(false);
  const latest = useRef(initial);

  useEffect(() => {
    const started = Date.now();
    let timer = 0;
    let cancelled = false;

    const check = async () => {
      if (cancelled || document.visibilityState === "hidden") return;
      const next = await loadTheoryAutoState(attemptId).catch(() => null);
      if (cancelled) return;
      if (next) {
        latest.current = next;
        setState(next);
      }
      setSlow(Date.now() - started > SLOW_AFTER_MS);
      if (next?.phase === "complete") {
        router.refresh();
        return;
      }
      schedule();
    };
    const schedule = () => {
      window.clearTimeout(timer);
      const delay = theoryAutoPollDelay(Date.now() - started, theoryAutoInFlight(latest.current));
      if (!cancelled && delay !== null) timer = window.setTimeout(() => void check(), delay);
    };
    const onVisible = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") void check();
    };

    if (latest.current.phase === "complete") router.refresh();
    else schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [attemptId, router]);

  const total = Math.max(state.submitted, state.questions.length);
  const complete = state.phase === "complete";
  const delayed = !complete && !theoryAutoInFlight(state) && state.review > 0;
  const allMarked = complete || (total > 0 && state.completed >= total);
  const steps = [
    { key: "received", state: "done" },
    { key: "marking", state: allMarked ? "done" : "current" },
    { key: "feedback", state: complete ? "done" : allMarked ? "current" : "next" },
  ] as const;

  return (
    <section className={styles.progress} data-testid="theory-auto-status" data-phase={delayed ? "delayed" : state.phase} aria-labelledby="theory-progress-title">
      <h2 id="theory-progress-title">{t(delayed ? "delayedTitle" : complete ? "readyTitle" : "title")}</h2>
      <p>{t(delayed ? "delayedBody" : complete ? "readyBody" : "body")}</p>
      {delayed ? null : (
        <>
          <div
            className={styles.bar}
            role="progressbar"
            aria-label={t("title")}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={Math.min(state.completed, total)}
          >
            <span style={{ width: `${total ? Math.max(6, Math.round((100 * state.completed) / total)) : 6}%` }} />
          </div>
          <ol className={styles.steps}>
            {steps.map((step) => (
              <li key={step.key} data-state={step.state} aria-current={step.state === "current" ? "step" : undefined}>
                {step.state === "done" ? <Check size={18} aria-hidden="true" />
                  : step.state === "current" ? <LoaderCircle size={18} className={styles.spin} aria-hidden="true" />
                    : <Circle size={18} aria-hidden="true" />}
                {t(`steps.${step.key}`)}
              </li>
            ))}
          </ol>
        </>
      )}
      <p role="status" data-testid="theory-auto-counts">{t("progress", { completed: state.completed, submitted: total })}</p>
      {delayed ? null : <p>{t(slow ? "slow" : "leave")}</p>}
    </section>
  );
}
