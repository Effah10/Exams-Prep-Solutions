export type TheoryAutoQuestionState = {
  attemptQuestionId: string;
  state: "queued" | "marking" | "released" | "review";
  awarded: number | null;
  maximum: number | null;
  feedback: string | null;
};

export type TheoryAutoStudentState = {
  phase: "marking" | "partial" | "review" | "complete";
  completed: number;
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
    }];
  }) : [];
  return {
    phase,
    completed: numberOrNull(body.completed) ?? 0,
    submitted: numberOrNull(body.submitted) ?? questions.length,
    questions,
  };
}

export function theoryAutoInFlight(state: TheoryAutoStudentState | null) {
  return Boolean(state && state.questions.some((item) => item.state === "queued" || item.state === "marking"));
}
