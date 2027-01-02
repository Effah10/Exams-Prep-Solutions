/** AI-marked theory submissions for administrators: filters, statuses and parsing. Pure. */

export const SUBMISSION_STATUSES = ["processing", "needs_attention", "failed", "marked"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
export const SUBMISSION_PAGE_SIZE = 20;

export type SubmissionFilters = { tab: "submissions" | "marks"; subject: string; paper: string; status: SubmissionStatus | ""; page: number };

export type SubmissionState = {
  status: SubmissionStatus;
  reason: string | null;
  total: number;
  completed: number;
  active: number;
  flagged: boolean;
  held: boolean;
  teacherDraft: boolean;
  canMark: boolean;
  canRelease: boolean;
};

export type SubmissionItem = {
  attemptId: string;
  studentName: string;
  subjectName: string;
  paperTitle: string | null;
  paperYear: number | null;
  fullExam: boolean;
  submittedAt: string | null;
  state: SubmissionState;
  awarded: number | null;
  maximum: number | null;
  percentage: number | null;
  markedByAi: boolean;
};

export type SubmissionQueue = {
  total: number;
  page: number;
  pageCount: number;
  counts: Record<SubmissionStatus, number>;
  subjects: { id: string; name: string }[];
  papers: { id: string; subjectId: string; title: string | null; year: number | null }[];
  paused: string | null;
  dailyCapReached: boolean;
  items: SubmissionItem[];
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? value as Row : {});
const rows = (value: unknown) => (Array.isArray(value) ? value.map(row) : []);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const amount = (value: unknown) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

export function parseSubmissionFilters(params: Record<string, string | string[] | undefined>): SubmissionFilters {
  const one = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
  };
  const id = (key: string) => (UUID.test(one(key)) ? one(key).toLowerCase() : "");
  const page = /^\d{1,4}$/.test(one("page")) ? Number(one("page")) : 1;
  return {
    // "setup" is the old address of this tab.
    tab: one("tab") === "marks" || one("tab") === "setup" ? "marks" : "submissions",
    subject: id("subject"),
    paper: id("paper"),
    status: (SUBMISSION_STATUSES as readonly string[]).includes(one("status")) ? one("status") as SubmissionStatus : "",
    page: Math.max(1, page),
  };
}

export function submissionQuery(filters: Partial<SubmissionFilters>, page = 1) {
  const params = new URLSearchParams();
  if (filters.tab === "marks") params.set("tab", "marks");
  for (const key of ["subject", "paper", "status"] as const) if (filters[key]) params.set(key, String(filters[key]));
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function parseSubmissionState(raw: unknown): SubmissionState {
  const state = row(raw);
  return {
    status: (SUBMISSION_STATUSES as readonly string[]).includes(String(state.status)) ? state.status as SubmissionStatus : "needs_attention",
    reason: text(state.reason),
    total: amount(state.total) ?? 0,
    completed: amount(state.completed) ?? 0,
    active: amount(state.active) ?? 0,
    flagged: state.flagged === true,
    held: state.held === true,
    teacherDraft: state.teacherDraft === true,
    canMark: state.canMark === true,
    canRelease: state.canRelease === true,
  };
}

export function parseSubmissionQueue(raw: unknown, page: number): SubmissionQueue | null {
  const body = row(raw);
  if (!Array.isArray(body.items)) return null;
  const counts = row(body.counts);
  const total = amount(body.total) ?? 0;
  return {
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / SUBMISSION_PAGE_SIZE)),
    counts: {
      processing: amount(counts.processing) ?? 0,
      needs_attention: amount(counts.needsAttention) ?? 0,
      failed: amount(counts.failed) ?? 0,
      marked: amount(counts.marked) ?? 0,
    },
    subjects: rows(body.subjects).flatMap((item) => typeof item.id === "string" ? [{ id: item.id, name: text(item.name) ?? "—" }] : []),
    papers: rows(body.papers).flatMap((item) => typeof item.id === "string"
      ? [{ id: item.id, subjectId: String(item.subjectId ?? ""), title: text(item.title), year: amount(item.year) }] : []),
    paused: text(body.paused),
    dailyCapReached: body.dailyCapReached === true,
    items: rows(body.items).flatMap((item) => typeof item.attemptId === "string" ? [{
      attemptId: item.attemptId,
      studentName: text(item.studentName) ?? "—",
      subjectName: text(item.subjectName) ?? "—",
      paperTitle: text(item.paperTitle),
      paperYear: amount(item.paperYear),
      fullExam: item.kind === "mixed",
      submittedAt: text(item.submittedAt),
      state: parseSubmissionState(item.state),
      awarded: amount(item.awardedTotal),
      maximum: amount(item.maximumTotal),
      percentage: amount(item.percentage),
      markedByAi: item.markedByAi === true,
    }] : []),
  };
}

export type SubmissionReason =
  | "older" | "busy" | "timeout" | "account" | "output" | "context" | "unsupported" | "teacher_draft" | "held" | "not_marked" | "not_released" | "other";

/** Turns a stored reason code into the plain explanation shown to administrators. */
export function submissionReason(code: string | null): SubmissionReason | null {
  switch (code) {
    case null: return null;
    case "allocation_mismatch":
    case "missing_or_unapproved_guide":
    case "missing_reference_answer":
    case "answer_not_approved":
    case "question_changed":
    case "provider_failure":
    case "ambiguous_mark":
    case "possible_instructions":
      return "older";
    case "provider_timeout":
    case "lease_expired_after_dispatch":
    case "worker_failure":
      return "timeout";
    case "provider_authentication":
    case "provider_insufficient_balance":
      return "account";
    case "provider_truncated":
    case "provider_empty_output":
    case "provider_content_filtered":
    case "invalid_output":
      return "output";
    case "missing_question_context": return "context";
    case "unsupported_answer": return "unsupported";
    case "teacher_draft":
    case "manual_intervention":
      return "teacher_draft";
    case "held": return "held";
    case "not_marked": return "not_marked";
    case "not_released": return "not_released";
    default: return code.startsWith("provider_") ? "busy" : "other";
  }
}

export const OVERSIGHT_FLAGS = ["possible_instructions", "low_confidence", "reference_conflict", "figure_not_seen", "answer_shortened"] as const;
export type OversightFlag = (typeof OVERSIGHT_FLAGS)[number];
export const isOversightFlag = (value: string): value is OversightFlag => (OVERSIGHT_FLAGS as readonly string[]).includes(value);
