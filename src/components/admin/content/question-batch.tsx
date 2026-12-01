"use client";

import { AlertCircle, CheckCircle2, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type SetStateAction } from "react";

import { QUESTION_ID_SLOT } from "@/components/admin/content/content-routes";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { QuestionContentFields, QuestionPreviewPanel, QuestionSetupFields, type DraftBinding } from "@/components/admin/content/question-fields";
import { useUnsavedChanges } from "@/components/admin/content/use-unsaved-changes";
import {
  BATCH_MAX_ENTRIES,
  entryDraft,
  entryErrors,
  entryReadiness,
  isEntryEmpty,
  newBatchEntry,
  planBatch,
  sharedFrom,
  sharedLocked,
  type BatchEntry,
  type BatchReadiness,
  type BatchShared,
} from "@/lib/content/question-batch";
import {
  emptyQuestionDraft,
  type QuestionDraft,
  type QuestionEntryAction,
  type QuestionFieldErrors,
  type QuestionIntent,
  type QuestionKind,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

type RunSummary = { intent: QuestionIntent; saved: number[]; failed: number[]; skipped: number[] };

export function QuestionBatchWorkspace({
  entryAction,
  canPublish,
  subjects,
  topics,
  initialType,
  initialSubjectId,
  initialTopicId,
  cancelHref,
  questionHref,
}: {
  entryAction: QuestionEntryAction;
  canPublish: boolean;
  subjects: QuestionSubjectOption[];
  topics: QuestionTopicOption[];
  initialType: QuestionKind;
  initialSubjectId: string;
  initialTopicId: string;
  cancelHref: string;
  /** Link to a saved question, with `QUESTION_ID_SLOT` in place of its id. */
  questionHref: string;
}) {
  const t = useTranslations("admin.questionBank.batch");
  const te = useTranslations("admin.questionBank.editor");
  const nextKey = useRef(2);
  const figureNamespaces = useRef<Record<string, string>>({});
  const [shared, setShared] = useState<BatchShared>(() => sharedFrom(emptyQuestionDraft(initialType, initialSubjectId, initialTopicId)));
  const [sharedErrors, setSharedErrors] = useState<QuestionFieldErrors>({});
  const [entries, setEntries] = useState<BatchEntry[]>(() => [newBatchEntry("e1", initialType)]);
  const [selectedKey, setSelectedKey] = useState("e1");
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [running, setRunning] = useState<QuestionIntent | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (summary) summaryRef.current?.focus();
  }, [summary]);

  const locked = sharedLocked(entries);
  const selectedIndex = Math.max(0, entries.findIndex((entry) => entry.key === selectedKey));
  const selected = entries[selectedIndex];
  const readiness = useMemo(() => new Map(entries.map((entry) => [entry.key, entryReadiness(entry, shared, topics)])), [entries, shared, topics]);
  const pendingWork = entries.some((entry) => !isEntryEmpty(entry, shared.questionType) && (!entry.id || entry.changed));
  const leaveDialog = useUnsavedChanges(pendingWork && !running, te("unsavedWarning"));
  const [removing, setRemoving] = useState<string | null>(null);

  const patchEntry = (key: string, patch: (entry: BatchEntry) => Partial<BatchEntry>) =>
    setEntries((current) => current.map((entry) => (entry.key === key ? { ...entry, ...patch(entry) } : entry)));

  /** The shared setup card edits a draft whose content fields are ignored. */
  const sharedDraft: QuestionDraft = { ...emptyQuestionDraft(shared.questionType), ...shared };
  const sharedBinding: DraftBinding = {
    draft: sharedDraft,
    setDraft: (next: SetStateAction<QuestionDraft>) => setShared((current) => sharedFrom(typeof next === "function" ? next({ ...emptyQuestionDraft(current.questionType), ...current }) : next)),
    errors: sharedErrors,
    setErrors: setSharedErrors,
  };

  const entryBinding: DraftBinding | null = selected
    ? {
        draft: entryDraft(selected, shared),
        setDraft: (next: SetStateAction<QuestionDraft>) =>
          patchEntry(selected.key, (entry) => {
            const draft = typeof next === "function" ? next(entryDraft(entry, shared)) : next;
            return { draft, changed: Boolean(entry.id), run: entry.run === "saved" ? "idle" : entry.run };
          }),
        errors: selected.fieldErrors ?? {},
        setErrors: (next: SetStateAction<QuestionFieldErrors>) =>
          patchEntry(selected.key, (entry) => ({ fieldErrors: typeof next === "function" ? next(entry.fieldErrors ?? {}) : next })),
      }
    : null;

  const addEntry = () => {
    if (entries.length >= BATCH_MAX_ENTRIES) return;
    const key = `e${nextKey.current++}`;
    setEntries((current) => [...current, newBatchEntry(key, shared.questionType)]);
    setSelectedKey(key);
    setView("edit");
    requestAnimationFrame(() => document.getElementById("questionText")?.focus());
  };

  const removeEntry = (key: string, confirmed = false) => {
    const entry = entries.find((row) => row.key === key);
    if (!entry || entry.id || entries.length === 1) return;
    if (!confirmed && !isEntryEmpty(entry, shared.questionType)) {
      setRemoving(key);
      return;
    }
    const index = entries.indexOf(entry);
    const rest = entries.filter((row) => row.key !== key);
    setEntries(rest);
    if (key === selectedKey) setSelectedKey(rest[Math.min(index, rest.length - 1)].key);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-entry-key="${rest[Math.min(index, rest.length - 1)].key}"]`)?.focus());
  };
  const removingNumber = removing ? entries.findIndex((entry) => entry.key === removing) + 1 : 0;

  const run = async (intent: QuestionIntent) => {
    if (running) return;
    const sharedCheck = entryErrors(newBatchEntry("shared", shared.questionType), shared, topics, "draft");
    const setupErrors: QuestionFieldErrors = {};
    for (const key of ["subjectId", "topicId", "year", "source"] as const) if (sharedCheck[key]) setupErrors[key] = sharedCheck[key];
    if (Object.keys(setupErrors).length) {
      setSharedErrors(setupErrors);
      setSummary(null);
      requestAnimationFrame(() => document.getElementById(Object.keys(setupErrors)[0])?.focus());
      return;
    }

    const plan = planBatch(entries, shared, topics, intent);
    const numberOf = (key: string) => entries.findIndex((entry) => entry.key === key) + 1;
    const result: RunSummary = { intent, saved: [], failed: [], skipped: plan.skipped.map((row) => numberOf(row.key)) };

    setEntries((current) =>
      current.map((entry) => {
        const skip = plan.skipped.find((row) => row.key === entry.key);
        if (skip) return { ...entry, run: "skipped", error: undefined, fieldErrors: entryErrors(entry, shared, topics, skip.reason === "notReady" ? "publish" : "draft") };
        return plan.save.includes(entry.key) ? { ...entry, run: "saving", error: undefined } : entry;
      }),
    );
    if (!plan.save.length) {
      setSummary(result);
      return;
    }

    setRunning(intent);
    for (const key of plan.save) {
      const entry = entries.find((row) => row.key === key)!;
      let outcome: Awaited<ReturnType<QuestionEntryAction>>;
      try {
        outcome = await entryAction({ draft: entryDraft(entry, shared), intent });
      } catch {
        outcome = { status: "error", error: "saveFailed" };
      }
      if (outcome.status === "ok") {
        const { id, saved } = outcome;
        result.saved.push(numberOf(key));
        patchEntry(key, (current) => ({ id, savedAs: saved, changed: false, run: "saved", error: undefined, fieldErrors: {}, selected: false, draft: current.draft }));
      } else {
        const { error, fieldErrors } = outcome;
        result.failed.push(numberOf(key));
        patchEntry(key, () => ({ run: "failed", error, fieldErrors: fieldErrors ?? {} }));
      }
    }
    setRunning(null);
    setSummary(result);
  };

  const selectable = (entry: BatchEntry) => canPublish && entry.savedAs !== "published" && readiness.get(entry.key) === "publishReady";
  const selectedForPublish = entries.filter((entry) => entry.selected && selectable(entry)).length;
  const draftCount = planBatch(entries, shared, topics, "draft").save.length;
  const subjectName = subjects.find((subject) => subject.id === shared.subjectId)?.name ?? "";
  const topicName = shared.topicId ? (topics.find((topic) => topic.id === shared.topicId)?.name ?? "") : te("noTopic");

  return (
    <div className={dash.dashboard} aria-busy={Boolean(running)}>
      {summary ? (
        <div
          ref={summaryRef}
          tabIndex={-1}
          role="status"
          className={cn(c.banner, summary.failed.length || summary.skipped.length ? c.bannerError : c.bannerSuccess)}
          data-testid="batch-summary"
        >
          {summary.failed.length || summary.skipped.length ? <AlertCircle aria-hidden="true" size={17} /> : <CheckCircle2 aria-hidden="true" size={17} />}
          <div>
            <strong>
              {summary.intent === "publish" ? t("summary.published", { count: summary.saved.length }) : t("summary.saved", { count: summary.saved.length })}
            </strong>
            {summary.failed.length ? <p className={styles.previewNote}>{t("summary.failed", { list: summary.failed.join(", "), count: summary.failed.length })}</p> : null}
            {summary.skipped.length ? <p className={styles.previewNote}>{t("summary.skipped", { list: summary.skipped.join(", "), count: summary.skipped.length })}</p> : null}
            {summary.failed.length ? <p className={styles.previewNote}>{t("summary.retryHint")}</p> : null}
          </div>
        </div>
      ) : null}

      {locked ? (
        <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby="batch-shared">
          <div className={styles.sectionHeading}>
            <h2 id="batch-shared">{t("sharedTitle")}</h2>
            <p>{t("sharedLocked")}</p>
          </div>
          <dl className={c.details}>
            <div className={c.detailRow}>
              <dt>{te("labels.questionType")}</dt>
              <dd>{shared.questionType === "objective" ? te("typeObjective") : te("typeTheory")}</dd>
            </div>
            <div className={c.detailRow}>
              <dt>{te("labels.subjectId")}</dt>
              <dd>{subjectName}</dd>
            </div>
            <div className={c.detailRow}>
              <dt>{te("labels.topicId")}</dt>
              <dd>{topicName}</dd>
            </div>
          </dl>
        </section>
      ) : (
        <fieldset className={styles.plainFieldset} disabled={Boolean(running)}>
          <QuestionSetupFields binding={sharedBinding} subjects={subjects} topics={topics} typeLocked={false} headingId="batch-shared" />
        </fieldset>
      )}

      <div className={styles.batchLayout}>
        <nav className={cn(dash.card, dash.panel, styles.batchList)} aria-labelledby="batch-entries">
          <div className={styles.batchListHead}>
            <h2 id="batch-entries" className={dash.sectionTitle}>
              {t("entriesTitle", { count: entries.length })}
            </h2>
            <button type="button" className={c.buttonSecondary} onClick={addEntry} disabled={entries.length >= BATCH_MAX_ENTRIES || Boolean(running)}>
              <Plus aria-hidden="true" size={17} />
              {t("addEntry")}
            </button>
          </div>
          <ol className={styles.batchEntries}>
            {entries.map((entry, index) => {
              const state = entryState(entry, readiness.get(entry.key)!);
              const text = entry.draft.questionText.trim();
              return (
                <li key={entry.key} className={styles.batchEntry} data-current={entry.key === selected?.key || undefined} data-state={state}>
                  {canPublish ? (
                    <input
                      type="checkbox"
                      className={styles.batchPick}
                      checked={entry.selected && selectable(entry)}
                      disabled={!selectable(entry) || Boolean(running)}
                      onChange={(event) => patchEntry(entry.key, () => ({ selected: event.target.checked }))}
                      aria-label={t("selectEntry", { number: index + 1 })}
                    />
                  ) : null}
                  <button
                    type="button"
                    className={styles.batchEntryButton}
                    data-entry-key={entry.key}
                    aria-current={entry.key === selected?.key ? "true" : undefined}
                    onClick={() => {
                      setSelectedKey(entry.key);
                      setView("edit");
                    }}
                  >
                    <span className={styles.batchNumber}>{index + 1}</span>
                    <span className={styles.batchText}>{text ? text.slice(0, 80) : t("emptyEntry")}</span>
                    <span className={styles.batchState} data-state={state}>
                      {t(`states.${state}`)}
                    </span>
                  </button>
                  {entry.id ? (
                    <Link href={questionHref.replace(QUESTION_ID_SLOT, entry.id)} className={styles.batchOpen} target="_blank" rel="noopener">
                      {t("openSaved")}
                    </Link>
                  ) : entries.length > 1 ? (
                    <button
                      type="button"
                      className={styles.iconButton}
                      onClick={() => removeEntry(entry.key)}
                      disabled={Boolean(running)}
                      aria-label={t("removeEntry", { number: index + 1 })}
                    >
                      <Trash2 aria-hidden="true" size={16} />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <p className={c.hint}>{t("entriesHint", { max: BATCH_MAX_ENTRIES })}</p>
        </nav>

        {selected && entryBinding ? (
          <div className={styles.batchMain}>
            <div className={styles.batchEntryHead}>
              <h2 className={dash.sectionTitle}>{t("entryHeading", { number: selectedIndex + 1 })}</h2>
              {selected.error ? (
                <p className={styles.groupError} role="alert">
                  {te(`errors.${selected.error}`)}
                </p>
              ) : null}
            </div>
            <div className={cn(styles.tabs, styles.batchTabs)} role="tablist" aria-label={te("viewLabel")}>
              <button type="button" role="tab" className={styles.tab} aria-selected={view === "edit"} onClick={() => setView("edit")}>
                {te("tabEdit")}
              </button>
              <button type="button" role="tab" className={styles.tab} aria-selected={view === "preview"} onClick={() => setView("preview")}>
                {te("tabPreview")}
              </button>
            </div>
            {selected.savedAs === "published" ? (
              <p className={cn(c.banner, c.bannerSuccess)}>{t("publishedLocked")}</p>
            ) : null}
            <div className={styles.batchEditor} data-view={selected.savedAs === "published" ? "preview" : view}>
              <fieldset className={cn(styles.plainFieldset, styles.editPane)} disabled={Boolean(running) || selected.savedAs === "published"}>
                <legend className={styles.sr}>{t("entryHeading", { number: selectedIndex + 1 })}</legend>
                <QuestionContentFields
                  key={selected.key}
                  binding={entryBinding}
                  assetNamespace={
                    entryBinding.draft.id && /^[0-9a-f-]{36}$/i.test(entryBinding.draft.id)
                      ? entryBinding.draft.id
                      : (figureNamespaces.current[selected.key] ??= crypto.randomUUID())
                  }
                />
              </fieldset>
              <QuestionPreviewPanel draft={entryBinding.draft} subjects={subjects} topics={topics} />
            </div>
          </div>
        ) : null}
      </div>

      <div className={styles.actionBar}>
        <div className={styles.actionState} aria-live="polite">
          <strong>{t("barTitle")}</strong>
          <span>
            {running
              ? running === "publish"
                ? te("publishing")
                : te("saving")
              : canPublish
                ? `${t("barDrafts", { count: draftCount })} · ${t("barSelected", { count: selectedForPublish })}`
                : t("barDrafts", { count: draftCount })}
          </span>
        </div>
        <div className={styles.actionButtons}>
          <Link href={cancelHref} className={c.buttonQuiet}>
            {te("cancel")}
          </Link>
          <button type="button" className={canPublish ? c.buttonSecondary : c.button} onClick={() => run("draft")} disabled={Boolean(running) || draftCount === 0}>
            {running === "draft" ? te("saving") : t("saveDrafts", { count: draftCount })}
          </button>
          {canPublish ? (
            <button type="button" className={c.button} onClick={() => run("publish")} disabled={Boolean(running) || selectedForPublish === 0}>
              {running === "publish" ? te("publishing") : t("publishSelected", { count: selectedForPublish })}
            </button>
          ) : null}
        </div>
      </div>
      <p className={styles.previewNote}>{canPublish ? t("publishNote") : te("publishNeedsPermission")}</p>
      <ConfirmDialog
        open={removing !== null}
        title={t("removeEntry", { number: removingNumber })}
        description={t("removeConfirm")}
        cancelLabel={te("cancel")}
        confirmLabel={t("removeEntryConfirm")}
        tone="danger"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const key = removing;
          setRemoving(null);
          if (key) removeEntry(key, true);
        }}
        testId="batch-remove-dialog"
      />
      {leaveDialog}
    </div>
  );
}

type EntryState = "empty" | "incomplete" | "draftOnly" | "publishReady" | "saving" | "savedDraft" | "published" | "changed" | "failed";

function entryState(entry: BatchEntry, readiness: BatchReadiness): EntryState {
  if (entry.run === "saving") return "saving";
  if (entry.run === "failed") return "failed";
  if (entry.savedAs === "published") return "published";
  if (entry.id && entry.changed) return "changed";
  if (entry.id) return "savedDraft";
  return readiness;
}
