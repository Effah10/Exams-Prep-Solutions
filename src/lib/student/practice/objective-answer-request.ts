import type { MockSession } from "../mock/types.ts";
import type { AnyPastPaperSession } from "../past-papers/types.ts";
import type { PracticeFeedback, PracticeSelectionSnapshot } from "./types.ts";

export const OBJECTIVE_ANSWER_ENDPOINT = "/api/student/objective-answer";

export type ObjectiveAnswerKind = "past_paper" | "mock" | "learn";
export type ObjectiveAnswerOperation = "save" | "check";

export type ObjectiveAnswerRequest = {
  kind: ObjectiveAnswerKind;
  operation: ObjectiveAnswerOperation;
  attemptId: string;
  attemptQuestionId: string;
  selectedOptionId: string;
  /** Required for save, where the server ignores anything not newer than the stored revision. Unused for check. */
  selectionRevision: number | null;
};

export type ObjectiveAnswerClosed = {
  status: "closed";
  reason: string;
  href: string;
  data: AnyPastPaperSession | MockSession;
};

export type ObjectiveAnswerError = { status: "error"; code: string };

export type ObjectiveSaveResponse =
  | { status: "ok"; selection: PracticeSelectionSnapshot; selectionRevision: number; ignoredStale: boolean }
  | ObjectiveAnswerClosed
  | ObjectiveAnswerError;

export type ObjectiveCheckResponse =
  | { status: "ok"; selection: PracticeSelectionSnapshot; feedback: PracticeFeedback; checkedAt: string | null; alreadyChecked: boolean }
  | ObjectiveAnswerClosed
  | ObjectiveAnswerError;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REVISION = 2_147_483_647;

/** Past Papers only autosave; Learn and Mock can check or save depending on the attempt's feedback mode, which the database enforces. */
const OPERATIONS: Record<ObjectiveAnswerKind, readonly ObjectiveAnswerOperation[]> = {
  past_paper: ["save"],
  mock: ["save", "check"],
  learn: ["save", "check"],
};

export function parseObjectiveAnswerRequest(raw: unknown): ObjectiveAnswerRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const kind = body.kind;
  const operation = body.operation;
  if (kind !== "past_paper" && kind !== "mock" && kind !== "learn") return null;
  if (operation !== "save" && operation !== "check") return null;
  if (!OPERATIONS[kind].includes(operation)) return null;
  const ids = [body.attemptId, body.attemptQuestionId, body.selectedOptionId];
  if (!ids.every((value) => typeof value === "string" && UUID.test(value))) return null;
  let selectionRevision: number | null = null;
  if (operation === "save") {
    const revision = body.selectionRevision;
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 || revision > MAX_REVISION) return null;
    selectionRevision = revision;
  }
  return {
    kind,
    operation,
    attemptId: body.attemptId as string,
    attemptQuestionId: body.attemptQuestionId as string,
    selectedOptionId: body.selectedOptionId as string,
    selectionRevision,
  };
}

/**
 * Same-origin check for the JSON answer endpoint, mirroring the Server Action origin comparison.
 * Browsers send Origin on every cross-site POST, so a missing Origin is only accepted when Fetch Metadata says same-origin.
 */
export function isSameOriginRequest(headers: { get(name: string): string | null }): boolean {
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (!origin) return site === "same-origin";
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").split(",")[0]?.trim();
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
