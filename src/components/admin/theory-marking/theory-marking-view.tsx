"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, CircleDashed, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { RichContent } from "@/components/content/rich-content";
import { TheoryAiSuggestion, type TheoryAiBusy } from "@/components/admin/theory-marking/theory-ai-suggestion";
import { TheoryAutoGuideForm } from "@/components/admin/theory-marking/theory-auto-guide-form";
import { Dialog } from "@/components/ui/dialog";
import {
  acceptTheoryAiSuggestionAction,
  authoriseTheorySuggestionRetryAction,
  dismissTheoryAiSuggestionAction,
  runTheoryAiSuggestionAction,
} from "@/lib/admin/theory-ai-actions";
import { theoryAiAcceptable, type TheoryAiError, type TheoryAiRun, type TheoryAiSettings } from "@/lib/admin/theory-ai-marking";
import type { TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import { enqueueTheoryAutoBulkAction } from "@/lib/admin/theory-auto-guide-actions";
import { summariseTheoryAutoBulkPreview, summariseTheoryAutoBulkResults, type TheoryAutoBulkPreviewSummary, type TheoryAutoBulkReasonGroup } from "@/lib/admin/theory-auto-preview";
import { TheoryAutoBulkDialog } from "@/components/admin/theory-marking/theory-auto-bulk-dialog";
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
import type { TheoryAnswerNode } from "@/lib/student/past-papers/types";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

const SAVE_DELAY_MS = 800;
const ISSUE_CODES = ["selection_incomplete", "nothing_selected", "marks_not_configured", "part_marks_conflict", "not_reviewed", "above_maximum"] as const;
type IssueCode = (typeof ISSUE_CODES)[number];
const isIssueCode = (code: string): code is IssueCode => (ISSUE_CODES as readonly string[]).includes(code);

type Draft = { marks: Record<string, string>; comment: string };
type Saved = { marks: Record<string, number>; comment: string };
type SaveState = "idle" | "pending" | "saving" | "saved" | "failed" | "conflict" | "finalised";
type FinalResult = { awarded: number; maximum: number; percentage: number; assessedAt: string | null; assessedByName: string | null };

function childrenOf(nodes: TheoryAnswerNode[], parentKey: string | null) {
  return nodes
    .filter((node) => node.parentKey === parentKey)
    .sort((left, right) => left.displayOrder - right.displayOrder || left.key.localeCompare(right.key));
}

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

const AI_OFF: TheoryAiSettings = { enabled: false, runLimit: 0, suggestMinimum: 0.8 };

export function TheoryMarkingView({
  detail,
  backHref,
  aiRuns = {},
  aiSettings = AI_OFF,
  fixture = false,
  fixtureConflict = false,
  fixtureAiResults,
  autoGuides = null,
  fixtureStale = false,
  processing = null,
}: {
  detail: TheoryAssessmentDetail;
  backHref: string;
  /** Latest AI suggestion per attempt question. */
  aiRuns?: Record<string, TheoryAiRun>;
  aiSettings?: TheoryAiSettings;
  /** Visual fixture only: saves stay in the browser. */
  fixture?: boolean;
  fixtureConflict?: boolean;
  /** Visual fixture only: what "Run again" returns per question. */
  fixtureAiResults?: Record<string, TheoryAiRun | TheoryAiError>;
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

  const [ai, setAi] = useState<Record<string, TheoryAiRun>>(aiRuns);
  const [aiBusy, setAiBusy] = useState<Record<string, TheoryAiBusy>>({});
  const [aiErrors, setAiErrors] = useState<Record<string, TheoryAiError | null>>({});
  const [manualOpen, setManualOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(questions.map((question) => {
      const hasMarks = Object.keys(question.marks).length > 0;
      const hasComment = Boolean(question.comment.trim());
      return [question.attemptQuestionId, hasMarks || hasComment || detail.assessment.status === "marked"];
    })),
  );
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [bulkDialogMode, setBulkDialogMode] = useState<"confirm" | "outcome">("confirm");
  const [bulkPreview, setBulkPreview] = useState<TheoryAutoBulkPreviewSummary | null>(null);
  const [bulkOutcomeGroups, setBulkOutcomeGroups] = useState<TheoryAutoBulkReasonGroup[] | null>(null);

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
  const totals = assessmentTotals(questions, savedMarks);
  const attemptBlockers = detail.issues.filter((issue) => issue.code === "selection_incomplete" || issue.code === "nothing_selected");
  const ready = !readOnly && totals.reviewed === totals.total && totals.blocked === 0 && attemptBlockers.length === 0 && !hasUnsaved && saveState !== "conflict";
  const numberOf = (question: MarkingQuestion) => question.sourceNumber ?? questions.indexOf(question) + 1;
  const questionNumberById = (id: string | null) => {
    const question = questions.find((item) => item.attemptQuestionId === id);
    return question ? numberOf(question) : null;
  };

  function aiState(id: string, busy: TheoryAiBusy, error: TheoryAiError | null = null) {
    setAiBusy((current) => ({ ...current, [id]: busy }));
    setAiErrors((current) => ({ ...current, [id]: error }));
  }

  async function runAi(question: MarkingQuestion) {
    const id = question.attemptQuestionId;
    aiState(id, "run");
    await flushAll();
    if (blocked.current) return aiState(id, null);
    let result: Awaited<ReturnType<typeof runTheoryAiSuggestionAction>>;
    if (fixture) {
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      const next = fixtureAiResults?.[id];
      result = !next ? { ok: false, error: "not_configured" } : typeof next === "string" ? { ok: false, error: next } : { ok: true, run: { ...next, runCount: (ai[id]?.runCount ?? 0) + 1 } };
    } else {
      result = await runTheoryAiSuggestionAction({ attemptId: detail.attemptId, attemptQuestionId: id });
    }
    if (result.ok) {
      setAi((current) => ({ ...current, [id]: result.run }));
      return aiState(id, null);
    }
    if (result.pendingRun) {
      setAi((current) => ({ ...current, [id]: result.pendingRun ?? current[id] }));
    }
    if (result.error === "finalised") {
      blocked.current = true;
      setSaveState("finalised");
    }
    aiState(id, null, result.error);
  }

  /** Writes the suggestion through the normal draft save. Finalising stays a separate step. */
  async function acceptAi(question: MarkingQuestion) {
    const id = question.attemptQuestionId;
    const run = ai[id];
    if (!theoryAiAcceptable(run)) return;
    aiState(id, "accept");
    await flushAll();
    if (blocked.current) return aiState(id, null);
    const result = fixture
      ? { ok: true as const, revision: revisionRef.current + 1, marks: run.suggestedMarks ?? {} }
      : await acceptTheoryAiSuggestionAction({ runId: run.id, revision: revisionRef.current });
    if (!result.ok) {
      if (result.error === "conflict" || result.error === "finalised") {
        blocked.current = true;
        setSaveState(result.error === "finalised" ? "finalised" : "conflict");
      }
      if (result.error === "stale") setAi((current) => ({ ...current, [id]: { ...run, marksChanged: true } }));
      return aiState(id, null, result.error);
    }
    revisionRef.current = result.revision;
    const marks = Object.fromEntries(question.scheme.targets.flatMap((target) => (result.marks[target.key] === undefined ? [] : [[target.key, result.marks[target.key]]])));
    const comment = savedRef.current[id]?.comment ?? "";
    const nextSaved = { ...savedRef.current, [id]: { marks, comment } };
    savedRef.current = nextSaved;
    setSaved(nextSaved);
    const nextDrafts = { ...draftsRef.current, [id]: { marks: Object.fromEntries(Object.entries(marks).map(([key, value]) => [key, String(value)])), comment } };
    draftsRef.current = nextDrafts;
    setDrafts(nextDrafts);
    setLastSavedAt(new Date());
    setSaveState(dirtyIds().length > 0 ? "pending" : "saved");
    setAi((current) => ({ ...current, [id]: { ...run, markerAction: "accepted" } }));
    aiState(id, null);
  }

  async function authoriseAi(question: MarkingQuestion) {
    const id = question.attemptQuestionId;
    const run = ai[id];
    if (!run || run.status !== "pending") return;
    aiState(id, "authorise");
    const result = fixture ? { ok: true as const } : await authoriseTheorySuggestionRetryAction({ runId: run.id });
    if (!result.ok) return aiState(id, null, result.error);
    setAi((current) => ({ ...current, [id]: { ...run, status: "failed", errorCode: "authorised_retry", decision: null } }));
    aiState(id, null);
  }

  async function dismissAi(question: MarkingQuestion) {
    const id = question.attemptQuestionId;
    const run = ai[id];
    if (!run) return;
    aiState(id, "dismiss");
    const result = fixture ? { ok: true as const } : await dismissTheoryAiSuggestionAction({ runId: run.id });
    if (!result.ok) return aiState(id, null, result.error);
    setAi((current) => ({ ...current, [id]: { ...run, markerAction: "dismissed" } }));
    aiState(id, null);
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

  function renderNode(question: MarkingQuestion, node: TheoryAnswerNode, showMarks: boolean) {
    const nested = childrenOf(question.nodes, node.key);
    const target = question.scheme.mode === "parts" || question.scheme.mode === "conflict" ? question.scheme.targets.find((item) => item.key === node.key) : undefined;
    const response = question.responses[node.key]?.trim() ?? "";
    const label = node.label ? t("partLabel", { label: node.label }) : null;
    return (
      <div key={node.key || "question"} className={styles.part} data-depth={node.depth > 1 ? node.depth : undefined}>
        {label ? <p className={styles.partLabel}>{label}{node.marks != null ? <span className={styles.partMarks}>{t("marksShort", { marks: f.number(node.marks) })}</span> : null}</p> : null}
        {node.prompt && node.key ? <RichContent source={node.prompt} className={styles.prompt} /> : null}
        {node.answerable ? (
          <div className={styles.response}>
            <p className={styles.responseHeading}>{t("studentResponse")}</p>
            {response ? <p className={styles.responseText}>{response}</p> : <p className={styles.noResponse}>{t("noResponse")}</p>}
          </div>
        ) : null}
        {showMarks && target ? markField(question, target.key, label ? t("marksForPart", { label: node.label ?? "" }) : t("marksAwarded"), target.maximum) : null}
        {nested.map((child) => renderNode(question, child, showMarks))}
      </div>
    );
  }

  const openBulkConfirm = () => {
    if (!bulkSelected.length || bulkPending) return;
    // Detail view already selected attempt questions; treat unmarked as eligible until enqueue reports otherwise.
    const summary = summariseTheoryAutoBulkPreview(
      bulkSelected.map((id) => ({ eligible: true, reason: null, attemptQuestionId: id })),
      1,
    );
    setBulkPreview({ ...summary, submissions: 1, answers: bulkSelected.length, eligible: bulkSelected.length });
    setBulkOutcomeGroups(null);
    setBulkDialogMode("confirm");
    setBulkDialogOpen(true);
  };

  const markSelectedAutomatically = async () => {
    if (!bulkSelected.length || bulkPending) return;
    setBulkPending(true);
    const result = await enqueueTheoryAutoBulkAction(bulkSelected);
    setBulkPending(false);
    if (!result.ok) {
      setBulkDialogOpen(false);
      setBulkNotice(t("bulkMark.failed"));
      return;
    }
    const summary = summariseTheoryAutoBulkResults(result.results);
    setBulkOutcomeGroups(summary.groups);
    setBulkPreview({
      submissions: 1,
      answers: result.results.length,
      eligible: summary.queued,
      alreadyActive: summary.alreadyActive,
      groups: summary.groups,
    });
    setBulkDialogMode("outcome");
    setBulkNotice(
      processing?.processingEnabled
        ? t("bulkMark.done", { queued: summary.queued, skipped: summary.skipped })
        : t("bulkMark.donePaused", { queued: summary.queued, skipped: summary.skipped }),
    );
    setBulkSelected([]);
  };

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

          {attemptBlockers.length > 0 ? (
            <p className={cn(team.status, team.statusError)} role="alert">{t("issue.selection_incomplete")}</p>
          ) : null}
          {autoGuides === null && !fixture ? <p className={styles.note} role="status">{t("autoGuide.unavailable")}</p> : null}

          {!readOnly ? (
            <div className={styles.bulkBar}>
              <button
                type="button"
                className={team.ghost}
                onClick={() => setBulkSelected(bulkSelected.length === questions.length ? [] : questions.map((q) => q.attemptQuestionId))}
              >
                {bulkSelected.length === questions.length ? t("bulkMark.clear") : t("bulkMark.selectAll")}
              </button>
              <button type="button" className={team.primary} disabled={!bulkSelected.length || bulkPending} onClick={openBulkConfirm}>
                {bulkPending ? t("bulkMark.working") : t("bulkMark.actionQuestions", { count: bulkSelected.length })}
              </button>
              {bulkNotice ? <p className={cn(styles.bulkFeedback, styles.note)} role="status">{bulkNotice}</p> : null}
            </div>
          ) : null}

          {questions.map((question) => {
            const draft = drafts[question.attemptQuestionId];
            const reviewed = questionReviewed(question.scheme, saved[question.attemptQuestionId]?.marks ?? {});
            const roots = childrenOf(question.nodes, null);
            const number = numberOf(question);
            const showManual = Boolean(manualOpen[question.attemptQuestionId]) || readOnly;
            return (
              <section key={question.attemptQuestionId} id={`question-${question.attemptQuestionId}`} className={cn(team.card, styles.question)} aria-labelledby={`heading-${question.attemptQuestionId}`}>
                <header className={styles.questionHead}>
                  <div className={styles.questionTitleRow}>
                    {!readOnly ? (
                      <input
                        type="checkbox"
                        className={styles.questionCheck}
                        checked={bulkSelected.includes(question.attemptQuestionId)}
                        onChange={() => setBulkSelected((current) =>
                          current.includes(question.attemptQuestionId)
                            ? current.filter((id) => id !== question.attemptQuestionId)
                            : [...current, question.attemptQuestionId],
                        )}
                        aria-label={t("bulkMark.selectQuestion", { number })}
                      />
                    ) : null}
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
                <RichContent source={question.questionText} className={styles.prompt} />
                <div className={styles.tree}>{roots.map((node) => renderNode(question, node, showManual))}</div>
                {showManual && question.scheme.mode === "whole" ? markField(question, "", t("marksAwarded"), question.scheme.maximum ?? 0) : null}
                {!showManual && !readOnly ? (
                  <button
                    type="button"
                    className={team.secondary}
                    onClick={() => setManualOpen((current) => ({ ...current, [question.attemptQuestionId]: true }))}
                  >
                    {t("markManually")}
                  </button>
                ) : null}
                {showManual ? (
                  <TheoryAiSuggestion
                    question={question}
                    run={ai[question.attemptQuestionId] ?? null}
                    settings={aiSettings}
                    readOnly={readOnly}
                    locked={saveState === "conflict" || saveState === "finalised"}
                    busy={aiBusy[question.attemptQuestionId] ?? null}
                    error={aiErrors[question.attemptQuestionId] ?? null}
                    onRun={() => void runAi(question)}
                    onAccept={() => void acceptAi(question)}
                    onDismiss={() => void dismissAi(question)}
                    onAuthorise={() => void authoriseAi(question)}
                  />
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
                  <TheoryAutoGuideForm
                    initial={autoGuides[question.attemptQuestionId]}
                    fixture={fixture}
                    fixtureStale={fixtureStale && question.attemptQuestionId === questions[0]?.attemptQuestionId}
                    processing={processing}
                    showProcessing={question === questions[0]}
                  />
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
                <p className={styles.saveStatus} data-state={saveState} role="status" aria-live="polite">{saveLabel}</p>
                <button type="button" className={team.secondary} disabled={saveState === "conflict" || saveState === "saving"} onClick={() => void flushAll()}>
                  {t("saveProgress")}
                </button>
                <button type="button" className={team.primary} disabled={!ready || finalising} onClick={() => void openFinalise()}>
                  {t("finalise")}
                </button>
                {!ready && saveState !== "conflict" ? (
                  <ul className={styles.blockers}>
                    {hasInvalid ? <li>{t("blocker.invalid")}</li> : null}
                    {totals.reviewed < totals.total ? <li>{t("blocker.review", { count: totals.total - totals.reviewed })}</li> : null}
                    {totals.blocked > 0 ? <li>{t("blocker.marks", { count: totals.blocked })}</li> : null}
                    {attemptBlockers.length > 0 ? <li>{t("blocker.selection")}</li> : null}
                    {!hasInvalid && hasUnsaved ? <li>{t("blocker.unsaved")}</li> : null}
                  </ul>
                ) : null}
                <p className={styles.subtle}>{t("draftPrivate")}</p>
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

      <TheoryAutoBulkDialog
        open={bulkDialogOpen}
        onClose={() => setBulkDialogOpen(false)}
        onConfirm={() => void markSelectedAutomatically()}
        pending={bulkPending}
        processingEnabled={Boolean(processing?.processingEnabled)}
        mode={bulkDialogMode}
        preview={bulkPreview}
        outcomeGroups={bulkOutcomeGroups}
      />
    </div>
  );
}
