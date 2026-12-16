"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

import { RichContent, RichInline } from "@/components/content/rich-content";
import { RichSourceEditor } from "@/components/content/rich-source-editor";
import { AdminSelect } from "@/components/admin/content/admin-select";
import { QuestionFiguresField } from "@/components/admin/content/question-figures";
import { QuestionPreview } from "@/components/admin/content/question-preview";
import { useEpsAssetUrls } from "@/components/admin/content/use-eps-asset-urls";
import { previewQuestionAssetTexts, stripQuestionFigureLines, withPreservedQuestionFigures } from "@/lib/content/eps-assets";
import {
  QUESTION_LIMITS,
  optionLetter,
  parseDifficulty,
  totalMarks,
  type QuestionDifficultyChoice,
  type QuestionDraft,
  type QuestionFieldErrors,
  type QuestionKind,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

const GUIDE: { code: string; block?: boolean }[] = [
  { code: "**bold** and *italic*" },
  { code: "- first point\n- second point", block: true },
  { code: "1. step one\n2. step two", block: true },
  { code: "\\(x^2 + y_1 = 10\\)" },
  { code: "\\(\\frac{3}{4}\\) and \\(\\sqrt{16} = 4\\)" },
  { code: "\\(90^\\circ\\), \\(\\pi r^2\\), \\(6 \\times 7 \\div 2\\), \\(a \\leq b\\)" },
  { code: "\\[ x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} \\]", block: true },
];

/** The draft and its field errors, owned by the single editor or by one entry of the batch workspace. */
export type DraftBinding = {
  draft: QuestionDraft;
  setDraft: Dispatch<SetStateAction<QuestionDraft>>;
  errors: QuestionFieldErrors;
  setErrors: Dispatch<SetStateAction<QuestionFieldErrors>>;
};

function draftActions({ setDraft, errors, setErrors }: DraftBinding) {
  const clear = (...keys: string[]) => {
    if (keys.some((key) => errors[key])) {
      setErrors((current) => {
        const next = { ...current };
        for (const key of keys) delete next[key];
        return next;
      });
    }
  };
  return {
    clear,
    update: (patch: Partial<QuestionDraft>, ...keys: string[]) => {
      setDraft((current) => ({ ...current, ...patch }));
      clear(...keys);
    },
    setOption: (index: number, text: string) => {
      setDraft((current) => ({ ...current, options: current.options.map((option, i) => (i === index ? text : option)) }));
      clear(`option-${index}`, "options", "correctOption");
    },
    removeOption: (index: number) => {
      setDraft((current) => ({
        ...current,
        options: current.options.filter((_, i) => i !== index),
        correctIndex: current.correctIndex === index ? -1 : current.correctIndex > index ? current.correctIndex - 1 : current.correctIndex,
      }));
      setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith("option-"))));
    },
    setPoint: (index: number, patch: Partial<QuestionDraft["points"][number]>) => {
      setDraft((current) => ({ ...current, points: current.points.map((point, i) => (i === index ? { ...point, ...patch } : point)) }));
      clear(`pointText-${index}`, `pointMarks-${index}`, "points");
    },
    removePoint: (index: number) => {
      setDraft((current) => ({ ...current, points: current.points.filter((_, i) => i !== index) }));
      setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith("point"))));
    },
  };
}

export function useFieldError(errors: QuestionFieldErrors) {
  const tf = useTranslations("admin.questionBank.fieldErrors");
  return (key: string) => (errors[key] ? tf(errors[key]!) : undefined);
}

/** Type, subject, topic, difficulty, year and source. */
export function QuestionSetupFields({
  binding,
  subjects,
  topics,
  typeLocked,
  unreviewedDifficulty = "",
  headingId = "q-setup",
}: {
  binding: DraftBinding;
  subjects: QuestionSubjectOption[];
  topics: QuestionTopicOption[];
  typeLocked: boolean;
  /** The saved classification when it has not been reviewed yet. */
  unreviewedDifficulty?: QuestionDifficultyChoice;
  headingId?: string;
}) {
  const t = useTranslations("admin.questionBank.editor");
  const { draft } = binding;
  const { update } = draftActions(binding);
  const fieldError = useFieldError(binding.errors);
  const subjectTopics = useMemo(() => topics.filter((topic) => topic.subjectId === draft.subjectId), [topics, draft.subjectId]);
  const search = { label: t("searchList"), noMatches: t("noListMatches") };
  const confirmable = Boolean(unreviewedDifficulty) && draft.difficulty === unreviewedDifficulty;
  const difficultyHint = !draft.difficulty
    ? t("difficultyUnclassifiedHint")
    : confirmable
      ? draft.confirmDifficulty
        ? t("difficultyConfirmedHint")
        : t("difficultyUnreviewedHint")
      : undefined;

  return (
    <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby={headingId}>
      <SectionHeading id={headingId} title={t("setupTitle")} description={t("setupHint")} />

      <fieldset className={styles.segmented} disabled={typeLocked}>
        <legend>{t("labels.questionType")}</legend>
        {(["objective", "theory"] as QuestionKind[]).map((kind) => (
          <label key={kind} className={styles.segment}>
            <input
              type="radio"
              name={typeLocked ? undefined : "questionType"}
              value={kind}
              checked={draft.questionType === kind}
              onChange={() => update({ questionType: kind })}
            />
            <span>{kind === "objective" ? t("typeObjective") : t("typeTheory")}</span>
          </label>
        ))}
      </fieldset>
      {typeLocked ? <p className={c.hint}>{t("typeLocked")}</p> : null}

      <div className={styles.grid2}>
        <Field id="subjectId" label={t("labels.subjectId")} error={fieldError("subjectId")} required>
          {(aria) => (
            <AdminSelect
              id="subjectId"
              labelId="subjectId-label"
              name="subjectId"
              value={draft.subjectId}
              invalid={Boolean(aria["aria-invalid"])}
              describedBy={aria["aria-describedby"]}
              search={search}
              onChange={(subjectId) => {
                const keep = topics.some((topic) => topic.id === draft.topicId && topic.subjectId === subjectId);
                update({ subjectId, topicId: keep ? draft.topicId : "" }, "subjectId", "topicId");
              }}
              options={[
                { value: "", label: t("subjectPlaceholder") },
                ...subjects.map((subject) => ({ value: subject.id, label: subject.name, tag: subject.isActive ? undefined : t("inactiveTag") })),
              ]}
            />
          )}
        </Field>
        <Field
          id="topicId"
          label={t("labels.topicId")}
          error={fieldError("topicId")}
          hint={draft.subjectId && subjectTopics.length === 0 ? t("noTopics") : t("topicHint")}
          optional
        >
          {(aria) => (
            <AdminSelect
              id="topicId"
              labelId="topicId-label"
              name="topicId"
              value={draft.topicId}
              disabled={!draft.subjectId}
              invalid={Boolean(aria["aria-invalid"])}
              describedBy={aria["aria-describedby"]}
              search={search}
              onChange={(topicId) => update({ topicId }, "topicId")}
              options={[
                { value: "", label: draft.subjectId ? t("topicPlaceholder") : t("topicNeedsSubject") },
                ...subjectTopics.map((topic) => ({ value: topic.id, label: topic.name, tag: topic.isActive ? undefined : t("inactiveTag") })),
              ]}
            />
          )}
        </Field>
      </div>

      <div className={styles.grid3}>
        <Field id="difficulty" label={t("labels.difficulty")} hint={difficultyHint}>
          {(aria) => (
            <>
              <AdminSelect
                id="difficulty"
                labelId="difficulty-label"
                name="difficulty"
                allValue={null}
                value={draft.difficulty}
                describedBy={aria["aria-describedby"]}
                onChange={(difficulty) => update({ difficulty: parseDifficulty(difficulty), confirmDifficulty: false })}
                options={[
                  { value: "", label: t("difficultyUnclassified") },
                  { value: "easy", label: t("difficultyEasy") },
                  { value: "medium", label: t("difficultyMedium") },
                  { value: "hard", label: t("difficultyHard") },
                ]}
              />
              {confirmable ? (
                <label className={styles.previewToggle}>
                  <input
                    type="checkbox"
                    name="confirmDifficulty"
                    value="true"
                    checked={Boolean(draft.confirmDifficulty)}
                    onChange={(event) => update({ confirmDifficulty: event.target.checked })}
                  />
                  {t("difficultyConfirm")}
                </label>
              ) : null}
            </>
          )}
        </Field>
        <Field id="year" label={t("labels.year")} error={fieldError("year")} optional>
          {(aria) => (
            <input
              id="year"
              name="year"
              className={c.input}
              inputMode="numeric"
              maxLength={4}
              autoComplete="off"
              value={draft.year}
              onChange={(event) => update({ year: event.target.value }, "year")}
              {...aria}
            />
          )}
        </Field>
        <Field id="source" label={t("labels.source")} error={fieldError("source")} hint={t("sourceHint")} optional>
          {(aria) => (
            <input
              id="source"
              name="source"
              className={c.input}
              maxLength={QUESTION_LIMITS.source}
              autoComplete="off"
              value={draft.source}
              onChange={(event) => update({ source: event.target.value }, "source")}
              {...aria}
            />
          )}
        </Field>
      </div>
    </section>
  );
}

/** Question text, then options + explanation (objective) or model answer + marking points (theory). */
export function QuestionContentFields({
  binding,
  assetNamespace,
}: {
  binding: DraftBinding;
  /** Stable UUID used for editor figure uploads into `question-imports`. */
  assetNamespace: string;
}) {
  const t = useTranslations("admin.questionBank.editor");
  const tf = useTranslations("admin.questionBank.fieldErrors");
  const { draft, errors } = binding;
  const { update, setOption, removeOption, setPoint, removePoint } = draftActions(binding);
  const fieldError = useFieldError(errors);
  const objective = draft.questionType === "objective";

  return (
    <>
      <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby="q-text">
        <SectionHeading id="q-text" title={t("questionTitle")} description={t("questionHint")} />
        <Field id="questionText" label={t("labels.questionText")} error={fieldError("questionText")} required>
          {(aria) => (
            <>
              {/* Visible body omits figure markers; hidden field keeps eps-asset lines for save. */}
              <input type="hidden" name="questionText" value={draft.questionText} />
              <RichSourceEditor
                id="questionText"
                className={cn(c.textarea, styles.textareaTall)}
                maxLength={QUESTION_LIMITS.text}
                value={stripQuestionFigureLines(draft.questionText)}
                brokenLabel={t("tableBroken")}
                headingLabel={t("tableHeading")}
                onChange={(next) =>
                  update({ questionText: withPreservedQuestionFigures(draft.questionText, next) }, "questionText")
                }
                aria={aria}
              />
            </>
          )}
        </Field>
        <QuestionFiguresField draft={draft} assetNamespace={assetNamespace} onChange={(patch) => update(patch, "questionText", "explanation", "modelAnswer")} />
        <details className={styles.guide}>
          <summary>{t("guideTitle")}</summary>
          <div className={styles.guideBody}>
            <p className={styles.previewNote}>{t("guideIntro")}</p>
            {GUIDE.map((row) => (
              <div key={row.code} className={styles.guideRow}>
                <code>{row.code}</code>
                {row.block ? <RichContent source={row.code} /> : <RichInline source={row.code} />}
              </div>
            ))}
          </div>
        </details>
      </section>

      {objective ? (
        <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby="q-options">
          <SectionHeading id="q-options" title={t("optionsTitle")} description={t("optionsHint")} />
          {errors.options ? <p className={styles.groupError}>{tf(errors.options)}</p> : null}
          {errors.correctOption ? (
            <p id="correct-error" className={styles.groupError}>
              {tf(errors.correctOption)}
            </p>
          ) : null}
          <fieldset className={styles.plainFieldset} aria-describedby={errors.correctOption ? "correct-error" : undefined}>
            <legend className={styles.sr}>{t("correctLegend")}</legend>
            <ul className={styles.rowList}>
              {draft.options.map((option, index) => {
                const letter = optionLetter(index);
                const correct = draft.correctIndex === index;
                const error = fieldError(`option-${index}`);
                return (
                  <li key={index} className={styles.optionRow} data-correct={correct || undefined} data-invalid={error ? "true" : undefined}>
                    <label className={styles.correctPick}>
                      <input
                        id={`correct-${index}`}
                        type="radio"
                        name="correctOption"
                        value={index}
                        checked={correct}
                        onChange={() => update({ correctIndex: index }, "correctOption")}
                      />
                      <span className={styles.letter} aria-hidden="true">
                        {letter}
                      </span>
                      <span className={styles.sr}>{t("markCorrect", { letter })}</span>
                      {correct ? (
                        <span className={styles.correctText} aria-hidden="true">
                          {t("correctShort")}
                        </span>
                      ) : null}
                    </label>
                    <div className={styles.rowField}>
                      <label htmlFor={`option-${index}`} className={styles.sr}>
                        {t("optionLabel", { letter })}
                      </label>
                      <input
                        id={`option-${index}`}
                        name={`option-${index}`}
                        className={c.input}
                        maxLength={QUESTION_LIMITS.option}
                        autoComplete="off"
                        placeholder={t("optionPlaceholder", { letter })}
                        value={option}
                        onChange={(event) => setOption(index, event.target.value)}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `option-${index}-error` : undefined}
                      />
                      {error ? (
                        <p id={`option-${index}-error`} className={c.fieldError}>
                          {error}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className={styles.iconButton}
                      onClick={() => removeOption(index)}
                      disabled={draft.options.length <= QUESTION_LIMITS.minOptions}
                      aria-label={t("removeOption", { letter })}
                    >
                      <Trash2 aria-hidden="true" size={17} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <div className={styles.rowFooter}>
            <button
              type="button"
              className={c.buttonSecondary}
              onClick={() => update({ options: [...draft.options, ""] }, "options")}
              disabled={draft.options.length >= QUESTION_LIMITS.maxOptions}
            >
              <Plus aria-hidden="true" size={17} />
              {t("addOption")}
            </button>
            <span className={c.hint}>{t("optionLimit", { max: QUESTION_LIMITS.maxOptions })}</span>
          </div>

          <Field id="explanation" label={t("labels.explanation")} error={fieldError("explanation")} hint={t("explanationHint")} requiredToPublish>
            {(aria) => (
              <>
                <input type="hidden" name="explanation" value={draft.explanation} />
                <RichSourceEditor
                  id="explanation"
                  className={c.textarea}
                  maxLength={QUESTION_LIMITS.explanation}
                  value={stripQuestionFigureLines(draft.explanation)}
                  brokenLabel={t("tableBroken")}
                  headingLabel={t("tableHeading")}
                  onChange={(next) =>
                    update({ explanation: withPreservedQuestionFigures(draft.explanation, next) }, "explanation")
                  }
                  aria={aria}
                />
              </>
            )}
          </Field>
        </section>
      ) : (
        <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby="q-marking">
          <SectionHeading id="q-marking" title={t("markingTitle")} description={t("markingHint")} />
          <Field id="modelAnswer" label={t("labels.modelAnswer")} error={fieldError("modelAnswer")} hint={t("modelAnswerHint")} requiredToPublish>
            {(aria) => (
              <>
                <input type="hidden" name="modelAnswer" value={draft.modelAnswer} />
                <RichSourceEditor
                  id="modelAnswer"
                  className={cn(c.textarea, styles.textareaTall)}
                  maxLength={QUESTION_LIMITS.modelAnswer}
                  value={stripQuestionFigureLines(draft.modelAnswer)}
                  brokenLabel={t("tableBroken")}
                  headingLabel={t("tableHeading")}
                  onChange={(next) =>
                    update({ modelAnswer: withPreservedQuestionFigures(draft.modelAnswer, next) }, "modelAnswer")
                  }
                  aria={aria}
                />
              </>
            )}
          </Field>

          <div className={styles.sectionHeading}>
            <h3 className={c.label}>{t("labels.points")}</h3>
            <p>{t("pointsHint")}</p>
          </div>
          {errors.points ? <p className={styles.groupError}>{tf(errors.points)}</p> : null}
          <ul className={styles.rowList}>
            {draft.points.map((point, index) => {
              const textError = fieldError(`pointText-${index}`);
              const marksError = fieldError(`pointMarks-${index}`);
              return (
                <li key={index} className={styles.pointRow} data-invalid={textError || marksError ? "true" : undefined}>
                  <div className={styles.rowField}>
                    <label htmlFor={`pointText-${index}`} className={c.label}>
                      {t("pointLabel", { number: index + 1 })}
                    </label>
                    <input
                      id={`pointText-${index}`}
                      name={`pointText-${index}`}
                      className={c.input}
                      maxLength={QUESTION_LIMITS.point}
                      autoComplete="off"
                      value={point.text}
                      onChange={(event) => setPoint(index, { text: event.target.value })}
                      aria-invalid={textError ? true : undefined}
                      aria-describedby={textError ? `pointText-${index}-error` : undefined}
                    />
                    {textError ? (
                      <p id={`pointText-${index}-error`} className={c.fieldError}>
                        {textError}
                      </p>
                    ) : null}
                  </div>
                  <div className={cn(styles.rowField, styles.marksField)}>
                    <label htmlFor={`pointMarks-${index}`} className={c.label}>
                      {t("marksLabel")}
                    </label>
                    <input
                      id={`pointMarks-${index}`}
                      name={`pointMarks-${index}`}
                      className={c.input}
                      inputMode="decimal"
                      autoComplete="off"
                      value={point.marks}
                      onChange={(event) => setPoint(index, { marks: event.target.value })}
                      aria-invalid={marksError ? true : undefined}
                      aria-describedby={marksError ? `pointMarks-${index}-error` : undefined}
                    />
                    {marksError ? (
                      <p id={`pointMarks-${index}-error`} className={c.fieldError}>
                        {marksError}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={cn(styles.iconButton, styles.pointRemove)}
                    onClick={() => removePoint(index)}
                    disabled={draft.points.length <= 1}
                    aria-label={t("removePoint", { number: index + 1 })}
                  >
                    <Trash2 aria-hidden="true" size={17} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className={styles.rowFooter}>
            <button
              type="button"
              className={c.buttonSecondary}
              onClick={() => update({ points: [...draft.points, { text: "", marks: "1" }] }, "points")}
              disabled={draft.points.length >= QUESTION_LIMITS.maxPoints}
            >
              <Plus aria-hidden="true" size={17} />
              {t("addPoint")}
            </button>
            <span className={styles.totalMarks} aria-live="polite">
              {t("totalMarks", { count: totalMarks(draft.points.filter((point) => point.text.trim()).map((point) => ({ marks: Number(point.marks) || 0 }))) })}
            </span>
          </div>
        </section>
      )}
    </>
  );
}

/** Student preview of the draft, with the answers toggle. */
export function QuestionPreviewPanel({ draft, subjects, topics }: { draft: QuestionDraft; subjects: QuestionSubjectOption[]; topics: QuestionTopicOption[] }) {
  const t = useTranslations("admin.questionBank.editor");
  const [showAnswers, setShowAnswers] = useState(true);
  const subjectName = subjects.find((subject) => subject.id === draft.subjectId)?.name ?? "";
  const topicName = draft.subjectId && !draft.topicId ? t("noTopic") : (topics.find((topic) => topic.id === draft.topicId)?.name ?? "");
  const resolveAssetUrl = useEpsAssetUrls(...previewQuestionAssetTexts(draft));
  return (
    <aside className={styles.previewPane} aria-labelledby="q-preview">
      <section className={cn(dash.card, dash.panel, styles.sectionCard)}>
        <div className={styles.previewHead}>
          <h2 id="q-preview" className={dash.sectionTitle}>
            {t("previewTitle")}
          </h2>
          <label className={styles.previewToggle}>
            <input type="checkbox" checked={showAnswers} onChange={(event) => setShowAnswers(event.target.checked)} />
            {t("showAnswers")}
          </label>
        </div>
        <QuestionPreview question={draft} subjectName={subjectName} topicName={topicName} showAnswers={showAnswers} resolveAssetUrl={resolveAssetUrl} />
        <p className={styles.previewNote}>{t("previewNote")}</p>
      </section>
    </aside>
  );
}

/** Field keys in reading order, for error summaries. */
export function fieldLabel(t: ReturnType<typeof useTranslations<"admin.questionBank.editor">>, key: string): string {
  const match = /^(option|pointText|pointMarks)-(\d+)$/.exec(key);
  if (match) {
    const index = Number(match[2]);
    if (match[1] === "option") return t("optionLabel", { letter: optionLetter(index) });
    return match[1] === "pointText" ? t("pointLabel", { number: index + 1 }) : t("pointMarksLabel", { number: index + 1 });
  }
  return t(`labels.${key}` as "labels.subjectId");
}

export const fieldTarget = (key: string) => (key === "options" ? "option-0" : key === "points" ? "pointText-0" : key === "correctOption" ? "correct-0" : key);

/** Moves focus to a field; AdminSelect triggers are buttons with the field id. */
export function focusField(key: string) {
  document.getElementById(fieldTarget(key))?.focus();
}

export function SectionHeading({ id, title, description }: { id: string; title: string; description: string }) {
  return (
    <div className={styles.sectionHeading}>
      <h2 id={id}>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

type AriaProps = { "aria-describedby"?: string; "aria-invalid"?: true; "aria-required"?: true };

function Field({
  id,
  label,
  hint,
  error,
  required,
  optional,
  requiredToPublish,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  optional?: boolean;
  requiredToPublish?: boolean;
  children: (aria: AriaProps) => ReactNode;
}) {
  const t = useTranslations("admin.questionBank.editor");
  const describedBy = [error ? `${id}-error` : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label id={`${id}-label`} htmlFor={id} className={c.label}>
        {label}
        {required ? (
          <span className={c.requiredMark}>
            <span aria-hidden="true"> *</span>
            <span className="sr-only"> ({t("required")})</span>
          </span>
        ) : optional ? (
          <span className={c.optional}> ({t("optional")})</span>
        ) : requiredToPublish ? (
          <span className={c.optional}> ({t("requiredToPublish")})</span>
        ) : null}
      </label>
      {children({ "aria-describedby": describedBy, ...(error ? { "aria-invalid": true } : {}), ...(required ? { "aria-required": true } : {}) })}
      {error ? (
        <p id={`${id}-error`} className={c.fieldError}>
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className={c.hint}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
