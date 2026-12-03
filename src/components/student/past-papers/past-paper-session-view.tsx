"use client";
import { ArrowLeft, Flag, Info } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { RichContent } from "@/components/content/rich-content";
import { Dialog } from "@/components/ui/dialog";
import {
  AnswerSaveStatus,
  ObjectiveQuestionCard,
  ObjectiveSessionPager,
  SessionSaveStatus,
  objectiveOriginalNumber,
  useAnswerSaves,
  useQuestionPaging,
  type QuestionCardOption,
} from "@/components/student/objective/objective-session";
import { flagPastPaperQuestionAction, saveTheoryResponseAction, submitPastPaperAction } from "@/lib/student/past-papers/actions";
import { pastPaperCounts, type PastPaperSession } from "@/lib/student/past-papers/types";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { remainingPastPaperMs } from "@/lib/student/past-papers/parse";
import { requestObjectiveSave } from "@/lib/student/practice/objective-answer-client";
import type { ObjectiveAnswerClosed } from "@/lib/student/practice/objective-answer-request";
import { markResultsCelebration } from "@/lib/student/results-celebration";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import { deduplicatePageContext, deduplicatePageFigures } from "@/lib/content/rich-text";
import styles from "@/components/student/practice/practice.module.css";
import { cn } from "@/utils/cn";

type Question = PastPaperSession["questions"][number];

export function PastPaperSessionView({initialSession,subjectName,subjectHref,watermarkName}:{initialSession:PastPaperSession;subjectName:string;subjectHref:string;watermarkName?:string}) {
  const t = useTranslations("student.pastPapers");
  const tSession = useTranslations("student.objectiveSession");
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const resolveAssetUrl = useMemo(
    () => (initialSession.assetUrls ? buildResolveAssetUrl(initialSession.assetUrls) : undefined),
    [initialSession.assetUrls],
  );
  const total = session.questions.length;
  const paging = useQuestionPaging(total, initialSession.questions.findIndex((q) => !q.selection), true);
  const [confirm, setConfirm] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [flagError, setFlagError] = useState<string | null>(null);
  const [finishing, startFinish] = useTransition();
  const loadedAt = useRef(0);
  const [remaining, setRemaining] = useState(() => remainingPastPaperMs(session.expiresAt, session.serverNow, 0));
  const expired = remaining === 0;
  const counts = useMemo(() => pastPaperCounts(session.questions), [session.questions]);

  const updateQuestion = useCallback((id: string, patch: Partial<Question>) => {
    setSession((prev) => ({ ...prev, questions: prev.questions.map((q) => (q.attemptQuestionId === id ? { ...q, ...patch } : q)) }));
  }, []);

  const closeWith = useCallback((result: ObjectiveAnswerClosed) => {
    if ("learningMode" in result.data && result.data.learningMode === "past_paper" && result.data.delivery === "objective") {
      setSession(result.data);
    }
    markResultsCelebration(session.attemptId);
    router.replace(result.href);
  }, [router, session.attemptId]);

  const saves = useAnswerSaves<ObjectiveAnswerClosed>({
    initialRevisions: initialSession.questions.map((q) => [q.attemptQuestionId, q.selectionRevision ?? 0] as const),
    send: ({ attemptQuestionId, optionId, revision }) =>
      requestObjectiveSave({ kind: "past_paper", attemptId: session.attemptId, attemptQuestionId, selectedOptionId: optionId, selectionRevision: revision }),
    onAdopt: (id, selection, revision) => updateQuestion(id, { selection, selectionRevision: revision }),
    onClosed: closeWith,
  });

  useEffect(() => {
    loadedAt.current = performance.now();
    const timer = setInterval(() => {
      const next = remainingPastPaperMs(session.expiresAt, session.serverNow, performance.now() - loadedAt.current);
      setRemaining(next);
      if (next === 0) router.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [router, session.expiresAt, session.serverNow]);
  useEffect(() => {
    if (session.status !== "in_progress") router.replace(pastPaperResultsHref(session.attemptId));
  }, [router, session]);

  if (total === 0) return <p role="alert">{t("errors.empty")}</p>;

  const select = (question: Question, option: QuestionCardOption) => {
    if (expired) return;
    const revision = saves.queue.select(question.attemptQuestionId, option.id);
    if (revision === null) return;
    updateQuestion(question.attemptQuestionId, { selection: { optionId: option.id, label: option.label, text: option.text }, selectionRevision: revision });
  };

  const saveTheoryNode = (question: Question, nodeKey: string, text: string) => {
    if (expired) return;
    const prevRev = question.responses?.[nodeKey]?.revision ?? 0;
    const nextRev = prevRev + 1;
    updateQuestion(question.attemptQuestionId, {
      responses: { ...(question.responses ?? {}), [nodeKey]: { text, revision: nextRev } },
    });
    void saveTheoryResponseAction({
      attemptId: session.attemptId,
      attemptQuestionId: question.attemptQuestionId,
      nodeKey,
      text,
      revision: nextRev,
    });
  };

  const toggleFlag = async (question: Question) => {
    const id = question.attemptQuestionId;
    const flagged = !question.flagged;
    setFlagError(null);
    updateQuestion(id, { flagged });
    const result = await flagPastPaperQuestionAction({ attemptId: session.attemptId, attemptQuestionId: id, flagged });
    if (result.status === "closed") {
      if (result.data.delivery === "objective") setSession(result.data);
      markResultsCelebration(session.attemptId);
      router.replace(result.href);
      return;
    }
    if (result.status === "error") {
      updateQuestion(id, { flagged: !flagged });
      setFlagError(id);
    }
  };

  const finish = () => startFinish(async () => {
    setSubmitError("");
    const saved = await saves.queue.flush({ retryFailed: true });
    if (saved.closed) return;
    if (saved.failed.length > 0) {
      setConfirm(false);
      setSubmitError(tSession("unsavedBeforeSubmit", { count: saved.failed.length }));
      return;
    }
    const result = await submitPastPaperAction(session.attemptId);
    if (result.status === "ok") {
      markResultsCelebration(session.attemptId);
      router.push(result.href);
    } else {
      setConfirm(false);
      setSubmitError(t("errors.submit"));
      router.refresh();
    }
  });

  const minutes = remaining == null ? "—" : `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0")}`;
  const navNumber = (question: Question, index: number) => question.question.sourceNumber ?? index + 1;
  const pagePrompts = deduplicatePageContext(
    deduplicatePageFigures(paging.pair.map((index) => session.questions[index].question.questionText)),
  );
  const showPaperInstructions = Boolean(session.paper.instructions?.trim()) && paging.pair.includes(0);

  return <div className={styles.page}>
    <header className={styles.pageHead}><Link href={subjectHref} className={styles.backLink}><ArrowLeft size={14}/>{t("back",{subject:subjectName})}</Link><h1 className={styles.title}>{session.paper.title??t("fallbackTitle",{year:session.paper.year})}</h1><p className={styles.meta}><span className={styles.badge}>{t("badge")}</span><span aria-live="polite">{t("remaining",{time:minutes})}</span></p></header>
    <div className={styles.layout}>
      <main className={cn(styles.main, styles.sessionMain)} data-show-pair="true">
        {expired ? <p className={styles.notice} data-tone="info" role="status"><Info size={17} aria-hidden="true"/><span>{tSession("timeUp")}</span></p> : null}
        {showPaperInstructions ? (
          <section className={styles.notice} data-tone="info" aria-label={t("instructionsLabel")} data-testid="paper-instructions">
            <Info size={17} aria-hidden="true" />
            <RichContent source={session.paper.instructions ?? ""} />
          </section>
        ) : null}
        {paging.pair.map((questionIndex, pageIndex) => {
          const question = session.questions[questionIndex];
          const position = questionIndex + 1;
          const original = objectiveOriginalNumber(question.question.sourceNumber, position);
          if (question.itemType === "theory") {
            const answerableNodes = (question.theoryNodes ?? []).filter((node) => node.answerable);
            return (
              <section
                key={question.attemptQuestionId}
                className={styles.panel}
                data-testid="mixed-theory-question-card"
                onClick={() => paging.setIndex(questionIndex)}
              >
                <div className={styles.pageHead}>
                  <h2 id={paging.headingId(questionIndex)} className={styles.title}>
                    {t("progress", { current: position, total })}
                    {original != null ? ` · ${tSession("originalNumber", { number: original })}` : ""}
                  </h2>
                  <button type="button" className={styles.secondary} aria-pressed={question.flagged} onClick={() => toggleFlag(question)}>
                    <Flag size={15} fill={question.flagged ? "currentColor" : "none"} />
                    {question.flagged ? t("flagged") : t("flag")}
                  </button>
                </div>
                <RichContent source={pagePrompts[pageIndex]} resolveAssetUrl={resolveAssetUrl} />
                {(answerableNodes.length ? answerableNodes : [{ key: "", label: null, prompt: "", marks: null, answerable: true, depth: 0, displayOrder: 0, parentKey: null }]).map((node) => (
                  <div key={node.key || "root"} style={{ marginTop: "0.75rem" }}>
                    {node.label || node.prompt ? (
                      <label htmlFor={`theory-${question.attemptQuestionId}-${node.key}`} style={{ display: "block", fontWeight: 600, marginBottom: "0.35rem" }}>
                        {node.label ? `(${node.label}) ` : ""}
                        {node.prompt && node.prompt !== question.question.questionText ? node.prompt : ""}
                      </label>
                    ) : null}
                    <textarea
                      id={`theory-${question.attemptQuestionId}-${node.key}`}
                      rows={4}
                      disabled={expired}
                      value={question.responses?.[node.key]?.text ?? ""}
                      onChange={(event) => saveTheoryNode(question, node.key, event.target.value)}
                      style={{ width: "100%", padding: "0.65rem", borderRadius: "0.5rem", border: "1px solid var(--border, #cbd5e1)" }}
                    />
                  </div>
                ))}
                {flagError === question.attemptQuestionId ? <p className={styles.error} role="alert">{t("errors.flag")}</p> : null}
              </section>
            );
          }
          const selected = question.selection?.optionId ?? null;
          return <ObjectiveQuestionCard
            key={question.attemptQuestionId}
            headingId={paging.headingId(questionIndex)}
            heading={t("progress", { current: position, total })}
            originalNumberLabel={original == null ? null : tSession("originalNumber", { number: original })}
            active={questionIndex === paging.index}
            watermarkName={watermarkName}
            headExtra={<button type="button" className={styles.secondary} aria-pressed={question.flagged} onClick={() => toggleFlag(question)}><Flag size={15} fill={question.flagged ? "currentColor" : "none"}/>{question.flagged ? t("flagged") : t("flag")}</button>}
            questionText={pagePrompts[pageIndex]}
            groupLabel={t("questionLabel", { number: position })}
            options={question.question.options}
            optionState={(optionId) => (selected === optionId ? "selected" : "idle")}
            checkedOptionId={selected}
            disabled={expired}
            onSelect={(option) => select(question, option)}
            onActivate={() => paging.setIndex(questionIndex)}
            resolveAssetUrl={resolveAssetUrl}
          >
            <AnswerSaveStatus state={saves.states[question.attemptQuestionId]} onRetry={() => saves.queue.retry(question.attemptQuestionId)} />
            {flagError === question.attemptQuestionId ? <p className={styles.error} role="alert">{t("errors.flag")}</p> : null}
          </ObjectiveQuestionCard>;
        })}
        <ObjectiveSessionPager canPrevious={paging.canStep(-1)} canNext={paging.canStep(1)} onPrevious={() => paging.step(-1)} onNext={() => paging.step(1)} previousLabel={t("previous")} nextLabel={t("next")}>
          <SessionSaveStatus queue={saves.queue} states={saves.states} />
        </ObjectiveSessionPager>
      </main>
      <aside className={styles.rail}><section className={styles.panel}><div className={styles.railSection}><p className={styles.progressLine}>{t("counts",counts)}</p></div><nav className={styles.railSection} aria-label={t("navigator")}><ol className={styles.navGrid}>{session.questions.map((q,i)=><li key={q.attemptQuestionId}><button type="button" className={styles.navBtn} data-state={q.selection?"saved":"unanswered"} data-flagged={q.flagged?"true":"false"} aria-current={i===paging.index?"true":undefined} aria-label={t("navLabel",{number:navNumber(q,i),answered:q.selection?t("answeredSuffix"):"",flagged:q.flagged?t("flaggedSuffix"):""})} onClick={()=>paging.open(i)}>{navNumber(q,i)}</button></li>)}</ol><ul className={styles.legend}><li><span className={styles.legendSwatch} data-state="unanswered"/>{t("legendUnanswered")}</li><li><span className={styles.legendSwatch} data-state="saved"/>{t("legendAnswered")}</li><li><span className={styles.legendSwatch} data-flagged="true"/>{t("legendFlagged")}</li></ul></nav><div className={styles.railSection}><button type="button" className={cn(styles.primary,styles.block)} onClick={()=>setConfirm(true)}>{t("submit")}</button>{submitError?<p className={styles.error} role="alert">{submitError}</p>:null}<Link href={subjectHref} className={cn(styles.secondary,styles.block)}>{t("leave")}</Link></div></section></aside>
    </div>
    <Dialog open={confirm} onClose={()=>setConfirm(false)} title={t("submitTitle")} description={t("submitDescription")}><p>{t("counts",counts)}</p><div className={styles.actions}><button type="button" className={styles.finish} disabled={finishing} onClick={finish}>{finishing?(saves.saving?tSession("savingBeforeSubmit"):t("submitting")):t("submit")}</button><button type="button" className={styles.secondary} disabled={finishing} onClick={()=>setConfirm(false)}>{t("keepWorking")}</button></div></Dialog>
  </div>;
}
