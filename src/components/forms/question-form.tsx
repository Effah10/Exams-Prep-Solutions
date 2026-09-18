"use client";

import { useActionState, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { saveQuestionAction } from "@/lib/content/actions";
import type { QuestionDetail, SubjectRecord, TopicRecord } from "@/lib/content/queries";
import type { QuestionType } from "@/types";
import type { ContentFormState } from "@/lib/validators/content";

const initialState: ContentFormState = {};

function optionLabel(index: number) {
  return String.fromCharCode(65 + index);
}

export function QuestionForm({
  question,
  subjects,
  topics,
  questionType,
}: {
  question?: QuestionDetail;
  subjects: SubjectRecord[];
  topics: TopicRecord[];
  questionType: QuestionType;
}) {
  const [state, formAction, pending] = useActionState(saveQuestionAction, initialState);
  const [subjectId, setSubjectId] = useState(question?.subjectId ?? "");
  const [preview, setPreview] = useState(false);
  const [questionText, setQuestionText] = useState(question?.questionText ?? "");
  const [explanation, setExplanation] = useState(question?.explanation ?? "");
  const [modelAnswer, setModelAnswer] = useState(question?.modelAnswer ?? "");
  const [options, setOptions] = useState(
    question?.options.length
      ? question.options.map((option) => ({ text: option.optionText, isCorrect: option.isCorrect }))
      : [
          { text: "", isCorrect: true },
          { text: "", isCorrect: false },
          { text: "", isCorrect: false },
          { text: "", isCorrect: false },
        ],
  );
  const [points, setPoints] = useState(
    question?.markingPoints.length
      ? question.markingPoints.map((point) => ({ text: point.pointText, marks: String(point.marks) }))
      : [{ text: "", marks: "1" }],
  );
  const [correctIndex, setCorrectIndex] = useState(
    Math.max(0, options.findIndex((option) => option.isCorrect)),
  );
  const t = useTranslations("content");
  const tAdmin = useTranslations("admin.questions");
  const tCommon = useTranslations("common");
  const messages = useCodedMessages();

  const filteredTopics = useMemo(
    () => topics.filter((topic) => topic.subjectId === subjectId),
    [topics, subjectId],
  );

  return (
    <form action={formAction} className="space-y-5">
      {question ? <input type="hidden" name="id" value={question.id} /> : null}
      <input type="hidden" name="questionType" value={questionType} />
      <input type="hidden" name="optionCount" value={options.length} />
      <input type="hidden" name="pointCount" value={points.length} />
      <input type="hidden" name="correctIndex" value={correctIndex} />

      {state.error ? <Alert variant="error">{messages.error(state.error)}</Alert> : null}
      <p className="text-sm leading-6 text-muted">{tAdmin("originalLanguageNote")}</p>

      <div className="grid gap-4 md:grid-cols-2">
        <Field id="subjectId" label={t("subject")} error={messages.field(state.fieldErrors, "subjectId")}>
          <Select
            id="subjectId"
            name="subjectId"
            required
            value={subjectId}
            onChange={(event) => setSubjectId(event.target.value)}
          >
            <option value="">{t("selectSubject")}</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="topicId" label={t("topic")} error={messages.field(state.fieldErrors, "topicId")}>
          <Select
            id="topicId"
            key={subjectId}
            name="topicId"
            required
            defaultValue={question?.subjectId === subjectId ? (question?.topicId ?? "") : ""}
          >
            <option value="">{t("selectTopic")}</option>
            {filteredTopics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="year" label={t("year")} hint={tCommon("optional")}>
          <Input id="year" name="year" type="number" min={1990} max={2100} defaultValue={question?.year ?? ""} />
        </Field>
        <Field id="source" label={t("source")} hint={tCommon("optional")}>
          <Input id="source" name="source" defaultValue={question?.source ?? ""} />
        </Field>
        <Field id="difficulty" label={t("difficulty")}>
          <Select id="difficulty" name="difficulty" defaultValue={question?.difficulty ?? "medium"}>
            <option value="easy">{t("easy")}</option>
            <option value="medium">{t("medium")}</option>
            <option value="hard">{t("hard")}</option>
          </Select>
        </Field>
      </div>

      <Field id="questionText" label={t("question")} error={messages.field(state.fieldErrors, "questionText")}>
        <Textarea
          id="questionText"
          name="questionText"
          required
          value={questionText}
          onChange={(event) => setQuestionText(event.target.value)}
        />
      </Field>

      {questionType === "objective" ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("options")}</h2>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOptions((current) => [...current, { text: "", isCorrect: false }])}
            >
              {t("addOption")}
            </Button>
          </div>
          {messages.field(state.fieldErrors, "options") ? (
            <p className="text-sm text-danger">{messages.field(state.fieldErrors, "options")}</p>
          ) : null}
          <ul className="space-y-3">
            {options.map((option, index) => (
              <li key={index} className="rounded-lg border border-border bg-white p-3">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="radio"
                      name="correctOption"
                      checked={correctIndex === index}
                      onChange={() => setCorrectIndex(index)}
                      className="size-4 accent-sea-blue"
                    />
                    {t("optionCorrect", { letter: optionLabel(index) })}
                  </label>
                  {options.length > 2 ? (
                    <button
                      type="button"
                      className="text-sm text-danger"
                      onClick={() => {
                        setOptions((current) => current.filter((_, itemIndex) => itemIndex !== index));
                        setCorrectIndex((current) => (current === index ? 0 : current > index ? current - 1 : current));
                      }}
                    >
                      {t("remove")}
                    </button>
                  ) : null}
                </div>
                <Input
                  name={`optionText-${index}`}
                  value={option.text}
                  required
                  onChange={(event) =>
                    setOptions((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, text: event.target.value } : item,
                      ),
                    )
                  }
                />
              </li>
            ))}
          </ul>
          <Field id="explanation" label={t("explanation")} hint={t("explanationHint")}>
            <Textarea
              id="explanation"
              name="explanation"
              className="min-h-24"
              value={explanation}
              onChange={(event) => setExplanation(event.target.value)}
            />
          </Field>
        </div>
      ) : (
        <div className="space-y-3">
          <Field id="modelAnswer" label={t("modelAnswer")} error={messages.field(state.fieldErrors, "modelAnswer")}>
            <Textarea
              id="modelAnswer"
              name="modelAnswer"
              value={modelAnswer}
              onChange={(event) => setModelAnswer(event.target.value)}
            />
          </Field>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("markingPoints")}</h2>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPoints((current) => [...current, { text: "", marks: "1" }])}
            >
              {t("addPoint")}
            </Button>
          </div>
          {messages.field(state.fieldErrors, "markingPoints") ? (
            <p className="text-sm text-danger">{messages.field(state.fieldErrors, "markingPoints")}</p>
          ) : null}
          <ul className="space-y-3">
            {points.map((point, index) => (
              <li key={index} className="grid gap-3 rounded-lg border border-border bg-white p-3 sm:grid-cols-[1fr_7rem_auto]">
                <Input
                  name={`pointText-${index}`}
                  value={point.text}
                  required
                  onChange={(event) =>
                    setPoints((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, text: event.target.value } : item,
                      ),
                    )
                  }
                />
                <Input
                  name={`marks-${index}`}
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={point.marks}
                  required
                  onChange={(event) =>
                    setPoints((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, marks: event.target.value } : item,
                      ),
                    )
                  }
                />
                {points.length > 1 ? (
                  <button
                    type="button"
                    className="text-sm text-danger"
                    onClick={() => setPoints((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    {t("remove")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" onClick={() => setPreview((value) => !value)}>
          {preview ? t("hidePreview") : t("preview")}
        </Button>
        <Button type="submit" name="status" value="draft" pending={pending} pendingLabel={messages.pleaseWait} variant="secondary">
          {t("saveDraft")}
        </Button>
        <Button type="submit" name="status" value="published" pending={pending} pendingLabel={messages.pleaseWait}>
          {t("publish")}
        </Button>
      </div>

      {preview ? (
        <Card>
          <p className="text-xs font-medium uppercase tracking-wide text-sea-blue">{t("previewLabel")}</p>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{questionText || t("questionPlaceholder")}</p>
          {questionType === "objective" ? (
            <ul className="mt-4 space-y-2">
              {options.map((option, index) => (
                <li key={index} className="rounded-lg border border-border px-3 py-2 text-sm">
                  <span className="font-medium">{optionLabel(index)}.</span> {option.text || t("emptyOption")}
                  {correctIndex === index ? <span className="ml-2 text-success">{t("correct")}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <p className="font-medium">{t("modelAnswer")}</p>
                <p className="mt-1 whitespace-pre-wrap text-muted">{modelAnswer || t("noneYet")}</p>
              </div>
              <ul className="space-y-1">
                {points.map((point, index) => (
                  <li key={index}>
                    {t("markPreview", {
                      text: point.text || t("emptyPoint"),
                      count: Number(point.marks) || 0,
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      ) : null}
    </form>
  );
}
