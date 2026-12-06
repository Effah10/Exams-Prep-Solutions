"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { RichContent, RichInline } from "@/components/content/rich-content";
import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import styles from "@/components/student/practice/practice.module.css";
import {
  AnswerSaveQueue,
  type AnswerSaveRequest,
  type AnswerSaveResult,
  type AnswerSaveState,
} from "@/lib/student/practice/answer-save-queue";
import { PAIRED_QUESTIONS_QUERY, objectiveOriginalNumber, questionPair, stepQuestion } from "@/lib/student/practice/question-paging";
import type { PracticeSelectionSnapshot } from "@/lib/student/practice/types";
import { cn } from "@/utils/cn";

export { objectiveOriginalNumber };

/** Delay before showing Saving… so fast saves stay quiet. */
export const SESSION_SAVE_DELAY_MS = 500;
/** How long “All changes saved” stays visible before clearing without layout shift. */
export const SESSION_SAVE_SUCCESS_MS = 1800;

function subscribePaired(onChange: () => void) {
  const media = window.matchMedia(PAIRED_QUESTIONS_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

const pairedSnapshot = () => window.matchMedia(PAIRED_QUESTIONS_QUERY).matches;
const pairedServerSnapshot = () => false;

/**
 * Which question is active and which pair is on screen. Desktop shows the active question's pair; narrower screens
 * show only the active question. Opening a question from the navigator moves focus to its heading.
 */
export function useQuestionPaging(
  total: number,
  initialIndex: number,
  alwaysPair = false,
  /** Force one question per page (theory / Section B). */
  neverPair = false,
) {
  const prefix = useId();
  const wideViewport = useSyncExternalStore(subscribePaired, pairedSnapshot, pairedServerSnapshot);
  const paired = neverPair ? false : alwaysPair || wideViewport;
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initialIndex), Math.max(0, total - 1)));
  const [focusRequest, setFocusRequest] = useState<{ index: number } | null>(null);
  const headingId = useCallback((questionIndex: number) => `${prefix}-question-${questionIndex}`, [prefix]);

  useEffect(() => {
    if (!focusRequest) return;
    const heading = document.getElementById(headingId(focusRequest.index));
    heading?.focus({ preventScroll: true });
    heading?.closest("section")?.scrollIntoView({ block: "start" });
  }, [focusRequest, headingId]);

  const open = (questionIndex: number) => {
    setIndex(questionIndex);
    setFocusRequest({ index: questionIndex });
  };

  const step = (direction: 1 | -1) => {
    const next = stepQuestion(index, total, paired, direction);
    if (next === null) return;
    setIndex(next);
    requestAnimationFrame(() => {
      const card = document.getElementById(headingId(next))?.closest("section");
      if (card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "start" });
    });
  };

  return {
    index,
    setIndex,
    paired,
    pair: questionPair(index, total),
    headingId,
    open,
    step,
    canStep: (direction: 1 | -1) => stepQuestion(index, total, paired, direction) !== null,
  };
}

/**
 * Per-question background saving for editable answers (Past Papers and end-feedback Mock).
 * The callbacks are captured on first render, so they must not depend on changing state.
 */
export function useAnswerSaves<Closed extends { status: "closed" }>(options: {
  initialRevisions: Array<readonly [string, number]>;
  send: (request: AnswerSaveRequest) => Promise<AnswerSaveResult<Closed>>;
  onAdopt: (attemptQuestionId: string, selection: PracticeSelectionSnapshot, revision: number) => void;
  onClosed: (result: Closed) => void;
}) {
  const [states, setStates] = useState<Record<string, AnswerSaveState>>({});
  const [queue] = useState(
    () =>
      new AnswerSaveQueue<Closed>({
        ...options,
        onState: (id, state) => setStates((previous) => ({ ...previous, [id]: state })),
      }),
  );

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (queue.hasUnsaved() && !queue.isClosed()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [queue]);

  const saving = Object.values(states).some((state) => state.status === "saving");
  return { queue, states, saving };
}

export type AnswerCheckState = { status: "checking" } | { status: "error"; code: string };
type CheckOutcome = { status: "ok" } | { status: "closed" } | { status: "error"; code: string };

/** One explicit, server-marked check per question at a time; other questions stay usable while it runs. */
export function useAnswerChecks() {
  const [states, setStates] = useState<Record<string, AnswerCheckState>>({});
  const running = useRef(new Map<string, Promise<void>>());

  const run = useCallback((attemptQuestionId: string, task: () => Promise<CheckOutcome>) => {
    if (running.current.has(attemptQuestionId)) return;
    setStates((previous) => ({ ...previous, [attemptQuestionId]: { status: "checking" } }));
    const promise = task()
      .catch((): CheckOutcome => ({ status: "error", code: "check_failed" }))
      .then((outcome) => {
        setStates((previous) => {
          const next = { ...previous };
          if (outcome.status === "error") next[attemptQuestionId] = { status: "error", code: outcome.code };
          else delete next[attemptQuestionId];
          return next;
        });
      })
      .finally(() => running.current.delete(attemptQuestionId));
    running.current.set(attemptQuestionId, promise);
  }, []);

  const flush = useCallback(async () => {
    while (running.current.size > 0) await Promise.all([...running.current.values()]);
  }, []);

  const clearError = useCallback((attemptQuestionId: string) => {
    setStates((previous) => {
      if (previous[attemptQuestionId]?.status !== "error") return previous;
      const next = { ...previous };
      delete next[attemptQuestionId];
      return next;
    });
  }, []);

  const checking = Object.values(states).some((state) => state.status === "checking");
  return { states, run, flush, clearError, checking };
}

export type QuestionCardOption = { id: string; label: string; text: string };

/** One objective question card. Sessions render the active pair; below 1024px CSS hides the inactive card. */
export function ObjectiveQuestionCard({
  headingId,
  heading,
  originalNumberLabel,
  active,
  watermarkName,
  headExtra,
  questionText,
  groupLabel,
  options,
  optionState,
  optionStatus,
  checkedOptionId,
  disabled,
  onSelect,
  onActivate,
  resolveAssetUrl,
  children,
}: {
  headingId: string;
  heading: string;
  /** Paper’s original number, shown only when it differs from the session position. */
  originalNumberLabel?: string | null;
  active: boolean;
  watermarkName?: string;
  headExtra?: ReactNode;
  questionText: string;
  groupLabel: string;
  options: QuestionCardOption[];
  optionState: (optionId: string) => string;
  optionStatus?: (optionId: string) => ReactNode;
  checkedOptionId: string | null;
  disabled: boolean;
  onSelect: (option: QuestionCardOption) => void;
  onActivate: () => void;
  resolveAssetUrl?: (src: string) => string | null;
  children?: ReactNode;
}) {
  return (
    <section
      className={cn(styles.panel, styles.questionPanel, styles.questionCard, watermarkName && studentExamWatermarkHost)}
      data-active={active ? "true" : "false"}
      aria-labelledby={headingId}
      onFocusCapture={onActivate}
      onPointerDownCapture={onActivate}
    >
      {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
      <div className={styles.questionSurface}>
        <div className={styles.questionHead}>
          <h2 className={styles.questionNumber} id={headingId} tabIndex={-1}>
            {heading}
          </h2>
          {originalNumberLabel ? <span className={styles.originalNumber}>{originalNumberLabel}</span> : null}
          {headExtra}
        </div>
        <div className={styles.reading}>
          <RichContent source={questionText} className={styles.questionText} resolveAssetUrl={resolveAssetUrl} />
          <div className={styles.options} role="radiogroup" aria-label={groupLabel}>
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={checkedOptionId === option.id}
                className={styles.option}
                data-state={optionState(option.id)}
                disabled={disabled}
                onClick={() => onSelect(option)}
              >
                <span className={styles.optionLabel} aria-hidden="true">
                  {option.label}
                </span>
                <span>
                  <span className={styles.srOnly}>{option.label}. </span>
                  <RichInline source={option.text} className={styles.optionText} />
                </span>
                {optionStatus?.(option.id) ?? <span aria-hidden="true" />}
              </button>
            ))}
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}

const CLOSED_CODES = new Set(["readonly", "incompatible_attempt", "not_found", "forbidden"]);

/**
 * Session-wide save indicator near Previous/Next.
 * Saving… is delayed; All changes saved appears only when every pending write succeeds, then clears without layout shift.
 * Failures stay on the affected question via AnswerSaveStatus.
 */
export function SessionSaveStatus({
  queue,
  states,
}: {
  queue: Pick<AnswerSaveQueue<{ status: "closed" }>, "hasUnsaved">;
  states: Record<string, AnswerSaveState>;
}) {
  const t = useTranslations("student.objectiveSession");
  const saving = Object.values(states).some((state) => state.status === "saving");
  const hasFailed = Object.values(states).some((state) => state.status === "error");
  const hasUnsaved = queue.hasUnsaved();
  const [visual, setVisual] = useState<"idle" | "saving" | "saved">("idle");
  const [announcement, setAnnouncement] = useState("");
  const pendingWork = useRef(false);
  const savingSince = useRef<number | null>(null);
  const announced = useRef("");

  useEffect(() => {
    const speak = (message: string) => {
      if (announced.current === message) return;
      announced.current = message;
      setAnnouncement(message);
    };
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };

    if (saving) {
      pendingWork.current = true;
      if (savingSince.current == null) savingSince.current = Date.now();
      const remaining = Math.max(0, SESSION_SAVE_DELAY_MS - (Date.now() - savingSince.current));
      later(() => setVisual((current) => (current === "saved" ? "idle" : current)), 0);
      later(() => {
        setVisual("saving");
        speak(t("saving"));
      }, remaining);
      return () => timers.forEach((id) => window.clearTimeout(id));
    }

    savingSince.current = null;

    if (hasUnsaved || hasFailed) {
      pendingWork.current = true;
      later(() => setVisual("idle"), 0);
      return () => timers.forEach((id) => window.clearTimeout(id));
    }

    if (!pendingWork.current) return;

    pendingWork.current = false;
    announced.current = "";
    later(() => {
      setVisual("saved");
      speak(t("saved"));
    }, 0);
    later(() => setVisual("idle"), SESSION_SAVE_SUCCESS_MS);
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [saving, hasUnsaved, hasFailed, t]);

  const label = visual === "saving" ? t("saving") : visual === "saved" ? t("saved") : "";

  return (
    <div className={styles.sessionSaveStatus} data-testid="session-save-status">
      <span className={styles.sessionSaveStatusText} data-state={visual} data-visible={label ? "true" : "false"} aria-hidden="true">
        {label || "\u00a0"}
      </span>
      <span className={styles.srOnly} aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </div>
  );
}

/** Per-question failure only; Saving/Saved live in SessionSaveStatus. */
export function AnswerSaveStatus({ state, onRetry }: { state: AnswerSaveState | undefined; onRetry: () => void }) {
  const t = useTranslations("student.objectiveSession");
  if (!state || state.status !== "error") return null;
  const closed = CLOSED_CODES.has(state.code);
  return (
    <p className={styles.saveNote} data-state="failed" role="alert">
      {closed ? t("closed") : t("saveFailed")}
      {closed ? null : (
        <button type="button" className={styles.inlineRetry} onClick={onRetry}>
          {t("retry")}
        </button>
      )}
    </p>
  );
}

/** Compact per-question check state for instant-feedback questions. */
export function AnswerCheckStatus({ state, onRetry }: { state: AnswerCheckState | undefined; onRetry?: () => void }) {
  const t = useTranslations("student.objectiveSession");
  if (!state) return null;
  if (state.status === "checking") {
    return (
      <p className={styles.saveNote} data-state="saving" role="status">
        {t("checking")}
      </p>
    );
  }
  const closed = CLOSED_CODES.has(state.code);
  return (
    <p className={styles.saveNote} data-state="failed" role="alert">
      {closed ? t("closed") : t("checkFailed")}
      {closed || !onRetry ? null : (
        <button type="button" className={styles.inlineRetry} onClick={onRetry}>
          {t("retry")}
        </button>
      )}
    </p>
  );
}

export function ObjectiveSessionPager({
  canPrevious,
  canNext,
  onPrevious,
  onNext,
  previousLabel,
  nextLabel,
  children,
}: {
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  previousLabel: string;
  nextLabel: string;
  children?: ReactNode;
}) {
  return (
    <div className={styles.sessionPager}>
      <button type="button" className={styles.secondary} disabled={!canPrevious} onClick={onPrevious}>
        <ArrowLeft size={16} aria-hidden="true" />
        {previousLabel}
      </button>
      {children}
      <button type="button" className={styles.primary} disabled={!canNext} onClick={onNext}>
        {nextLabel}
        <ArrowRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
