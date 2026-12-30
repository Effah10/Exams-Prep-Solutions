"use client";

import { readTheoryDrafts, restoreTheoryDrafts, startSaveRetry, writeTheoryDrafts } from "@/lib/student/theory-drafts";

import { ArrowLeft, ArrowRight, CheckCircle2, Flag, Info, List } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { RichContent } from "@/components/content/rich-content";
import { TheoryPartTree, TheoryStem } from "@/components/content/theory-question-content";
import { Dialog } from "@/components/ui/dialog";
import { ExamSectionHeading, PassageSplit } from "@/components/student/exam/exam-layout";
import { separateQuestionContext, questionLayout, questionTextForLayout } from "@/lib/student/attempt-layout";
import {
  AnswerSaveStatus,
  ObjectiveQuestionCard,
  SessionSaveStatus,
  objectiveOriginalNumber,
  useAnswerSaves,
  useQuestionPaging,
  type QuestionCardOption,
} from "@/components/student/objective/objective-session";
import {
  flagPastPaperQuestionAction,
  finishSectionAOnlyAction,
  mixedTheorySelectionAction,
  saveTheoryResponseAction,
  startSectionBAction,
  submitPastPaperAction,
} from "@/lib/student/past-papers/actions";
import {
  isMixedPastPaperSession,
  isSectionedPastPaper,
  mixedPaperSections,
  pastPaperCounts,
  pastPaperQuestionAnswered,
  sectionProgress,
  type MixedPaperSection,
  type PastPaperSession,
  type TheoryAnswerNode,
} from "@/lib/student/past-papers/types";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { remainingPastPaperMs } from "@/lib/student/past-papers/parse";
import { requestObjectiveSave } from "@/lib/student/practice/objective-answer-client";
import type { ObjectiveAnswerClosed } from "@/lib/student/practice/objective-answer-request";
import { markResultsCelebration } from "@/lib/student/results-celebration";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import styles from "@/components/student/practice/practice.module.css";
import { cn } from "@/utils/cn";

type Question = PastPaperSession["questions"][number];
type Phase = "overview" | "answering" | "section_a_complete";

function sectionedActiveFormat(
  session: PastPaperSession,
): MixedPaperSection["id"] | null {
  if (!isSectionedPastPaper(session)) return null;
  if (session.section.activeSection === "A") return "objective";
  if (session.section.activeSection === "B") return "theory";
  return null;
}

const THEORY_SAVE_DELAY_MS = 700;

function sectionTitle(
  section: MixedPaperSection,
  t: ReturnType<typeof useTranslations<"student.pastPapers">>,
) {
  return section.format === "theory" ? t("sectionTheory") : t("sectionObjective");
}

function sectionStatusLabel(
  progress: ReturnType<typeof sectionProgress>,
  t: ReturnType<typeof useTranslations<"student.pastPapers">>,
) {
  if (progress.unanswered === 0 && progress.answered > 0) return t("sectionComplete");
  if (progress.started) return t("sectionInProgress");
  return t("sectionNotStarted");
}

function TheoryNodes({
  nodes,
  attemptQuestionId,
  responses,
  disabled,
  resolveAssetUrl,
  answerLabel,
  onChange,
  onFocus,
}: {
  nodes: TheoryAnswerNode[];
  attemptQuestionId: string;
  responses?: Record<string, { text: string; revision: number }>;
  disabled: boolean;
  resolveAssetUrl?: (src: string) => string | null;
  answerLabel: (part: string) => string;
  onChange: (key: string, value: string) => void;
  onFocus: () => void;
}) {
  if (!nodes.some((node) => node.parentKey === null)) {
    return (
      <textarea
        maxLength={20000}
        id={`theory-${attemptQuestionId}-`}
        rows={4}
        disabled={disabled}
        value={responses?.[""]?.text ?? ""}
        onChange={(event) => onChange("", event.target.value)}
        onFocus={onFocus}
        className={styles.theoryInput}
        aria-label={answerLabel("question")}
      />
    );
  }
  return (
    <TheoryPartTree
      nodes={nodes}
      classNames={{ part: styles.theoryPart, label: styles.theoryLabel, prompt: styles.theoryPrompt }}
      resolveAssetUrl={resolveAssetUrl}
      renderAnswer={(node) =>
        node.answerable ? (
          <textarea
        maxLength={20000}
            id={`theory-${attemptQuestionId}-${node.key}`}
            rows={4}
            disabled={disabled}
            value={responses?.[node.key]?.text ?? ""}
            onChange={(event) => onChange(node.key, event.target.value)}
            onFocus={onFocus}
            className={styles.theoryInput}
            aria-label={answerLabel(node.label || node.key || "question")}
          />
        ) : null
      }
    />
  );
}

export function PastPaperSessionView({
  initialSession,
  subjectName,
  subjectHref,
  watermarkName,
}: {
  initialSession: PastPaperSession;
  subjectName: string;
  subjectHref: string;
  watermarkName?: string;
}) {
  const t = useTranslations("student.pastPapers");
  const tSession = useTranslations("student.objectiveSession");
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [choices, setChoices] = useState<NonNullable<Awaited<ReturnType<typeof mixedTheorySelectionAction>>["choices"]>>([]);
  const [selectionPending, startSelection] = useTransition();
  const [selectionError, setSelectionError] = useState("");
  useEffect(() => {
    if (!isMixedPastPaperSession(initialSession)) return;
    let active = true;
    void mixedTheorySelectionAction(initialSession.attemptId).then((result) => {
      if (active && result.choices) setChoices(result.choices);
    });
    return () => { active = false; };
  }, [initialSession]);
  const resolveAssetUrl = useMemo(
    () => (session.assetUrls ? buildResolveAssetUrl(session.assetUrls) : undefined),
    [session.assetUrls],
  );
  const mixed = useMemo(() => isMixedPastPaperSession(session), [session]);
  const sectioned = isSectionedPastPaper(session);
  const sections = useMemo(() => mixedPaperSections(session.questions), [session.questions]);
  const [phase, setPhase] = useState<Phase>(() => {
    if (sectioned && session.section.activeSection === "break") return "section_a_complete";
    if (sectioned) return "answering";
    return mixed ? "overview" : "answering";
  });
  const [activeSectionId, setActiveSectionId] = useState<MixedPaperSection["id"] | null>(
    () => sectionedActiveFormat(session) ?? (mixed ? null : sections[0]?.id ?? null),
  );
  const [navOpen, setNavOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [flagError, setFlagError] = useState<string | null>(null);
  const [finishing, startFinish] = useTransition();
  const [startingB, startBTransition] = useTransition();
  const loadedAt = useRef(0);
  const timerExpiresAt = sectioned
    ? session.section.activeSection === "A"
      ? session.section.sectionAExpiresAt
      : session.section.activeSection === "B"
        ? session.section.sectionBExpiresAt
        : null
    : session.expiresAt;
  const [remaining, setRemaining] = useState(() =>
    remainingPastPaperMs(timerExpiresAt, session.serverNow, 0),
  );
  const expired = remaining === 0;
  const activeSection = useMemo(
    () => sections.find((section) => section.id === activeSectionId) ?? null,
    [sections, activeSectionId],
  );
  const visibleIndices = useMemo(() => {
    if (sectioned) {
      const format = sectionedActiveFormat(session);
      const locked = sections.find((section) => section.id === format);
      return locked?.indices ?? [];
    }
    if (!mixed || !activeSection) return session.questions.map((_, index) => index);
    return activeSection.indices;
  }, [sectioned, session, mixed, activeSection, sections]);

  const counts = useMemo(() => {
    if (sectioned) {
      const items = visibleIndices.map((index) => session.questions[index]).filter(Boolean);
      return pastPaperCounts(items);
    }
    return pastPaperCounts(session.questions);
  }, [sectioned, visibleIndices, session.questions]);

  const initialVisiblePos = useMemo(() => {
    const firstUnanswered = visibleIndices.findIndex((index) => !pastPaperQuestionAnswered(session.questions[index]));
    return firstUnanswered >= 0 ? firstUnanswered : 0;
  }, [visibleIndices, session.questions]);

  // Objective: two per page. Theory / Section B: one top-level question per page.
  const theoryPaging = activeSection?.format === "theory" || sectionedActiveFormat(session) === "theory";
  const paging = useQuestionPaging(visibleIndices.length, initialVisiblePos, !theoryPaging, theoryPaging);
  const absoluteIndex = visibleIndices[paging.index] ?? 0;
  const current = session.questions[absoluteIndex];
  const pagePositions = theoryPaging ? [paging.index] : paging.pair;
  const pairAbsolutes = pagePositions
    .map((visiblePos) => visibleIndices[visiblePos])
    .filter((value): value is number => typeof value === "number");

  const [theoryRetry, setTheoryRetry] = useState(false);
  const theoryTimers = useRef(new Map<string, number>());
  const theoryWrites = useRef(new Map<string, Promise<boolean>>());
  const theoryRevisions = useRef(new Map<string, number>());
  const theoryPending = useRef(
    new Map<string, { questionId: string; nodeKey: string; text: string; revision: number }>(),
  );

  const updateQuestion = useCallback((id: string, patch: Partial<Question> | ((question: Question) => Partial<Question>)) => {
    setSession((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.attemptQuestionId === id ? { ...q, ...(typeof patch === 'function' ? patch(q) : patch) } : q)),
    }));
  }, []);

  const closeWith = useCallback(
    (result: ObjectiveAnswerClosed) => {
      if (
        "learningMode" in result.data &&
        result.data.learningMode === "past_paper" &&
        result.data.delivery === "objective"
      ) {
        const next = result.data;
        setSession(next);
        if (next.section?.mode === "sectioned" && next.section.activeSection === "break") {
          setPhase("section_a_complete");
          return;
        }
        if (next.status === "in_progress") {
          router.refresh();
          return;
        }
      }
    markResultsCelebration(session.attemptId);
    router.replace(result.href);
    },
    [router, session.attemptId],
  );

  const saves = useAnswerSaves<ObjectiveAnswerClosed>({
    initialRevisions: initialSession.questions.map(
      (q) => [q.attemptQuestionId, q.selectionRevision ?? 0] as const,
    ),
    send: ({ attemptQuestionId, optionId, revision }) =>
      requestObjectiveSave({
        kind: "past_paper",
        attemptId: session.attemptId,
        attemptQuestionId,
        selectedOptionId: optionId,
        selectionRevision: revision,
      }),
    onAdopt: (id, selection, revision) =>
      updateQuestion(id, { selection, selectionRevision: revision }),
    onClosed: closeWith,
  });

  useEffect(() => {
    loadedAt.current = performance.now();
    const expires = sectioned
      ? session.section.activeSection === "A"
        ? session.section.sectionAExpiresAt
        : session.section.activeSection === "B"
          ? session.section.sectionBExpiresAt
          : null
      : session.expiresAt;
    const timer = setInterval(() => {
      const next = remainingPastPaperMs(
        expires,
        session.serverNow,
        performance.now() - loadedAt.current,
      );
      setRemaining(next);
      if (next === 0) router.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [router, sectioned, session]);

  useEffect(() => {
    if (session.status !== "in_progress") {
      router.replace(pastPaperResultsHref(session.attemptId));
      return;
    }
    if (!sectioned) return;
    const active = session.section.activeSection;
    if (active === "break") {
      // Session state is refreshed by server actions; mirror that external state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPhase("section_a_complete");
      return;
    }
    setActiveSectionId(sectionedActiveFormat(session));
    if (active === "A" || active === "B") setPhase("answering");
  }, [router, sectioned, session]);

  useEffect(() => {
    const timers = theoryTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  // Keep paging index in range when the visible section changes.
  useEffect(() => {
    if (paging.index >= visibleIndices.length) {
      paging.setIndex(Math.max(0, visibleIndices.length - 1));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-clamp when section size changes
  }, [visibleIndices.length]);

  const select = (question: Question, option: QuestionCardOption) => {
    if (expired) return;
    const revision = saves.queue.select(question.attemptQuestionId, option.id);
    if (revision === null) return;
    updateQuestion(question.attemptQuestionId, {
      selection: { optionId: option.id, label: option.label, text: option.text },
      selectionRevision: revision,
    });
  };

  const savePendingTheory = async (token: string) => {
    const item = theoryPending.current.get(token);
    if (!item) return true;
    try {
      const result = await saveTheoryResponseAction({
        attemptId: session.attemptId,
        attemptQuestionId: item.questionId,
        nodeKey: item.nodeKey,
        text: item.text,
        revision: item.revision,
      });
      if (result.status === "ok" && result.text === item.text) {
        theoryRevisions.current.set(token, Math.max(result.revision, theoryRevisions.current.get(token) ?? 0));
        if (theoryPending.current.get(token) === item) {
          theoryPending.current.delete(token);
          writeTheoryDrafts(session.attemptId, theoryPending.current.values());
        }
        if (!theoryPending.current.size) {
          setTheoryRetry(false);
          setSubmitError(previous => previous === t("theorySaveRetry") ? "" : previous);
        }
        return true;
      }
      if (result.status === "ok" && theoryPending.current.get(token) === item) {
        theoryRevisions.current.set(token, result.revision);
        // Another tab saved a newer response. Refresh before overwriting it.
        theoryPending.current.delete(token);
        writeTheoryDrafts(session.attemptId, theoryPending.current.values());
        updateQuestion(item.questionId, question => ({
          responses: { ...question.responses, [item.nodeKey]: { text: result.text, revision: result.revision } },
        }));
      }
      setTheoryRetry(result.status !== "closed" && theoryPending.current.size > 0);
    } catch {
      // Keep the local draft queued for retry.
      setTheoryRetry(true);
    }
    setSubmitError(t("theorySaveRetry"));
    return false;
  };

  const persistTheory = (token: string) => {
    const previous = theoryWrites.current.get(token);
    const write = (previous ?? Promise.resolve(true))
      .then(() => savePendingTheory(token))
      .finally(() => {
        if (theoryWrites.current.get(token) === write) theoryWrites.current.delete(token);
      });
    theoryWrites.current.set(token, write);
    return write;
  };

  const resumeTheorySaves = useEffectEvent(() => {
    for (const token of theoryPending.current.keys()) {
      // A scheduled or running save already covers this answer.
      if (theoryTimers.current.has(token) || theoryWrites.current.has(token)) continue;
      void persistTheory(token);
    }
  });

  useEffect(() => {
    if (!theoryRetry) return;
    return startSaveRetry(() => resumeTheorySaves());
  }, [theoryRetry]);

  useEffect(() => {
    const drafts = readTheoryDrafts(initialSession.attemptId);
    if (!drafts.length || initialSession.status !== "in_progress") return;
    const restored = restoreTheoryDrafts(initialSession.questions, drafts,
      (question, key) => question.theoryNodes?.some(node => node.key === key && node.answerable) === true);
    theoryPending.current = restored.pending;
    writeTheoryDrafts(initialSession.attemptId, restored.pending.values());
    const timer = window.setTimeout(() => {
      setSession(current => ({...current,questions:restored.questions}));
      resumeTheorySaves();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialSession]);

  useEffect(() => {
    const reconnect = () => resumeTheorySaves();
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  // The section payload intentionally contains no questions while the student is
  // between sections. Treat an empty active section as an error, but allow the
  // break screen below to render when Section A has been closed.
  const isSectionBreak = sectioned && session.section.activeSection === "break";
  if (session.questions.length === 0 && !isSectionBreak) {
    return <p role="alert">{t("errors.empty")}</p>;
  }

  const saveTheoryNode = (question: Question, nodeKey: string, text: string) => {
    if (expired) return;
    const token = `${question.attemptQuestionId}:${nodeKey}`;
    const prevRev = Math.max(
      question.responses?.[nodeKey]?.revision ?? 0,
      theoryPending.current.get(token)?.revision ?? 0,
      theoryRevisions.current.get(token) ?? 0,
    );
    const nextRev = prevRev + 1;
    updateQuestion(question.attemptQuestionId, latest => ({
      responses: { ...latest.responses, [nodeKey]: { text, revision: nextRev } },
    }));
    const existing = theoryTimers.current.get(token);
    if (existing) window.clearTimeout(existing);
    theoryPending.current.set(token, {
      questionId: question.attemptQuestionId,
      nodeKey,
      text,
      revision: nextRev,
    });
    writeTheoryDrafts(session.attemptId, theoryPending.current.values());
    theoryTimers.current.set(
      token,
      window.setTimeout(() => {
        theoryTimers.current.delete(token);
        void persistTheory(token);
      }, THEORY_SAVE_DELAY_MS),
    );
  };

  const flushTheory = async () => {
    for (const timer of theoryTimers.current.values()) window.clearTimeout(timer);
    theoryTimers.current.clear();
    const results = await Promise.all(Array.from(theoryPending.current.keys(), persistTheory));
    return results.every(Boolean) && theoryPending.current.size === 0;
  };

  const toggleFlag = async (question: Question) => {
    const id = question.attemptQuestionId;
    const flagged = !question.flagged;
    setFlagError(null);
    updateQuestion(id, { flagged });
    const result = await flagPastPaperQuestionAction({
      attemptId: session.attemptId,
      attemptQuestionId: id,
      flagged,
    });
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

  const openSection = (section: MixedPaperSection) => {
    if (sectioned) return;
    setActiveSectionId(section.id);
    setPhase("answering");
    const firstUnanswered = section.indices.findIndex(
      (index) => !pastPaperQuestionAnswered(session.questions[index]),
    );
    paging.setIndex(firstUnanswered >= 0 ? firstUnanswered : 0);
    setNavOpen(false);
  };

  const openQuestion = (absolute: number) => {
    if (sectioned && !visibleIndices.includes(absolute)) return;
    const section = sections.find((item) => item.indices.includes(absolute));
    if (!sectioned && section) setActiveSectionId(section.id);
    const local = (sectioned ? visibleIndices : section?.indices ?? visibleIndices).indexOf(absolute);
    setPhase("answering");
    paging.open(local >= 0 ? local : 0);
    setNavOpen(false);
  };

  const finish = () =>
    startFinish(async () => {
    setSubmitError("");
      if (!(await flushTheory())) {
        setConfirm(false);
        return;
      }
    const saved = await saves.queue.flush({ retryFailed: true });
      if (saved.closed) {
        if (
          "data" in saved &&
          saved.data &&
          typeof saved.data === "object" &&
          "section" in (saved.data as object)
        ) {
          /* closed via expiry / lock — refresh handles break */
        }
        return;
      }
    if (saved.failed.length > 0) {
      setConfirm(false);
      setSubmitError(tSession("unsavedBeforeSubmit", { count: saved.failed.length }));
      return;
    }
      const intendedSection =
        sectioned && session.section.activeSection === "A"
          ? "A"
          : sectioned && session.section.activeSection === "B"
            ? "B"
            : null;
      const result = await submitPastPaperAction(session.attemptId, intendedSection)
        .catch(() => ({ status: "error" as const }));
      if (result.status === "submit_refresh") {
        setSession(result.data.delivery === "objective" ? result.data : session);
        setConfirm(false);
        setSubmitError(result.message);
        return;
      }
      if (result.status === "section_a_complete" && result.data.delivery === "objective") {
        setSession(result.data);
        setConfirm(false);
        setPhase("section_a_complete");
        return;
      }
    if (result.status === "ok") {
        if (
          result.data.delivery === "objective" &&
          result.data.status === "in_progress" &&
          result.data.section?.activeSection === "break"
        ) {
          setSession(result.data);
          setConfirm(false);
          setPhase("section_a_complete");
          return;
        }
      markResultsCelebration(session.attemptId);
      router.push(result.href);
    } else {
      setConfirm(false);
      const incomplete = choices.find((choice) =>
        choices.filter((row) => row.section === choice.section && row.selected).length < choice.target,
      );
      setSubmitError("code" in result && result.code === "selection_incomplete" && incomplete
        ? t("selectionShort", {
            selected: choices.filter((row) => row.section === incomplete.section && row.selected).length,
            target: incomplete.target,
          })
        : t("code" in result && result.code === "submit_limit" ? "errors.submitLimit" : "submitFailedRetry"));
      }
    });

  const startSectionB = () =>
    startBTransition(async () => {
      setSubmitError("");
      const result = await startSectionBAction(session.attemptId)
        .catch(() => ({ status: "error" as const }));
      if (result.status === "ok" && result.data.delivery === "objective") {
        setSession(result.data);
        setActiveSectionId("theory");
        setPhase("answering");
        paging.setIndex(0);
        return;
      }
      setSubmitError(t("startSectionBFailed"));
    });

  const finishSectionAOnly = () =>
    startFinish(async () => {
      setSubmitError("");
      const result = await finishSectionAOnlyAction(session.attemptId)
        .catch(() => ({ status: "error" as const }));
      if (result.status === "ok") {
        markResultsCelebration(session.attemptId);
        router.push(result.href);
      } else {
        setConfirmSkip(false);
        setSubmitError(t("submitFailedRetry"));
      }
    });

  const minutes =
    remaining == null
      ? "—"
      : `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0")}`;
  /** 1-based number within the active section (or paper). */
  const sectionNumber = (absolute: number) => {
    const local = visibleIndices.indexOf(absolute);
    if (local >= 0) return local + 1;
    const section = sections.find((item) => item.indices.includes(absolute));
    if (section) return section.indices.indexOf(absolute) + 1;
    return absolute + 1;
  };
  const navNumber = (_question: Question, absolute: number) => sectionNumber(absolute);
  const onLastVisible = !paging.canStep(1);
  const finishedSections = sections.filter((section) => {
    const progress = sectionProgress(session.questions, section.indices);
    return progress.unanswered === 0 && progress.answered > 0;
  }).length;

  const navigatorSections = sectioned
    ? sections.filter((section) => section.id === activeSectionId)
    : sections;

  const submitLabel = sectioned
    ? session.section.activeSection === "A"
      ? t("submitSectionA")
      : t("submitSectionB")
    : t("submitPaper");

  const navigatorBlock = (
    <nav className={styles.railSection} aria-label={t("navigator")}>
      {navigatorSections.map((section) => {
        const title = section.id === "objective" ? t("sectionA") : t("sectionB");
        return (
          <div key={section.id} className={styles.navSectionGroup} data-testid={`nav-section-${section.id}`}>
            {mixed || sectioned ? <p className={styles.navSectionLabel}>{title}</p> : null}
            <ol className={styles.navGrid}>
              {section.indices.map((absolute) => {
                const question = session.questions[absolute];
                const answered = pastPaperQuestionAnswered(question);
                const isCurrent = phase === "answering" && absolute === absoluteIndex;
                const state = answered ? "saved" : "unanswered";
                return (
                  <li key={question.attemptQuestionId}>
                    <button
                      type="button"
                      className={styles.navBtn}
                      data-state={state}
                      data-current={isCurrent ? "true" : "false"}
                      data-flagged={question.flagged ? "true" : "false"}
                      aria-current={isCurrent ? "true" : undefined}
                      aria-label={t("navLabel", {
                        number: navNumber(question, absolute),
                        answered: answered
                          ? t("answeredSuffix")
                          : t("unansweredSuffix"),
                        flagged: [
                          isCurrent ? t("navCurrentSuffix") : "",
                          question.flagged ? t("flaggedSuffix") : "",
                        ].join(""),
                      })}
                      onClick={() => openQuestion(absolute)}
                    >
                      {navNumber(question, absolute)}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
      <ul className={styles.legend}>
        <li>
          <span className={styles.legendSwatch} data-state="current" />
          {t("legendCurrent")}
        </li>
        <li>
          <span className={styles.legendSwatch} data-state="unanswered" />
          {t("legendUnanswered")}
        </li>
        <li>
          <span className={styles.legendSwatch} data-state="saved" />
          {t("legendAnswered")}
        </li>
        <li>
          <span className={styles.legendSwatch} data-flagged="true" />
          {t("legendFlagged")}
        </li>
      </ul>
    </nav>
  );

  const header = (
    <header className={styles.pageHead}>
      <Link href={subjectHref} className={styles.backLink}>
        <ArrowLeft size={14} />
        {t("back", { subject: subjectName })}
      </Link>
      <h1 className={styles.title}>
        {session.paper.title ?? t("fallbackTitle", { year: session.paper.year })}
      </h1>
      <p className={styles.meta}>
        <span className={styles.badge}>{t("badge")}</span>
        <span aria-live="polite">{t("remaining", { time: minutes })}</span>
      </p>
    </header>
  );

  if (isSectionBreak && sectioned) {
    return (
      <div className={styles.page} data-testid="section-a-complete">
        {header}
        <section className={cn(styles.panel, styles.sectionOverview)}>
          <p className={styles.sectionEyebrow}>{t("sectionACompleteEyebrow")}</p>
          <h2 className={styles.title}>{t("sectionACompleteTitle")}</h2>
          <p className={styles.hint}>{t("sectionACompleteBody")}</p>
          <p className={styles.hint}>
            {t("sectionBDurationNote", {
              minutes: session.section.sectionBDurationMinutes ?? "—",
            })}
          </p>
          {submitError ? (
            <p className={styles.error} role="alert">
              {submitError}
            </p>
          ) : null}
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primary}
              disabled={startingB || finishing}
              onClick={startSectionB}
              data-testid="start-section-b"
            >
              {startingB ? t("startingSectionB") : t("startSectionB")}
            </button>
            <button type="button" className={styles.secondary} disabled={startingB || finishing} onClick={() => setConfirmSkip(true)}>
              {t("finishSectionAOnly")}
            </button>
            <Link href={subjectHref} className={styles.secondary}>
              {t("leave")}
            </Link>
          </div>
        </section>
        <Dialog open={confirmSkip} onClose={() => setConfirmSkip(false)} title={t("finishSectionAOnly")} description={t("skipSectionBConfirm")}>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} disabled={finishing} onClick={() => setConfirmSkip(false)}>{t("keepWorking")}</button>
            <button type="button" className={styles.finish} disabled={finishing || startingB} onClick={finishSectionAOnly}>{finishing ? t("submitting") : t("finishSectionAOnly")}</button>
          </div>
        </Dialog>
      </div>
    );
  }

  const submitConfirmation = (
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={sectioned ? submitLabel : t("submitTitle")}
        description={
          sectioned && session.section.activeSection === "A"
            ? t("submitSectionADescription", { unanswered: counts.unanswered })
            : t("submitDescription")
        }
      >
        <p>{t("counts", counts)}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.finish} disabled={finishing} onClick={finish}>
            {finishing
              ? saves.saving
                ? tSession("savingBeforeSubmit")
                : t("submitting")
              : submitLabel}
          </button>
          <button
            type="button"
            className={styles.secondary}
            disabled={finishing}
            onClick={() => setConfirm(false)}
          >
            {t("keepWorking")}
          </button>
        </div>
      </Dialog>
  );

  if (phase === "overview" && mixed && !sectioned) {
    return (
      <div className={styles.page} data-testid="mixed-section-overview">
        {header}
        <section className={cn(styles.panel, styles.sectionOverview)}>
          <p className={styles.sectionEyebrow}>{t("sectionOverviewEyebrow")}</p>
          <h2 className={styles.title}>{t("sectionOverviewTitle")}</h2>
          <p className={styles.hint}>{t("sectionOverviewBody")}</p>
          {session.paper.instructions?.trim() ? (
            <div className={styles.notice} data-tone="info" aria-label={t("instructionsLabel")}>
              <Info size={17} aria-hidden="true" />
              <RichContent source={session.paper.instructions} />
            </div>
          ) : null}
          <p className={styles.progressLine}>
            {t("sectionOverviewStatus", {
              closed: finishedSections,
              total: sections.length,
              open: sections.length - finishedSections,
            })}
          </p>
          <p className={styles.hint}>{t("sectionPaperTimerNote")}</p>
          <ul className={styles.sectionCardList}>
            {sections.map((section) => {
              const title = sectionTitle(section, t);
              const progress = sectionProgress(session.questions, section.indices);
              const status = sectionStatusLabel(progress, t);
              const actionLabel = progress.started
                ? t("continueSection", { section: title })
                : t("startSection", { section: title });
              return (
                <li key={section.id} className={styles.sectionCard} data-testid={`section-card-${section.id}`}>
                  <div>
                    <div className={styles.sectionCardHead}>
                      <h3 className={styles.sectionCardTitle}>{title}</h3>
                      <span className={styles.sectionStatus}>{status}</span>
                    </div>
                    <p className={styles.meta}>
                      <span>
                        {t(
                          section.format === "theory"
                            ? "sectionFormatTheory"
                            : "sectionFormatObjective",
                        )}
                      </span>
                      {" · "}
                      <span>{t("sectionQuestionCount", { count: section.indices.length })}</span>
                    </p>
                    <p className={styles.hint}>
                      {t("counts", {
                        answered: progress.answered,
                        unanswered: progress.unanswered,
                        flagged: progress.flagged,
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={styles.primary}
                    onClick={() => openSection(section)}
                    data-testid={`start-section-${section.id}`}
                  >
                    {actionLabel}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => setConfirm(true)}
              data-testid="mixed-end-paper"
              disabled={finishing || expired}
            >
              <CheckCircle2 size={16} aria-hidden="true" />
              {submitLabel}
            </button>
            <Link href={subjectHref} className={styles.secondary}>
              {t("leave")}
            </Link>
          </div>
        </section>
        {submitError ? <p className={styles.error} role="alert">{submitError}</p> : null}
        {submitConfirmation}
      </div>
    );
  }

  // Answering phase.
  if (!current || pairAbsolutes.length === 0) return <p role="alert">{t("errors.empty")}</p>;

  const showPaperInstructions =
    Boolean(session.paper.instructions?.trim()) &&
    (!mixed ? absoluteIndex === 0 : paging.index === 0);

  return (
    <div className={styles.page} data-testid="exam-answering">
      {header}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={finishing || expired} onClick={() => setConfirm(true)}>{submitLabel}</button>
      </div>
      {submitError ? <p className={styles.error} role="alert">{submitError}</p> : null}
      <div className={styles.mobileNavBar}>
        {mixed && !sectioned ? (
          <button type="button" className={styles.secondary} onClick={() => setPhase("overview")}>
            {t("backToSections")}
          </button>
        ) : null}
        <button
          type="button"
          className={styles.secondary}
          data-testid="open-question-navigator"
          onClick={() => setNavOpen(true)}
        >
          <List size={16} aria-hidden="true" />
          {t("openNavigator")}
        </button>
      </div>
      <div className={styles.layout} data-section={sectioned ? session.section.activeSection : undefined}>
        <main className={cn(styles.main, styles.sessionMain)} data-show-pair="true">
          {expired ? (
            <p className={styles.notice} data-tone="info" role="status">
              <Info size={17} aria-hidden="true" />
              <span>{tSession("timeUp")}</span>
            </p>
          ) : null}
          {showPaperInstructions ? (
            <section
              className={styles.notice}
              data-tone="info"
              aria-label={t("instructionsLabel")}
              data-testid="paper-instructions"
            >
              <Info size={17} aria-hidden="true" />
              <RichContent source={session.paper.instructions ?? ""} />
            </section>
          ) : null}
          {pairAbsolutes.map((abs, pairOffset) => {
            const question = session.questions[abs];
            if (!question) return null;
            const visiblePos = pagePositions[pairOffset] ?? pairOffset;
            const position = sectionNumber(abs);
            const sectionTotal = visibleIndices.length || session.questions.length;
          const original = objectiveOriginalNumber(question.question.sourceNumber, position);
            const active = abs === absoluteIndex;
            const sectionLabel = sectioned
              ? session.section.activeSection === "B"
                ? t("sectionB")
                : t("sectionA")
              : mixed && activeSection
                ? sectionTitle(activeSection, t)
                : null;
            if (question.itemType === "theory") {
              const choice = choices.find((row) => row.id === question.attemptQuestionId);
              const selectedCount = choice
                ? choices.filter((row) => row.section === choice.section && row.selected).length
                : 0;
              return (
                <section
                  key={question.attemptQuestionId}
                  className={styles.panel}
                  data-testid="mixed-theory-question-card"
                  data-active={active ? "true" : "false"}
                >
                  <div className={styles.pageHead}>
                    <h2 id={paging.headingId(visiblePos)} className={styles.title} tabIndex={-1}>
                      {t("progress", { current: position, total: sectionTotal })}
                      {original != null ? ` · ${tSession("originalNumber", { number: original })}` : ""}
                      {sectionLabel ? ` · ${sectionLabel}` : ""}
                    </h2>
                    <button
                      type="button"
                      className={styles.secondary}
                      aria-pressed={question.flagged}
                      onClick={() => toggleFlag(question)}
                    >
                      <Flag size={15} fill={question.flagged ? "currentColor" : "none"} />
                      {question.flagged ? t("flagged") : t("flag")}
                    </button>
                  </div>
                  <TheoryStem stem={question.question.questionText} nodes={question.theoryNodes ?? []} resolveAssetUrl={resolveAssetUrl} />
                  {choice ? (
                    <div>
                      <button
                        type="button"
                        className={styles.secondary}
                        aria-pressed={choice.selected}
                        disabled={choice.required || selectionPending || expired}
                        onClick={() => startSelection(async () => {
                          setSelectionError("");
                          const result = await mixedTheorySelectionAction(session.attemptId, {
                            id: choice.id,
                            selected: !choice.selected,
                          });
                          if (result.choices) setChoices(result.choices);
                          else setSelectionError(result.error === "limit"
                            ? t("selectionLimit", { count: choice.target })
                            : t("errors.selection"));
                        })}
                      >
                        {choice.required ? t("requiredQuestion") : choice.selected ? t("selectedQuestion") : t("selectQuestion")}
                      </button>
                      {!choice.required ? <p aria-live="polite">{t("selectionProgress", { selected: selectedCount, target: choice.target })}</p> : null}
                      {selectionError ? <p role="alert">{selectionError}</p> : null}
                    </div>
                  ) : null}
                  <TheoryNodes
                    nodes={question.theoryNodes ?? []}
                    attemptQuestionId={question.attemptQuestionId}
                    responses={question.responses}
                    disabled={expired || finishing}
                    resolveAssetUrl={resolveAssetUrl}
                    answerLabel={(part) => t("answerLabel", { part })}
                    onChange={(key, value) => saveTheoryNode(question, key, value)}
                    onFocus={() => paging.setIndex(visiblePos)}
                  />
                  {flagError === question.attemptQuestionId ? (
                    <p className={styles.error} role="alert">
                      {t("errors.flag")}
                    </p>
                  ) : null}
                </section>
              );
            }
            const layout = questionLayout(
              initialSession.layout,
              question.attemptQuestionId,
              question.question.sourceNumber ?? null,
              session.questions[abs - 1]?.attemptQuestionId,
            );
            const nearby = session.questions[pairAbsolutes[pairOffset === 0 ? 1 : pairOffset - 1]]?.question.questionText;
            const presented = separateQuestionContext(questionTextForLayout(question.question.questionText, layout), nearby, pairOffset > 0);
            const pageLayout = pairOffset === 0 || !layout.passageContinues
              ? layout
              : { ...layout, passage: null };
            const showHeading = pairOffset === 0 || Boolean(layout.position?.firstInSection);
            return (
              <div key={question.attemptQuestionId}>
              {showHeading ? <ExamSectionHeading layout={layout} /> : null}
              {presented.context && <aside style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",marginBlock:"1rem"}}><RichContent source={presented.context} /></aside>}
              <PassageSplit layout={pageLayout}>
              <ObjectiveQuestionCard
                headingId={paging.headingId(visiblePos)}
                heading={[
                  t("progress", { current: position, total: sectionTotal }),
                  sectionLabel,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                originalNumberLabel={
                  original == null ? null : tSession("originalNumber", { number: original })
                }
                active={active}
            watermarkName={watermarkName}
                headExtra={
                  <button
                    type="button"
                    className={styles.secondary}
                    aria-pressed={question.flagged}
                    onClick={() => toggleFlag(question)}
                  >
                    <Flag size={15} fill={question.flagged ? "currentColor" : "none"} />
                    {question.flagged ? t("flagged") : t("flag")}
                  </button>
                }
            questionText={presented.text}
            groupLabel={t("questionLabel", { number: position })}
            options={question.question.options}
                optionState={(optionId) =>
                  question.selection?.optionId === optionId ? "selected" : "idle"
                }
                checkedOptionId={question.selection?.optionId ?? null}
                disabled={expired || finishing}
            onSelect={(option) => select(question, option)}
                onActivate={() => paging.setIndex(visiblePos)}
                resolveAssetUrl={resolveAssetUrl}
              >
                <AnswerSaveStatus
                  state={saves.states[question.attemptQuestionId]}
                  onRetry={() => saves.queue.retry(question.attemptQuestionId)}
                />
                {flagError === question.attemptQuestionId ? (
                  <p className={styles.error} role="alert">
                    {t("errors.flag")}
                  </p>
                ) : null}
              </ObjectiveQuestionCard>
              </PassageSplit>
              </div>
            );
          })}
          <div className={styles.questionFoot}>
            <button
              type="button"
              className={styles.secondary}
              disabled={!paging.canStep(-1)}
              onClick={() => paging.step(-1)}
            >
              <ArrowLeft size={16} />
              {t("previous")}
            </button>
          <SessionSaveStatus queue={saves.queue} states={saves.states} />
            {onLastVisible ? (
              <button
                type="button"
                className={styles.primary}
                data-testid="exam-submit"
                disabled={finishing || expired}
                onClick={() => setConfirm(true)}
              >
                {submitLabel}
                <ArrowRight size={16} />
              </button>
            ) : (
              <button type="button" className={styles.primary} onClick={() => paging.step(1)}>
                {t("next")}
                <ArrowRight size={16} />
              </button>
            )}
          </div>
      </main>
        <aside className={cn(styles.rail, styles.desktopRail)}>
          <section className={styles.panel}>
            <div className={styles.railSection}>
              <p className={styles.progressLine}>{t("counts", counts)}</p>
              {mixed && activeSection ? (
                <p className={styles.progressLine}>{sectionTitle(activeSection, t)}</p>
              ) : null}
            </div>
            {navigatorBlock}
            <div className={styles.railSection}>
              <button
                type="button"
                className={cn(styles.primary, styles.block)}
                disabled={finishing || expired}
                onClick={() => setConfirm(true)}
              >
                {submitLabel}
              </button>
              <Link href={subjectHref} className={cn(styles.secondary, styles.block)}>
                {t("leave")}
              </Link>
            </div>
          </section>
        </aside>
      </div>
      <Dialog
        open={navOpen}
        onClose={() => setNavOpen(false)}
        title={t("navigator")}
        description={t("counts", counts)}
      >
        <div className={styles.mobileNavigator}>{navigatorBlock}</div>
        <button type="button" className={styles.secondary} onClick={() => setNavOpen(false)}>
          {t("closeNavigator")}
        </button>
      </Dialog>
      {submitConfirmation}
    </div>
  );
}
