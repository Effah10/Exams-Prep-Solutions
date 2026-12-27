export type TheoryAutoQuestionState = {
  attemptQuestionId: string;
  state: "queued" | "marking" | "released" | "review";
  awarded: number | null;
  maximum: number | null;
  feedback: string | null;
  provisional?: boolean;
};

export type TheoryAutoStudentState = {
  phase: "marking" | "partial" | "review" | "complete";
  completed: number;
  queued: number;
  marking: number;
  review: number;
  submitted: number;
  questions: TheoryAutoQuestionState[];
};

function numberOrNull(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseTheoryAutoState(raw: unknown): TheoryAutoStudentState | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const phase = body.phase;
  if (phase !== "marking" && phase !== "partial" && phase !== "review" && phase !== "complete") return null;
  const questions = Array.isArray(body.questions) ? body.questions.flatMap((item): TheoryAutoQuestionState[] => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const state = row.state;
    if (typeof row.attemptQuestionId !== "string") return [];
    if (state !== "queued" && state !== "marking" && state !== "released" && state !== "review") return [];
    return [{
      attemptQuestionId: row.attemptQuestionId,
      state,
      awarded: numberOrNull(row.awarded),
      maximum: numberOrNull(row.maximum),
      feedback: typeof row.feedback === "string" ? row.feedback : null,
      ...(row.provisional === true ? { provisional: true } : {}),
    }];
  }) : [];
  const completed = numberOrNull(body.completed) ?? questions.filter((item) => item.state === "released").length;
  const queued = numberOrNull(body.queued) ?? questions.filter((item) => item.state === "queued").length;
  const marking = numberOrNull(body.marking) ?? questions.filter((item) => item.state === "marking").length;
  const review = numberOrNull(body.review) ?? questions.filter((item) => item.state === "review").length;
  return {
    phase,
    completed,
    queued,
    marking,
    review,
    submitted: numberOrNull(body.submitted) ?? questions.length,
    questions,
  };
}

export function theoryAutoInFlight(state: TheoryAutoStudentState | null) {
  return Boolean(state && (state.queued > 0 || state.marking > 0 || state.questions.some((item) => item.state === "queued" || item.state === "marking")));
}
