"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { THEORY_AUTO_POLL_LIMIT, THEORY_AUTO_POLL_MS, theoryAutoPoll } from "@/lib/ai/theory-assessment/auto-config";
import { loadTheoryAutoState } from "@/lib/student/past-papers/auto-actions";
import { theoryAutoInFlight, type TheoryAutoStudentState } from "@/lib/student/past-papers/auto-state";
import { markResultsCelebration } from "@/lib/student/results-celebration";

import styles from "@/components/student/practice/practice.module.css";

export function TheoryAutoStatus({
  attemptId,
  initial,
  onChange,
}: {
  attemptId: string;
  initial: TheoryAutoStudentState;
  onChange?: (state: TheoryAutoStudentState) => void;
}) {
  const t = useTranslations("student.pastPapers");
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [polls, setPolls] = useState(0);
  const [checking, setChecking] = useState(false);
  const stateRef = useRef(initial);
  const pollsRef = useRef(0);
  const refreshed = useRef(initial.phase === "complete");
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let hidden = document.visibilityState === "hidden";
    let timer = 0;
    let cancelled = false;

    const apply = (next: TheoryAutoStudentState) => {
      stateRef.current = next;
      setState(next);
      onChangeRef.current?.(next);
      if (next.phase === "complete" && !refreshed.current) {
        refreshed.current = true;
        markResultsCelebration(attemptId);
        router.refresh();
      } else if (next.phase === "partial" && !refreshed.current) {
        refreshed.current = true;
        router.refresh();
      }
    };

    const schedule = () => {
      window.clearTimeout(timer);
      if (cancelled || hidden) return;
      const current = stateRef.current;
      if (!theoryAutoPoll({ phase: current.phase, inFlight: theoryAutoInFlight(current), hidden, polls: pollsRef.current })) return;
      timer = window.setTimeout(async () => {
        if (cancelled || document.visibilityState === "hidden") return;
        const next = await loadTheoryAutoState(attemptId);
        pollsRef.current += 1;
        setPolls(pollsRef.current);
        if (next) apply(next);
        if (next && theoryAutoInFlight(next) && pollsRef.current < THEORY_AUTO_POLL_LIMIT) schedule();
      }, THEORY_AUTO_POLL_MS);
    };

    schedule();
    const onVisibility = () => {
      hidden = document.visibilityState === "hidden";
      if (hidden) window.clearTimeout(timer);
      else schedule();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [attemptId, router]);

  const inFlight = theoryAutoInFlight(state);
  const stopped = inFlight && polls >= THEORY_AUTO_POLL_LIMIT;
  const showCheckAgain = inFlight || state.phase === "partial" || state.phase === "review" || stopped;

  async function checkAgain() {
    setChecking(true);
    try {
      const next = await loadTheoryAutoState(attemptId);
      pollsRef.current = 0;
      setPolls(0);
      if (next) {
        stateRef.current = next;
        setState(next);
        onChangeRef.current?.(next);
        if (next.phase === "complete" && !refreshed.current) {
          refreshed.current = true;
          markResultsCelebration(attemptId);
          router.refresh();
        } else if (next.phase === "partial" && !refreshed.current) {
          refreshed.current = true;
          router.refresh();
        }
      }
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className={state.phase === "complete" ? styles.assessed : styles.awaiting} data-testid="theory-auto-status" data-phase={state.phase}>
      <h2>{t(`auto.phase.${state.phase}`)}</h2>
      <p>{t(`auto.body.${state.phase}`)}</p>
      <p>{t("auto.progress", { completed: state.completed, submitted: state.submitted })}</p>
      <ul className={styles.localStatus} data-testid="theory-auto-counts">
        {state.queued > 0 ? <li>{t("auto.counts.queued", { count: state.queued })}</li> : null}
        {state.marking > 0 ? <li>{t("auto.counts.marking", { count: state.marking })}</li> : null}
        {state.completed > 0 ? <li>{t("auto.counts.completed", { count: state.completed })}</li> : null}
        {state.review > 0 ? <li>{t("auto.counts.review", { count: state.review })}</li> : null}
      </ul>
      {stopped ? <p>{t("auto.stillWorking")}</p> : null}
      {showCheckAgain ? (
        <p className={styles.localStatus}>
          <button type="button" className={styles.secondary} data-testid="theory-check-again" disabled={checking} onClick={() => void checkAgain()}>
            {checking ? t("auto.checking") : t("auto.checkAgain")}
          </button>
        </p>
      ) : null}
    </section>
  );
}
