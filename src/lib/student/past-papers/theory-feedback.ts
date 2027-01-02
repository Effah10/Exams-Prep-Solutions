/** Released marking detail for one theory submission. Pure parsing: nothing here reads the database. */

export type TheoryPartFeedback = {
  key: string;
  label: string | null;
  awarded: number | null;
  maximum: number;
  feedback: string | null;
  mistakes: string | null;
  improvement: string | null;
  correctAnswer: string | null;
};

export type TheoryQuestionFeedback = {
  attemptQuestionId: string;
  maximum: number;
  unanswered: boolean;
  parts: TheoryPartFeedback[];
  summary: string | null;
  strengths: string[];
  improvements: string[];
  aspects: Array<{ name: string; awarded: number; maximum: number; comment: string | null }>;
  modelAnswer: string | null;
  exampleAnswer: string | null;
};

export type TheoryFeedback = {
  markedByAi: boolean;
  /** Some marks came from a practice allocation because the paper did not record its own. */
  practiceMarks: boolean;
  questions: TheoryQuestionFeedback[];
};

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? value as Row : {});
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : []);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const texts = (value: unknown) => (Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : []);

function amount(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseTheoryFeedback(raw: unknown): TheoryFeedback | null {
  if (!raw || typeof raw !== "object") return null;
  const body = row(raw);
  return {
    markedByAi: body.markedByAi === true,
    practiceMarks: body.practiceMarks === true,
    questions: rows(body.questions).flatMap((question): TheoryQuestionFeedback[] => {
      if (typeof question.attemptQuestionId !== "string") return [];
      const detail = row(question.detail);
      const notes = new Map(rows(detail.parts).map((part) => [String(part.key ?? ""), part]));
      return [{
        attemptQuestionId: question.attemptQuestionId,
        maximum: amount(question.maximum) ?? 0,
        unanswered: question.unanswered === true,
        parts: rows(question.parts).map((part) => {
          const key = String(part.key ?? "");
          const note = notes.get(key) ?? {};
          return {
            key,
            label: text(part.label),
            awarded: amount(part.awarded),
            maximum: amount(part.maximum) ?? 0,
            feedback: text(note.feedback),
            mistakes: text(note.mistakes),
            improvement: text(note.improvement),
            correctAnswer: text(note.correctAnswer),
          };
        }),
        summary: text(detail.summary),
        strengths: texts(detail.strengths),
        improvements: texts(detail.improvements),
        aspects: rows(detail.aspects).flatMap((aspect) => {
          const name = text(aspect.name);
          const awarded = amount(aspect.awarded);
          const maximum = amount(aspect.maximum);
          return name && awarded !== null && maximum !== null ? [{ name, awarded, maximum, comment: text(aspect.comment) }] : [];
        }),
        modelAnswer: text(question.modelAnswer),
        exampleAnswer: text(detail.exampleAnswer),
      }];
    }),
  };
}

export function markLevel(awarded: number, maximum: number): "full" | "partial" | "none" {
  if (maximum > 0 && awarded >= maximum) return "full";
  return awarded > 0 ? "partial" : "none";
}
