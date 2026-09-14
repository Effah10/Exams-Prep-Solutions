"use client";

import { useActionState, useMemo, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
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

      {state.error ? <Alert variant="error">{state.error}</Alert> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Field id="subjectId" label="Subject" error={firstFieldError(state.fieldErrors, "subjectId")}>
          <Select
            id="subjectId"
            name="subjectId"
            required
            value={subjectId}
            onChange={(event) => setSubjectId(event.target.value)}
          >
            <option value="">Select subject</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="topicId" label="Topic" error={firstFieldError(state.fieldErrors, "topicId")}>
          <Select
            id="topicId"
            key={subjectId}
            name="topicId"
            required
            defaultValue={question?.subjectId === subjectId ? (question?.topicId ?? "") : ""}
          >
            <option value="">Select topic</option>
            {filteredTopics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="year" label="Year" hint="Optional.">
          <Input id="year" name="year" type="number" min={1990} max={2100} defaultValue={question?.year ?? ""} />
        </Field>
        <Field id="source" label="Source" hint="Optional.">
          <Input id="source" name="source" defaultValue={question?.source ?? ""} />
        </Field>
        <Field id="difficulty" label="Difficulty">
          <Select id="difficulty" name="difficulty" defaultValue={question?.difficulty ?? "medium"}>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </Select>
        </Field>
      </div>

      <Field id="questionText" label="Question" error={firstFieldError(state.fieldErrors, "questionText")}>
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
            <h2 className="text-sm font-semibold">Options</h2>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOptions((current) => [...current, { text: "", isCorrect: false }])}
            >
              Add option
            </Button>
          </div>
          {firstFieldError(state.fieldErrors, "options") ? (
            <p className="text-sm text-danger">{firstFieldError(state.fieldErrors, "options")}</p>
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
                    {optionLabel(index)} is correct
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
                      Remove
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
          <Field id="explanation" label="Explanation" hint="Shown after marking in later stages.">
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
          <Field id="modelAnswer" label="Model answer" error={firstFieldError(state.fieldErrors, "modelAnswer")}>
            <Textarea
              id="modelAnswer"
              name="modelAnswer"
              value={modelAnswer}
              onChange={(event) => setModelAnswer(event.target.value)}
            />
          </Field>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Marking points</h2>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPoints((current) => [...current, { text: "", marks: "1" }])}
            >
              Add point
            </Button>
          </div>
          {firstFieldError(state.fieldErrors, "markingPoints") ? (
            <p className="text-sm text-danger">{firstFieldError(state.fieldErrors, "markingPoints")}</p>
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
                    Remove
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" onClick={() => setPreview((value) => !value)}>
          {preview ? "Hide preview" : "Preview"}
        </Button>
        <Button type="submit" name="status" value="draft" pending={pending} variant="secondary">
          Save draft
        </Button>
        <Button type="submit" name="status" value="published" pending={pending}>
          Publish
        </Button>
      </div>

      {preview ? (
        <Card>
          <p className="text-xs font-medium uppercase tracking-wide text-sea-blue">Preview</p>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{questionText || "Question text will appear here."}</p>
          {questionType === "objective" ? (
            <ul className="mt-4 space-y-2">
              {options.map((option, index) => (
                <li key={index} className="rounded-lg border border-border px-3 py-2 text-sm">
                  <span className="font-medium">{optionLabel(index)}.</span> {option.text || "Empty option"}
                  {correctIndex === index ? <span className="ml-2 text-success">Correct</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <p className="font-medium">Model answer</p>
                <p className="mt-1 whitespace-pre-wrap text-muted">{modelAnswer || "None yet"}</p>
              </div>
              <ul className="space-y-1">
                {points.map((point, index) => (
                  <li key={index}>
                    {point.text || "Empty point"} — {point.marks || 0} mark(s)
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
