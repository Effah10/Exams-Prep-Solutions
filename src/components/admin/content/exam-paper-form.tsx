"use client";

import { AlertCircle, Archive, ArrowLeft, Check, ChevronDown, FileCheck2, MoreHorizontal, RotateCcw, Save, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState, useTransition, type ReactNode } from "react";

import { AdminSelect, AdminSelectField } from "@/components/admin/content/admin-select";
import { ActionMenu, AdminDialog, DetailsToggle, type ActionMenuItem } from "@/components/admin/content/exam-paper-ui";
import { DraftResetDialog } from "@/components/admin/import/draft-reset-dialog";
import { displayCountryName } from "@/i18n/display";
import { COUNTRIES } from "@/lib/constants/countries";
import {
  applyExamPaperOrderRepairAction,
  previewExamPaperOrderRepairAction,
  type OrderRepairChange,
} from "@/lib/content/exam-paper-order-actions";
import {
  EXAM_PAPER_SESSIONS,
  paperTypeChoices,
  selectionRuleIssues,
  splitDurationMinutes,
  type ExamPaperDeleteState,
  type ExamPaperDraft,
  type ExamPaperFormState,
  type ExamPaperReadiness,
  type ExamPaperRecord,
  type ExamPaperStatusState,
} from "@/lib/content/exam-paper-rules";
import {
  groupProblemsByReason,
  primaryProblemReason,
  publicationHasBlockingIssues,
  questionProblemLabel,
} from "@/lib/content/exam-paper-publish-blockers";
import { cn } from "@/utils/cn";
import common from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";

type SubjectOption = { id: string; name: string; isActive: boolean };
type SaveAction = (state: ExamPaperFormState, formData: FormData) => Promise<ExamPaperFormState>;
type StatusAction = (state: ExamPaperStatusState, formData: FormData) => Promise<ExamPaperStatusState>;
type DeleteAction = (state: ExamPaperDeleteState, formData: FormData) => Promise<ExamPaperDeleteState>;

function Field({
  id,
  label,
  error,
  hint,
  wide,
  children,
}: {
  id: keyof ExamPaperDraft;
  label: string;
  error?: string;
  hint?: string;
  wide?: boolean;
  children: (props: { invalid: boolean; describedBy?: string }) => ReactNode;
}) {
  const t = useTranslations("admin.examPapers");
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={wide ? styles.wide : undefined}>
      <label id={`${id}-label`} htmlFor={id} className={common.label}>{label}</label>
      {children({ invalid: Boolean(error), describedBy })}
      {hint ? <p id={hintId} className={styles.hint}>{hint}</p> : null}
      {error ? <p id={errorId} className={common.fieldError}>{t(`fieldErrors.${error}` as "fieldErrors.subjectRequired")}</p> : null}
    </div>
  );
}

function SelectionRuleBuilder({
  paper,
  questions,
  error,
}: {
  paper: ExamPaperDraft;
  questions: { questionId: string; sourceNumber: number | null }[];
  error?: string;
}) {
  const t = useTranslations("admin.examPapers");
  const locale = useLocale();
  const [rule, setRule] = useState(paper.questionSelectionRule);
  const [count, setCount] = useState(paper.selectionCount);
  const [additional, setAdditional] = useState(paper.selectionAdditional);
  const [required, setRequired] = useState(paper.requiredQuestionIds);
  const total = questions.length;
  const remaining = Math.max(total - required.length, 0);
  const numbers = questions.filter((question) => required.includes(question.questionId)).map((question) => String(question.sourceNumber ?? "?"));
  const list = numbers.length ? new Intl.ListFormat(locale, { type: "conjunction" }).format(numbers) : "";
  const issues = selectionRuleIssues({
    questionSelectionRule: rule,
    selectionCount: count,
    selectionAdditional: additional,
    requiredQuestionIds: required,
    paperQuestionIds: questions.map((question) => question.questionId),
  });
  const preview = !total
    ? t("rulePreview.empty")
    : issues.length
      ? t("rulePreview.invalid")
      : rule === "answer_all"
        ? t("rulePreview.all", { total })
        : rule === "answer_any"
          ? t("rulePreview.any", { count: Number(count) || 0, total })
          : rule === "required_plus_any"
            ? t(numbers.length > 1 ? "rulePreview.requiredMany" : "rulePreview.requiredOne", { numbers: list, additional: Number(additional) || 0, remaining })
            : t("rulePreview.unset");

  const errorId = error ? "questionSelectionRule-error" : undefined;

  return (
    <fieldset className={cn(styles.ruleBuilder, styles.wide)}>
      <legend id="questionSelectionRule-label" className={common.label}>{t("fields.questionSelectionRule")}</legend>
      <p id="questionSelectionRule-hint" className={styles.hint}>{t("selectionRuleHint")}</p>
      {questions.map((question) => <input key={question.questionId} type="hidden" name="paperQuestionId" value={question.questionId} />)}
      <AdminSelect
        id="questionSelectionRule"
        labelId="questionSelectionRule-label"
        name="questionSelectionRule"
        value={rule}
        invalid={Boolean(error)}
        describedBy={errorId ?? "questionSelectionRule-hint"}
        onChange={(value) => setRule(value as ExamPaperDraft["questionSelectionRule"])}
        options={[
          { value: "", label: t("selectionRules.unset") },
          { value: "answer_all", label: t("selectionRules.answer_all") },
          { value: "answer_any", label: t("selectionRules.answer_any") },
          { value: "required_plus_any", label: t("selectionRules.required_plus_any") },
        ]}
      />
      <p className={styles.hint} data-testid="theory-source-vs-answer-count">
        {t("theoryCountDistinction", { source: total, answer: Number(count) || 0 })}
      </p>
      {rule === "answer_any" ? (
        <p className={styles.ruleSentence}>
          {t.rich("ruleFields.any", {
            count: () => (
              <CountBox name="selectionCount" value={count} max={total || 1} label={t("ruleFields.countLabel")} onChange={setCount} />
            ),
            total,
          })}
        </p>
      ) : null}
      {rule === "required_plus_any" ? (
        <div className={styles.ruleChoices}>
          <p className={styles.ruleLine}>{t("ruleFields.required")}</p>
          <div className={styles.ruleChips}>
            {required.filter((id) => !questions.some((question) => question.questionId === id)).map((id) => (
              <label key={id} className={styles.ruleChip} data-selected="true">
                <input type="checkbox" name="requiredQuestionId" value={id} checked onChange={() => setRequired((current) => current.filter((item) => item !== id))} />
                {t("ruleFields.removed")}
              </label>
            ))}
            {questions.map((question) => {
              const selected = required.includes(question.questionId);
              return (
                <label key={question.questionId} className={styles.ruleChip} data-selected={selected || undefined}>
                  <input
                    type="checkbox"
                    name="requiredQuestionId"
                    value={question.questionId}
                    checked={selected}
                    onChange={() => setRequired((current) => selected ? current.filter((id) => id !== question.questionId) : [...current, question.questionId])}
                  />
                  {t("questionNumber", { number: question.sourceNumber ?? "?" })}
                </label>
              );
            })}
          </div>
          <p className={styles.ruleSentence}>
            {t.rich("ruleFields.additional", {
              count: () => (
                <CountBox name="selectionAdditional" value={additional} max={Math.max(remaining, 1)} label={t("ruleFields.additionalLabel")} onChange={setAdditional} />
              ),
              remaining,
            })}
          </p>
        </div>
      ) : null}
      <p className={issues.length ? common.fieldError : styles.rulePreview}>{preview}</p>
      {error ? <p id={errorId} className={common.fieldError}>{t("fieldErrors.selectionRuleInvalid")}</p> : null}
    </fieldset>
  );
}

function CountBox({
  name,
  value,
  max,
  label,
  onChange,
}: {
  name: string;
  value: string;
  max: number;
  label: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      name={name}
      className={styles.ruleNumber}
      type="number"
      min={1}
      max={max}
      inputMode="numeric"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      aria-label={label}
    />
  );
}

export function ExamPaperForm({
  action,
  paper,
  subjects,
  cancelHref,
  returnQuery,
  editing,
  published = false,
  questions = [],
}: {
  action: SaveAction;
  paper?: ExamPaperDraft;
  published?: boolean;
  subjects: SubjectOption[];
  cancelHref: string;
  returnQuery?: string;
  editing?: boolean;
  questions?: { questionId: string; sourceNumber: number | null }[];
}) {
  const t = useTranslations("admin.examPapers");
  const locale = useLocale();
  const [state, formAction, pending] = useActionState(action, {});
  const errors = state.fieldErrors ?? {};
  const types = paperTypeChoices(paper?.paperType);
  const countryOptions: { value: string; label: string }[] = COUNTRIES.map((country) => ({ value: country.code, label: displayCountryName(country.code, locale) }));
  if (paper?.countryCode && paper.countryCode !== "REGIONAL" && !countryOptions.some((option) => option.value === paper.countryCode)) {
    countryOptions.push({ value: paper.countryCode, label: displayCountryName(paper.countryCode, locale) });
  }
  if (paper?.countryCode === "REGIONAL") countryOptions.push({ value: "REGIONAL", label: t("regional") });
  const expectedMissing = !paper?.expectedQuestionCount;
  const moreHasValues = Boolean(paper?.countryCode || paper?.paperNumber || paper?.instructions);
  const [moreOpen, setMoreOpen] = useState(moreHasValues);
  const showExpectedOutsideMore = expectedMissing || Boolean(errors.expectedQuestionCount) || paper?.paperType === "theory";

  return (
    <form action={formAction} className={editing ? styles.formBody : styles.panel} noValidate aria-busy={pending}>
      {paper?.id ? <input type="hidden" name="id" value={paper.id} /> : null}
      <input type="hidden" name="examBody" value={paper?.examBody ?? "WAEC"} />
      <input type="hidden" name="examination" value={paper?.examination ?? "WASSCE"} />
      {editing ? <><input type="hidden" name="tab" value="details" /><input type="hidden" name="editing" value="1" /></> : null}
      {returnQuery ? <input type="hidden" name="from" value={returnQuery} /> : null}
      <p className={styles.hint}>{t("draftHint")}</p>
      {state.error ? (
        <div role="alert" className={styles.error}>
          <AlertCircle aria-hidden="true" size={16} /> {t(`errors.${state.error}`)}
        </div>
      ) : null}
      <div className={styles.formGrid}>
        <Field id="subjectId" label={t("fields.subject")} error={errors.subjectId}>
          {({ invalid, describedBy }) => (
            <AdminSelectField
              id="subjectId"
              labelId="subjectId-label"
              name="subjectId"
              defaultValue={paper?.subjectId ?? ""}
              invalid={invalid}
              describedBy={describedBy}
              options={[
                { value: "", label: t("placeholders.subject") },
                ...subjects.map((subject) => ({ value: subject.id, label: subject.name, tag: subject.isActive ? undefined : t("inactive") })),
              ]}
              search={{ label: t("searchSubjects"), noMatches: t("noSubjects") }}
            />
          )}
        </Field>
        <Field id="year" label={t("fields.year")} error={errors.year}>
          {({ invalid, describedBy }) => (
            <input id="year" name="year" type="number" min={1990} max={2100} className={common.input} defaultValue={paper?.year ?? ""} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
          )}
        </Field>
        <Field id="paperType" label={t("fields.paperType")} error={errors.paperType}>
          {({ invalid, describedBy }) => (
            <AdminSelectField
              id="paperType"
              labelId="paperType-label"
              name="paperType"
              defaultValue={paper?.paperType ?? ""}
              invalid={invalid}
              describedBy={describedBy}
              options={[{ value: "", label: t("placeholders.type") }, ...types.map((value) => ({ value, label: t(`types.${value}`) }))]}
            />
          )}
        </Field>
        <Field id="session" label={t("fields.session")} error={errors.session} hint={t("sessionHint")}>
          {({ invalid, describedBy }) => (
            <>
              <AdminSelectField
                id="session"
                labelId="session-label"
                name="session"
                defaultValue={paper?.session ?? ""}
                invalid={invalid}
                describedBy={describedBy}
                options={[
                  { value: "", label: paper?.id ? t("sessionNotConfirmed") : t("placeholders.sessionRequired") },
                  ...EXAM_PAPER_SESSIONS.map((value) => ({ value, label: t(`sessions.${value}`) })),
                ]}
              />
              {published ? (
                <label className={styles.inlineCheck}>
                  <input type="checkbox" name="confirmSessionChange" value="1" data-testid="exam-paper-session-confirm" />{" "}
                  {t("sessionChangeConfirm")}
                </label>
              ) : null}
            </>
          )}
        </Field>
        <Field id="durationMinutes" label={t("fields.duration")} error={errors.durationMinutes}>
          {({ invalid, describedBy }) => {
            const initialDuration = splitDurationMinutes(paper?.durationMinutes);
            return (
              <div className={styles.durationGroup} role="group" aria-labelledby="durationMinutes-label">
                <label className={styles.durationPart} htmlFor="durationHours">
                  <span className={styles.durationUnit}>{t("fields.durationHours")}</span>
                  <input
                    id="durationHours"
                    name="durationHours"
                    type="number"
                    min={0}
                    max={24}
                    step={1}
                    inputMode="numeric"
                    className={common.input}
                    defaultValue={initialDuration.hours}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    data-testid="exam-paper-duration-hours"
                  />
                </label>
                <label className={styles.durationPart} htmlFor="durationMinutesPart">
                  <span className={styles.durationUnit}>{t("fields.durationMinutesPart")}</span>
                  <input
                    id="durationMinutesPart"
                    name="durationMinutesPart"
                    type="number"
                    min={0}
                    max={59}
                    step={1}
                    inputMode="numeric"
                    className={common.input}
                    defaultValue={initialDuration.minutes}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    data-testid="exam-paper-duration-minutes"
                  />
                </label>
              </div>
            );
          }}
        </Field>
        {(paper?.paperType === "mixed" || !paper) ? (
          <>
            <Field
              id="sectionADurationMinutes"
              label={t("fields.sectionADuration")}
              error={errors.sectionADurationMinutes}
              hint={t("fields.sectionDurationHint")}
            >
              {({ invalid, describedBy }) => (
                <input
                  id="sectionADurationMinutes"
                  name="sectionADurationMinutes"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  inputMode="numeric"
                  className={common.input}
                  defaultValue={paper?.sectionADurationMinutes ?? ""}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  data-testid="exam-paper-section-a-duration"
                />
              )}
            </Field>
            <Field
              id="sectionBDurationMinutes"
              label={t("fields.sectionBDuration")}
              error={errors.sectionBDurationMinutes}
            >
              {({ invalid, describedBy }) => (
                <input
                  id="sectionBDurationMinutes"
                  name="sectionBDurationMinutes"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  inputMode="numeric"
                  className={common.input}
                  defaultValue={paper?.sectionBDurationMinutes ?? ""}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  data-testid="exam-paper-section-b-duration"
                />
              )}
            </Field>
          </>
        ) : null}
        {showExpectedOutsideMore ? (
          <Field
            id="expectedQuestionCount"
            label={t("fields.expectedQuestionCount")}
            error={errors.expectedQuestionCount}
            hint={t("expectedQuestionCountHintDetailed", {
              members: questions.length || paper?.expectedQuestionCount || 0,
            })}
          >
            {({ invalid, describedBy }) => (
              <input
                id="expectedQuestionCount"
                name="expectedQuestionCount"
                type="number"
                min={1}
                max={500}
                step={1}
                className={common.input}
                defaultValue={paper?.expectedQuestionCount || (questions.length ? String(questions.length) : "")}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                data-testid="exam-paper-expected-count"
              />
            )}
          </Field>
        ) : null}
        {paper?.paperType === "theory" ? (
          <SelectionRuleBuilder paper={paper} questions={questions} error={errors.questionSelectionRule} />
        ) : null}
        <Field id="instructions" label={t("fields.instructions")} error={errors.instructions} wide>
          {({ invalid, describedBy }) => (
            <textarea
              id="instructions"
              name="instructions"
              className={common.textarea}
              defaultValue={paper?.instructions ?? ""}
              maxLength={4000}
              rows={3}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              data-testid="exam-paper-instructions"
            />
          )}
        </Field>
      </div>
      <details className={styles.more} open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
        <summary>{t("moreOptions")} <ChevronDown aria-hidden="true" size={16} /></summary>
        <div className={styles.formGrid}>
          <Field id="countryCode" label={t("fields.country")} error={errors.countryCode}>
            {({ invalid, describedBy }) => (
              <AdminSelectField
                id="countryCode"
                labelId="countryCode-label"
                name="countryCode"
                defaultValue={paper?.countryCode ?? ""}
                invalid={invalid}
                describedBy={describedBy}
                options={[{ value: "", label: t("unspecified") }, ...countryOptions]}
              />
            )}
          </Field>
          <Field id="paperNumber" label={t("fields.paperNumber")} error={errors.paperNumber}>
            {({ invalid, describedBy }) => (
              <input id="paperNumber" name="paperNumber" className={common.input} defaultValue={paper?.paperNumber ?? ""} maxLength={20} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
            )}
          </Field>
          {!showExpectedOutsideMore ? (
            <Field id="expectedQuestionCount" label={t("fields.expectedQuestionCount")} error={errors.expectedQuestionCount} hint={t("expectedQuestionCountHint")}>
              {({ invalid, describedBy }) => (
                <input
                  id="expectedQuestionCount"
                  name="expectedQuestionCount"
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  className={common.input}
                  defaultValue={paper?.expectedQuestionCount ?? ""}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
          ) : null}
        </div>
      </details>
      <div className={styles.formFoot}>
        <Link href={cancelHref} className={cn(styles.btn, styles.btnSecondary)}>{t("cancel")}</Link>
        <button type="submit" className={cn(styles.btn, styles.btnSecondary)} disabled={pending} aria-busy={pending || undefined}>
          <Save aria-hidden="true" size={16} /> {pending ? t("saving") : paper?.id ? t("save") : t("create")}
        </button>
        <button
          type="submit"
          name="intent"
          value="import"
          className={cn(styles.btn, styles.btnPrimary)}
          disabled={pending}
          aria-busy={pending || undefined}
          data-testid="exam-paper-save-and-import"
        >
          {pending ? t("saving") : t("saveAndImport")}
        </button>
      </div>
    </form>
  );
}

export function BackToPapers({ href }: { href: string }) {
  const t = useTranslations("admin.examPapers");
  return (
    <Link href={href} className={cn(styles.btn, styles.btnSecondary, styles.backButton)}>
      <ArrowLeft aria-hidden="true" size={16} /> {t("title")}
    </Link>
  );
}

const DETAIL_FIELDS: Record<string, string> = {
  year: "year",
  paper_type: "paperType",
  unsupported_paper_type: "paperType",
  duration_minutes: "durationMinutes",
  question_count_mismatch: "expectedQuestionCount",
};

function detailHref(base: string, item: string) {
  const [path, query = ""] = base.split("?");
  const params = new URLSearchParams(query);
  params.set("tab", "details");
  params.set("edit", "1");
  params.delete("show");
  return `${path}?${params.toString()}#${DETAIL_FIELDS[item] ?? "subjectId"}`;
}

function questionsHref(base: string, memberFilter?: "attention", hash = "paper-questions") {
  const [path, query = ""] = base.split("?");
  const params = new URLSearchParams(query);
  params.set("tab", "questions");
  params.delete("edit");
  params.delete("show");
  if (memberFilter) params.set("memberFilter", memberFilter);
  else params.delete("memberFilter");
  return `${path}?${params.toString()}#${hash}`;
}

function memberFixHref(
  base: string,
  problem: { questionId: string; reasons: readonly string[] },
  questionType?: string | null,
) {
  const reasons = problem.reasons ?? [];
  if (reasons.includes("ambiguous_prompt_structure")) {
    return questionsHref(base, "attention", "paper-answers-review");
  }
  if (questionType === "theory" || reasons.some((r) =>
    r === "missing_model_answer" ||
    r === "missing_marking_points" ||
    r === "answer_unconfirmed" ||
    r === "unusable_prompt"
  )) {
    return questionsHref(base, "attention", `paper-answer-${problem.questionId}`);
  }
  return questionsHref(base, "attention", `question-${problem.questionId}`);
}

function StatusFields({ paper, tab, editing, returnQuery }: { paper: ExamPaperRecord; tab: string; editing: boolean; returnQuery?: string }) {
  return (
    <>
      <input type="hidden" name="id" value={paper.id} />
      <input type="hidden" name="fromStatus" value={paper.status} />
      <input type="hidden" name="tab" value={tab} />
      {editing ? <input type="hidden" name="editing" value="1" /> : null}
      {returnQuery ? <input type="hidden" name="from" value={returnQuery} /> : null}
    </>
  );
}

export function ExamPaperHeader({
  title,
  backHref,
  paper,
  publishPermission,
  canEdit,
  canDeletePaper = canEdit,
  returnQuery,
  tab,
  editing,
  pageHref,
  statusAction,
  deleteAction: _deleteAction,
}: {
  title: string;
  backHref: string;
  paper: ExamPaperRecord;
  publishPermission: boolean;
  canEdit: boolean;
  canDeletePaper?: boolean;
  returnQuery?: string;
  tab: "questions" | "details";
  editing: boolean;
  pageHref: string;
  statusAction: StatusAction;
  deleteAction: DeleteAction;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [orderChanges, setOrderChanges] = useState<OrderRepairChange[] | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderPending, startOrder] = useTransition();
  const [statusState, statusForm, statusPending] = useActionState(async (previous: ExamPaperStatusState, formData: FormData) => {
    const result = await statusAction(previous, formData);
    if (result.error === "notReady" || result.error === "notPublishable") setIssuesOpen(true);
    if (result.error) setConfirmOpen(false);
    return result;
  }, {});
  const formId = useId();
  const issuesId = useId();
  const readiness: ExamPaperReadiness = paper.readiness;
  const publication = paper.publication;
  const memberById = new Map(paper.members.map((member) => [member.questionId, member]));
  const checks: { key: string; message: string; href?: string; action?: string }[] = [];
  for (const field of publication.missingDetails) {
    const isDuration = field === "duration_minutes";
    checks.push({
      key: field,
      message: t(`readiness.${field}` as "readiness.year"),
      href: detailHref(pageHref, field),
      action: isDuration ? t("setTimeAllowed") : t("editDetails"),
    });
  }
  for (const issue of publication.paperIssues) {
    if (issue === "confirm_questions") continue;
    if (issue === "question_count_mismatch") {
      checks.push({
        key: issue,
        message: t("expectedVsAdded", { expected: publication.expectedQuestionCount ?? 0, count: publication.memberCount }),
        href: detailHref(pageHref, issue),
        action: t("editExpectedCount"),
      });
    } else if (issue === "no_questions") {
      checks.push({ key: issue, message: t("readiness.no_questions"), href: questionsHref(pageHref), action: t("addQuestions") });
    } else if (issue === "display_order_gaps") {
      checks.push({ key: issue, message: t("readiness.display_order_gaps"), action: t("reviewOrder") });
    } else {
      checks.push({
        key: issue,
        message: t(`readiness.${issue}` as "readiness.year"),
        href: issue.startsWith("selection_") || issue === "unsupported_selection_rule" ? detailHref(pageHref, issue) : undefined,
        action: issue.startsWith("selection_") || issue === "unsupported_selection_rule" ? t("editDetails") : undefined,
      });
    }
  }

  useEffect(() => {
    if (!orderOpen) return;
    setOrderError(null);
    startOrder(async () => {
      const result = await previewExamPaperOrderRepairAction(paper.id);
      if ("error" in result) {
        setOrderError(t(`orderRepair.errors.${result.error}`));
        setOrderChanges([]);
        return;
      }
      setOrderChanges(result.changes);
    });
  }, [orderOpen, paper.id, t]);

  if (publication.problems.length) {
    checks.push({
      key: "attention-summary",
      message: t("questionsNeedAttention", {
        count: publication.problems.length,
        total: publication.memberCount,
      }),
      href: questionsHref(pageHref, "attention"),
      action: t("reviewQuestions"),
    });
    const grouped = groupProblemsByReason(publication.problems);
    for (const [reasonCode, items] of grouped) {
      const reasonLabel = t(`questionReasons.${reasonCode}` as "questionReasons.correct_option");
      checks.push({
        key: `reason-${reasonCode}`,
        message: t("blockerReasonGroup", { reason: reasonLabel, count: items.length }),
        href: questionsHref(pageHref, "attention"),
        action: t("reviewQuestions"),
      });
      for (const problem of items.slice(0, 8)) {
        const member = memberById.get(problem.questionId);
        const label = questionProblemLabel(problem);
        const typeKey = member?.questionType === "theory" ? "theory" : member?.questionType === "objective" ? "objective" : null;
        const typeLabel = typeKey ? t(`types.${typeKey}`) : t("question");
        const primary = primaryProblemReason(problem.reasons);
        checks.push({
          key: `q-${problem.questionId}-${primary}`,
          message: t("blockerQuestionLine", {
            label,
            type: typeLabel,
            reason: t(`questionReasons.${primary}` as "questionReasons.correct_option"),
          }),
          href: memberFixHref(pageHref, problem, member?.questionType ?? null),
          action: t("fixQuestion", { label }),
        });
      }
      if (items.length > 8) {
        checks.push({
          key: `reason-more-${reasonCode}`,
          message: t("blockerReasonMore", { count: items.length - 8 }),
          href: questionsHref(pageHref, "attention"),
          action: t("reviewQuestions"),
        });
      }
    }
  }
  const draftCount = publication.draftQuestionIds.length;
  const needsConfirm =
    paper.paperType !== "theory" &&
    !publicationHasBlockingIssues(publication) &&
    publication.paperIssues.includes("confirm_questions");
  const history = Boolean(paper.firstPublishedAt || paper.lastPublishedAt);
  // "referenced" used to block when imports pointed at the paper; draft reset clears exclusive imports.
  // Still block published/archived here; hard non-import refs are re-checked in the draft-reset preview.
  const deleteBlocked =
    readiness.deleteBlocker === "published" ||
    readiness.deleteBlocker === "archived" ||
    paper.status !== "draft";
  const canDelete = Boolean(canDeletePaper) && !deleteBlocked && (!history || publishPermission);
  const deleteHint =
    readiness.deleteBlocker === "published" || paper.status === "published" ? t("deleteWithdrawFirst")
    : readiness.deleteBlocker === "archived" || paper.status === "archived" ? t("deleteArchived")
    : !canDelete ? t("deleteNeedsPublish")
    : t("deleteMenuHint");

  const menuItems: ActionMenuItem[] = [];
  if (canDeletePaper && paper.status !== "archived") {
    menuItems.push({
      key: "archive",
      label: t("archive"),
      icon: <Archive aria-hidden="true" size={16} />,
      disabled: statusPending || (paper.status === "published" && !publishPermission),
      submit: { form: formId, name: "status", value: "archived" },
    });
  }
  if (canDeletePaper) {
    menuItems.push({
      key: "delete",
      label: t("deletePaper"),
      hint: deleteHint,
      icon: <Trash2 aria-hidden="true" size={16} />,
      tone: "danger",
      disabled: !canDelete,
      onSelect: () => setDeleteOpen(true),
    });
  }

  const publishButton = (
    <button
      type={needsConfirm ? "button" : "submit"}
      form={needsConfirm ? undefined : formId}
      name={needsConfirm ? undefined : "status"}
      value={needsConfirm ? undefined : "published"}
      className={cn(styles.btn, styles.btnPrimary)}
      disabled={!publishPermission || statusPending}
      aria-busy={statusPending || undefined}
      onClick={needsConfirm ? () => setConfirmOpen(true) : undefined}
    >
      <Check aria-hidden="true" size={16} /> {t("publish")}
    </button>
  );

  const showNotice = canEdit && paper.status === "draft" && (checks.length > 0 || draftCount > 0);

  return (
    <header className={styles.head}>
      <BackToPapers href={backHref} />
      <div className={styles.headRow}>
        <div className={styles.headTitle}>
          <h1 className={dash.dashTitle}>{title}</h1>
          <span className={styles.statusBadge} data-status={paper.status}>{t(`statuses.${paper.status}`)}</span>
        </div>
        {canEdit ? (
          <div className={styles.headActions}>
            <form id={formId} action={statusForm} hidden>
              <StatusFields paper={paper} tab={tab} editing={editing} returnQuery={returnQuery} />
            </form>
            {paper.status === "draft" ? publishButton : null}
            {paper.status === "published" ? (
              <button type="submit" form={formId} name="status" value="draft" className={cn(styles.btn, styles.btnSecondary)} disabled={!publishPermission || statusPending}>
                <Undo2 aria-hidden="true" size={16} /> {t("withdraw")}
              </button>
            ) : null}
            {canDeletePaper && paper.status === "archived" ? (
              <button type="submit" form={formId} name="status" value="draft" className={cn(styles.btn, styles.btnSecondary)} disabled={statusPending}>
                <RotateCcw aria-hidden="true" size={16} /> {t("restoreDraft")}
              </button>
            ) : null}
            {menuItems.length ? (
              <ActionMenu label={t("moreActions")} trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>} items={menuItems} />
            ) : null}
          </div>
        ) : null}
      </div>
      {statusState.error && (statusState.error !== "notReady" || !checks.length || Boolean(statusState.blockers?.length)) ? (
        <div className={cn(common.banner, common.bannerError)} role="alert" data-testid="paper-publish-error">
          <div>
            <AlertCircle aria-hidden="true" size={16} />{" "}
            <span>{t(`statusErrors.${statusState.error}`)}</span>
            {statusState.detail && !/^\s*[{[]/.test(statusState.detail) ? <span> — {statusState.detail}</span> : null}
          </div>
          {statusState.blockers?.length ? (
            <ul className={styles.issues} data-testid="paper-publish-blockers">
              {statusState.blockers.map((blocker, idx) => (
                <li key={`${blocker.questionId ?? blocker.reasonCode ?? "issue"}-${idx}`}>
                  <span>{blocker.reason}</span>
                  {blocker.href ? (
                    <>
                      {" "}
                      <a href={blocker.href}>
                        {blocker.kind === "detail" || (!blocker.questionId && !blocker.questionLabel)
                          ? t("editDetails")
                          : t("fixQuestion", { label: blocker.questionLabel ?? "question" })}
                      </a>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {showNotice ? (
        <div className={styles.notice} data-tone={checks.length ? undefined : "info"} data-alert={statusState.error === "notReady" || statusState.error === "notPublishable" || undefined}>
          <div className={styles.noticeRow}>
            {checks.length ? <AlertCircle aria-hidden="true" size={16} /> : <FileCheck2 aria-hidden="true" size={16} />}
            <span role={statusState.error ? "alert" : undefined}>
              {publication.problems.length
                ? t("questionsNeedAttention", { count: publication.problems.length, total: publication.memberCount })
                : checks.length
                  ? t("checksToComplete", { count: checks.length })
                  : t("draftsAwaitingPublication", { count: draftCount })}
            </span>
            {checks.length ? (
              <DetailsToggle
                open={issuesOpen}
                controls={issuesId}
                showLabel={t("showDetails")}
                hideLabel={t("hideDetails")}
                onToggle={() => setIssuesOpen((open) => !open)}
              />
            ) : null}
          </div>
          {checks.length ? (
            <ul id={issuesId} className={styles.issues} hidden={!issuesOpen}>
              {checks.map((check) => (
                <li key={check.key}>
                  <span>{check.message}</span>
                  {check.key === "display_order_gaps" && check.action ? (
                    <button type="button" className={styles.linkButton} onClick={() => setOrderOpen(true)}>
                      {check.action}
                    </button>
                  ) : check.href ? (
                    <a href={check.href}>{check.action}</a>
                  ) : null}
                </li>
              ))}
              {draftCount ? <li><span>{t("draftsAwaitingPublication", { count: draftCount })}</span></li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}

      <AdminDialog
        open={orderOpen}
        title={t("orderRepair.title")}
        description={t("orderRepair.lede")}
        onClose={() => {
          if (!orderPending) setOrderOpen(false);
        }}
      >
        <div className={styles.dialogStack}>
          {orderPending && !orderChanges ? <p className={styles.meta}>{t("orderRepair.loading")}</p> : null}
          {orderError ? (
            <p className={styles.error} role="alert">
              {orderError}
            </p>
          ) : null}
          {orderChanges?.length === 0 ? <p className={styles.meta}>{t("orderRepair.notNeeded")}</p> : null}
          {orderChanges && orderChanges.length > 0 ? (
            <ul className={styles.memberReasons} data-testid="order-repair-preview">
              {orderChanges.slice(0, 12).map((change) => (
                <li key={change.questionId}>
                  {t("orderRepair.change", {
                    kind: change.kind,
                    source: change.sourceNumber ?? "?",
                    from: change.from,
                    to: change.to,
                  })}
                </li>
              ))}
              {orderChanges.length > 12 ? <li>{t("orderRepair.more", { count: orderChanges.length - 12 })}</li> : null}
            </ul>
          ) : null}
          <div className={styles.dialogFoot}>
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={orderPending} onClick={() => setOrderOpen(false)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={orderPending || !orderChanges?.length}
              data-testid="order-repair-apply"
              onClick={() => {
                setOrderError(null);
                startOrder(async () => {
                  const result = await applyExamPaperOrderRepairAction(paper.id);
                  if ("error" in result) {
                    setOrderError(t(`orderRepair.errors.${result.error}`));
                    return;
                  }
                  setOrderOpen(false);
                  router.refresh();
                });
              }}
            >
              {orderPending ? t("saving") : t("orderRepair.apply")}
            </button>
          </div>
        </div>
      </AdminDialog>

      <AdminDialog open={confirmOpen} title={t("publishConfirmTitle")} description={t("publishConfirmBody")} onClose={() => setConfirmOpen(false)}>
        <form action={statusForm} className={styles.dialogFoot}>
          <StatusFields paper={paper} tab={tab} editing={editing} returnQuery={returnQuery} />
          <input type="hidden" name="confirmQuestions" value="true" />
          <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => setConfirmOpen(false)}>{t("cancel")}</button>
          <button type="submit" name="status" value="published" className={cn(styles.btn, styles.btnPrimary)} disabled={statusPending} aria-busy={statusPending || undefined}>
            <Check aria-hidden="true" size={16} /> {t("publishConfirmAction")}
          </button>
        </form>
      </AdminDialog>

      <DraftResetDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onSuccess={(result) => {
          try {
            sessionStorage.setItem("eps.examPaperDeletedFlash", JSON.stringify(result.counts));
          } catch {
            /* private mode */
          }
          router.push(backHref);
        }}
        mode="paper"
        paperId={paper.id}
      />
    </header>
  );
}
