"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, CircleDashed, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { TheoryPartTree, TheoryStem } from "@/components/content/theory-question-content";
import { TheoryAutoGuideForm } from "@/components/admin/theory-marking/theory-auto-guide-form";
import { Dialog } from "@/components/ui/dialog";
import type { TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import {
  loadMarkPaperProgressAction,
  markTheoryPaperAction,
  processTheoryAutoNowAction,
  type MarkPaperProgress,
  type MarkTheoryPaperBlocker,
} from "@/lib/admin/theory-auto-guide-actions";
import { progressQuestionsToApply } from "@/lib/admin/theory-marking-progress";
import type { TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import { finaliseTheoryAssessmentAction, saveTheoryMarksAction } from "@/lib/admin/theory-marking-actions";
import {
  THEORY_COMMENT_MAX,
  assessmentTotals,
  parseMarkInput,
  questionReviewed,
  type AssessmentIssue,
  type MarkingQuestion,
  type TheoryAssessmentDetail,
  type TheoryMarkingError,
} from "@/lib/admin/theory-marking";
import {
  THEORY_MARK_PAPER_FINISHING_LIMIT,
  THEORY_MARK_PAPER_POLL_LIMIT,
  THEORY_MARK_PAPER_POLL_MS,
} from "@/lib/ai/theory-assessment/auto-config";
import type { TheoryAnswerNode } from "@/lib/student/past-papers/types";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

const SAVE_DELAY_MS = 800;
const ISSUE_CODES = ["selection_incomplete", "nothing_selected", "marks_not_configured", "part_marks_conflict", "not_reviewed", "above_maximum", "unequal_question_marks", "paper_structure_invalid"] as const;
type IssueCode = (typeof ISSUE_CODES)[number];
const isIssueCode = (code: string): code is IssueCode => (ISSUE_CODES as readonly string[]).includes(code);

// "not_reviewed" is left out: it describes page load, and the live totals already check it.
const MANUAL_FINALISE_ISSUE_CODES = new Set<IssueCode>(["marks_not_configured", "part_marks_conflict"]);

type MarkPaperPhase =
  | "preparing"
  | "waiting"
  | "marking"
  | "finishing"
  | "awaiting_finalise"
  | "marked"
  | "needs_attention"
  | "daily_cap"
  | "worker_unavailable";

type Draft = { marks: Record<string, string>; comment: string };
type Saved = { marks: Record<string, number>; comment: string };
type SaveState = "idle" | "pending" | "saving" | "saved" | "failed" | "conflict" | "finalised";
type FinalResult = { awarded: number; maximum: number; percentage: number; assessedAt: string | null; assessedByName: string | null };

function initialDraft(question: MarkingQuestion): Draft {
  return {
    marks: Object.fromEntries(Object.entries(question.marks).map(([key, value]) => [key, String(value)])),
    comment: question.comment,
  };
}

/** Valid numeric marks for the scheme's targets, or null when any input is invalid. */
function draftMarks(question: MarkingQuestion, draft: Draft): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const target of question.scheme.targets) {
    const parsed = parseMarkInput(draft.marks[target.key] ?? "", target.maximum);
    if (!parsed.ok) return null;
    if (parsed.value !== null) out[target.key] = parsed.value;
  }
  return out;
}

function sameSaved(left: Saved, right: Saved) {
  const keys = new Set([...Object.keys(left.marks), ...Object.keys(right.marks)]);
  for (const key of keys) if (left.marks[key] !== right.marks[key]) return false;
  return left.comment.trim() === right.comment.trim();
}

export function TheoryMarkingView({
  detail,
  backHref,
  fixture = false,
  fixtureConflict = false,
  autoGuides = null,
  fixtureStale = false,
  processing = null,
}: {
  detail: TheoryAssessmentDetail;
  backHref: string;
  /** Visual fixture only: saves stay in the browser. */
  fixture?: boolean;
  fixtureConflict?: boolean;
  /** Automatic-marking guide for each answer, keyed by attempt question. */
  autoGuides?: Record<string, TheoryAutoGuideView> | null;
  fixtureStale?: boolean;
  processing?: TheoryAutoProcessingStatus | null;
}) {
  const t = useTranslations("admin.theoryMarking");
  const f = useFormatter();
  const router = useRouter();
  const questions = detail.questions;

  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(questions.map((question) => [question.attemptQuestionId, initialDraft(question)])));
  const [saved, setSaved] = useState<Record<string, Saved>>(() => Object.fromEntries(questions.map((question) => [question.attemptQuestionId, { marks: question.marks, comment: question.comment }])));
  const [saveState, setSaveState] = useState<SaveState>(detail.assessment.status === "marked" ? "finalised" : "idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [finalising, setFinalising] = useState(false);
  const [finaliseError, setFinaliseError] = useState<{ error: TheoryMarkingError; issues: AssessmentIssue[] } | null>(null);
  const [final, setFinal] = useState<FinalResult | null>(() =>
    detail.assessment.status === "marked" && detail.assessment.awardedTotal !== null && detail.assessment.maximumTotal !== null
      ? {
          awarded: detail.assessment.awardedTotal,
          maximum: detail.assessment.maximumTotal,
          percentage: detail.assessment.percentage ?? 0,
          assessedAt: detail.assessment.assessedAt,
          assessedByName: detail.assessment.assessedByName,
        }
      : null,
  );

  const [manualMode, setManualMode] = useState(false);
  const [manualOpen, setManualOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(questions.map((question) => {
      const hasMarks = Object.keys(question.marks).length > 0;
      const hasComment = Boolean(question.comment.trim());
      return [question.attemptQuestionId, hasMarks || hasComment || detail.assessment.status === "marked"];
    })),
  );
  const [markPaperPending, setMarkPaperPending] = useState(false);
  const [markPaperPhase, setMarkPaperPhase] = useState<MarkPaperPhase | null>(
    detail.assessment.status === "marked" ? "marked" : null,
  );
  const [markPaperProgress, setMarkPaperProgress] = useState<MarkPaperProgress | null>(null);
  const [markPaperBlockers, setMarkPaperBlockers] = useState<MarkTheoryPaperBlocker[]>([]);
  const pollCountRef = useRef(0);
  const finishingPollsRef = useRef(0);
  const pollingRef = useRef(false);
  const workerKickRef = useRef(false);
  const tabHiddenRef = useRef(false);

  const readOnly = final !== null;
  const draftsRef = useRef(drafts);
  const savedRef = useRef(saved);
  const revisionRef = useRef(detail.assessment.revision);
  const timers = useRef<Map<string, number>>(new Map());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const blocked = useRef(false);
  const fixtureSaves = useRef(0);

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  const dirtyIds = useCallback(() => {
    return questions.flatMap((question) => {
      const draft = draftsRef.current[question.attemptQuestionId];
      const marks = draftMarks(question, draft);
      if (!marks) return [];
      return sameSaved({ marks, comment: draft.comment }, savedRef.current[question.attemptQuestionId]) ? [] : [question.attemptQuestionId];
    });
  }, [questions]);

  const hasInvalid = questions.some((question) => draftMarks(question, drafts[question.attemptQuestionId]) === null);
  const hasUnsaved = questions.some((question) => {
    const draft = drafts[question.attemptQuestionId];
    const marks = draftMarks(question, draft);
    return marks === null || !sameSaved({ marks, comment: draft.comment }, saved[question.attemptQuestionId]);
  });

  const runSave = useCallback(async (attemptQuestionId: string) => {
    if (blocked.current) return;
    const question = questions.find((item) => item.attemptQuestionId === attemptQuestionId);
    if (!question) return;
    const draft = draftsRef.current[attemptQuestionId];
    const marks = draftMarks(question, draft);
    if (!marks) return;
    const comment = draft.comment.trim();
    if (sameSaved({ marks, comment }, savedRef.current[attemptQuestionId])) return;
    setSaveState("saving");
    const payload = Object.fromEntries(question.scheme.targets.map((target) => [target.key, marks[target.key] ?? null]));
    let result: Awaited<ReturnType<typeof saveTheoryMarksAction>>;
    if (fixture) {
      fixtureSaves.current += 1;
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      result = fixtureConflict && fixtureSaves.current > 1
        ? { ok: false, error: "conflict" }
        : { ok: true, revision: revisionRef.current + 1, changed: true };
    } else {
      result = await saveTheoryMarksAction({ attemptId: detail.attemptId, attemptQuestionId, marks: payload, comment, revision: revisionRef.current });
    }
    if (result.ok) {
      revisionRef.current = result.revision;
      const next = { ...savedRef.current, [attemptQuestionId]: { marks, comment } };
      savedRef.current = next;
      setSaved(next);
      setLastSavedAt(new Date());
      setSaveState(dirtyIds().length > 0 ? "pending" : "saved");
      return;
    }
    if (result.error === "conflict" || result.error === "finalised") {
      blocked.current = true;
      setSaveState(result.error === "finalised" ? "finalised" : "conflict");
      return;
    }
    setSaveState("failed");
  }, [detail.attemptId, dirtyIds, fixture, fixtureConflict, questions]);

  const enqueue = useCallback((attemptQuestionId: string) => {
    const timer = timers.current.get(attemptQuestionId);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(attemptQuestionId);
    chain.current = chain.current.then(() => runSave(attemptQuestionId)).catch(() => setSaveState("failed"));
    return chain.current;
  }, [runSave]);

  const flushAll = useCallback(() => {
    for (const id of new Set([...timers.current.keys(), ...dirtyIds()])) void enqueue(id);
    return chain.current;
  }, [dirtyIds, enqueue]);

  function schedule(attemptQuestionId: string) {
    if (blocked.current) return;
    const existing = timers.current.get(attemptQuestionId);
    if (existing) window.clearTimeout(existing);
    setSaveState("pending");
    timers.current.set(attemptQuestionId, window.setTimeout(() => void enqueue(attemptQuestionId), SAVE_DELAY_MS));
  }

  function updateMark(question: MarkingQuestion, key: string, value: string) {
    const current = draftsRef.current[question.attemptQuestionId];
    const next = { ...draftsRef.current, [question.attemptQuestionId]: { ...current, marks: { ...current.marks, [key]: value } } };
    draftsRef.current = next;
    setDrafts(next);
    schedule(question.attemptQuestionId);
  }

  function updateComment(question: MarkingQuestion, value: string) {
    const current = draftsRef.current[question.attemptQuestionId];
    const next = { ...draftsRef.current, [question.attemptQuestionId]: { ...current, comment: value.slice(0, THEORY_COMMENT_MAX) } };
    draftsRef.current = next;
    setDrafts(next);
    schedule(question.attemptQuestionId);
  }

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (readOnly) return;
      if (timers.current.size > 0 || dirtyIds().length > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyIds, readOnly]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => window.clearTimeout(timer));
  }, []);

  const savedMarks = useMemo(() => Object.fromEntries(questions.map((question) => [question.attemptQuestionId, saved[question.attemptQuestionId]?.marks ?? {}])), [questions, saved]);
  const totals = assessmentTotals(questions, savedMarks, detail.structureMaximum);

  const selectionWarnings = detail.issues.filter((issue) => issue.code === "selection_incomplete" || issue.code === "nothing_selected");
  const manualFinaliseIssues = detail.issues.filter((issue) => isIssueCode(issue.code) && MANUAL_FINALISE_ISSUE_CODES.has(issue.code));

  const ready = !readOnly
    && totals.reviewed === totals.total
    && totals.blocked === 0
    && manualFinaliseIssues.length === 0
    && !hasUnsaved
    && !hasInvalid
    && saveState !== "conflict";

  const numberOf = (question: MarkingQuestion) => question.sourceNumber ?? questions.indexOf(question) + 1;
  const questionNumberById = (id: string | null) => {
    const question = questions.find((item) => item.attemptQuestionId === id);
    return question ? numberOf(question) : null;
  };

  const markPaperText = useCallback((key: string, values?: Record<string, string | number>) => {
    return (t as (messageKey: string, messageValues?: Record<string, string | number>) => string)(key, values);
  }, [t]);

  const markPaperBlockerMessage = useCallback((code: string) => {
    switch (code) {
      case "answer_not_approved":
        return markPaperText("markPaper.blocker.answer_not_approved");
      case "provider_unknown":
        return markPaperText("markPaper.blocker.provider_unknown");
      case "missing_or_unapproved_guide":
      case "missing_reference_answer":
        return markPaperText("markPaper.blocker.missing_reference_answer");
      case "release_delayed":
        return markPaperText("markPaper.blocker.release_delayed");
      case "not_reviewed":
        return markPaperText("issue.not_reviewed");
      case "unequal_question_marks":
        return markPaperText("markPaper.blocker.unequal_question_marks");
      case "paper_structure_invalid":
        return markPaperText("markPaper.blocker.paper_structure_invalid");
      default: {
        const issueKey = `issue.${code}`;
        const issue = markPaperText(issueKey);
        if (issue !== issueKey) return issue;
        const specific = markPaperText(`markPaper.blocker.${code}`);
        return specific !== `markPaper.blocker.${code}` ? specific : null;
      }
    }
  }, [markPaperText]);

  const applyProgress = useCallback((progress: MarkPaperProgress) => {
    setMarkPaperProgress(progress);
    if (progress.phase === "daily_cap") setMarkPaperPhase("daily_cap");
    else if (progress.phase === "marked" || progress.assessment?.status === "marked") setMarkPaperPhase("marked");
    else if (progress.phase === "finishing") setMarkPaperPhase(progress.awaitingFinalise ? "awaiting_finalise" : "finishing");
    else if (progress.phase === "marking") setMarkPaperPhase("marking");
    else if (progress.phase === "waiting") setMarkPaperPhase("waiting");
    else setMarkPaperPhase("needs_attention");

    if (progress.issues.length > 0) {
      setMarkPaperBlockers(progress.issues.map((issue) => ({
        code: issue.code,
        attemptQuestionId: issue.attemptQuestionId,
      })));
    }

    const editing = new Set([...timers.current.keys(), ...questions.flatMap((question) => {
      const draft = draftsRef.current[question.attemptQuestionId];
      const marks = draftMarks(question, draft);
      const unsaved = !marks || !sameSaved({ marks, comment: draft.comment }, savedRef.current[question.attemptQuestionId]);
      return unsaved ? [question.attemptQuestionId] : [];
    })]);
    const incoming = progressQuestionsToApply({
      questions: progress.questions,
      replyRevision: progress.assessment?.revision ?? null,
      currentRevision: revisionRef.current,
      editing,
    });
    setSaved((current) => {
      const next = { ...current };
      for (const question of incoming) {
        const prev = next[question.attemptQuestionId] ?? { marks: {}, comment: "" };
        next[question.attemptQuestionId] = {
          marks: Object.keys(question.marks).length > 0 ? question.marks : prev.marks,
          comment: question.comment || prev.comment,
        };
      }
      savedRef.current = next;
      return next;
    });
    setDrafts((current) => {
      const next = { ...current };
      for (const question of incoming) {
        if (Object.keys(question.marks).length === 0) continue;
        const prev = next[question.attemptQuestionId] ?? { marks: {}, comment: "" };
        next[question.attemptQuestionId] = {
          marks: Object.fromEntries(Object.entries(question.marks).map(([key, value]) => [key, String(value)])),
          comment: question.comment || prev.comment,
        };
      }
      draftsRef.current = next;
      return next;
    });

    if (progress.assessment?.status === "marked"
      && progress.assessment.awardedTotal != null
      && progress.assessment.maximumTotal != null) {
      setFinal({
        awarded: progress.assessment.awardedTotal,
        maximum: progress.assessment.maximumTotal,
        percentage: progress.assessment.percentage ?? 0,
        assessedAt: progress.assessment.assessedAt,
        assessedByName: null,
      });
      setSaveState("finalised");
      revisionRef.current = progress.assessment.revision;
    } else if (progress.assessment?.revision != null) {
      revisionRef.current = Math.max(revisionRef.current, progress.assessment.revision);
    }
  }, [questions]);

  const stopPolling = useCallback(() => {
    pollingRef.current = false;
    setMarkPaperPending(false);
  }, []);

  const kickWorker = useCallback(async () => {
    if (fixture || workerKickRef.current || tabHiddenRef.current) return;
    workerKickRef.current = true;
    try {
      const kick = await processTheoryAutoNowAction(detail.attemptId);
      if (!pollingRef.current) return;
      if (kick.ok && kick.enabled === false) {
        setMarkPaperPhase("worker_unavailable");
        stopPolling();
        return;
      }
      if (kick.ok && kick.dailyCapHits > 0 && (markPaperProgress?.marking ?? 0) === 0) {
        setMarkPaperPhase("daily_cap");
        stopPolling();
      }
    } finally {
      workerKickRef.current = false;
    }
  }, [detail.attemptId, fixture, markPaperProgress?.marking, stopPolling]);

  const pollProgress = useCallback(async () => {
    if (fixture || !pollingRef.current || tabHiddenRef.current) return;
    const progress = await loadMarkPaperProgressAction(detail.attemptId);
    pollCountRef.current += 1;
    if (!progress) {
      if (pollCountRef.current >= THEORY_MARK_PAPER_POLL_LIMIT) {
        setMarkPaperPhase("needs_attention");
        stopPolling();
      }
      return;
    }
    applyProgress(progress);

    if (progress.phase === "marked" || progress.assessment?.status === "marked") {
      stopPolling();
      router.refresh();
      return;
    }

    if (progress.phase === "finishing") {
      if (progress.awaitingFinalise) {
        stopPolling();
        router.refresh();
        return;
      }
      finishingPollsRef.current += 1;
      if (finishingPollsRef.current >= THEORY_MARK_PAPER_FINISHING_LIMIT) {
        if (progress.issues.length > 0) {
          setMarkPaperPhase("needs_attention");
          setMarkPaperBlockers(progress.issues.map((issue) => ({
            code: issue.code,
            attemptQuestionId: issue.attemptQuestionId,
          })));
        } else {
          setMarkPaperPhase("needs_attention");
          setMarkPaperBlockers([{ code: "release_delayed" }]);
        }
        stopPolling();
      }
      return;
    }

    finishingPollsRef.current = 0;

    if (progress.phase === "needs_attention") {
      stopPolling();
      return;
    }

    if (progress.phase === "daily_cap" && progress.marking === 0) {
      stopPolling();
      return;
    }

    const inFlight = progress.phase === "waiting" || progress.phase === "marking"
      || progress.waiting + progress.marking > 0;
    if (!inFlight || pollCountRef.current >= THEORY_MARK_PAPER_POLL_LIMIT) {
      if (inFlight) setMarkPaperPhase(progress.marking > 0 ? "marking" : "waiting");
      stopPolling();
      return;
    }

    // Prompt the worker without blocking the next progress poll.
    if (progress.waiting > 0 && pollCountRef.current % 2 === 0) {
      void kickWorker();
    }
  }, [applyProgress, detail.attemptId, fixture, kickWorker, router, stopPolling]);

  useEffect(() => {
    if (fixture || readOnly || detail.assessment.status === "marked") return;
    let cancelled = false;
    void (async () => {
      const progress = await loadMarkPaperProgressAction(detail.attemptId);
      if (cancelled || !progress) return;
      if (
        progress.waiting + progress.marking === 0
        && progress.phase !== "finishing"
        && progress.assessment?.status !== "marked"
        && progress.completed === 0
      ) {
        return;
      }
      applyProgress(progress);
      if (progress.assessment?.status === "marked") return;
      if (progress.waiting + progress.marking > 0 || (progress.phase === "finishing" && !progress.awaitingFinalise)) {
        pollingRef.current = true;
        setMarkPaperPending(true);
        pollCountRef.current = 0;
        finishingPollsRef.current = 0;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyProgress, detail.attemptId, detail.assessment.status, fixture, readOnly]);

  useEffect(() => {
    if (!markPaperPending || !pollingRef.current || fixture) return;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      if (cancelled || !pollingRef.current) return;
      if (tabHiddenRef.current) {
        timer = window.setTimeout(() => void tick(), THEORY_MARK_PAPER_POLL_MS);
        return;
      }
      await pollProgress();
      if (cancelled || !pollingRef.current) return;
      timer = window.setTimeout(() => void tick(), THEORY_MARK_PAPER_POLL_MS);
    };
    timer = window.setTimeout(() => void tick(), 0);
    const onVisibility = () => {
      tabHiddenRef.current = document.visibilityState === "hidden";
      if (!tabHiddenRef.current && pollingRef.current) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void tick(), 0);
      }
    };
    tabHiddenRef.current = document.visibilityState === "hidden";
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fixture, markPaperPending, pollProgress]);

  async function runMarkPaper() {
    if (markPaperPending || readOnly) return;
    setMarkPaperPending(true);
    setMarkPaperPhase("preparing");
    setMarkPaperBlockers([]);
    setMarkPaperProgress(null);
    pollCountRef.current = 0;
    finishingPollsRef.current = 0;
    await flushAll();
    if (blocked.current) {
      setMarkPaperPending(false);
      setMarkPaperPhase(null);
      return;
    }
    let result: Awaited<ReturnType<typeof markTheoryPaperAction>>;
    if (fixture) {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
      result = {
        ok: true,
        attemptId: detail.attemptId,
        phase: "waiting",
        prepared: questions.length,
        queued: Math.max(0, questions.length - 2),
        retried: 0,
        waiting: Math.max(0, questions.length - 2),
        marking: 0,
        completed: Math.min(2, questions.length),
        needsAttention: 0,
        blockers: [],
        structureMaximum: detail.structureMaximum,
        alreadyMarked: false,
      };
    } else {
      result = await markTheoryPaperAction(detail.attemptId);
    }
    if (!result.ok) {
      setMarkPaperPending(false);
      setMarkPaperPhase("needs_attention");
      return;
    }
    setMarkPaperBlockers(result.blockers);
    if (result.alreadyMarked || result.phase === "marked") {
      setMarkPaperPhase("marked");
      setMarkPaperPending(false);
      if (!fixture) router.refresh();
      return;
    }
    if (result.phase === "needs_attention" && result.waiting + result.marking === 0) {
      setMarkPaperPhase("needs_attention");
      setMarkPaperPending(false);
      return;
    }

    setMarkPaperProgress({
      attemptId: result.attemptId,
      phase: result.phase === "waiting" || result.phase === "marking" ? result.phase : "waiting",
      waiting: result.waiting,
      marking: result.marking,
      completed: result.completed,
      needsAttention: result.needsAttention,
      selected: questions.length,
      dailyCapReached: false,
      awaitingFinalise: false,
      structureMaximum: result.structureMaximum,
      assessment: null,
      questions: [],
      issues: [],
    });
    setMarkPaperPhase(result.phase === "marking" ? "marking" : "waiting");

    if (fixture) {
      setMarkPaperPending(false);
      return;
    }

    // Start progress updates immediately; kick the worker in parallel (do not await first).
    pollingRef.current = true;
    void kickWorker();
  }

  async function openFinalise() {
    setFinaliseError(null);
    await flushAll();
    if (blocked.current) return;
    setConfirm(true);
  }

  async function finalise() {
    setFinalising(true);
    setFinaliseError(null);
    const result = fixture
      ? { ok: true as const, changed: true, awardedTotal: totals.awarded, maximumTotal: totals.maximum, percentage: totals.percentage ?? 0 }
      : await finaliseTheoryAssessmentAction({ attemptId: detail.attemptId, revision: revisionRef.current });
    setFinalising(false);
    if (!result.ok) {
      setFinaliseError({ error: result.error, issues: result.issues });
      if (result.error === "conflict") {
        blocked.current = true;
        setSaveState("conflict");
      }
      setConfirm(false);
      return;
    }
    setConfirm(false);
    setFinal({ awarded: result.awardedTotal, maximum: result.maximumTotal, percentage: result.percentage, assessedAt: new Date().toISOString(), assessedByName: null });
    setSaveState("finalised");
    setMarkPaperPhase("marked");
    if (!fixture) router.refresh();
  }

  const ruleText = (() => {
    const paper = detail.paper;
    if (paper.rule === "answer_any") return t("rule.any", { count: paper.count ?? 0 });
    if (paper.rule === "required_plus_any") return t("rule.required", { required: paper.requiredCount, additional: paper.additionalCount ?? 0 });
    return t("rule.all");
  })();
  const when = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : "—");
  const saveLabel = {
    idle: "",
    pending: t("save.pending"),
    saving: t("save.saving"),
    saved: lastSavedAt ? t("save.savedAt", { time: f.dateTime(lastSavedAt, { timeStyle: "short" }) }) : t("save.saved"),
    failed: t("save.failed"),
    conflict: t("save.conflict"),
    finalised: "",
  }[saveState];

  function markField(question: MarkingQuestion, key: string, label: string, maximum: number) {
    const id = `mark-${question.attemptQuestionId}-${key || "whole"}`;
    const value = drafts[question.attemptQuestionId]?.marks[key] ?? "";
    const parsed = parseMarkInput(value, maximum);
    const errorId = `${id}-error`;
    return (
      <div className={styles.markField}>
        <label htmlFor={id} className={styles.markLabel}>{label}</label>
        <div className={styles.markInputRow}>
          <input
            id={id}
            className={styles.markInput}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            disabled={readOnly || saveState === "conflict"}
            aria-invalid={parsed.ok ? undefined : true}
            aria-describedby={parsed.ok ? undefined : errorId}
            onChange={(event) => updateMark(question, key, event.target.value)}
            onBlur={() => void enqueue(question.attemptQuestionId)}
          />
          <span className={styles.markMax}>{t("outOf", { maximum: f.number(maximum) })}</span>
        </div>
        {parsed.ok ? null : <p id={errorId} className={styles.fieldError}>{t(`markError.${parsed.error}`, { maximum: f.number(maximum) })}</p>}
      </div>
    );
  }

  function renderTree(question: MarkingQuestion, showMarks: boolean) {
    return (
      <TheoryPartTree
        nodes={question.nodes}
        classNames={{ tree: styles.tree, part: styles.part, label: styles.partLabel, prompt: styles.prompt }}
        labelText={(node) => (
          <>
            {t("partLabel", { label: node.label ?? "" })}
            {node.marks != null ? <span className={styles.partMarks}>{t("marksShort", { marks: f.number(node.marks) })}</span> : null}
          </>
        )}
        renderAnswer={(node: TheoryAnswerNode) => {
          const target = question.scheme.mode === "parts" || question.scheme.mode === "conflict" ? question.scheme.targets.find((item) => item.key === node.key) : undefined;
          const response = question.responses[node.key]?.trim() ?? "";
          return (
            <>
              {node.answerable ? (
                <div className={styles.response}>
                  <p className={styles.responseHeading}>{t("studentResponse")}</p>
                  {response ? <p className={styles.responseText}>{response}</p> : <p className={styles.noResponse}>{t("noResponse")}</p>}
                </div>
              ) : null}
              {showMarks && target ? markField(question, target.key, node.label ? t("marksForPart", { label: node.label }) : t("marksAwarded"), target.maximum) : null}
            </>
          );
        }}
      />
    );
  }

  return (
    <div className={team.page}>
      <Link href={backHref} className={cn(team.ghost, directory.backLink)}><ArrowLeft size={15} aria-hidden="true" />{t("backToQueue")}</Link>
      <header className={team.head}>
        <div>
          <h1 className={team.title}>{t("markTitle", { name: detail.studentName })}</h1>
          <p className={team.subtitle}>{[detail.subjectName, detail.paper.title, detail.paper.year].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={cn(team.badge, styles.statusBadge)} data-status={final ? "marked" : detail.assessment.status}>
          {t(`status.${final ? "marked" : detail.assessment.status}`)}
        </span>
      </header>

      {final ? (
        <section className={cn(team.card, styles.finalBanner)} role="status">
          <CheckCircle2 size={20} aria-hidden="true" />
          <div>
            <p className={styles.finalTitle}>{t("finalResult", { awarded: f.number(final.awarded), maximum: f.number(final.maximum), percentage: f.number(final.percentage) })}</p>
            <p className={styles.subtle}>
              {final.assessedByName ? t("assessedBy", { name: final.assessedByName, when: when(final.assessedAt) }) : t("assessedOn", { when: when(final.assessedAt) })}
            </p>
          </div>
        </section>
      ) : null}

      {saveState === "conflict" ? (
        <section className={cn(team.status, team.statusError, styles.conflict)} role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{t("conflictBody")}</span>
          <button type="button" className={team.secondary} onClick={() => (fixture ? window.location.reload() : window.location.assign(window.location.href))}>
            <RefreshCw size={15} aria-hidden="true" />{t("refresh")}
          </button>
        </section>
      ) : null}

      <div className={directory.layout}>
        <div className={directory.column}>
          <section className={cn(team.card, directory.section)} aria-labelledby="marking-summary">
            <h2 id="marking-summary" className={directory.sectionTitle}>{t("summaryTitle")}</h2>
            <dl className={directory.facts} style={{ marginTop: "0.85rem" }}>
              <div><dt>{t("student")}</dt><dd>{detail.studentName}</dd></div>
              <div><dt>{t("subject")}</dt><dd>{detail.subjectName}</dd></div>
              <div><dt>{t("paper")}</dt><dd>{[detail.paper.title, detail.paper.year].filter(Boolean).join(" · ") || t("untitledPaper")}</dd></div>
              <div><dt>{t("submitted")}</dt><dd>{when(detail.submittedAt)}{detail.autoSubmitted ? ` · ${t("autoSubmitted")}` : ""}</dd></div>
              <div><dt>{t("timeUsed")}</dt><dd>{detail.timeUsedSeconds === null ? "—" : t("minutes", { minutes: Math.max(1, Math.round(detail.timeUsedSeconds / 60)) })}{detail.paper.durationMinutes ? ` / ${t("minutes", { minutes: detail.paper.durationMinutes })}` : ""}</dd></div>
              <div><dt>{t("selectionRule")}</dt><dd>{ruleText}</dd></div>
              <div><dt>{t("answers")}</dt><dd>{t("answeredSplit", { answered: detail.answered, unanswered: detail.unanswered })}</dd></div>
            </dl>
          </section>

          {selectionWarnings.length > 0 ? (
            <p className={cn(team.status, team.statusError)} role="alert">{t("issue.selection_incomplete")}</p>
          ) : null}
          {autoGuides === null && !fixture ? <p className={styles.note} role="status">{t("autoGuide.unavailable")}</p> : null}

          {questions.map((question) => {
            const draft = drafts[question.attemptQuestionId];
            const reviewed = questionReviewed(question.scheme, saved[question.attemptQuestionId]?.marks ?? {});
            const number = numberOf(question);
            const showManual = Boolean(manualOpen[question.attemptQuestionId]) || readOnly;
            return (
              <section key={question.attemptQuestionId} id={`question-${question.attemptQuestionId}`} className={cn(team.card, styles.question)} aria-labelledby={`heading-${question.attemptQuestionId}`}>
                <header className={styles.questionHead}>
                  <div className={styles.questionTitleRow}>
                    <h2 id={`heading-${question.attemptQuestionId}`} className={styles.questionTitle}>{t("questionNumber", { number })}</h2>
                  </div>
                  <div className={styles.questionMeta}>
                    {question.scheme.mode === "unconfigured" ? (
                      <span className={cn(team.badge, styles.warnBadge)}>{t("marksNotConfigured")}</span>
                    ) : (
                      <span className={cn(team.badge, styles.maxBadge)}>{t("marksShort", { marks: f.number(question.scheme.maximum ?? 0) })}</span>
                    )}
                    <span className={styles.reviewState} data-reviewed={reviewed ? "true" : "false"}>
                      {reviewed ? <CheckCircle2 size={15} aria-hidden="true" /> : <CircleDashed size={15} aria-hidden="true" />}
                      {reviewed ? t("reviewed") : t("notReviewed")}
                    </span>
                  </div>
                </header>
                {question.scheme.mode === "unconfigured" ? <p className={styles.warning}>{t("unconfiguredBody")}</p> : null}
                {question.scheme.mode === "conflict" ? (
                  <p className={styles.warning}>{t("conflictMarksBody", { parts: f.number(question.scheme.maximum ?? 0), question: f.number(question.scheme.questionMaximum ?? 0) })}</p>
                ) : null}
                {question.contentChanged ? <p className={styles.note}>{t("contentChanged")}</p> : null}
                <TheoryStem stem={question.questionText} nodes={question.nodes} className={styles.prompt} />
                {renderTree(question, showManual)}
                {showManual && question.scheme.mode === "whole" ? markField(question, "", t("marksAwarded"), question.scheme.maximum ?? 0) : null}
                {!showManual && !readOnly ? (
                  <button
                    type="button"
                    className={team.secondary}
                    onClick={() => {
                      setManualMode(true);
                      setManualOpen((current) => ({ ...current, [question.attemptQuestionId]: true }));
                    }}
                  >
                    {t("markManually")}
                  </button>
                ) : null}
                {showManual ? (
                  <div className={styles.commentField}>
                    <label htmlFor={`comment-${question.attemptQuestionId}`} className={styles.markLabel}>{t("commentLabel")}</label>
                    <textarea
                      id={`comment-${question.attemptQuestionId}`}
                      className={styles.comment}
                      maxLength={THEORY_COMMENT_MAX}
                      rows={2}
                      value={draft.comment}
                      disabled={readOnly || saveState === "conflict"}
                      aria-describedby={`comment-hint-${question.attemptQuestionId}`}
                      onChange={(event) => updateComment(question, event.target.value)}
                      onBlur={() => void enqueue(question.attemptQuestionId)}
                    />
                    <p id={`comment-hint-${question.attemptQuestionId}`} className={styles.subtle}>{t("commentHint", { count: draft.comment.length, max: THEORY_COMMENT_MAX })}</p>
                  </div>
                ) : null}
                {autoGuides?.[question.attemptQuestionId] ? (
                  <details className={styles.guideSetup}>
                    <summary>{t("autoGuide.sectionTitle")}</summary>
                    <TheoryAutoGuideForm
                      initial={autoGuides[question.attemptQuestionId]}
                      fixture={fixture}
                      fixtureStale={fixtureStale && question.attemptQuestionId === questions[0]?.attemptQuestionId}
                      processing={processing}
                      showProcessing={question === questions[0]}
                    />
                  </details>
                ) : null}
                {question.guide.length > 0 ? (
                  <details className={styles.guide}>
                    <summary>{t("guideTitle", { count: question.guide.length })}</summary>
                    <p className={styles.subtle}>{t("guideNote")}</p>
                    <ul>
                      {question.guide.map((point, index) => (
                        <li key={index}>
                          {point.partLabel ? <span className={styles.guidePart}>{t("partLabel", { label: point.partLabel })}</span> : null}
                          <span>{point.pointText}</span>
                          {point.marks !== null ? <span className={styles.partMarks}>{t("marksShort", { marks: f.number(point.marks) })}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>
            );
          })}
        </div>

        <aside className={directory.aside} aria-label={t("panelLabel")}>
          <section className={cn(team.card, directory.section, styles.panel)}>
            <p className={styles.totalLabel}>{t("runningTotal")}</p>
            <p className={styles.total}>{t("totalValue", { awarded: f.number(final?.awarded ?? totals.awarded), maximum: f.number(final?.maximum ?? totals.maximum) })}</p>
            <p className={styles.subtle}>{t("reviewedCount", { reviewed: totals.reviewed, total: totals.total })}</p>
            {!readOnly ? (
              <>
                <button
                  type="button"
                  className={team.primary}
                  disabled={markPaperPending || saveState === "conflict" || saveState === "saving"}
                  onClick={() => void runMarkPaper()}
                >
                  {markPaperPending && markPaperPhase === "preparing" ? (
                    <span className={styles.markPaperBusy}><Loader2 size={16} className={styles.spin} aria-hidden="true" />{markPaperText("markPaper.preparing")}</span>
                  ) : markPaperPending ? (
                    <span className={styles.markPaperBusy}><Loader2 size={16} className={styles.spin} aria-hidden="true" />{markPaperText("markPaper.working")}</span>
                  ) : markPaperText("markPaper.action")}
                </button>

                {markPaperPhase ? (
                  <div
                    className={styles.progressCard}
                    role="status"
                    aria-live="polite"
                    data-phase={markPaperPhase}
                  >
                    <div className={styles.progressCardHead}>
                      {markPaperPhase === "marked" || markPaperPhase === "awaiting_finalise" ? (
                        <CheckCircle2 size={18} aria-hidden="true" />
                      ) : markPaperPhase === "needs_attention" || markPaperPhase === "daily_cap" || markPaperPhase === "worker_unavailable" ? (
                        <AlertTriangle size={18} aria-hidden="true" />
                      ) : (
                        <Loader2 size={18} className={markPaperPending || markPaperPhase === "finishing" ? styles.spin : undefined} aria-hidden="true" />
                      )}
                      <p className={styles.progressCardMessage}>
                        {markPaperPhase === "preparing"
                          ? markPaperText("markPaper.preparing")
                          : markPaperPhase === "finishing"
                            ? markPaperText("markPaper.finishing")
                            : markPaperPhase === "awaiting_finalise"
                            ? markPaperText("markPaper.awaitingFinalise")
                            : markPaperPhase === "daily_cap"
                              ? markPaperText("markPaper.dailyCap")
                              : markPaperPhase === "worker_unavailable"
                                ? markPaperText("markPaper.workerUnavailable")
                                : markPaperPhase === "marked"
                                  ? markPaperText("markPaper.released")
                                  : markPaperPhase === "needs_attention"
                                    ? (markPaperBlockers[0] ? markPaperBlockerMessage(markPaperBlockers[0].code) : null) ?? markPaperText("markPaper.needsAttention")
                                    : markPaperPhase === "marking"
                                      ? markPaperText("markPaper.markingCounts", {
                                          marking: markPaperProgress?.marking ?? 0,
                                          waiting: markPaperProgress?.waiting ?? 0,
                                          marked: markPaperProgress?.completed ?? 0,
                                          total: markPaperProgress?.selected ?? questions.length,
                                        })
                                      : markPaperText("markPaper.counts", {
                                          marked: markPaperProgress?.completed ?? 0,
                                          waiting: markPaperProgress?.waiting ?? 0,
                                          total: markPaperProgress?.selected ?? questions.length,
                                        })}
                      </p>
                    </div>
                    {markPaperPhase === "waiting" || markPaperPhase === "marking" || markPaperPhase === "preparing" || markPaperPhase === "finishing" ? (
                      <>
                        <div className={styles.progressTrack} aria-hidden="true">
                          <span
                            className={styles.progressFill}
                            style={{
                              width: `${Math.min(100, Math.round((100 * (markPaperProgress?.completed ?? 0)) / Math.max(1, markPaperProgress?.selected ?? questions.length)))}%`,
                            }}
                          />
                        </div>
                        <p className={styles.progressCardHint}>
                          {markPaperPhase === "preparing"
                            ? markPaperText("markPaper.preparingHint")
                            : markPaperPhase === "finishing"
                              ? markPaperText("markPaper.finishingHint")
                              : markPaperPhase === "marking"
                                ? markPaperText("progress.marking")
                                : markPaperText("markPaper.waitingHint")}
                        </p>
                      </>
                    ) : null}
                    {markPaperPhase === "marking" && markPaperProgress?.dailyCapReached ? (
                      <p className={styles.progressCardHint}>{markPaperText("markPaper.dailyCapWhileMarking")}</p>
                    ) : null}
                    {markPaperPhase === "awaiting_finalise" ? (
                      <p className={styles.progressCardHint}>{markPaperText("markPaper.awaitingFinaliseNext")}</p>
                    ) : null}
                    {markPaperPhase === "daily_cap" ? (
                      <p className={styles.progressCardHint}>{markPaperText("markPaper.dailyCapNext")}</p>
                    ) : null}
                    {markPaperPhase === "worker_unavailable" ? (
                      <p className={styles.progressCardHint}>{markPaperText("markPaper.workerUnavailableNext")}</p>
                    ) : null}
                    {markPaperPhase === "needs_attention" ? (
                      <div className={styles.needsAttentionCard}>
                        {markPaperBlockers.length > 0 ? (
                          <ul className={styles.blockers}>
                            {markPaperBlockers.slice(0, 4).map((blocker, index) => (
                              <li key={`${blocker.code}-${index}`}>{markPaperBlockerMessage(blocker.code) ?? blocker.code}</li>
                            ))}
                          </ul>
                        ) : null}
                        <p className={styles.progressCardHint}>{markPaperText("markPaper.needsAttentionNext")}</p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {manualMode ? (
                  <>
                    <p className={styles.saveStatus} data-state={saveState} role="status" aria-live="polite">{saveLabel}</p>
                    <button type="button" className={team.secondary} disabled={saveState === "conflict" || saveState === "saving"} onClick={() => void flushAll()}>
                      {t("saveProgress")}
                    </button>
                    <button type="button" className={team.secondary} disabled={!ready || finalising} onClick={() => void openFinalise()}>
                      {t("finalise")}
                    </button>
                    {!ready && saveState !== "conflict" ? (
                      <ul className={styles.blockers}>
                        {hasInvalid ? <li>{t("blocker.invalid")}</li> : null}
                        {totals.reviewed < totals.total ? <li>{t("blocker.review", { count: totals.total - totals.reviewed })}</li> : null}
                        {totals.blocked > 0 ? <li>{t("blocker.marks", { count: totals.blocked })}</li> : null}
                        {!hasInvalid && hasUnsaved ? <li>{t("blocker.unsaved")}</li> : null}
                      </ul>
                    ) : null}
                    <p className={styles.subtle}>{t("draftPrivate")}</p>
                  </>
                ) : (
                  <button type="button" className={team.ghost} onClick={() => setManualMode(true)}>
                    {t("markManually")}
                  </button>
                )}
              </>
            ) : null}
            {finaliseError ? (
              <div className={cn(team.status, team.statusError)} role="alert">
                <p>{t(`finaliseError.${finaliseError.error === "incomplete" || finaliseError.error === "conflict" || finaliseError.error === "forbidden" ? finaliseError.error : "unknown"}`)}</p>
                {finaliseError.issues.length > 0 ? (
                  <ul className={styles.blockers}>
                    {finaliseError.issues.map((issue, index) => {
                      const number = questionNumberById(issue.attemptQuestionId);
                      const message = isIssueCode(issue.code) ? t(`issue.${issue.code}`) : t("issue.unknown");
                      return <li key={index}>{number ? t("issueForQuestion", { number, message }) : message}</li>;
                    })}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </section>
        </aside>
      </div>

      <Dialog open={confirm} onClose={() => !finalising && setConfirm(false)} title={t("confirmTitle")} description={t("confirmDescription")}>
        <div className={directory.dialogBody}>
          <p className={styles.confirmTotal}>{t("confirmTotal", { awarded: f.number(totals.awarded), maximum: f.number(totals.maximum) })}</p>
          <p className={styles.subtle}>{t("confirmPercentage", { percentage: f.number(totals.percentage ?? 0) })}</p>
          <div className={directory.dialogActions}>
            <button type="button" className={team.secondary} disabled={finalising} onClick={() => setConfirm(false)}>{t("keepMarking")}</button>
            <button type="button" className={team.primary} disabled={finalising} onClick={() => void finalise()}>
              {finalising ? t("finalising") : t("confirmFinalise")}
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
