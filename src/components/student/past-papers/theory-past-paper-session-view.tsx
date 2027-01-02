"use client";

import { readTheoryDrafts, restoreTheoryDrafts, startSaveRetry, writeTheoryDrafts } from "@/lib/student/theory-drafts";

import { ArrowLeft, ArrowRight, Flag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { RichContent } from "@/components/content/rich-content";
import { TheoryPartTree, TheoryStem } from "@/components/content/theory-question-content";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import { ExamSectionHeading, PassageSplit, showsWordCount, WordCount } from "@/components/student/exam/exam-layout";
import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import { questionLayout, questionTextForLayout } from "@/lib/student/attempt-layout";
import { Dialog } from "@/components/ui/dialog";
import { flagPastPaperQuestionAction, saveTheoryResponseAction, setTheorySelectionAction, submitPastPaperAction } from "@/lib/student/past-papers/actions";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { remainingPastPaperMs } from "@/lib/student/past-papers/parse";
import {
  isTheoryPastPaper,
  theoryPastPaperCounts,
  theoryQuestionAnswered,
  theoryQuestionIncluded,
  theoryChoiceGroup,
  theorySelectionTarget,
  type TheoryAnswerNode,
  type TheoryPastPaperQuestion,
  type TheoryPastPaperSession,
  type TheoryResponseMap,
} from "@/lib/student/past-papers/types";
import { markResultsCelebration } from "@/lib/student/results-celebration";
import { cn } from "@/utils/cn";

import styles from "@/components/student/practice/practice.module.css";

type TheorySubmitResult =
  | { status: "ok"; href: string }
  | { status: "submit_refresh"; message: string; href: string }
  | { status: "error"; code?: string };

const SAVE_DELAY_MS = 700;

function storeKey(attemptId: string) {
  return `eps-theory-fixture:${attemptId}`;
}

function indexKey(attemptId: string) {
  return `eps-theory-index:${attemptId}`;
}

function includedKey(attemptId: string) {
  return `eps-theory-included:${attemptId}`;
}

function responseText(responses: TheoryResponseMap, key: string) {
  return responses[key]?.text ?? "";
}

function restoredSession(initialSession: TheoryPastPaperSession, fixtureMode: boolean) {
  if (!fixtureMode) return initialSession;
  const stored = window.sessionStorage.getItem(storeKey(initialSession.attemptId));
  const includedRaw = window.sessionStorage.getItem(includedKey(initialSession.attemptId));
  const responses = stored ? JSON.parse(stored) as Record<string, TheoryResponseMap> : null;
  const included = includedRaw ? JSON.parse(includedRaw) as Record<string, boolean> : null;
  if (!responses && !included) return initialSession;
  return {
    ...initialSession,
    questions: initialSession.questions.map((question) => ({
      ...question,
      responses: responses?.[question.attemptQuestionId] ?? question.responses,
      included: included && question.attemptQuestionId in included ? included[question.attemptQuestionId] : question.included,
    })),
  };
}

function restoredIndex(attemptId: string, questionCount: number) {
  const storedIndex = Number(window.sessionStorage.getItem(indexKey(attemptId)));
  return Number.isInteger(storedIndex) && storedIndex >= 0 && storedIndex < questionCount ? storedIndex : 0;
}

export function TheoryPastPaperSessionView(props: {
  initialSession: TheoryPastPaperSession;
  subjectName: string;
  subjectHref: string;
  fixtureMode?: boolean;
  watermarkName?: string;
  titleOverride?: string;
  backLabel?: string;
  leaveHref?: string;
  leaveLabel?: string;
  leaveTimerHelp?: string;
  resultsHref?: string;
  submitAttempt?: (attemptId: string) => Promise<TheorySubmitResult>;
}) {
  const t = useTranslations("student.pastPapers");
  const [boot, setBoot] = useState<{ session: TheoryPastPaperSession; index: number } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const session = restoredSession(props.initialSession, props.fixtureMode === true);
      setBoot({ session, index: restoredIndex(session.attemptId, session.questions.length) });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [props.fixtureMode, props.initialSession]);

  if (!boot) return <p role="status">{t("errors.load")}</p>;
  return <TheoryPastPaperSessionBody {...props} initialSession={boot.session} initialIndex={boot.index} />;
}

function TheoryPastPaperSessionBody({
  initialSession,
  initialIndex,
  subjectName,
  subjectHref,
  fixtureMode = false,
  watermarkName,
  titleOverride,
  backLabel,
  leaveHref,
  leaveLabel,
  leaveTimerHelp,
  resultsHref,
  submitAttempt,
}: {
  initialSession: TheoryPastPaperSession;
  initialIndex: number;
  subjectName: string;
  subjectHref: string;
  fixtureMode?: boolean;
  watermarkName?: string;
  titleOverride?: string;
  backLabel?: string;
  leaveHref?: string;
  leaveLabel?: string;
  leaveTimerHelp?: string;
  resultsHref?: string;
  submitAttempt?: (attemptId: string) => Promise<TheorySubmitResult>;
}) {
  const t = useTranslations("student.pastPapers");
  const resolvedResultsHref = resultsHref ?? pastPaperResultsHref(initialSession.attemptId);
  const resolvedLeaveHref = leaveHref ?? subjectHref;
  const locale = useLocale();
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [index, setIndex] = useState(initialIndex);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [finishing, startFinish] = useTransition();
  const loadedAt = useRef(0);
  const revisions = useRef(new Map<string, number>());
  const timers = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, { questionId: string; nodeKey: string; text: string; revision: number }>());
  const writes = useRef(new Map<string, Promise<boolean>>());
  const selectionWrite = useRef<Promise<void>>(Promise.resolve());
  const persistRef = useRef<(questionId: string, nodeKey: string, text: string, revision: number) => Promise<boolean>>(async () => false);
  const [remaining, setRemaining] = useState(() => remainingPastPaperMs(session.expiresAt, session.serverNow, 0));
  const counts = useMemo(() => theoryPastPaperCounts(session.questions), [session.questions]);
  const resolveAssetUrl = useMemo(
    () => (initialSession.assetUrls ? buildResolveAssetUrl(initialSession.assetUrls) : undefined),
    [initialSession.assetUrls],
  );
  const current = session.questions[index];
  const currentLayout = questionLayout(
    initialSession.layout,
    current?.attemptQuestionId ?? "",
    current?.question.sourceNumber ?? null,
    session.questions[index - 1]?.attemptQuestionId,
  );
  const selectionTarget = theorySelectionTarget(session.paper, session.questions.length);
  const choosesQuestions = session.paper.questionSelectionRule === "answer_any" || session.paper.questionSelectionRule === "required_plus_any";
  const selectionReady = !choosesQuestions || counts.selected === selectionTarget;
  const requiredNumbers = session.questions
    .filter((question) => question.required)
    .map((question, position) => String(question.question.sourceNumber ?? position + 1));
  const requiredList = requiredNumbers.length ? new Intl.ListFormat(locale, { type: "conjunction" }).format(requiredNumbers) : "";
  const groups = session.paper.questionSelectionConfig?.groups ?? [];
  const ruleText = groups.length
    ? [
        ...(requiredNumbers.length ? [t("selectionCompulsory", { count: requiredNumbers.length, numbers: requiredList })] : []),
        ...groups.map((group) => t("selectionFromSection", { section: group.label, count: group.pick, total: group.questionIds.length })),
      ].join(" ")
    : session.paper.questionSelectionRule === "answer_any"
    ? t("selectionAnswerAny", { count: selectionTarget, total: session.questions.length })
    : session.paper.questionSelectionRule === "required_plus_any"
      ? t(requiredNumbers.length > 1 ? "selectionRequiredMany" : "selectionRequiredOne", {
          numbers: requiredList,
          additional: session.paper.questionSelectionConfig?.additionalCount ?? 0,
        })
      : t("selectionAnswerAllCount", { count: session.questions.length });

  function chooseQuestion(question: TheoryPastPaperQuestion, selected: boolean) {
    if (!choosesQuestions || question.required || finishing) return;
    const group = theoryChoiceGroup(session, question.question.questionId);
    if (selected && !theoryQuestionIncluded(question) && group && group.selected >= group.pick) {
      setError(t("selectionSectionLimit", { count: group.pick, section: group.label }));
      return;
    }
    if (selected && !theoryQuestionIncluded(question) && counts.selected >= selectionTarget) {
      setError(t("selectionLimit", { count: selectionTarget }));
      return;
    }
    setError("");
    const questions = session.questions.map((item) => item.attemptQuestionId === question.attemptQuestionId ? { ...item, included: selected } : item);
    setSession(latest => ({ ...latest, questions: latest.questions.map(item =>
      item.attemptQuestionId === question.attemptQuestionId ? { ...item, included: selected } : item) }));
    if (fixtureMode) {
      window.sessionStorage.setItem(includedKey(session.attemptId), JSON.stringify(Object.fromEntries(questions.map((item) => [item.attemptQuestionId, item.included !== false]))));
      return;
    }
    selectionWrite.current = selectionWrite.current.then(async () => {
      const result = await setTheorySelectionAction({ attemptId: session.attemptId, attemptQuestionId: question.attemptQuestionId, selected });
      if (result.status === "closed" && isTheoryPastPaper(result.data)) {
        router.push(result.href);
        return;
      }
      if (result.status === "error") {
        setSession((latest) => ({
          ...latest,
          questions: latest.questions.map((item) => item.attemptQuestionId === question.attemptQuestionId ? { ...item, included: !selected } : item),
        }));
        setError(result.code === "selection_limit" ? group ? t("selectionSectionLimit", { count: group.pick, section: group.label }) : t("selectionLimit", { count: selectionTarget }) : t("errors.selection"));
      }
    }).catch(() => {
      setSession(latest => ({
        ...latest, questions: latest.questions.map(item => item.attemptQuestionId === question.attemptQuestionId
          ? { ...item, included: !selected } : item),
      }));
      setError(t("errors.selection"));
    });
  }

  useEffect(() => {
    loadedAt.current = performance.now();
    const timer = window.setInterval(() => {
      const next = remainingPastPaperMs(session.expiresAt, session.serverNow, performance.now() - loadedAt.current);
      setRemaining(next);
      if (next === 0 && !fixtureMode) router.refresh();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [fixtureMode, router, session.expiresAt, session.serverNow]);

  useEffect(() => {
    if (!fixtureMode && session.status !== "in_progress") router.replace(resolvedResultsHref);
  }, [fixtureMode, resolvedResultsHref, router, session]);

  useEffect(() => {
    window.sessionStorage.setItem(indexKey(session.attemptId), String(index));
  }, [index, session.attemptId]);

  async function persist(questionId: string, nodeKey: string, text: string, revision: number) {
    const token = `${questionId}:${nodeKey}`;
    if (fixtureMode) {
      setSession((prev) => {
        const next = {
          ...prev,
          questions: prev.questions.map((question) => question.attemptQuestionId === questionId
            ? { ...question, responses: { ...question.responses, [nodeKey]: { text, revision } } }
            : question),
        };
        const snapshot = Object.fromEntries(next.questions.map((question) => [question.attemptQuestionId, question.responses]));
        window.sessionStorage.setItem(storeKey(prev.attemptId), JSON.stringify(snapshot));
        return next;
      });
      pending.current.delete(token);
      setSaveState("saved");
      return true;
    }
    const result = await saveTheoryResponseAction({
      attemptId: session.attemptId,
      attemptQuestionId: questionId,
      nodeKey,
      text,
      revision,
    });
    if (result.status === "closed") {
      setSession(result.data.delivery === "theory" ? result.data : session);
      writeTheoryDrafts(session.attemptId, []);
      router.replace(result.href);
      return false;
    }
    if (result.status === "error") {
      setSaveState("failed");
      setError(t("saveFailed"));
      return false;
    }
    revisions.current.set(token, Math.max(revisions.current.get(token) ?? 0, result.revision));
    if (pending.current.get(token)?.revision === revision) {
      pending.current.delete(token);
      writeTheoryDrafts(session.attemptId, pending.current.values());
    }
    if (result.ignoredStale && result.text !== text && !pending.current.has(token)) {
      setSession((prev) => ({
        ...prev,
        questions: prev.questions.map((question) => question.attemptQuestionId === questionId
          ? { ...question, responses: { ...question.responses, [nodeKey]: { text: result.text, revision: result.revision } } }
          : question),
      }));
      setSaveState("failed");
      setError(t("saveFailed"));
      return false;
    }
    setSaveState(pending.current.size ? "saving" : "saved");
    if (!pending.current.size) setError(previous => previous === t("saveFailed") ? "" : previous);
    return true;
  }

  function send(questionId: string, nodeKey: string, text: string, revision: number) {
    const token = questionId + ":" + nodeKey;
    const earlier = writes.current.get(token);
    const request = (earlier ?? Promise.resolve(true)).then(() => {
      if (pending.current.get(token)?.revision !== revision) return true;
      return persist(questionId, nodeKey, text, revision);
    }).catch(() => {setSaveState("failed"); setError(t("saveFailed")); return false;}).finally(() => {
      if (writes.current.get(token) === request) writes.current.delete(token);
    });
    writes.current.set(token, request);
    return request;
  }

  useEffect(() => {
    persistRef.current = send;
  });

  async function flush() {
    for (const timer of timers.current.values()) window.clearTimeout(timer);
    timers.current.clear();
    await selectionWrite.current;
    const queued = [...pending.current.values()];
    const saved = await Promise.all(queued.map(write => send(write.questionId, write.nodeKey, write.text, write.revision)));
    return saved.every(Boolean) && pending.current.size === 0;
  }

  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer);
    timers.current.clear();
    for (const write of pending.current.values()) void persistRef.current(write.questionId, write.nodeKey, write.text, write.revision);
  }, []);

  useEffect(() => {
    if (fixtureMode || initialSession.status !== "in_progress") return;
    const drafts = readTheoryDrafts(initialSession.attemptId);
    if (!drafts.length) return;
    const restored = restoreTheoryDrafts(initialSession.questions, drafts, (q,key) => q.question.nodes.some(node => node.key === key && node.answerable));
    pending.current = restored.pending;
    writeTheoryDrafts(initialSession.attemptId, restored.pending.values());
    const recovery = window.setTimeout(() => {
      setSession(latest => ({...latest, questions:restored.questions}));
      for (const d of restored.pending.values()) void persistRef.current(d.questionId,d.nodeKey,d.text,d.revision);
    }, 0);
    return () => window.clearTimeout(recovery);
  }, [initialSession, fixtureMode]);

  const resumeSaves = useEffectEvent(() => {
    for (const [token, draft] of pending.current) {
      // A scheduled or running save already covers this answer.
      if (timers.current.has(token) || writes.current.has(token)) continue;
      void persistRef.current(draft.questionId, draft.nodeKey, draft.text, draft.revision);
    }
  });

  useEffect(() => {
    if (fixtureMode) return;
    const reconnect = () => resumeSaves();
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [fixtureMode]);

  // One failed answer can remain queued after another one saves ("saving").
  const savesUnfinished = !fixtureMode && (saveState === "failed" || saveState === "saving");
  useEffect(() => {
    if (!savesUnfinished) return;
    return startSaveRetry(() => resumeSaves());
  }, [savesUnfinished]);

  if (!current) return <p role="status">{t("errors.load")}</p>;

  function schedule(question: TheoryPastPaperQuestion, nodeKey: string, text: string) {
    const token = `${question.attemptQuestionId}:${nodeKey}`;
    const revision = (revisions.current.get(token) ?? question.responses[nodeKey]?.revision ?? 0) + 1;
    revisions.current.set(token, revision);
    setError("");
    setSaveState("saving");
    setSession((prev) => ({
      ...prev,
      questions: prev.questions.map((item) => item.attemptQuestionId === question.attemptQuestionId
        ? { ...item, responses: { ...item.responses, [nodeKey]: { text, revision } } }
        : item),
    }));
    const existing = timers.current.get(token);
    if (existing) window.clearTimeout(existing);
    pending.current.set(token, { questionId: question.attemptQuestionId, nodeKey, text, revision });
    if (!fixtureMode) writeTheoryDrafts(session.attemptId, pending.current.values());
    timers.current.set(token, window.setTimeout(() => {
      timers.current.delete(token);
      const latest = pending.current.get(token);
      if (latest) void send(latest.questionId, latest.nodeKey, latest.text, latest.revision);
    }, SAVE_DELAY_MS));
  }

  function move(next: number) {
    void flush().then(() => setIndex(next));
  }

  function openReview() {
    void flush().then((saved) => {
      if (!saved) { setError(t("saveFailed")); return; }
      if (!selectionReady) {
        setError(t("selectionShort", { selected: counts.selected, target: selectionTarget }));
        return;
      }
      setConfirm(true);
    });
  }

  async function toggleFlag() {
    const flagged = !current.flagged;
    setSession((prev) => ({
      ...prev,
      questions: prev.questions.map((question) => question.attemptQuestionId === current.attemptQuestionId ? { ...question, flagged } : question),
    }));
    if (fixtureMode) return;
    const result = await flagPastPaperQuestionAction({
      attemptId: session.attemptId,
      attemptQuestionId: current.attemptQuestionId,
      flagged,
    });
    if (result.status === "closed") {
      if (result.data.delivery === "theory") setSession(result.data);
      router.replace(result.href);
      return;
    }
    if (result.status === "error") setError(t("errors.flag"));
  }

  function finish() {
    if (finishing) return;
    startFinish(async () => {
      if (!await flush()) { setConfirm(false); setError(t("saveFailed")); return; }
      if (!selectionReady) {
        setConfirm(false);
        setError(t("selectionShort", { selected: counts.selected, target: selectionTarget }));
        return;
      }
      if (fixtureMode) {
        const snapshot = Object.fromEntries(session.questions.map((question) => [question.attemptQuestionId, question.responses]));
        window.sessionStorage.setItem(storeKey(session.attemptId), JSON.stringify(snapshot));
        router.push(`/dev/student-theory/results?answered=${counts.answered}&unanswered=${counts.unanswered}`);
        return;
      }
      const section =
        session.section?.mode === "sectioned" &&
        (session.section.activeSection === "A" || session.section.activeSection === "B")
          ? session.section.activeSection
          : null;
      const result = submitAttempt
        ? await submitAttempt(session.attemptId)
        : await submitPastPaperAction(session.attemptId, section);
      if (result.status === "submit_refresh") {
        setConfirm(false);
        setError(result.message);
        return;
      }
      if (result.status === "ok") {
        writeTheoryDrafts(session.attemptId, []);
        markResultsCelebration(session.attemptId);
        router.push(result.href);
      }
      else {
        setConfirm(false);
        setError(
          "code" in result && result.code === "selection_incomplete"
            ? t("selectionShort", { selected: counts.selected, target: selectionTarget })
            : t("code" in result && result.code === "submit_limit" ? "errors.submitLimit" : "errors.submit"),
        );
      }
    });
  }

  const onLastQuestion = index === session.questions.length - 1;

  const minutes = remaining == null ? "—" : `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0")}`;
  const saveLabel = saveState === "saving" ? t("saving") : saveState === "saved" ? t("saveSaved") : saveState === "failed" ? t("saveFailed") : "";
  const countsWords = showsWordCount(currentLayout);
  const renderAnswer = (node: TheoryAnswerNode) => {
    if (!node.answerable) return null;
    const text = responseText(current.responses, node.key);
    const countId = `word-count-${current.attemptQuestionId}-${node.key || "root"}`;
    return (
      <>
        <textarea
          className={styles.theoryInput}
          data-testid="theory-response"
          aria-label={t("answerLabel", { part: node.label || t("questionLabel", { number: current.question.sourceNumber ?? index + 1 }) })}
          aria-describedby={countsWords ? countId : undefined}
          value={text}
          maxLength={20000}
          disabled={finishing || remaining === 0}
          onChange={(event) => schedule(current, node.key, event.target.value)}
        />
        {countsWords ? <WordCount text={text} id={countId} /> : null}
      </>
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <Link href={subjectHref} className={styles.backLink}>
          <ArrowLeft size={14} />
          {backLabel ?? t("back", { subject: subjectName })}
        </Link>
        <h1 className={styles.title}>
          {titleOverride ?? session.paper.title ?? t("fallbackTitle", { year: session.paper.year })}
        </h1>
        <p className={styles.meta}>
          <span className={styles.badge}>{t("theoryBadge")}</span>
          <span aria-live="polite">{t("remaining", { time: minutes })}</span>
          {ruleText ? <span data-testid="theory-rule">{ruleText}</span> : null}
        </p>
      </header>
      <div className={styles.layout}>
        <main className={styles.main}>
          {index === 0 && session.paper.instructions?.trim() ? (
            <section className={styles.notice} data-tone="info" aria-label={t("instructionsLabel")} data-testid="paper-instructions">
              <RichContent source={session.paper.instructions} />
            </section>
          ) : null}
          <section className={cn(styles.panel, styles.questionPanel, watermarkName && studentExamWatermarkHost)}>
            {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
            <div className={styles.questionSurface}>
            <div className={styles.questionHead}>
              <h2 className={styles.questionNumber}>{t("progress", { current: current.question.sourceNumber ?? index + 1, total: session.questions.length })}</h2>
              <p className={styles.saveStatus} data-state={saveState} data-testid="theory-save-status" role="status">{saveLabel}</p>
              <button type="button" className={styles.secondary} aria-pressed={current.flagged} onClick={toggleFlag}>
                <Flag size={15} fill={current.flagged ? "currentColor" : "none"} />{current.flagged ? t("flagged") : t("flag")}
              </button>
            </div>
            <ExamSectionHeading layout={currentLayout} />
            <PassageSplit layout={currentLayout}>
            <div className={styles.reading}>
              <TheoryStem stem={questionTextForLayout(current.question.questionText, currentLayout)} nodes={current.question.nodes} className={styles.questionText} resolveAssetUrl={resolveAssetUrl} />
              {current.question.marks != null ? <p className={styles.hint}>{t("marksMeta", { marks: current.question.marks })}</p> : null}
              {choosesQuestions ? (
                <p className={styles.theorySelection}>
                  <button
                    type="button"
                    className={styles.secondary}
                    data-testid="theory-select"
                    aria-pressed={theoryQuestionIncluded(current)}
                    disabled={current.required}
                    onClick={() => chooseQuestion(current, !theoryQuestionIncluded(current))}
                  >
                    {current.required ? t("requiredQuestion") : theoryQuestionIncluded(current) ? t("selectedQuestion") : t("selectQuestion")}
                  </button>
                  {current.included === false ? (
                    <span data-testid="theory-not-selected">{Object.values(current.responses).some((response) => response.text.trim()) ? t("notSelectedKept") : t("notSelected")}</span>
                  ) : null}
                </p>
              ) : null}
              <TheoryPartTree
                nodes={current.question.nodes}
                classNames={{ tree: styles.theoryTree, part: styles.theoryPart, label: styles.theoryLabel, prompt: styles.theoryPrompt }}
                resolveAssetUrl={resolveAssetUrl}
                labelText={(node) => [node.label ? `(${node.label})` : "", node.marks != null ? t("marksMeta", { marks: node.marks }) : ""].filter(Boolean).join(" · ")}
                renderAnswer={renderAnswer}
              />
              {error ? <p className={styles.error} role="alert">{error}</p> : null}
            </div>
            </PassageSplit>
            <div className={styles.questionFoot}>
              <button className={styles.secondary} type="button" disabled={index === 0 || finishing} onClick={() => move(index - 1)}><ArrowLeft size={16} />{t("previous")}</button>
              {onLastQuestion ? (
                <button className={styles.primary} type="button" data-testid="theory-review-submit" disabled={finishing} onClick={openReview}>{t("reviewAndSubmit")}</button>
              ) : (
                <button className={styles.primary} type="button" disabled={finishing} onClick={() => move(index + 1)}>{t("next")}<ArrowRight size={16} /></button>
              )}
            </div>
            </div>
          </section>
        </main>
        <aside className={styles.rail}>
          <section className={styles.panel}>
            <div className={styles.railSection}>
              <p className={styles.progressLine}>{t("counts", counts)}</p>
              {choosesQuestions ? <p className={styles.progressLine}>{t("selectionProgress", { selected: counts.selected, target: selectionTarget })}</p> : null}
            </div>
            <nav className={styles.railSection} aria-label={t("navigator")}>
              <ol className={styles.navGrid}>
                {session.questions.map((question, position) => {
                  const answered = theoryQuestionAnswered(question);
                  const included = theoryQuestionIncluded(question);
                  return (
                    <li key={question.attemptQuestionId}>
                      <button
                        className={styles.navBtn}
                        type="button"
                        data-testid="theory-nav"
                        data-state={included ? (answered ? "saved" : "unanswered") : "unselected"}
                        data-required={question.required ? "true" : "false"}
                        data-flagged={question.flagged ? "true" : "false"}
                        aria-current={position === index ? "true" : undefined}
                        aria-label={t("navLabel", {
                          number: question.question.sourceNumber ?? position + 1,
                          answered: included ? (answered ? t("answeredSuffix") : "") : t("unselectedSuffix"),
                          flagged: `${question.required ? t("requiredSuffix") : ""}${question.flagged ? t("flaggedSuffix") : ""}`,
                        })}
                        onClick={() => move(position)}
                      >
                        {question.question.sourceNumber ?? position + 1}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>
            <div className={styles.railSection}>
              <button className={cn(styles.primary, styles.block)} type="button" data-testid="theory-submit" disabled={finishing} onClick={openReview}>{t("submit")}</button>
              <Link href={resolvedLeaveHref} className={cn(styles.secondary, styles.block)}>
                {leaveLabel ?? t("leave")}
              </Link>
              {leaveTimerHelp ? <p className={styles.hint}>{leaveTimerHelp}</p> : null}
            </div>
          </section>
        </aside>
      </div>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={t("submitTitle")} description={t("theorySubmitDescription", counts)}>
        <p>{t("theoryCounts", counts)}</p>
        {choosesQuestions ? <p>{t("selectionProgress", { selected: counts.selected, target: selectionTarget })}</p> : null}
        <div className={styles.actions}>
          <button className={styles.finish} type="button" disabled={finishing} onClick={finish}>{finishing ? t("submitting") : t("submit")}</button>
          <button className={styles.secondary} type="button" disabled={finishing} onClick={() => setConfirm(false)}>{t("keepWorking")}</button>
        </div>
      </Dialog>
    </div>
  );
}
