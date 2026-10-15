import {
  OBJECTIVE_ANSWER_ENDPOINT,
  type ObjectiveAnswerError,
  type ObjectiveAnswerRequest,
  type ObjectiveCheckResponse,
  type ObjectiveSaveResponse,
} from "./objective-answer-request.ts";

/** A request still unanswered after this long is reported as failed so the student can retry. */
const REQUEST_TIMEOUT_MS = 20_000;

async function post<T extends { status: string }>(request: ObjectiveAnswerRequest, fallbackCode: string): Promise<T | ObjectiveAnswerError> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(OBJECTIVE_ANSWER_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => null)) as T | null;
    if (body && typeof body.status === "string") return body;
    return { status: "error", code: fallbackCode };
  } catch {
    return { status: "error", code: fallbackCode };
  } finally {
    clearTimeout(timer);
  }
}

export function requestObjectiveSave(request: Omit<ObjectiveAnswerRequest, "operation">): Promise<ObjectiveSaveResponse> {
  return post<ObjectiveSaveResponse>({ ...request, operation: "save" }, "save_failed");
}

export function requestObjectiveCheck(request: Omit<ObjectiveAnswerRequest, "operation" | "selectionRevision">): Promise<ObjectiveCheckResponse> {
  return post<ObjectiveCheckResponse>({ ...request, operation: "check", selectionRevision: null }, "check_failed");
}
