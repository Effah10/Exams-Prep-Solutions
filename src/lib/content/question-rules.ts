/**
 * Question bank and editor rules shared by the admin actions, the development fixture and tests.
 * Pure: no database or framework imports.
 */

export const QUESTION_KINDS = ["objective", "theory"] as const;
export const QUESTION_STATES = ["draft", "published", "archived"] as const;
export const QUESTION_DIFFICULTIES = ["easy", "medium", "hard"] as const;

export type QuestionKind = (typeof QUESTION_KINDS)[number];
export type QuestionState = (typeof QUESTION_STATES)[number];
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];
/** "" is Unclassified. It is never treated as a difficulty. */
export type QuestionDifficultyChoice = QuestionDifficulty | "";
export type QuestionIntent = "draft" | "publish";

/** Mirrors the database: 2-8 options (labels A-H), marks numeric(6,2) > 0. */
export const QUESTION_LIMITS = {
  text: 8000,
  option: 500,
  explanation: 4000,
  modelAnswer: 8000,
  point: 500,
  source: 120,
  minOptions: 2,
  maxOptions: 8,
  maxPoints: 20,
  maxMarks: 50,
  minYear: 1990,
  maxYear: 2100,
} as const;

export const QUESTION_FIELD_ERRORS = [
  "subjectRequired",
  "topicInvalid",
  "topicMismatch",
  "questionRequired",
  "questionTooLong",
  "optionsMin",
  "optionRequired",
  "optionTooLong",
  "optionDuplicate",
  "correctRequired",
  "explanationRequired",
  "explanationTooLong",
  "modelAnswerRequired",
  "modelAnswerTooLong",
  "pointsMin",
  "pointRequired",
  "pointTooLong",
  "marksInvalid",
  "yearInvalid",
  "sourceTooLong",
  "questionIncomplete",
] as const;

export type QuestionFieldError = (typeof QUESTION_FIELD_ERRORS)[number];

export const QUESTION_ERRORS = [
  "invalid",
  "permission",
  "publishPermission",
  "notFound",
  "archived",
  "typeLocked",
  "saveFailed",
  "statusFailed",
] as const;

export type QuestionError = (typeof QUESTION_ERRORS)[number];

export type QuestionFieldErrors = Partial<Record<string, QuestionFieldError>>;

export type QuestionFormState = {
  error?: QuestionError;
  fieldErrors?: QuestionFieldErrors;
  /** The intent of the failed attempt, so the editor can explain draft versus publish checks. */
  intent?: QuestionIntent;
  attempt?: number;
};

export type QuestionStatusState = { error?: QuestionError; attempt?: number };

/** Result of saving one draft sent as data ("Save and add another" and batch entries). */
export type QuestionEntryResult =
  | { status: "ok"; id: string; saved: "draft" | "published"; alreadySaved: boolean }
  | { status: "error"; error: QuestionError; fieldErrors?: QuestionFieldErrors };

export type QuestionEntryAction = (input: { draft: QuestionDraft; intent: QuestionIntent }) => Promise<QuestionEntryResult>;

export const QUESTION_NOTICES = [
  "questionCreated",
  "questionSaved",
  "questionPublished",
  "questionUpdatedLive",
  "questionUnpublished",
  "questionArchived",
  "questionRestored",
  "questionDeleted",
] as const;

export type QuestionNotice = (typeof QUESTION_NOTICES)[number];

export function parseQuestionNotice(value: string | undefined): QuestionNotice | null {
  return (QUESTION_NOTICES as readonly string[]).includes(value ?? "") ? (value as QuestionNotice) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/* ------------------------------------------------------------------------------------------------ */
/* Editor form                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

export type QuestionPointDraft = { text: string; marks: string };

/** Everything the editor submits, as typed. Also the editor's client state. */
export type QuestionDraft = {
  id?: string;
  questionType: QuestionKind;
  subjectId: string;
  /** "" when the question has no topic. */
  topicId: string;
  difficulty: QuestionDifficultyChoice;
  /** Confirms an existing, unreviewed difficulty without changing it. */
  confirmDifficulty?: boolean;
  year: string;
  source: string;
  questionText: string;
  explanation: string;
  modelAnswer: string;
  options: string[];
  /** Index into `options`, or -1 when no answer is marked. */
  correctIndex: number;
  points: QuestionPointDraft[];
};

export function parseDifficulty(value: unknown): QuestionDifficultyChoice {
  return typeof value === "string" && (QUESTION_DIFFICULTIES as readonly string[]).includes(value) ? (value as QuestionDifficulty) : "";
}

export function emptyQuestionDraft(questionType: QuestionKind, subjectId = "", topicId = ""): QuestionDraft {
  return {
    questionType,
    subjectId,
    topicId,
    difficulty: "",
    year: "",
    source: "",
    questionText: "",
    explanation: "",
    modelAnswer: "",
    options: ["", "", "", ""],
    correctIndex: -1,
    points: [{ text: "", marks: "1" }],
  };
}

function read(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function boundedCount(value: string, max: number) {
  const count = Number.parseInt(value, 10);
  return Number.isFinite(count) ? Math.min(Math.max(count, 0), max) : 0;
}

export function readQuestionForm(formData: FormData): { draft: QuestionDraft; intent: QuestionIntent } {
  const questionType: QuestionKind = read(formData, "questionType") === "theory" ? "theory" : "objective";
  const optionCount = boundedCount(read(formData, "optionCount"), QUESTION_LIMITS.maxOptions);
  const pointCount = boundedCount(read(formData, "pointCount"), QUESTION_LIMITS.maxPoints);
  const correct = read(formData, "correctOption");
  const correctIndex = /^\d+$/.test(correct) && Number(correct) < optionCount ? Number(correct) : -1;
  const id = read(formData, "id");

  return {
    intent: read(formData, "intent") === "publish" ? "publish" : "draft",
    draft: {
      ...(id ? { id } : {}),
      questionType,
      subjectId: read(formData, "subjectId").trim(),
      topicId: read(formData, "topicId").trim(),
      difficulty: parseDifficulty(read(formData, "difficulty")),
      ...(read(formData, "confirmDifficulty") === "true" ? { confirmDifficulty: true } : {}),
      year: read(formData, "year").trim(),
      source: read(formData, "source"),
      questionText: read(formData, "questionText"),
      explanation: read(formData, "explanation"),
      modelAnswer: read(formData, "modelAnswer"),
      options: Array.from({ length: optionCount }, (_, index) => read(formData, `option-${index}`)),
      correctIndex,
      points: Array.from({ length: pointCount }, (_, index) => ({
        text: read(formData, `pointText-${index}`),
        marks: read(formData, `pointMarks-${index}`).trim(),
      })),
    },
  };
}

/**
 * Turns a draft received as data (untrusted) into the editor's form fields, so it goes through
 * exactly the same parsing as a submitted form. Unknown shapes become empty values.
 */
export function draftToFormData(input: unknown, intent: unknown): FormData {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
  const list = (value: unknown) => (Array.isArray(value) ? value.slice(0, QUESTION_LIMITS.maxOptions) : []);
  const form = new FormData();
  const id = text(source.id);
  if (id) form.set("id", id);
  form.set("intent", intent === "publish" ? "publish" : "draft");
  for (const key of ["questionType", "subjectId", "topicId", "difficulty", "year", "source", "questionText", "explanation", "modelAnswer"]) {
    form.set(key, text(source[key]));
  }
  if (source.confirmDifficulty === true) form.set("confirmDifficulty", "true");
  const options = list(source.options);
  form.set("optionCount", String(options.length));
  options.forEach((option, index) => form.set(`option-${index}`, text(option)));
  if (typeof source.correctIndex === "number" && Number.isInteger(source.correctIndex) && source.correctIndex >= 0) {
    form.set("correctOption", String(source.correctIndex));
  }
  const points = (Array.isArray(source.points) ? source.points : []).slice(0, QUESTION_LIMITS.maxPoints);
  form.set("pointCount", String(points.length));
  points.forEach((point, index) => {
    const row = (point && typeof point === "object" ? point : {}) as Record<string, unknown>;
    form.set(`pointText-${index}`, text(row.text));
    form.set(`pointMarks-${index}`, text(row.marks));
  });
  return form;
}

/** A fresh draft that keeps the shared details (type, subject, topic, difficulty, year, source). */
export function nextDraftFrom(previous: QuestionDraft): QuestionDraft {
  return {
    ...emptyQuestionDraft(previous.questionType, previous.subjectId, previous.topicId),
    difficulty: previous.difficulty,
    year: previous.year,
    source: previous.source,
  };
}

export type CleanQuestion = {
  questionType: QuestionKind;
  subjectId: string;
  topicId: string | null;
  difficulty: QuestionDifficulty | null;
  confirmDifficulty: boolean;
  year: number | null;
  source: string | null;
  questionText: string;
  explanation: string | null;
  modelAnswer: string | null;
  options: { text: string; isCorrect: boolean }[];
  points: { text: string; marks: number }[];
};

export type QuestionValidation = { ok: true; question: CleanQuestion } | { ok: false; fieldErrors: QuestionFieldErrors };

function sameText(a: string, b: string) {
  return a.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase() === b.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

function parseMarks(value: string): number | null {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) return null;
  const marks = Number(value);
  return marks > 0 && marks <= QUESTION_LIMITS.maxMarks ? marks : null;
}

/**
 * Drafts need only what the database requires (subject, question text, and either two
 * options with one marked correct or one marking point); empty rows are left out. Publishing
 * also requires the explanation or model answer and no empty rows.
 */
export function validateQuestion(draft: QuestionDraft, intent: QuestionIntent): QuestionValidation {
  const errors: QuestionFieldErrors = {};
  const publishing = intent === "publish";
  const L = QUESTION_LIMITS;

  if (!isUuid(draft.subjectId)) errors.subjectId = "subjectRequired";
  if (draft.topicId && !isUuid(draft.topicId)) errors.topicId = "topicInvalid";

  const questionText = draft.questionText.trim();
  if (!questionText) errors.questionText = "questionRequired";
  else if (questionText.length > L.text) errors.questionText = "questionTooLong";
  else if (publishing && isThinQuestionPreview(questionText)) errors.questionText = "questionIncomplete";

  let year: number | null = null;
  if (draft.year) {
    year = /^\d{4}$/.test(draft.year) ? Number(draft.year) : Number.NaN;
    if (!(year >= L.minYear && year <= L.maxYear)) errors.year = "yearInvalid";
  }
  const source = draft.source.trim();
  if (source.length > L.source) errors.source = "sourceTooLong";

  const explanation = draft.explanation.trim();
  const modelAnswer = draft.modelAnswer.trim();
  const options: CleanQuestion["options"] = [];
  const points: CleanQuestion["points"] = [];

  if (draft.questionType === "objective") {
    if (explanation.length > L.explanation) errors.explanation = "explanationTooLong";
    else if (publishing && !explanation) errors.explanation = "explanationRequired";

    draft.options.slice(0, L.maxOptions).forEach((raw, index) => {
      const text = raw.trim();
      if (!text) {
        if (publishing) errors[`option-${index}`] = "optionRequired";
        return;
      }
      if (text.length > L.option) {
        errors[`option-${index}`] = "optionTooLong";
        return;
      }
      if (publishing && options.some((option) => sameText(option.text, text))) {
        errors[`option-${index}`] = "optionDuplicate";
        return;
      }
      options.push({ text, isCorrect: index === draft.correctIndex });
    });

    const filled = draft.options.filter((option) => option.trim()).length;
    if (filled < L.minOptions) errors.options = "optionsMin";
    const correctText = draft.options[draft.correctIndex]?.trim();
    if (!correctText) errors.correctOption = "correctRequired";
  } else {
    if (modelAnswer.length > L.modelAnswer) errors.modelAnswer = "modelAnswerTooLong";
    else if (publishing && !modelAnswer) errors.modelAnswer = "modelAnswerRequired";

    draft.points.slice(0, L.maxPoints).forEach((point, index) => {
      const text = point.text.trim();
      if (!text) {
        if (publishing) errors[`pointText-${index}`] = "pointRequired";
        return;
      }
      if (text.length > L.point) errors[`pointText-${index}`] = "pointTooLong";
      const marks = parseMarks(point.marks);
      if (marks === null) errors[`pointMarks-${index}`] = "marksInvalid";
      if (text.length <= L.point && marks !== null) points.push({ text, marks });
    });

    if (!draft.points.some((point) => point.text.trim())) errors.points = "pointsMin";
  }

  if (Object.keys(errors).length) return { ok: false, fieldErrors: errors };

  return {
    ok: true,
    question: {
      questionType: draft.questionType,
      subjectId: draft.subjectId,
      topicId: draft.topicId || null,
      difficulty: draft.difficulty || null,
      confirmDifficulty: Boolean(draft.confirmDifficulty && draft.difficulty),
      year,
      source: source || null,
      questionText,
      explanation: draft.questionType === "objective" ? explanation || null : null,
      modelAnswer: draft.questionType === "theory" ? modelAnswer || null : null,
      options: draft.questionType === "objective" ? options : [],
      points: draft.questionType === "theory" ? points : [],
    },
  };
}

/** The `admin_save_question` payload: one call saves the question and replaces its options or marking points. */
export type QuestionPayload = {
  id: string | null;
  subject_id: string;
  topic_id: string | null;
  question_type: QuestionKind;
  question_text: string;
  year: number | null;
  source: string | null;
  /** null is Unclassified. */
  difficulty: QuestionDifficulty | null;
  /** Confirms the saved classification; the database requires content.edit. */
  difficulty_reviewed?: true;
  explanation: string | null;
  model_answer: string | null;
  status: "draft" | "published";
  options?: { option_text: string; is_correct: boolean; display_order: number }[];
  marking_points?: { point_text: string; marks: number; display_order: number }[];
};

export function questionPayload(id: string | null, question: CleanQuestion, status: "draft" | "published"): QuestionPayload {
  return {
    id,
    subject_id: question.subjectId,
    topic_id: question.topicId,
    question_type: question.questionType,
    question_text: question.questionText,
    year: question.year,
    source: question.source,
    difficulty: question.difficulty,
    ...(question.confirmDifficulty ? { difficulty_reviewed: true as const } : {}),
    explanation: question.explanation,
    model_answer: question.modelAnswer,
    status,
    ...(question.questionType === "objective"
      ? { options: question.options.map((option, index) => ({ option_text: option.text, is_correct: option.isCorrect, display_order: index + 1 })) }
      : { marking_points: question.points.map((point, index) => ({ point_text: point.text, marks: point.marks, display_order: index + 1 })) }),
  };
}

export function optionLetter(index: number) {
  return String.fromCharCode(65 + index);
}

export function totalMarks(points: { marks: number | string }[]) {
  return Math.round(points.reduce((sum, point) => sum + (Number(point.marks) || 0), 0) * 100) / 100;
}

/* ------------------------------------------------------------------------------------------------ */
/* Question bank filters                                                                            */
/* ------------------------------------------------------------------------------------------------ */

export const QUESTION_PAGE_SIZE = 20;
const MAX_PAGE = 5000;

/** Bank topic filter value for questions without a topic. */
export const NO_TOPIC_FILTER = "none";

export type QuestionFilters = {
  q: string;
  subjectId: string;
  /** A topic id (with a subject), NO_TOPIC_FILTER, or "". */
  topicId: string;
  /** Exam paper membership filter (within a subject). */
  examPaperId: string;
  /** Calendar year on the question row, or "". */
  year: string;
  type: QuestionKind | "";
  status: QuestionState | "";
  page: number;
};

export type QuestionBankSummary = {
  total: number;
  draft: number;
  published: number;
  archived: number;
};

type FilterInput = {
  q?: string;
  subject?: string;
  topic?: string;
  paper?: string;
  year?: string;
  type?: string;
  status?: string;
  page?: string;
};

function parseFilterYear(value: string | undefined) {
  const year = (value ?? "").trim();
  if (!/^(19|20)\d{2}$/.test(year)) return "";
  const n = Number(year);
  return n >= QUESTION_LIMITS.minYear && n <= QUESTION_LIMITS.maxYear ? year : "";
}

export function parseQuestionFilters(input: FilterInput): QuestionFilters {
  const subjectId = isUuid(input.subject) ? input.subject : "";
  const page = Number.parseInt(input.page ?? "", 10);
  return {
    q: (input.q ?? "").replace(/\s+/g, " ").trim().slice(0, 100),
    subjectId,
    topicId: input.topic === NO_TOPIC_FILTER ? NO_TOPIC_FILTER : subjectId && isUuid(input.topic) ? input.topic : "",
    examPaperId: subjectId && isUuid(input.paper) ? input.paper : "",
    year: parseFilterYear(input.year),
    type: (QUESTION_KINDS as readonly string[]).includes(input.type ?? "") ? (input.type as QuestionKind) : "",
    status: (QUESTION_STATES as readonly string[]).includes(input.status ?? "") ? (input.status as QuestionState) : "",
    page: Number.isFinite(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

/** Query string for the bank with the given filters; empty values and page 1 are omitted. */
export function questionFilterQuery(filters: QuestionFilters, page = filters.page): string {
  const search = new URLSearchParams();
  if (filters.q) search.set("q", filters.q);
  if (filters.subjectId) search.set("subject", filters.subjectId);
  if (filters.topicId) search.set("topic", filters.topicId);
  if (filters.examPaperId) search.set("paper", filters.examPaperId);
  if (filters.year) search.set("year", filters.year);
  if (filters.type) search.set("type", filters.type);
  if (filters.status) search.set("status", filters.status);
  if (page > 1) search.set("page", String(page));
  return search.toString();
}

export function hasActiveFilters(filters: QuestionFilters) {
  return Boolean(
    filters.q || filters.subjectId || filters.topicId || filters.examPaperId || filters.year || filters.type || filters.status,
  );
}

/** Overview wall of subject cards is retired; the bank always opens as a searchable workspace. */
export function isQuestionBankOverview(_filters?: QuestionFilters) {
  void _filters;
  return false;
}

/**
 * The bank position an editor returns to. Only recognised filter values survive, so the value can
 * be carried through links and forms without becoming an open redirect.
 */
export function sanitizeReturnQuery(value: string | undefined | null): string {
  if (!value) return "";
  const params = new URLSearchParams(value.startsWith("?") ? value.slice(1) : value);
  return questionFilterQuery(
    parseQuestionFilters({
      q: params.get("q") ?? undefined,
      subject: params.get("subject") ?? undefined,
      topic: params.get("topic") ?? undefined,
      paper: params.get("paper") ?? undefined,
      year: params.get("year") ?? undefined,
      type: params.get("type") ?? undefined,
      status: params.get("status") ?? undefined,
      page: params.get("page") ?? undefined,
    }),
  );
}

/** A question's page under `base`, with an optional notice and the bank position to return to. */
export function questionPath(base: string, id: string, params: { notice?: string | null; from?: string; extra?: Record<string, string> } = {}) {
  const search = new URLSearchParams(params.extra);
  if (params.notice) search.set("notice", params.notice);
  if (params.from) search.set("from", params.from);
  const query = search.toString();
  return `${base}/${id}${query ? `?${query}` : ""}`;
}

/** Escapes LIKE wildcards so a search for "50%" matches literally. */
export function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/* ------------------------------------------------------------------------------------------------ */
/* Read models                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

export type QuestionBankItem = {
  id: string;
  questionType: QuestionKind;
  status: QuestionState;
  difficulty: QuestionDifficulty | null;
  difficultyReviewed: boolean;
  preview: string;
  /** True when stored text is only a source number / empty shell and needs staff repair. */
  previewIncomplete: boolean;
  subjectId: string;
  subjectName: string;
  topicId: string | null;
  topicName: string | null;
  year: number | null;
  optionCount: number;
  totalMarks: number;
  updatedAt: string;
};

/** Detect theory/objective bank rows whose stored text is only a bare number like "9.". */
export function isThinQuestionPreview(preview: string) {
  const text = preview.replace(/\s+/g, " ").trim();
  if (!text) return true;
  return /^\d{1,3}[.)]?$/.test(text);
}

export type QuestionBankPage = {
  items: QuestionBankItem[];
  total: number;
  page: number;
  pageCount: number;
};

export type QuestionEditorRecord = {
  id: string;
  questionType: QuestionKind;
  status: QuestionState;
  subjectId: string;
  subjectName: string;
  topicId: string | null;
  topicName: string | null;
  difficulty: QuestionDifficulty | null;
  difficultyReviewed: boolean;
  year: number | null;
  source: string | null;
  questionText: string;
  explanation: string | null;
  modelAnswer: string | null;
  version: number;
  updatedAt: string;
  publication: QuestionPublication;
  options: { label: string; text: string; isCorrect: boolean }[];
  points: { text: string; marks: number }[];
};

/**
 * Database-maintained. `historyKnown` is false for questions created before these dates were
 * recorded; their first publication date stays unknown even after a later republication.
 */
export type QuestionPublication = {
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  historyKnown: boolean;
};

export type QuestionSubjectOption = { id: string; name: string; isActive: boolean };
export type QuestionTopicOption = { id: string; subjectId: string; name: string; isActive: boolean };

export function draftFromRecord(record: QuestionEditorRecord): QuestionDraft {
  const correctIndex = record.options.findIndex((option) => option.isCorrect);
  return {
    id: record.id,
    questionType: record.questionType,
    subjectId: record.subjectId,
    topicId: record.topicId ?? "",
    difficulty: record.difficulty ?? "",
    year: record.year ? String(record.year) : "",
    source: record.source ?? "",
    questionText: record.questionText,
    explanation: record.explanation ?? "",
    modelAnswer: record.modelAnswer ?? "",
    options: record.questionType === "objective" ? record.options.map((option) => option.text) : ["", "", "", ""],
    correctIndex,
    points: record.points.length ? record.points.map((point) => ({ text: point.text, marks: String(point.marks) })) : [{ text: "", marks: "1" }],
  };
}

/** What the signed-in admin may do with a question in its current state. */
export function questionCapabilities(status: QuestionState | null, permissions: { edit: boolean; publish: boolean }) {
  const published = status === "published";
  return {
    canEditContent: permissions.edit && status !== "archived" && (!published || permissions.publish),
    canPublish: permissions.edit && permissions.publish && status !== "archived",
    canArchive: permissions.edit && status !== null && status !== "archived" && (!published || permissions.publish),
    canRestore: permissions.edit && status === "archived",
    canUnpublish: permissions.edit && permissions.publish && published,
  };
}
