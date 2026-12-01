"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";

import {
  QuestionContentFields,
  QuestionPreviewPanel,
  QuestionSetupFields,
  fieldLabel,
  fieldTarget,
  focusField,
  type DraftBinding,
} from "@/components/admin/content/question-fields";
import { QUESTION_ID_SLOT } from "@/components/admin/content/content-routes";
import { useUnsavedChanges } from "@/components/admin/content/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import {
  nextDraftFrom,
  validateQuestion,
  type QuestionDifficultyChoice,
  type QuestionDraft,
  type QuestionEntryAction,
  type QuestionError,
  type QuestionFieldError,
  type QuestionFieldErrors,
  type QuestionFormState,
  type QuestionIntent,
  type QuestionState,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

type SaveAction = (state: QuestionFormState, formData: FormData) => Promise<QuestionFormState>;

type SavedNote = { id: string; saved: "draft" | "published"; alreadySaved: boolean; count: number };

export function QuestionEditor({
  action,
  entryAction,
  questionHref,
  initial,
  status,
  canPublish,
  subjects,
  topics,
  cancelHref,
  from,
  paperReturn = "",
  paperQueue = "",
  saveAndNext = false,
  unreviewedDifficulty,
}: {
  action: SaveAction;
  /** New questions only: enables "Add another after saving". */
  entryAction?: QuestionEntryAction;
  /** Link to a saved question, with `QUESTION_ID_SLOT` in place of its id. */
  questionHref?: string;
  initial: QuestionDraft;
  /** Null for a new question. */
  status: QuestionState | null;
  canPublish: boolean;
  subjects: QuestionSubjectOption[];
  topics: QuestionTopicOption[];
  cancelHref: string;
  from: string;
  paperReturn?: string;
  paperQueue?: string;
  saveAndNext?: boolean;
  /** The saved classification when it has not been reviewed yet. */
  unreviewedDifficulty?: QuestionDifficultyChoice;
}) {
  const t = useTranslations("admin.questionBank.editor");
  const tf = useTranslations("admin.questionBank.fieldErrors");
  const [state, formAction, formPending] = useActionState(action, {});
  const [entryPending, startEntry] = useTransition();
  const pending = formPending || entryPending;
  const [draft, setDraft] = useState(initial);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [errors, setErrors] = useState<QuestionFieldErrors>({});
  const [formError, setFormError] = useState<QuestionError | undefined>();
  const [errorIntent, setErrorIntent] = useState<QuestionIntent | undefined>();
  const [submitIntent, setSubmitIntent] = useState<QuestionIntent>("draft");
  const [focusKey, setFocusKey] = useState(0);
  const [seenAttempt, setSeenAttempt] = useState(0);
  const [addAnother, setAddAnother] = useState(false);
  const [saveNextSubmit, setSaveNextSubmit] = useState(false);
  const [savedNote, setSavedNote] = useState<SavedNote | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const savedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (savedNote) savedRef.current?.focus();
  }, [savedNote]);

  if ((state.attempt ?? 0) !== seenAttempt) {
    setSeenAttempt(state.attempt ?? 0);
    setErrors(state.fieldErrors ?? {});
    setFormError(state.error);
    setErrorIntent(state.intent);
    setFocusKey((key) => key + 1);
  }

  useEffect(() => {
    if (focusKey && formError) summaryRef.current?.focus();
  }, [focusKey, formError]);

  const dirty = JSON.stringify(draft) !== baseline;
  const leaveDialog = useUnsavedChanges(dirty && !pending, t("unsavedWarning"));

  const creating = status === null;
  const live = status === "published";
  const canAddAnother = creating && Boolean(entryAction);
  const binding: DraftBinding = { draft, setDraft, errors, setErrors };
  const [freshAssetNamespace] = useState(() => crypto.randomUUID());
  const assetNamespace = draft.id && /^[0-9a-f-]{36}$/i.test(draft.id) ? draft.id : freshAssetNamespace;
  const subjectTopics = useMemo(() => topics.filter((topic) => topic.subjectId === draft.subjectId), [topics, draft.subjectId]);

  const saveAndAddAnother = (intent: QuestionIntent) => {
    if (!entryAction) return;
    startEntry(async () => {
      const result = await entryAction({ draft, intent });
      if (result.status !== "ok") {
        setErrors(result.fieldErrors ?? {});
        setFormError(result.error);
        setErrorIntent(intent);
        setFocusKey((key) => key + 1);
        return;
      }
      const next = nextDraftFrom(draft);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setErrors({});
      setFormError(undefined);
      setSavedNote((previous) => ({ id: result.id, saved: result.saved, alreadySaved: result.alreadySaved, count: (previous?.count ?? 0) + 1 }));
    });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (pending) {
      event.preventDefault();
      return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent: QuestionIntent = submitter?.value === "publish" ? "publish" : "draft";
    setSubmitIntent(intent);
    setSaveNextSubmit(submitter?.name === "saveNext");

    const checked = validateQuestion(draft, intent);
    const found: QuestionFieldErrors = checked.ok ? {} : { ...checked.fieldErrors };
    if (draft.topicId && !found.topicId && !found.subjectId && !subjectTopics.some((topic) => topic.id === draft.topicId)) {
      found.topicId = "topicMismatch";
    }
    if (Object.keys(found).length) {
      event.preventDefault();
      setErrors(found);
      setFormError("invalid");
      setErrorIntent(intent);
      setView("edit");
      setFocusKey((key) => key + 1);
      return;
    }
    setFormError(undefined);
    if (canAddAnother && addAnother) {
      event.preventDefault();
      saveAndAddAnother(intent);
    }
  };

  /** Enter in a single-line field must not submit (the first button could publish). */
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type !== "submit" && event.target.type !== "checkbox") event.preventDefault();
  };

  const errorEntries = Object.entries(errors).filter((entry): entry is [string, QuestionFieldError] => Boolean(entry[1]));
  const statusLabel = creating ? t("stateNew") : live ? t("statePublished") : t("stateDraft");
  const pendingLabel = submitIntent === "publish" ? t("publishing") : t("saving");
  const another = canAddAnother && addAnother;

  return (
    <>
    <form action={formAction} onSubmit={onSubmit} onKeyDown={onKeyDown} noValidate aria-busy={pending} className={dash.dashboard}>
      {draft.id ? <input type="hidden" name="id" value={draft.id} /> : null}
      {from ? <input type="hidden" name="from" value={from} /> : null}
      {paperReturn ? <input type="hidden" name="paperReturn" value={paperReturn} /> : null}
      {paperQueue ? <input type="hidden" name="paperQueue" value={paperQueue} /> : null}
      <input type="hidden" name="optionCount" value={draft.questionType === "objective" ? draft.options.length : 0} />
      <input type="hidden" name="pointCount" value={draft.questionType === "objective" ? 0 : draft.points.length} />
      {creating ? null : <input type="hidden" name="questionType" value={draft.questionType} />}

      {savedNote ? (
        <div ref={savedRef} tabIndex={-1} role="status" className={cn(c.banner, c.bannerSuccess)} data-testid="saved-another">
          <CheckCircle2 aria-hidden="true" size={17} />
          <span>
            {savedNote.alreadySaved ? t("addAnother.alreadySaved") : savedNote.saved === "published" ? t("addAnother.savedPublished") : t("addAnother.savedDraft")}{" "}
            {questionHref ? (
              <Button href={questionHref.replace(QUESTION_ID_SLOT, savedNote.id)} variant="secondary" className="ml-2">
                {t("addAnother.openSaved")}
              </Button>
            ) : null}{" "}
            <span className={c.subtle}>{t("addAnother.sessionCount", { count: savedNote.count })}</span>
          </span>
        </div>
      ) : null}

      {formError ? (
        <div ref={summaryRef} tabIndex={-1} role="alert" className={cn(c.banner, c.bannerError)}>
          <AlertCircle aria-hidden="true" size={17} />
          <div>
            <strong>{t(`errors.${formError}`)}</strong>
            {formError === "invalid" ? <p className={styles.previewNote}>{errorIntent === "publish" ? t("publishChecks") : t("draftChecks")}</p> : null}
            {errorEntries.length ? (
              <ul className={styles.rowList}>
                {errorEntries.map(([key, code]) => (
                  <li key={key}>
                    <a
                      href={`#${fieldTarget(key)}`}
                      onClick={(event) => {
                        event.preventDefault();
                        focusField(key);
                      }}
                    >
                      {fieldLabel(t, key)}: {tf(code)}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={styles.tabs} role="tablist" aria-label={t("viewLabel")}>
        <button type="button" role="tab" className={styles.tab} aria-selected={view === "edit"} onClick={() => setView("edit")}>
          {t("tabEdit")}
        </button>
        <button type="button" role="tab" className={styles.tab} aria-selected={view === "preview"} onClick={() => setView("preview")}>
          {t("tabPreview")}
        </button>
      </div>

      <div className={styles.editorLayout} data-view={view}>
        <div className={styles.editPane}>
          <QuestionSetupFields binding={binding} subjects={subjects} topics={topics} typeLocked={!creating} unreviewedDifficulty={unreviewedDifficulty} />
          <QuestionContentFields binding={binding} assetNamespace={assetNamespace} />
        </div>
        <QuestionPreviewPanel draft={draft} subjects={subjects} topics={topics} />
      </div>

      <div className={styles.actionBar}>
        <div className={styles.actionState} aria-live="polite">
          <strong>{statusLabel}</strong>
          <span className={dirty ? styles.dirty : undefined}>{pending ? pendingLabel : dirty ? t("unsaved") : creating ? t("notSaved") : t("allSaved")}</span>
        </div>
        {canAddAnother ? (
          <label className={cn(styles.previewToggle, styles.anotherToggle)}>
            <input type="checkbox" checked={addAnother} onChange={(event) => setAddAnother(event.target.checked)} disabled={pending} />
            {t("addAnother.toggle")}
          </label>
        ) : null}
        <div className={styles.actionButtons}>
          <Button href={cancelHref} variant="ghost">
            {t("cancel")}
          </Button>
          {live ? null : (
            <Button type="submit" name="intent" value="draft" variant={canPublish ? "secondary" : "primary"} disabled={pending}>
              {pending && submitIntent === "draft" && !saveNextSubmit ? t("saving") : another ? t("addAnother.saveDraft") : t("saveDraft")}
            </Button>
          )}
          {saveAndNext && !live ? (
            <Button type="submit" name="saveNext" value="1" variant={canPublish ? "secondary" : "primary"} disabled={pending}>
              {pending && saveNextSubmit ? t("savingAndNext") : t("saveAndNext")}
            </Button>
          ) : null}
          {canPublish ? (
            <Button type="submit" name="intent" value="publish" disabled={pending}>
              {pending && submitIntent === "publish" ? t("publishing") : live ? t("saveLive") : another ? t("addAnother.publish") : t("publish")}
            </Button>
          ) : null}
        </div>
      </div>
      {!canPublish ? <p className={styles.previewNote}>{t("publishNeedsPermission")}</p> : live ? <p className={styles.previewNote}>{t("liveNote")}</p> : null}
    </form>
    {leaveDialog}
    </>
  );
}
