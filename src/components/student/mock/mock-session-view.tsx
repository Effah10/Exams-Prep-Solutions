"use client";
import { ArrowLeft, CheckCircle2, Info, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Dialog } from "@/components/ui/dialog";
import { RichContent } from "@/components/content/rich-content";
import {
  AnswerCheckStatus,
  AnswerSaveStatus,
  ObjectiveQuestionCard,
  ObjectiveSessionPager,
  SessionSaveStatus,
  objectiveOriginalNumber,
  useAnswerChecks,
  useAnswerSaves,
  useQuestionPaging,
  type QuestionCardOption,
} from "@/components/student/objective/objective-session";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import { submitMockAction } from "@/lib/student/mock/actions";
import { mockResultsHref } from "@/lib/student/mock/links";
import type { MockSession } from "@/lib/student/mock/types";
import { remainingPastPaperMs } from "@/lib/student/past-papers/parse";
import { requestObjectiveCheck, requestObjectiveSave } from "@/lib/student/practice/objective-answer-client";
import type { ObjectiveAnswerClosed } from "@/lib/student/practice/objective-answer-request";
import { tallyCheckedAnswers, tallyPracticeAnswers } from "@/lib/student/practice/types";
import { markResultsCelebration } from "@/lib/student/results-celebration";
import { cn } from "@/utils/cn";
import styles from "@/components/student/practice/practice.module.css";

type Question = MockSession["questions"][number];

export function MockSessionView({ initialSession, subjectName, watermarkName }: { initialSession: MockSession; subjectName: string; watermarkName?: string }) {
  const t = useTranslations("student.mock.session");
  const tSession = useTranslations("student.objectiveSession");
  const router = useRouter();
  const instant = initialSession.practiceSetup?.feedbackMode === "instant";
  const [session, setSession] = useState(initialSession);
  const resolveAssetUrl = useMemo(
    () => (initialSession.assetUrls ? buildResolveAssetUrl(initialSession.assetUrls) : undefined),
    [initialSession.assetUrls],
  );
  const total = session.questions.length;
  const paging = useQuestionPaging(total, initialSession.questions.findIndex((q) => (instant ? !q.feedback : !q.selection)));
  /** Instant mode: the option being checked, shown as selected until the server returns the marked answer. */
  const [pendingChecks, setPendingChecks] = useState<Record<string, string>>({});
  const pendingRef = useRef<Record<string, string>>({});
  const setPending = (id: string, optionId: string | null) => {
    const next = { ...pendingRef.current };
    if (optionId) next[id] = optionId;
    else delete next[id];
    pendingRef.current = next;
    setPendingChecks(next);
  };
  const [submitError, setSubmitError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [finishing, startFinish] = useTransition();
  const loadedAt = useRef(0);
  const [remaining, setRemaining] = useState(() => remainingPastPaperMs(session.expiresAt, session.serverNow, 0));
  const expired = remaining === 0;
  const counts = useMemo(() => (instant ? tallyCheckedAnswers(session.questions) : tallyPracticeAnswers(session.questions)), [instant, session.questions]);

  const updateQuestion = useCallback((id: string, patch: Partial<Question>) => {
    setSession((prev) => ({ ...prev, questions: prev.questions.map((q) => (q.attemptQuestionId === id ? { ...q, ...patch } : q)) }));
  }, []);

  const closeWith = useCallback((result: ObjectiveAnswerClosed) => {
    if ("mode" in result.data && result.data.mode === "mock" && result.data.delivery === "objective") {
      setSession(result.data);
    }
    markResultsCelebration(session.attemptId);
    router.replace(result.href);
  }, [router, session.attemptId]);

  const saves = useAnswerSaves<ObjectiveAnswerClosed>({
    initialRevisions: initialSession.questions.map((q) => [q.attemptQuestionId, q.selectionRevision ?? 0] as const),
    send: ({ attemptQuestionId, optionId, revision }) =>
      requestObjectiveSave({ kind: "mock", attemptId: session.attemptId, attemptQuestionId, selectedOptionId: optionId, selectionRevision: revision }),
    onAdopt: (id, selection, revision) => updateQuestion(id, { selection, selectionRevision: revision }),
    onClosed: closeWith,
  });
  const checks = useAnswerChecks();

  useEffect(() => {
    if (!session.expiresAt) return;
    loadedAt.current = performance.now();
    const timer = setInterval(() => {
      const next = remainingPastPaperMs(session.expiresAt, session.serverNow, performance.now() - loadedAt.current);
      setRemaining(next);
      if (next === 0) router.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [router, session.expiresAt, session.serverNow]);
  useEffect(() => {
    if (session.status !== "in_progress") router.replace(mockResultsHref(session.attemptId));
  }, [router, session.attemptId, session.status]);

  if (total === 0) return <p role="alert">{t("empty")}</p>;

  const check = (question: Question, optionId: string) => {
    const id = question.attemptQuestionId;
    setPending(id, optionId);
    checks.run(id, async () => {
      const result = await requestObjectiveCheck({ kind: "mock", attemptId: session.attemptId, attemptQuestionId: id, selectedOptionId: optionId });
      if (result.status === "closed") {
        closeWith(result);
        return { status: "closed" };
      }
      if (result.status === "error") return result;
      updateQuestion(id, { selection: result.selection, feedback: result.feedback, checkedAt: result.checkedAt });
      setPending(id, null);
      return { status: "ok" };
    });
  };

  const choose = (question: Question, option: QuestionCardOption) => {
    if (expired) return;
    const id = question.attemptQuestionId;
    if (instant) {
      if (question.feedback || checks.states[id]?.status === "checking") return;
      check(question, option.id);
      return;
    }
    const revision = saves.queue.select(id, option.id);
    if (revision === null) return;
    updateQuestion(id, { selection: { optionId: option.id, label: option.label, text: option.text }, selectionRevision: revision });
  };

  const finish = () => startFinish(async () => {
    setSubmitError("");
    let unsaved = 0;
    if (instant) {
      await checks.flush();
      unsaved = Object.keys(pendingRef.current).length;
    } else {
      const saved = await saves.queue.flush({ retryFailed: true });
      if (saved.closed) return;
      unsaved = saved.failed.length;
    }
    if (unsaved > 0) {
      setConfirm(false);
      setSubmitError(tSession("unsavedBeforeSubmit", { count: unsaved }));
      return;
    }
    const result = await submitMockAction(session.attemptId);
    if (result.status === "ok") {
      markResultsCelebration(session.attemptId);
      router.push(result.href);
    } else {
      setConfirm(false);
      setSubmitError(t(result.code === "submit_limit" ? "submitLimit" : "submitError"));
    }
  });

  const time = remaining == null ? t("untimed") : `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0")}`;
  const busy = saves.saving || checks.checking;

  return <div className={styles.page}><header className={styles.pageHead}><Link href="/student/mock" className={styles.backLink}><ArrowLeft size={14}/>{t("back")}</Link><h1 className={styles.title}>{t("title",{subject:subjectName})}</h1><p className={styles.meta}><span className={styles.badge}>{instant?t("instant"):t("end")}</span><span aria-live="polite">{time}</span></p></header>
    <div className={styles.layout}>
      <main className={cn(styles.main, styles.sessionMain)}>
        {expired ? <p className={styles.notice} data-tone="info" role="status"><Info size={17} aria-hidden="true"/><span>{tSession("timeUp")}</span></p> : null}
        {paging.pair.map((questionIndex) => {
          const question = session.questions[questionIndex];
          const id = question.attemptQuestionId;
          const feedback = question.feedback ?? null;
          const checkState = checks.states[id];
          const selected = instant ? (feedback ? question.selection?.optionId ?? null : pendingChecks[id] ?? null) : question.selection?.optionId ?? null;
          const optionState = (optionId: string) => feedback ? (optionId === feedback.correctOptionId ? "correct" : optionId === selected ? "incorrect" : "muted") : optionId === selected ? "selected" : "idle";
          const position = questionIndex + 1;
          const original = objectiveOriginalNumber(question.question.sourceNumber, position);
          return <ObjectiveQuestionCard
            key={id}
            headingId={paging.headingId(questionIndex)}
            heading={t("progress", { current: position, total })}
            originalNumberLabel={original == null ? null : tSession("originalNumber", { number: original })}
            active={questionIndex === paging.index}
            watermarkName={watermarkName}
            questionText={question.question.questionText}
            groupLabel={t("questionLabel", { number: position })}
            options={question.question.options}
            optionState={optionState}
            optionStatus={(optionId) => feedback && optionId === feedback.correctOptionId ? <CheckCircle2 className={styles.optionStatus} size={18}/> : feedback && optionId === selected ? <XCircle className={styles.optionStatus} size={18}/> : null}
            checkedOptionId={selected}
            disabled={expired || (instant && (Boolean(feedback) || checkState?.status === "checking"))}
            onSelect={(option) => choose(question, option)}
            onActivate={() => paging.setIndex(questionIndex)}
            resolveAssetUrl={resolveAssetUrl}
          >
            {instant ? <AnswerCheckStatus state={checkState} onRetry={pendingChecks[id] ? () => check(question, pendingChecks[id]) : undefined} /> : <AnswerSaveStatus state={saves.states[id]} onRetry={() => saves.queue.retry(id)} />}
            {feedback ? <div className={styles.feedback} data-tone={feedback.isCorrect ? "correct" : "incorrect"} tabIndex={-1}><p className={styles.feedbackTitle}>{feedback.isCorrect ? t("correct") : t("incorrect")}</p><p className={styles.feedbackLabel}>{t("explanation")}</p>{feedback.explanation ? <RichContent source={feedback.explanation} resolveAssetUrl={resolveAssetUrl}/> : <p className={styles.hint}>{t("noExplanation")}</p>}</div> : instant && !checkState ? <p className={styles.hint}>{t("instantHint")}</p> : null}
          </ObjectiveQuestionCard>;
        })}
        <ObjectiveSessionPager canPrevious={paging.canStep(-1)} canNext={paging.canStep(1)} onPrevious={() => paging.step(-1)} onNext={() => paging.step(1)} previousLabel={t("previous")} nextLabel={t("next")}>
          {instant ? null : <SessionSaveStatus queue={saves.queue} states={saves.states} />}
        </ObjectiveSessionPager>
      </main>
      <aside className={styles.rail}><section className={styles.panel}><div className={styles.railSection}><p className={styles.progressLine}>{instant?t("checkedCounts",{checked:"checked" in counts?counts.checked:0,total:counts.total}):t("answeredCounts",{answered:"answered" in counts?counts.answered:0,total:counts.total})}</p></div><nav className={styles.railSection} aria-label={t("navigator")}><ol className={styles.navGrid}>{session.questions.map((q,i)=><li key={q.attemptQuestionId}><button type="button" className={styles.navBtn} data-state={q.feedback?(q.feedback.isCorrect?"correct":"incorrect"):q.selection?"saved":"unanswered"} aria-current={i===paging.index?"true":undefined} aria-label={t("navLabel",{number:i+1})} onClick={()=>paging.open(i)}>{i+1}</button></li>)}</ol></nav><div className={styles.railSection}><button type="button" className={cn(styles.finish,styles.block)} onClick={()=>setConfirm(true)}>{t("submit")}</button>{submitError?<p className={styles.error} role="alert">{submitError}</p>:null}<Link href="/student/mock" className={cn(styles.secondary,styles.block)}>{t("leave")}</Link>{session.expiresAt?<p className={styles.hint}>{t("leaveTimerHelp")}</p>:null}</div></section></aside>
    </div>
    <Dialog open={confirm} onClose={()=>setConfirm(false)} title={t("submitTitle")} description={t("submitDescription")}><div className={styles.actions}><button type="button" className={styles.finish} disabled={finishing} onClick={finish}>{finishing?(busy?tSession("savingBeforeSubmit"):t("submitting")):t("submit")}</button><button type="button" className={styles.secondary} disabled={finishing} onClick={()=>setConfirm(false)}>{t("keepWorking")}</button></div></Dialog>
  </div>;
}
