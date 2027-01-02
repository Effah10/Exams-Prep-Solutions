import { isUuid, type QuestionKind, type QuestionState } from "./question-rules.ts";

export const EXAM_PAPER_TYPES = ["objective", "theory", "mixed", "practical"] as const;
/** May/June and Nov/Dec are WASSCE sittings; custom is a staff paper outside both. Null means a legacy paper not yet confirmed. */
export const EXAM_PAPER_SESSIONS = ["may_june", "nov_dec", "custom"] as const;
/** List filter values: a stored session, or legacy papers with no confirmed session. */
export const EXAM_PAPER_SESSION_FILTERS = [...EXAM_PAPER_SESSIONS, "missing"] as const;
export type ExamPaperSessionFilter = (typeof EXAM_PAPER_SESSION_FILTERS)[number];

export function parseExamPaperSession(value: unknown): ExamPaperSession | null {
  return typeof value === "string" && (EXAM_PAPER_SESSIONS as readonly string[]).includes(value) ? (value as ExamPaperSession) : null;
}
export const EXAM_PAPER_FORM_TYPES = ["objective", "theory", "mixed"] as const;
export const EXAM_PAPER_NOTICES = ["created", "saved", "published", "withdrawn", "archived", "restored", "deleted"] as const;
export type ExamPaperType = (typeof EXAM_PAPER_TYPES)[number];
export type ExamPaperSession = (typeof EXAM_PAPER_SESSIONS)[number];
export type ExamPaperNotice = (typeof EXAM_PAPER_NOTICES)[number];

export function parseExamPaperNotice(value?: string): ExamPaperNotice | null {
  return (EXAM_PAPER_NOTICES as readonly string[]).includes(value ?? "") ? (value as ExamPaperNotice) : null;
}

export type ExamPaperDraft = {
  confirmedComponent?: string;
  id?: string;
  subjectId: string;
  title: string;
  examBody: string;
  examination: string;
  year: string;
  paperNumber: string;
  paperType: ExamPaperType | "";
  session: ExamPaperSession | "";
  countryCode: string;
  durationMinutes: string;
  /** Mixed papers only: Section A (objective) minutes; must sum with B to durationMinutes. */
  sectionADurationMinutes: string;
  /** Mixed papers only: Section B (theory) minutes; must sum with A to durationMinutes. */
  sectionBDurationMinutes: string;
  /** Mixed papers only: staff chose separately timed sections, so both section times are required. */
  separateSections?: boolean;
  candidateCategory?: string;
  examVersion?: string;
  sourceClassification?: string;
  instructions: string;
  expectedQuestionCount: string;
  questionSelectionRule: "" | "answer_all" | "answer_any" | "required_plus_any";
  selectionCount: string;
  selectionAdditional: string;
  requiredQuestionIds: string[];
  paperQuestionIds: string[];
};

export type ExamPaperField =
  | "subjectRequired"
  | "titleTooLong"
  | "examBodyInvalid"
  | "examinationTooLong"
  | "yearInvalid"
  | "paperNumberInvalid"
  | "paperTypeInvalid"
  | "sessionInvalid"
  | "sessionRequired"
  | "sessionConfirmRequired"
  | "countryInvalid"
  | "durationInvalid"
  | "sectionDurationInvalid"
  | "instructionsTooLong"
  | "expectedCountInvalid"
  | "selectionRuleInvalid";

export type ExamPaperFormState = {
  error?: "invalid" | "permission" | "duplicate" | "notFound" | "archived" | "incompatible" | "groupingFailed" | "saveFailed";
  fieldErrors?: Partial<Record<keyof ExamPaperDraft, ExamPaperField>>;
  attempt?: number;
  /** Submitted values, so a failed save can restore what staff entered. */
  values?: ExamPaperDraft;
};

export type ExamPaperPublishBlocker = {
  reason: string;
  questionId?: string;
  questionLabel?: string;
  href?: string;
  kind?: "detail" | "paper" | "question";
  reasonCode?: string;
  questionType?: string | null;
  displayOrder?: number | null;
  sourceNumber?: number | null;
};

export type ExamPaperStatusState = {
  error?: "invalid" | "permission" | "notFound" | "notReady" | "notPublishable" | "statusFailed";
  detail?: string;
  blockers?: ExamPaperPublishBlocker[];
  published?: boolean;
  attempt?: number;
};

export type ExamPaperDeleteState = {
  error?: "invalid" | "permission" | "notFound" | "withdrawFirst" | "referenced" | "archived" | "deleteFailed";
  attempt?: number;
};

export type ExamPaperMembershipState = {
  error?: "invalid" | "permission" | "notFound" | "archived" | "subjectMismatch" | "typeMismatch" | "conflict" | "saveFailed" | "overwrite" | "marksInvalid" | "notOnPaper";
  existingCount?: number;
  attempt?: number;
};

export type ExamPaperDeleteBlocker = "published" | "archived" | "referenced";

export type ExamPaperReadiness = {
  ready: boolean;
  missingDetails: string[];
  issues: string[];
  memberCount: number;
  ineligibleCount: number;
  expectedQuestionCount: number | null;
  questionsConfirmed: boolean;
  referenced: boolean;
  attentionQuestionIds: string[];
  deleteBlocker: ExamPaperDeleteBlocker | null;
};

export const EXAM_PAPER_QUESTION_REASONS = [
  "subject_mismatch",
  "inactive_subject",
  "inactive_topic",
  "question_type",
  "archived_question",
  "missing_explanation",
  "option_count",
  "correct_option",
  "missing_model_answer",
  "missing_marking_points",
  "answer_unconfirmed",
  "unresolved_warnings",
  "needs_review",
  "unusable_prompt",
  /** Answer-shaped children under a capped list parent — may reveal marking points to students. */
  "ambiguous_prompt_structure",
] as const;

export type ExamPaperQuestionReason = (typeof EXAM_PAPER_QUESTION_REASONS)[number];

/** Publication setup for theory questions. These are not import-review failures. */
export const THEORY_PUBLICATION_SETUP_REASONS = ["missing_model_answer", "missing_marking_points", "answer_unconfirmed"] as const;

export function theoryActionableReasons(reasons: readonly string[]) {
  return reasons.filter((reason) => !(THEORY_PUBLICATION_SETUP_REASONS as readonly string[]).includes(reason));
}

export type ExamPaperQuestionProblem = {
  questionId: string;
  displayOrder: number;
  sourceNumber: number | null;
  reasons: ExamPaperQuestionReason[];
};

export type ExamPaperPublication = {
  memberCount: number;
  expectedQuestionCount: number | null;
  questionsConfirmed: boolean;
  /** When true, missing manual model answers/points do not block mixed theory publication. */
  aiTheoryMarking?: boolean;
  missingDetails: string[];
  paperIssues: string[];
  draftQuestionIds: string[];
  problems: ExamPaperQuestionProblem[];
  importBlockers?: ImportPublicationBlocker[];
  publishable: boolean;
};

export type ImportPublicationBlocker = {
  batchId: string;
  itemId: string;
  number: number;
  kind: "objective" | "theory";
  filename?: string;
  preview?: string;
  reason: "pending" | "not_attached" | "exclusion_reason" | "wrong_component";
};

export type ExamPaperListItem = {
  id: string;
  subjectId: string;
  subjectName: string;
  title: string | null;
  examBody: string | null;
  examination: string | null;
  year: number | null;
  paperNumber: string | null;
  paperType: ExamPaperType | null;
  session: ExamPaperSession | null;
  countryCode: string | null;
  expectedQuestionCount: number | null;
  status: QuestionState;
  updatedAt: string;
  readiness: ExamPaperReadiness;
  sourceClassification?: string | null;
  candidateCategory?: string | null;
  examVersion?: string | null;
  structureProfile?: string | null;
  structureLabel?: string | null;
  structureComponents?: string[] | null;
  durationMinutes?: number | null;
};

export type ExamPaperMember = {
  questionId: string;
  questionType: QuestionKind;
  questionText: string;
  questionStatus: QuestionState;
  topicName: string | null;
  sourceNumber: number | null;
  sourceLabel: string | null;
  displayOrder: number;
  section: string | null;
  marks: number | null;
  hasModelAnswer?: boolean;
  hasMarkingGuide?: boolean;
  /** False when stored answer/points exist but are prompt copies or otherwise not staff-ready. */
  rubricReady?: boolean;
};

export type ExamPaperRecord = ExamPaperListItem & {
  objectiveOptions?: string;
  confirmedComponent?: string;
  durationMinutes: number | null;
  sectionADurationMinutes: number | null;
  sectionBDurationMinutes: number | null;
  instructions: string | null;
  questionSelectionRule: string | null;
  questionSelectionConfig: { count?: number | null; requiredQuestionIds?: string[]; additionalCount?: number | null; groups?: { label: string; pick: number; questionIds: string[] }[] } | null;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  members: ExamPaperMember[];
  publication: ExamPaperPublication;
};

export type ExamPaperListView = "active" | "archived";

export type ExamPaperFilters = {
  q: string;
  subjectId: string;
  year: number | "";
  /** Within Active view: draft | published. Archived view forces archived. */
  status: QuestionState | "";
  type: ExamPaperType | "";
  session: ExamPaperSessionFilter | "";
  /** Default Active excludes archived papers. */
  view: ExamPaperListView;
  /** 1-based page within the filtered authorised set. */
  page: number;
  pageSize: ExamPaperPageSize;
};

export const EXAM_PAPER_PAGE_SIZES = [10, 20, 50] as const;
export type ExamPaperPageSize = (typeof EXAM_PAPER_PAGE_SIZES)[number];
export const DEFAULT_EXAM_PAPER_PAGE_SIZE: ExamPaperPageSize = 10;

export function parseExamPaperPageSize(value?: string | null): ExamPaperPageSize {
  const size = Number(value ?? "");
  return (EXAM_PAPER_PAGE_SIZES as readonly number[]).includes(size) ? (size as ExamPaperPageSize) : DEFAULT_EXAM_PAPER_PAGE_SIZE;
}

export function parseExamPaperFilters(input: {
  q?: string;
  subject?: string;
  year?: string;
  status?: string;
  type?: string;
  session?: string;
  view?: string;
  page?: string;
  size?: string;
}): ExamPaperFilters {
  const view: ExamPaperListView = input.view === "archived" || input.status === "archived" ? "archived" : "active";
  const statusRaw = input.status ?? "";
  const status =
    view === "archived"
      ? ("archived" as QuestionState)
      : statusRaw === "draft" || statusRaw === "published"
        ? statusRaw
        : "";
  const yearRaw = Number(input.year ?? "");
  const pageRaw = Number(input.page ?? "1");
  return {
    q: (input.q ?? "").replace(/\s+/g, " ").trim().slice(0, 100),
    subjectId: isUuid(input.subject) ? input.subject : "",
    year: Number.isInteger(yearRaw) && yearRaw >= 1990 && yearRaw <= 2100 ? yearRaw : "",
    status,
    type: (EXAM_PAPER_TYPES as readonly string[]).includes(input.type ?? "") ? (input.type as ExamPaperType) : "",
    session: (EXAM_PAPER_SESSION_FILTERS as readonly string[]).includes(input.session ?? "")
      ? (input.session as ExamPaperSessionFilter)
      : "",
    view,
    page: Number.isFinite(pageRaw) && pageRaw > 0 ? Math.min(Math.floor(pageRaw), 100000) : 1,
    pageSize: parseExamPaperPageSize(input.size),
  };
}

export function examPaperFilterQuery(filters: ExamPaperFilters, options?: { includePage?: boolean }) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.subjectId) params.set("subject", filters.subjectId);
  if (filters.year) params.set("year", String(filters.year));
  if (filters.view === "archived") params.set("view", "archived");
  else if (filters.status) params.set("status", filters.status);
  if (filters.type) params.set("type", filters.type);
  if (filters.session) params.set("session", filters.session);
  if (filters.pageSize !== DEFAULT_EXAM_PAPER_PAGE_SIZE) params.set("size", String(filters.pageSize));
  if (options?.includePage && filters.page > 1) params.set("page", String(filters.page));
  return params.toString();
}

export function sanitizeExamPaperReturnQuery(value?: string) {
  const params = new URLSearchParams(value ?? "");
  return examPaperFilterQuery(parseExamPaperFilters({
    q: params.get("q") ?? undefined,
    subject: params.get("subject") ?? undefined,
    year: params.get("year") ?? undefined,
    status: params.get("status") ?? undefined,
    type: params.get("type") ?? undefined,
    session: params.get("session") ?? undefined,
    view: params.get("view") ?? undefined,
    page: params.get("page") ?? undefined,
    size: params.get("size") ?? undefined,
  }), { includePage: true });
}

const PAPER_WORKSPACE_PREFIX = "/admin/exam-papers";

export const EXAM_PAPER_MEMBER_FILTERS = ["all", "objective", "theory", "attention"] as const;
export type ExamPaperMemberFilter = (typeof EXAM_PAPER_MEMBER_FILTERS)[number];

export function parseExamPaperMemberFilter(value?: string | null, legacyShowProblems?: boolean): ExamPaperMemberFilter {
  if (value && (EXAM_PAPER_MEMBER_FILTERS as readonly string[]).includes(value)) return value as ExamPaperMemberFilter;
  if (legacyShowProblems) return "attention";
  return "all";
}

export function memberNeedsAttention(
  member: Pick<ExamPaperMember, "questionType" | "hasModelAnswer" | "hasMarkingGuide" | "rubricReady">,
  problem?: ExamPaperQuestionProblem,
): boolean {
  if (member.questionType === "theory") {
    const softSetup = member.hasModelAnswer === false || member.hasMarkingGuide === false;
    const unusableRubric = member.rubricReady === false;
    const actionable = problem ? theoryActionableReasons(problem.reasons).length > 0 : false;
    return softSetup || unusableRubric || actionable;
  }
  return Boolean(problem?.reasons.length);
}

export function filterExamPaperMembers(
  members: ExamPaperMember[],
  filter: ExamPaperMemberFilter,
  problemsById: ReadonlyMap<string, ExamPaperQuestionProblem>,
): ExamPaperMember[] {
  if (filter === "all") return members;
  if (filter === "objective") return members.filter((member) => member.questionType === "objective");
  if (filter === "theory") return members.filter((member) => member.questionType === "theory");
  return members.filter((member) => memberNeedsAttention(member, problemsById.get(member.questionId)));
}

export function buildPaperWorkspaceReturn(
  paperId: string,
  query: { tab?: "questions" | "details"; memberFilter?: ExamPaperMemberFilter; from?: string } = {},
): string {
  if (!isUuid(paperId)) return "";
  const path = `${PAPER_WORKSPACE_PREFIX}/${paperId}`;
  const params = new URLSearchParams();
  params.set("tab", query.tab === "details" ? "details" : "questions");
  const filter = query.memberFilter ?? "all";
  if (filter !== "all") params.set("memberFilter", filter);
  const from = query.from ? sanitizeExamPaperReturnQuery(query.from) : "";
  if (from) params.set("from", from);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/** Relative path to a paper workspace only — blocks open redirects. */
export function sanitizePaperReturnPath(value?: string | null, paperId?: string): string {
  const raw = (value ?? "").trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || /:\/\/+/.test(raw)) return "";
  const split = raw.split("?", 2);
  const pathname = split[0] ?? "";
  const query = split[1] ?? "";
  const match = new RegExp(`^${PAPER_WORKSPACE_PREFIX}/([^/]+)$`).exec(pathname);
  if (!match || !isUuid(match[1])) return "";
  if (paperId && match[1] !== paperId) return "";
  const params = new URLSearchParams(query);
  const allowed = new URLSearchParams();
  const tab = params.get("tab");
  if (tab === "questions" || tab === "details") allowed.set("tab", tab);
  else allowed.set("tab", "questions");
  const memberFilter = parseExamPaperMemberFilter(params.get("memberFilter"), params.get("show") === "problems");
  if (memberFilter !== "all") allowed.set("memberFilter", memberFilter);
  const from = sanitizeExamPaperReturnQuery(params.get("from") ?? undefined);
  if (from) allowed.set("from", from);
  const search = allowed.toString();
  return search ? `${pathname}?${search}` : pathname;
}

export function sanitizePaperQueue(value?: string | null): string {
  if (!value) return "";
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(isUuid)
    .join(",");
}

export function nextPaperQueueQuestionId(queue: string, currentId: string): string | null {
  if (!isUuid(currentId)) return null;
  const ids = sanitizePaperQueue(queue).split(",").filter(Boolean);
  const index = ids.indexOf(currentId);
  if (index === -1) return ids[0] ?? null;
  return ids[index + 1] ?? null;
}

export function emptyExamPaperDraft(subjectId = ""): ExamPaperDraft {
  return {
    subjectId,
    title: "",
    examBody: "WAEC",
    examination: "WASSCE",
    year: "",
    paperNumber: "",
    paperType: "",
    session: "",
    countryCode: "",
    durationMinutes: "",
    sectionADurationMinutes: "",
    sectionBDurationMinutes: "",
    instructions: "",
    expectedQuestionCount: "",
    questionSelectionRule: "",
    selectionCount: "",
    selectionAdditional: "",
    requiredQuestionIds: [],
    paperQuestionIds: [],
  };
}

const SELECTION_RULES = ["answer_all", "answer_any", "required_plus_any"] as const;

function selectionRule(value: string) {
  return (SELECTION_RULES as readonly string[]).includes(value) ? value as ExamPaperDraft["questionSelectionRule"] : "";
}

export function selectionRuleIssues(draft: Pick<ExamPaperDraft, "questionSelectionRule" | "selectionCount" | "selectionAdditional" | "requiredQuestionIds" | "paperQuestionIds">) {
  const issues: string[] = [];
  const members = draft.paperQuestionIds;
  if (!draft.questionSelectionRule || draft.questionSelectionRule === "answer_all") return issues;
  if (draft.questionSelectionRule === "answer_any") {
    const count = Number(draft.selectionCount);
    if (!/^\d+$/.test(draft.selectionCount) || count < 1 || count > members.length) issues.push("selection_count_invalid");
    return issues;
  }
  const required = draft.requiredQuestionIds;
  const unique = new Set(required);
  if (required.length < 1 || required.some((id) => !members.includes(id))) issues.push("selection_required_missing");
  if (unique.size !== required.length) issues.push("selection_required_duplicate");
  const additional = Number(draft.selectionAdditional);
  const onPaper = [...unique].filter((id) => members.includes(id)).length;
  if (!/^\d+$/.test(draft.selectionAdditional) || additional < 1 || additional > Math.max(members.length - onPaper, 0)) {
    issues.push("selection_additional_invalid");
  }
  if (required.length + (Number.isInteger(additional) ? additional : 0) > members.length) issues.push("selection_total_exceeds");
  return issues;
}

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function splitDurationMinutes(totalMinutes: number | string | null | undefined): { hours: string; minutes: string } {
  if (totalMinutes == null || totalMinutes === "") {
    return { hours: "", minutes: "" };
  }
  const numeric = typeof totalMinutes === "number" ? totalMinutes : Number(totalMinutes.trim());
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { hours: "", minutes: "" };
  }
  const whole = Math.floor(numeric);
  return { hours: String(Math.floor(whole / 60)), minutes: String(whole % 60) };
}

export function parseDurationParts(
  hoursRaw: string,
  minutesRaw: string,
): { ok: true; durationMinutes: string } | { ok: false } {
  const hText = hoursRaw.trim();
  const mText = minutesRaw.trim();
  if (hText === "" && mText === "") return { ok: true, durationMinutes: "" };
  if (hText !== "" && !/^\d+$/.test(hText)) return { ok: false };
  if (mText !== "" && !/^\d+$/.test(mText)) return { ok: false };
  const hours = hText === "" ? 0 : Number(hText);
  const minutes = mText === "" ? 0 : Number(mText);
  if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59) return { ok: false };
  const total = hours * 60 + minutes;
  if (total < 1 || total > 1440) return { ok: false };
  return { ok: true, durationMinutes: String(total) };
}

export function readExamPaperForm(formData: FormData): ExamPaperDraft {
  const type = text(formData, "paperType");
  const session = text(formData, "session");
  const id = text(formData, "id");
  const hasSplitDuration = formData.has("durationHours") || formData.has("durationMinutesPart");
  let durationMinutes = text(formData, "durationMinutes");
  if (hasSplitDuration) {
    const parsed = parseDurationParts(text(formData, "durationHours"), text(formData, "durationMinutesPart"));
    durationMinutes = parsed.ok ? parsed.durationMinutes : "invalid";
  }
  let sectionA = text(formData, "sectionADurationMinutes");
  let sectionB = text(formData, "sectionBDurationMinutes");
  const separateSections = formData.has("sectionTiming") ? text(formData, "sectionTiming") === "separate" : Boolean(sectionA || sectionB);
  if (!separateSections) {
    sectionA = "";
    sectionB = "";
  }
  return {
    ...(id ? { id } : {}),
    subjectId: text(formData, "subjectId"),
    title: text(formData, "title"),
    examBody: text(formData, "examBody").toUpperCase(),
    examination: text(formData, "examination"),
    year: text(formData, "year"),
    paperNumber: text(formData, "paperNumber"),
    paperType: (EXAM_PAPER_TYPES as readonly string[]).includes(type) ? (type as ExamPaperType) : "",
    session: (EXAM_PAPER_SESSIONS as readonly string[]).includes(session) ? (session as ExamPaperSession) : "",
    countryCode: text(formData, "countryCode").toUpperCase(),
    durationMinutes,
    sectionADurationMinutes: sectionA,
    sectionBDurationMinutes: sectionB,
    separateSections,
    candidateCategory: text(formData, "candidateCategory"),
    examVersion: text(formData, "examVersion"),
    sourceClassification: text(formData, "sourceClassification"),
    instructions: text(formData, "instructions"),
    expectedQuestionCount: text(formData, "expectedQuestionCount"),
    questionSelectionRule: selectionRule(text(formData, "questionSelectionRule")),
    selectionCount: text(formData, "selectionCount"),
    selectionAdditional: text(formData, "selectionAdditional"),
    requiredQuestionIds: formData.getAll("requiredQuestionId").map(String),
    paperQuestionIds: formData.getAll("paperQuestionId").map(String),
  };
}

const integer = (value: string, min: number, max: number) =>
  value === "" || (/^\d+$/.test(value) && Number(value) >= min && Number(value) <= max);

export function validateExamPaper(draft: ExamPaperDraft) {
  const errors: ExamPaperFormState["fieldErrors"] = {};
  if (!isUuid(draft.subjectId)) errors.subjectId = "subjectRequired";
  if (draft.title.length > 180) errors.title = "titleTooLong";
  if (draft.examBody && (draft.examBody.length < 2 || draft.examBody.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} .&'/-]*$/u.test(draft.examBody))) {
    errors.examBody = "examBodyInvalid";
  }
  if (draft.examination.length > 80) errors.examination = "examinationTooLong";
  if (!integer(draft.year, 1990, 2100)) errors.year = "yearInvalid";
  if (draft.paperNumber && (draft.paperNumber.length > 20 || !/^[\p{L}\p{N}][\p{L}\p{N} .&'/-]*$/u.test(draft.paperNumber))) {
    errors.paperNumber = "paperNumberInvalid";
  }
  if (draft.paperType && !(EXAM_PAPER_TYPES as readonly string[]).includes(draft.paperType)) errors.paperType = "paperTypeInvalid";
  if (draft.session && !(EXAM_PAPER_SESSIONS as readonly string[]).includes(draft.session)) errors.session = "sessionInvalid";
  // New papers need a deliberate choice; legacy papers may stay unconfirmed until corrected.
  if (!draft.id && !draft.session) errors.session = "sessionRequired";
  if (draft.countryCode && draft.countryCode !== "REGIONAL" && !/^[A-Z]{2}$/.test(draft.countryCode)) errors.countryCode = "countryInvalid";
  if (!integer(draft.durationMinutes, 1, 1440)) errors.durationMinutes = "durationInvalid";
  if (draft.paperType === "mixed") {
    const hasSplit = draft.separateSections ?? (draft.sectionADurationMinutes !== "" || draft.sectionBDurationMinutes !== "");
    if (hasSplit) {
      const aOk = integer(draft.sectionADurationMinutes, 1, 1440) && draft.sectionADurationMinutes !== "";
      const bOk = integer(draft.sectionBDurationMinutes, 1, 1440) && draft.sectionBDurationMinutes !== "";
      const total = Number(draft.durationMinutes);
      if (
        !aOk ||
        !bOk ||
        !Number.isFinite(total) ||
        Number(draft.sectionADurationMinutes) + Number(draft.sectionBDurationMinutes) !== total
      ) {
        errors.sectionADurationMinutes = "sectionDurationInvalid";
        errors.sectionBDurationMinutes = "sectionDurationInvalid";
      }
    }
  }
  if (draft.instructions.length > 4000) errors.instructions = "instructionsTooLong";
  if (!integer(draft.expectedQuestionCount, 1, 500)) errors.expectedQuestionCount = "expectedCountInvalid";
  if (draft.questionSelectionRule && selectionRuleIssues(draft).length) errors.questionSelectionRule = "selectionRuleInvalid";
  return Object.keys(errors).length ? { ok: false as const, errors } : { ok: true as const };
}

export function examPaperPayload(draft: ExamPaperDraft) {
  return {
    id: draft.id ?? null,
    subject_id: draft.subjectId,
    exam_body: draft.examBody || null,
    examination: draft.examination || null,
    year: draft.year || null,
    paper_number: draft.paperNumber || null,
    paper_type: draft.paperType || null,
    session: draft.session || null,
    country_code: draft.countryCode || null,
    duration_minutes: draft.durationMinutes || null,
    section_a_duration_minutes:
      draft.paperType === "mixed" && draft.sectionADurationMinutes
        ? draft.sectionADurationMinutes
        : null,
    section_b_duration_minutes:
      draft.paperType === "mixed" && draft.sectionBDurationMinutes
        ? draft.sectionBDurationMinutes
        : null,
    instructions: draft.instructions || null,
    expected_question_count: draft.expectedQuestionCount || null,
    question_selection_rule: draft.questionSelectionRule || null,
    question_selection_config: draft.questionSelectionRule === "answer_any"
      ? { count: Number(draft.selectionCount) }
      : draft.questionSelectionRule === "required_plus_any"
        ? { requiredQuestionIds: draft.requiredQuestionIds, additionalCount: Number(draft.selectionAdditional) }
        : null,
  };
}

/** Unclassified papers cannot be newly published; surface that beside the other missing details. */
export function withSessionRequirement<T extends { missingDetails: string[] }>(state: T, session: string | null | undefined): T {
  if (session !== null || state.missingDetails.includes("session")) return state;
  const next = { ...state, missingDetails: ["session", ...state.missingDetails] };
  if ("ready" in next) (next as { ready: boolean }).ready = false;
  if ("publishable" in next) (next as { publishable: boolean }).publishable = false;
  return next;
}

export function paperTypeChoices(current: ExamPaperType | "" | null | undefined) {
  return current === "practical" ? EXAM_PAPER_TYPES : EXAM_PAPER_FORM_TYPES;
}

export function draftFromExamPaper(record: ExamPaperRecord): ExamPaperDraft {
  return {
    id: record.id,
    subjectId: record.subjectId,
    title: record.title ?? "",
    examBody: record.examBody ?? "",
    examination: record.examination ?? "",
    year: record.year ? String(record.year) : "",
    confirmedComponent: record.confirmedComponent,
    paperNumber: record.paperNumber ?? "",
    paperType: record.paperType ?? "",
    session: record.session ?? "",
    countryCode: record.countryCode ?? "",
    durationMinutes: record.durationMinutes ? String(record.durationMinutes) : "",
    sectionADurationMinutes: record.sectionADurationMinutes ? String(record.sectionADurationMinutes) : "",
    sectionBDurationMinutes: record.sectionBDurationMinutes ? String(record.sectionBDurationMinutes) : "",
    separateSections: Boolean(record.sectionADurationMinutes || record.sectionBDurationMinutes),
    candidateCategory: record.candidateCategory ?? "",
    examVersion: record.examVersion ?? "",
    sourceClassification: record.sourceClassification ?? "",
    instructions: record.instructions ?? "",
    expectedQuestionCount: record.expectedQuestionCount ? String(record.expectedQuestionCount) : "",
    questionSelectionRule: selectionRule(record.questionSelectionRule ?? ""),
    selectionCount: record.questionSelectionConfig?.count ? String(record.questionSelectionConfig.count) : "",
    selectionAdditional: record.questionSelectionConfig?.additionalCount ? String(record.questionSelectionConfig.additionalCount) : "",
    requiredQuestionIds: record.questionSelectionConfig?.requiredQuestionIds ?? [],
    paperQuestionIds: record.members.map((member) => member.questionId),
  };
}

export function paperDisplayName(paper: {
  subjectName?: string | null;
  year?: number | null;
  /** Already-translated session label (e.g. May/June). Omitted when blank. */
  sessionLabel?: string | null;
  typeLabel?: string | null;
}) {
  return [paper.subjectName, paper.year, paper.sessionLabel, paper.typeLabel]
    .filter((part) => part !== null && part !== undefined && String(part).trim() !== "")
    .join(" · ") || "Untitled paper";
}
