import "server-only";

import { parseExamPaperSession, type ExamPaperSession } from "@/lib/content/exam-paper-rules";
import type { QuestionDifficulty } from "@/lib/content/question-rules";
import {
  EXTRACTOR_VERSION,
  batchProgress,
  importDocumentKind,
  importSavedQuestionsFullyAttached,
  itemHeldForReview,
  type ImportDocumentKind,
  type ImportStatusInput,
  type ImportBatchStatus,
  type ImportDuplicateDecision,
  type ImportDuplicateMatch,
  type ImportReviewHistoryEntry,
  type ImportReviewState,
  type ImportWorking,
  workingFromExtracted,
} from "@/lib/import/batch-rules";
import type { AnswerKeyParseResult } from "@/lib/import/answer-key";
import type { AnswerMatchSummary } from "@/lib/import/answer-match";
import type { ExtractionResult, ExtractedQuestion } from "@/lib/import/docx/extract";
import type { PaperExtractionResult } from "@/lib/import/docx/paper";
import type { ExtractedTheoryQuestion } from "@/lib/import/docx/theory";
import {
  normalizeTheoryPrompt,
  type PaperNumberOccupancy,
} from "@/lib/import/exact-reuse";
import { missingMembershipsByDestination } from "@/lib/import/mixed-destination";
import {
  buildPaperImportPlan,
  overlayCanonicalPaperMarks,
  parseTheoryWorking,
  storedMark,
  theoryItemCanSave,
  theoryPartSignature,
  theoryPromptText,
  type TheoryDetected,
  type TheoryWorkingTree,
} from "@/lib/import/theory-stage";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export type ImportBatchListItem = {
  id: string;
  status: ImportBatchStatus;
  sourceFilename: string;
  sourceBytes: number;
  examPaperId: string | null;
  paperTitle: string | null;
  paperSubject: string | null;
  paperYear: number | null;
  paperType: string | null;
  /** Stored exam_papers.session for the linked paper; never inferred from the filename. */
  paperSession: string | null;
  paperStatus: string | null;
  documentKind: ImportDocumentKind | null;
  documentRole: "questions" | "answers" | "combined" | null;
  /** Parsed answer-key entry count for answers-only list rows. */
  answerEntryCount?: number;
  /** True when at least one saved item is attached to the destination paper. */
  questionsAttachedToPaper: boolean;
  hasPaperLink: boolean;
  extractedAt: string | null;
  sourceSha256?: string | null;
  /** Item counts. Null only when the list could not load items. */
  progress: ReturnType<typeof batchProgress> | null;
  summary: Record<string, unknown>;
  rejectionCode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ImportBatchItemRecord = {
  id: string;
  batchId: string;
  sequence: number;
  sourceNumber: number | null;
  extracted: ExtractedQuestion;
  working: ImportWorking;
  answerConfirmed: boolean;
  warnings: ExtractedQuestion["warnings"];
  resolvedWarnings: string[];
  reviewState: ImportReviewState;
  duplicateMatches: ImportDuplicateMatch[];
  duplicateDecision: ImportDuplicateDecision | null;
  linkedQuestionId: string | null;
  savedQuestionId: string | null;
  reviewHistory: ImportReviewHistoryEntry[];
  heldForReview: boolean;
  updatedAt: string;
  itemKind: "objective" | "theory" | null;
  sectionId: string | null;
  theory: TheoryWorkingTree | null;
  theoryExtracted: TheoryWorkingTree | null;
  theoryCanSave: boolean;
  /** Occupant of this item's source number on the linked theory paper, when present. */
  paperNumberOccupancy: PaperNumberOccupancy | null;
};

export type ImportSectionRecord = {
  id: string;
  batchId: string;
  kind: "objective" | "theory";
  ordinal: number;
  sourceLabel: string | null;
  sourceTitle: string | null;
  detected: TheoryDetected;
  examPaperId: string | null;
  paperTitle: string | null;
  linkedPaper: ImportLinkedPaper | null;
};

export type ImportLinkedPaper = {
  id: string;
  title: string | null;
  subject: string | null;
  year: number | null;
  paperType: string | null;
  paperNumber: string | null;
  examBody: string | null;
  session: string | null;
  durationMinutes: number | null;
  expectedQuestionCount: number | null;
  questionCount: number | null;
  status?: string | null;
  instructions?: string | null;
  hasStructure?: boolean;
};

export type ImportPaperOption = {
  id: string;
  title: string;
  paperType: string | null;
  subjectId: string | null;
  subjectName: string | null;
  year: number | null;
  paperNumber: string | null;
  examBody: string | null;
  session?: string | null;
  status?: string | null;
  updatedAt?: string | null;
  questionCount?: number | null;
};

export type ImportSubjectOption = { id: string; name: string };

export type ImportPaperMembership = {
  /** Every question on the linked paper. */
  paperTotal: number;
  /** Saved items from this import whose bank question is on the linked paper. */
  savedOnPaper: number;
  savedTotal: number;
};

export type ImportSectionMembership = {
  sectionId: string;
  kind: "objective" | "theory";
  paperId: string | null;
  paperTitle: string | null;
  paperType: string | null;
  savedTotal: number;
  savedOnPaper: number;
  missing: number;
  paperTotal: number;
};

export type ImportBatchRecord = ImportBatchListItem & {
  sourceSha256: string;
  answerKey: AnswerKeyParseResult | null;
  answerMatchSummary: AnswerMatchSummary | null;
  paperMembership?: ImportPaperMembership | null;
  sectionMemberships?: ImportSectionMembership[];
  destinationModePreference?: "mixed" | "split" | null;
  /** Session chosen at upload; default for papers created from this import. */
  requestedSession?: ExamPaperSession | null;
  paperSuggestions: ExtractionResult["paperSuggestions"];
  rejectionCode: string | null;
  rejectionMessage: string | null;
  items: ImportBatchItemRecord[];
  sections: ImportSectionRecord[];
  reviewerNames: Record<string, string>;
};

type PaperFact = {
  title: string | null;
  subject: string | null;
  year: number | null;
  paperType: string | null;
  paperNumber: string | null;
  examBody: string | null;
  session: string | null;
  durationMinutes: number | null;
  expectedQuestionCount: number | null;
  questionCount: number | null;
  status: string | null;
  instructions: string | null;
  hasStructure: boolean;
};

function parseDocumentRole(value: unknown): ImportBatchListItem["documentRole"] {
  return value === "questions" || value === "answers" || value === "combined" ? value : null;
}

function parseAnswerKey(value: unknown): AnswerKeyParseResult | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<AnswerKeyParseResult>;
  if (!Array.isArray(raw.entries)) return null;
  return {
    entries: raw.entries as AnswerKeyParseResult["entries"],
    conflicts: Array.isArray(raw.conflicts) ? (raw.conflicts as AnswerKeyParseResult["conflicts"]) : [],
    unmatched: Array.isArray(raw.unmatched) ? (raw.unmatched as AnswerKeyParseResult["unmatched"]) : [],
    duplicates: Array.isArray(raw.duplicates) ? (raw.duplicates as AnswerKeyParseResult["duplicates"]) : [],
  };
}

function parseAnswerMatchSummary(value: unknown): AnswerMatchSummary | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<AnswerMatchSummary>;
  return {
    matched: Array.isArray(raw.matched) ? (raw.matched as AnswerMatchSummary["matched"]) : [],
    conflicts: Array.isArray(raw.conflicts) ? (raw.conflicts as AnswerMatchSummary["conflicts"]) : [],
    ambiguous: Array.isArray(raw.ambiguous) ? (raw.ambiguous as AnswerMatchSummary["ambiguous"]) : [],
    unmatchedQuestions: Array.isArray(raw.unmatchedQuestions)
      ? (raw.unmatchedQuestions as AnswerMatchSummary["unmatchedQuestions"])
      : [],
    unmatchedAnswers: Array.isArray(raw.unmatchedAnswers) ? (raw.unmatchedAnswers as AnswerMatchSummary["unmatchedAnswers"]) : [],
    answerConflicts: Array.isArray(raw.answerConflicts) ? (raw.answerConflicts as AnswerMatchSummary["answerConflicts"]) : [],
    duplicateAnswers: Array.isArray(raw.duplicateAnswers) ? (raw.duplicateAnswers as AnswerMatchSummary["duplicateAnswers"]) : [],
  };
}

function subjectName(value: unknown): string | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || !("name" in row)) return null;
  const name = String((row as { name?: string }).name ?? "").trim();
  return name || null;
}

async function loadPaperFacts(supabase: Client, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const facts = new Map<string, PaperFact>();
  if (!unique.length) return facts;
  const { data } = await supabase
    .from("exam_papers")
    .select("id, title, year, paper_type, paper_number, exam_body, session, duration_minutes, expected_question_count, status, instructions, structure, subjects(name)")
    .in("id", unique);
  const { data: members, error: membersError } = await supabase
    .from("exam_paper_questions")
    .select("paper_id")
    .in("paper_id", unique);
  const counts = new Map<string, number>();
  if (!membersError) {
    for (const member of members ?? []) {
      const paperId = String(member.paper_id);
      counts.set(paperId, (counts.get(paperId) ?? 0) + 1);
    }
  }
  for (const row of data ?? []) {
    const title = String(row.title ?? "").trim();
    const id = String(row.id);
    facts.set(id, {
      title: title || null,
      subject: subjectName(row.subjects),
      year: row.year == null ? null : Number(row.year),
      paperType: row.paper_type ? String(row.paper_type) : null,
      paperNumber: row.paper_number ? String(row.paper_number).trim() || null : null,
      examBody: row.exam_body ? String(row.exam_body).trim() || null : null,
      session: parseExamPaperSession(row.session),
      durationMinutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
      expectedQuestionCount: row.expected_question_count == null ? null : Number(row.expected_question_count),
      questionCount: membersError ? null : counts.get(id) ?? 0,
      status: row.status ? String(row.status) : null,
      instructions: row.instructions ? String(row.instructions) : null,
      hasStructure: row.structure != null,
    });
  }
  return facts;
}

function linkedPaper(id: string, fact: PaperFact | undefined): ImportLinkedPaper | null {
  if (!fact) return null;
  return { id, ...fact };
}

function mapWorking(raw: unknown): ImportWorking {
  const value = (raw ?? {}) as Partial<ImportWorking>;
  return {
    questionText: String(value.questionText ?? ""),
    options: Array.isArray(value.options) ? value.options.map((option) => ({
      label: String((option as ImportWorking["options"][number]).label ?? ""),
      text: String((option as ImportWorking["options"][number]).text ?? ""),
    })) : [],
    correctOptionLabel: value.correctOptionLabel ?? null,
    explanation: value.explanation ?? null,
    topicId: value.topicId ?? null,
    difficulty: (value.difficulty as QuestionDifficulty | null) ?? null,
    sourceLabel: value.sourceLabel ?? null,
    ...(value.displayNumber === null || typeof value.displayNumber === "number"
      ? { displayNumber: value.displayNumber ?? null }
      : {}),
    ...(typeof value.sectionPreamble === "string" ? { sectionPreamble: value.sectionPreamble } : {}),
    ...(Array.isArray(value.assets) ? { assets: value.assets as ImportWorking["assets"] } : {}),
  };
}

export function mapImportItemRow(row: Record<string, unknown>): ImportBatchItemRecord {
  const itemKind = row.item_kind === "theory" || row.item_kind === "objective" ? row.item_kind : null;
  const theory = itemKind === "theory" ? parseTheoryWorking(row.working) : null;
  const theoryExtracted = itemKind === "theory" ? parseTheoryWorking(row.extracted) : null;
  const working = mapWorking(row.working);
  if (theory) working.questionText = theoryPromptText(theory);
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    sequence: Number(row.sequence),
    sourceNumber: row.source_number == null ? null : Number(row.source_number),
    extracted: (itemKind === "theory" ? {} : row.extracted) as ExtractedQuestion,
    working,
    answerConfirmed: Boolean(row.answer_confirmed),
    warnings: (row.warnings as ExtractedQuestion["warnings"]) ?? [],
    resolvedWarnings: Array.isArray(row.resolved_warnings) ? row.resolved_warnings.map(String) : [],
    reviewState: row.review_state as ImportReviewState,
    duplicateMatches: (row.duplicate_matches as ImportDuplicateMatch[]) ?? [],
    duplicateDecision: (row.duplicate_decision as ImportDuplicateDecision | null) ?? null,
    linkedQuestionId: row.linked_question_id ? String(row.linked_question_id) : null,
    savedQuestionId: row.saved_question_id ? String(row.saved_question_id) : null,
    reviewHistory: (row.review_history as ImportReviewHistoryEntry[]) ?? [],
    heldForReview: itemHeldForReview((row.review_history as { kind: string }[]) ?? [], row.review_state as ImportReviewState),
    updatedAt: String(row.updated_at),
    itemKind,
    sectionId: row.section_id ? String(row.section_id) : null,
    theory,
    theoryExtracted,
    theoryCanSave: false,
    paperNumberOccupancy: null,
  };
}

export function applyTheoryReadiness(items: ImportBatchItemRecord[], sections: ImportSectionRecord[]) {
  const papers = new Map(sections.map((section) => [section.id, section.examPaperId]));
  return items.map((item) => {
    if (item.itemKind !== "theory") return item;
    return {
      ...item,
      theoryCanSave: theoryItemCanSave({
        reviewState: item.reviewState,
        warnings: item.warnings,
        resolvedWarnings: item.resolvedWarnings,
        sectionPaperId: item.sectionId ? papers.get(item.sectionId) ?? null : null,
      }),
    };
  });
}

function statusInput(row: Record<string, unknown>, sectionPaperId: string | null): ImportStatusInput {
  const itemKind = row.item_kind === "theory" || row.item_kind === "objective" ? row.item_kind : null;
  const warnings = Array.isArray(row.warnings) ? (row.warnings as ImportStatusInput["warnings"]) : [];
  const resolvedWarnings = Array.isArray(row.resolved_warnings) ? row.resolved_warnings.map(String) : [];
  return {
    reviewState: row.review_state as ImportReviewState,
    answerConfirmed: Boolean(row.answer_confirmed),
    warnings,
    resolvedWarnings,
    duplicateMatches: Array.isArray(row.duplicate_matches) ? row.duplicate_matches : [],
    duplicateDecision: (row.duplicate_decision as ImportDuplicateDecision | null) ?? null,
    linkedQuestionId: row.linked_question_id ? String(row.linked_question_id) : null,
    working: { correctOptionLabel: row.correct_option_label == null ? null : String(row.correct_option_label) },
    itemKind,
    theoryCanSave: itemKind === "theory" && theoryItemCanSave({
      reviewState: String(row.review_state ?? ""),
      warnings,
      resolvedWarnings,
      sectionPaperId,
    }),
  };
}

function schemaMissing(error: { code?: string | null; message?: string | null } | null) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "42703" || /import_batch_sections|item_kind|section_id/.test(error.message ?? "");
}

async function loadCanonicalPaperMarks(supabase: Pick<Client, "from">, paperIds: string[]) {
  const marks = new Map<string, number | null>();
  if (!paperIds.length) return marks;
  const { data, error } = await supabase.from("exam_paper_questions").select("paper_id, question_id, marks").in("paper_id", paperIds);
  if (error || !data) return marks;
  for (const row of data) {
    const paperId = String((row as { paper_id: unknown }).paper_id);
    const questionId = String((row as { question_id: unknown }).question_id);
    marks.set(`${paperId}:${questionId}`, storedMark((row as { marks: unknown }).marks));
  }
  return marks;
}

/** Saved import questions that really are members of the linked paper, read by paper id. */
export async function loadImportPaperMembership(
  supabase: Pick<Client, "from">,
  examPaperId: string | null,
  items: Pick<ImportBatchItemRecord, "reviewState" | "savedQuestionId">[],
): Promise<ImportPaperMembership | null> {
  if (!examPaperId) return null;
  const { data, error } = await supabase.from("exam_paper_questions").select("question_id").eq("paper_id", examPaperId);
  if (error) return null;
  const members = new Set((data ?? []).map((row) => String((row as { question_id: unknown }).question_id)));
  const saved = items.filter((item) => item.reviewState === "saved" && item.savedQuestionId);
  return {
    paperTotal: members.size,
    savedOnPaper: saved.filter((item) => members.has(item.savedQuestionId!)).length,
    savedTotal: saved.length,
  };
}

/** Membership sets for every section destination (split or shared Mixed). */
export async function loadImportSectionMemberships(
  supabase: Pick<Client, "from">,
  paperIds: string[],
): Promise<Map<string, Set<string>>> {
  const unique = [...new Set(paperIds.filter(Boolean))];
  const map = new Map<string, Set<string>>();
  if (!unique.length) return map;
  const { data, error } = await supabase.from("exam_paper_questions").select("paper_id, question_id").in("paper_id", unique);
  if (error || !data) return map;
  for (const row of data) {
    const paperId = String((row as { paper_id: unknown }).paper_id);
    const questionId = String((row as { question_id: unknown }).question_id);
    const set = map.get(paperId) ?? new Set<string>();
    set.add(questionId);
    map.set(paperId, set);
  }
  return map;
}

export async function listImportBatches(
  supabase: Client,
  options?: { includeArchived?: boolean; archivedOnly?: boolean; ids?: string[] },
): Promise<ImportBatchListItem[] | null> {
  let query = supabase
    .from("import_batches")
    .select(
      "id, status, source_filename, source_bytes, exam_paper_id, summary, rejection_code, created_at, updated_at, document_role, answer_key, answer_match_summary, source_kind, extracted_at, source_sha256",
    )
    .order("updated_at", { ascending: false });
  if (options?.ids) {
    if (!options.ids.length) return [];
    query = query.in("id", options.ids);
  } else query = query.limit(50);
  if (options?.archivedOnly) query = query.eq("status", "abandoned");
  else if (!options?.includeArchived) query = query.not("status", "eq", "abandoned");
  const { data, error } = await query;
  if (error) {
    console.error("[import-history] batch list", error.code ?? "unknown");
    return null;
  }
  const rows = data ?? [];
  const ids = rows.map((row) => row.id);
  const itemSelect = "batch_id, review_state, answer_confirmed, warnings, resolved_warnings, duplicate_matches, duplicate_decision, linked_question_id, saved_question_id, item_kind, section_id, correct_option_label:working->>correctOptionLabel";
  const legacySelect = "batch_id, review_state, answer_confirmed, warnings, resolved_warnings, duplicate_matches, duplicate_decision, linked_question_id, saved_question_id, correct_option_label:working->>correctOptionLabel";
  // section_id may be absent on legacy schemas; statusInput already tolerates that.
  let itemRows = ids.length
    ? await supabase.from("import_batch_items").select(itemSelect).in("batch_id", ids)
    : { data: [] as Record<string, unknown>[], error: null };
  if (itemRows.error && schemaMissing(itemRows.error)) {
    itemRows = ids.length
      ? await supabase.from("import_batch_items").select(legacySelect).in("batch_id", ids)
      : { data: [] as Record<string, unknown>[], error: null };
  }
  if (itemRows.error) {
    console.error("[import-history] item list", itemRows.error.code ?? "unknown");
    return null;
  }
  const sectionRows = ids.length
    ? await supabase.from("import_batch_sections").select("id, batch_id, exam_paper_id").in("batch_id", ids)
    : { data: [] as { id: string; batch_id: string; exam_paper_id: string | null }[], error: null };
  if (sectionRows.error && !schemaMissing(sectionRows.error)) {
    console.error("[import-history] section list", sectionRows.error.code ?? "unknown");
    return null;
  }
  const sectionPapers = new Map((sectionRows.data ?? []).map((section) => [String(section.id), section.exam_paper_id]));
  const fallbackPaper = new Map<string, string>();
  const batchPaperIds = new Map<string, Set<string>>();
  for (const section of sectionRows.data ?? []) {
    const batchId = String(section.batch_id);
    if (section.exam_paper_id && !fallbackPaper.has(batchId)) fallbackPaper.set(batchId, String(section.exam_paper_id));
    if (section.exam_paper_id) {
      const set = batchPaperIds.get(batchId) ?? new Set<string>();
      set.add(String(section.exam_paper_id));
      batchPaperIds.set(batchId, set);
    }
  }
  for (const row of rows) {
    if (!row.exam_paper_id) continue;
    const set = batchPaperIds.get(row.id) ?? new Set<string>();
    set.add(String(row.exam_paper_id));
    batchPaperIds.set(row.id, set);
  }
  const papers = await loadPaperFacts(supabase, [
    ...rows.map((row) => row.exam_paper_id),
    ...(sectionRows.data ?? []).map((section) => section.exam_paper_id),
  ].filter((id): id is string => Boolean(id)));
  const allPaperIds = [...new Set([...batchPaperIds.values()].flatMap((set) => [...set]))];
  const membersByPaper = await loadImportSectionMemberships(supabase, allPaperIds);
  const grouped = new Map<string, ImportStatusInput[]>();
  const kinds = new Map<string, string[]>();
  const attachmentItems = new Map<
    string,
    Array<{
      reviewState: string;
      savedQuestionId: string | null;
      linkedQuestionId: string | null;
      sectionId: string | null;
    }>
  >();
  for (const item of (itemRows.data ?? []) as Record<string, unknown>[]) {
    const batchId = String(item.batch_id);
    const list = grouped.get(batchId) ?? [];
    const sectionId = item.section_id ? String(item.section_id) : "";
    list.push(statusInput(item, sectionId ? sectionPapers.get(sectionId) ?? null : null));
    grouped.set(batchId, list);
    if (item.item_kind === "objective" || item.item_kind === "theory") {
      const kindList = kinds.get(batchId) ?? [];
      kindList.push(item.item_kind);
      kinds.set(batchId, kindList);
    }
    const attach = attachmentItems.get(batchId) ?? [];
    attach.push({
      reviewState: String(item.review_state ?? ""),
      savedQuestionId: item.saved_question_id ? String(item.saved_question_id) : null,
      linkedQuestionId: item.linked_question_id ? String(item.linked_question_id) : null,
      sectionId: sectionId || null,
    });
    attachmentItems.set(batchId, attach);
  }
  return rows.map((row) => {
    const paperId = row.exam_paper_id ?? fallbackPaper.get(row.id) ?? null;
    const paper = paperId ? papers.get(paperId) : undefined;
    const items = grouped.get(row.id) ?? [];
    const documentRole = parseDocumentRole(row.document_role);
    const answerKey = parseAnswerKey(row.answer_key);
    const linkedPapers = batchPaperIds.get(row.id) ?? new Set<string>();
    const questionsAttachedToPaper = importSavedQuestionsFullyAttached({
      batchPaperId: row.exam_paper_id ? String(row.exam_paper_id) : null,
      items: attachmentItems.get(row.id) ?? [],
      sectionPapers,
      membersByPaper,
    });
    const hasPublishedPaper = [...linkedPapers].some((id) => papers.get(id)?.status === "published");
    return {
      id: row.id,
      status: row.status as ImportBatchStatus,
      sourceFilename: row.source_filename,
      sourceBytes: row.source_bytes,
      examPaperId: row.exam_paper_id,
      paperTitle: paper?.title ?? null,
      paperSubject: paper?.subject ?? null,
      paperYear: paper?.year ?? null,
      paperType: paper?.paperType ?? null,
      paperSession: paper?.session ?? null,
      paperStatus: paper?.status ?? (hasPublishedPaper ? "published" : null),
      documentKind: importDocumentKind(kinds.get(row.id) ?? [], paper?.paperType ?? null),
      documentRole,
      answerEntryCount: documentRole === "answers" && answerKey ? answerKey.entries.length : undefined,
      questionsAttachedToPaper,
      hasPaperLink: linkedPapers.size > 0,
      extractedAt: row.extracted_at ? String(row.extracted_at) : null,
      sourceSha256: row.source_sha256 ? String(row.source_sha256) : null,
      progress: items.length ? batchProgress(items) : batchProgress([]),
      summary: (row.summary as Record<string, unknown>) ?? {},
      rejectionCode: row.rejection_code ? String(row.rejection_code) : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export type ImportBatchHashLookup =
  | {
      outcome: "resume";
      id: string;
      status: ImportBatchStatus;
      sourceFilename: string;
      createdAt: string;
      summary: Record<string, unknown>;
      documentRole: ImportBatchListItem["documentRole"];
    }
  | {
      outcome: "published";
      batchId: string;
      paperId: string;
      paperTitle: string;
      sourceFilename: string;
      createdAt: string;
      documentRole: ImportBatchListItem["documentRole"];
    };

function importBatchPaperIdFilter(paperId?: string | null) {
  return paperId && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(paperId) ? paperId : null;
}

async function findPublishedImportBatchByHash(
  supabase: Client,
  sha256: string,
  paperId: string | null,
  documentRole?: ImportBatchListItem["documentRole"] | null,
): Promise<Extract<ImportBatchHashLookup, { outcome: "published" }> | null> {
  const base = () => {
    let query = supabase
      .from("import_batches")
      .select("id, source_filename, created_at, document_role, exam_paper_id")
      .eq("source_sha256", sha256)
      .eq("separate_import", false)
      .not("status", "eq", "abandoned")
      .order("created_at", { ascending: false })
      .limit(20);
    if (documentRole) query = query.eq("document_role", documentRole);
    if (paperId) query = query.eq("exam_paper_id", paperId);
    return query;
  };

  const { data: batchRows } = await base();
  const paperIds = new Set<string>();
  const batchByPaper = new Map<string, (typeof batchRows extends (infer R)[] | null ? R : never)>();
  for (const row of batchRows ?? []) {
    const linked = row.exam_paper_id ? String(row.exam_paper_id) : "";
    if (!linked) continue;
    paperIds.add(linked);
    if (!batchByPaper.has(linked)) batchByPaper.set(linked, row);
  }

  if (!paperId) {
    const { data: sectionRows } = await (() => {
      let query = supabase
        .from("import_batch_sections")
        .select("batch_id, exam_paper_id, import_batches!inner(id, source_filename, created_at, document_role, source_sha256, separate_import, status)")
        .eq("import_batches.source_sha256", sha256)
        .eq("import_batches.separate_import", false)
        .not("import_batches.status", "eq", "abandoned");
      if (documentRole) query = query.eq("import_batches.document_role", documentRole);
      return query;
    })();
    for (const row of sectionRows ?? []) {
      const linked = row.exam_paper_id ? String(row.exam_paper_id) : "";
      const nested = row.import_batches as unknown;
      const batchRow = Array.isArray(nested) ? nested[0] : nested;
      const batch =
        batchRow && typeof batchRow === "object" ? (batchRow as Record<string, unknown>) : null;
      if (!linked || !batch || batchByPaper.has(linked)) continue;
      paperIds.add(linked);
      batchByPaper.set(linked, {
        id: String(batch.id),
        source_filename: batch.source_filename,
        created_at: batch.created_at,
        document_role: batch.document_role,
        exam_paper_id: linked,
      });
    }
  }

  if (!paperIds.size) return null;
  const { data: papers } = await supabase
    .from("exam_papers")
    .select("id, title, status")
    .in("id", [...paperIds])
    .eq("status", "published");
  const published = (papers ?? [])[0];
  if (!published) return null;
  const batch = batchByPaper.get(String(published.id));
  if (!batch) return null;
  return {
    outcome: "published",
    batchId: String(batch.id),
    paperId: String(published.id),
    paperTitle: String(published.title ?? "").trim() || "Published paper",
    sourceFilename: String(batch.source_filename ?? ""),
    createdAt: String(batch.created_at ?? ""),
    documentRole: parseDocumentRole(batch.document_role),
  };
}

export async function findOpenImportBatchByHash(
  supabase: Client,
  sha256: string,
  adminId: string,
  paperId?: string | null,
  documentRole?: ImportBatchListItem["documentRole"] | null,
): Promise<ImportBatchHashLookup | null> {
  const scopedPaperId = importBatchPaperIdFilter(paperId);
  const published = await findPublishedImportBatchByHash(supabase, sha256, scopedPaperId, documentRole);
  if (published) return published;

  let query = supabase
    .from("import_batches")
    .select("id, status, source_filename, created_at, summary, document_role")
    .eq("source_sha256", sha256)
    .eq("separate_import", false)
    .not("status", "eq", "abandoned")
    .order("created_at", { ascending: false })
    .limit(1);
  if (documentRole) query = query.eq("document_role", documentRole);
  const scoped = scopedPaperId
    ? query.or(`created_by.eq.${adminId},exam_paper_id.eq.${scopedPaperId}`)
    : query.eq("created_by", adminId);
  const { data } = await scoped.maybeSingle();
  if (!data) return null;
  return {
    outcome: "resume",
    id: data.id as string,
    status: data.status as ImportBatchStatus,
    sourceFilename: String(data.source_filename ?? ""),
    createdAt: String(data.created_at ?? ""),
    summary: (data.summary as Record<string, unknown>) ?? {},
    documentRole: parseDocumentRole(data.document_role),
  };
}

/** Progress snapshot for duplicate-upload dialogs. */
export async function importBatchProgressSummary(supabase: Client, batchId: string) {
  const { data: items } = await supabase
    .from("import_batch_items")
    .select("review_state, answer_confirmed, warnings, resolved_warnings, duplicate_matches, duplicate_decision, linked_question_id, item_kind, section_id, correct_option_label:working->>correctOptionLabel")
    .eq("batch_id", batchId);
  if (!items) return { total: 0, saved: 0, ready: 0, needs: 0 };
  const { data: sections } = await supabase.from("import_batch_sections").select("id, exam_paper_id").eq("batch_id", batchId);
  const papers = new Map((sections ?? []).map((section) => [String(section.id), section.exam_paper_id ? String(section.exam_paper_id) : null]));
  const mapped = (items as Record<string, unknown>[]).map((row) => {
    const sectionId = row.section_id ? String(row.section_id) : null;
    return statusInput(row, sectionId ? papers.get(sectionId) ?? null : null);
  });
  return batchProgress(mapped);
}

function detectedRecord(raw: unknown): TheoryDetected {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const text = (key: string) => (typeof value[key] === "string" && value[key].trim() ? value[key].trim() : null);
  return {
    subject: text("subject"),
    year: text("year"),
    paperNumber: text("paperNumber"),
    examBody: text("examBody"),
    paperType: text("paperType"),
    sharedPrompts: Array.isArray(value.sharedPrompts) ? value.sharedPrompts.map(String).filter((prompt) => prompt.trim()) : [],
    durationMinutes: typeof value.durationMinutes === "number" ? value.durationMinutes : null,
    marks: typeof value.marks === "number" ? value.marks : null,
    selectionRule: text("selectionRule"),
    instructions: text("instructions"),
    proposalConfident: value.proposalConfident === true,
    sectionPrompts: Array.isArray(value.sectionPrompts)
      ? value.sectionPrompts.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const row = entry as Record<string, unknown>;
          const label = typeof row.label === "string" ? row.label : "";
          if (!label) return [];
          return [{
            label,
            title: typeof row.title === "string" ? row.title : null,
            prompts: Array.isArray(row.prompts) ? row.prompts.map(String).filter((prompt) => prompt.trim()) : [],
          }];
        })
      : [],
  };
}

function reviewerIds(items: ImportBatchItemRecord[]) {
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.theory) continue;
    for (const approval of Object.values(item.theory.approvals)) if (approval?.by) ids.add(approval.by);
    if (item.theory.rubricApproval?.by) ids.add(item.theory.rubricApproval.by);
  }
  return [...ids];
}

async function loadReviewerNames(supabase: Client, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const names: Record<string, string> = {};
  if (!unique.length) return names;
  const { data } = await supabase.from("profiles").select("id, full_name").in("id", unique);
  for (const row of data ?? []) {
    const name = String(row.full_name ?? "").trim();
    if (name) names[String(row.id)] = name;
  }
  return names;
}

export async function loadImportBatch(supabase: Client, batchId: string): Promise<ImportBatchRecord | null> {
  const { data: batch, error } = await supabase
    .from("import_batches")
    .select(
      "id, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary, paper_suggestions, rejection_code, rejection_message, created_at, updated_at, document_role, answer_key, answer_match_summary, source_kind, extracted_at, paper_session",
    )
    .eq("id", batchId)
    .maybeSingle();
  if (error || !batch) return null;
  const { data: items, error: itemsError } = await supabase
    .from("import_batch_items")
    .select("*")
    .eq("batch_id", batchId)
    .order("sequence", { ascending: true });
  if (itemsError) return null;
  const sectionResult = await supabase
    .from("import_batch_sections")
    .select("id, batch_id, kind, ordinal, source_label, source_title, detected, exam_paper_id")
    .eq("batch_id", batchId)
    .order("ordinal", { ascending: true });
  if (sectionResult.error && !schemaMissing(sectionResult.error)) return null;
  const sectionRows = sectionResult.error ? [] : (sectionResult.data ?? []);
  const paperIds = [batch.exam_paper_id, ...sectionRows.map((section) => section.exam_paper_id)].filter((id): id is string => Boolean(id));
  const facts = await loadPaperFacts(supabase, paperIds);
  const recoveryResult = await supabase
    .from("import_instruction_recoveries")
    .select("instructions, duration_minutes, paper_number, section_prompts")
    .eq("batch_id", batchId)
    .maybeSingle();
  const recovery = recoveryResult.error ? null : recoveryResult.data;
  const recoveredPrompts = recovery ? detectedRecord({ sectionPrompts: recovery.section_prompts }).sectionPrompts : [];
  const sections = sectionRows.map((section) => {
    const paperId = section.exam_paper_id ? String(section.exam_paper_id) : null;
    const detected = detectedRecord(section.detected);
    if (recovery && section.kind === "theory") {
      if (typeof recovery.instructions === "string" && recovery.instructions.trim()) detected.instructions = recovery.instructions.trim();
      if (typeof recovery.duration_minutes === "number") detected.durationMinutes = recovery.duration_minutes;
      if (typeof recovery.paper_number === "string" && recovery.paper_number.trim()) detected.paperNumber = recovery.paper_number.trim();
      if (recoveredPrompts.length) detected.sectionPrompts = recoveredPrompts;
    }
    return {
      id: String(section.id),
      batchId: String(section.batch_id),
      kind: section.kind === "theory" ? "theory" as const : "objective" as const,
      ordinal: Number(section.ordinal),
      sourceLabel: section.source_label ? String(section.source_label) : null,
      sourceTitle: section.source_title ? String(section.source_title) : null,
      detected,
      examPaperId: paperId,
      paperTitle: paperId ? facts.get(paperId)?.title ?? null : null,
      linkedPaper: paperId ? linkedPaper(paperId, facts.get(paperId)) : null,
    };
  });
  const mapped = overlayCanonicalPaperMarks(
    applyTheoryReadiness((items ?? []).map((row) => mapImportItemRow(row as Record<string, unknown>)), sections),
    sections,
    await loadCanonicalPaperMarks(supabase, paperIds),
  );
  const withOccupancy = await attachTheoryPaperOccupancy(supabase, mapped, sections);
  const sectionPaperIds = sections.map((section) => section.examPaperId).filter((id): id is string => Boolean(id));
  const membersByPaper = await loadImportSectionMemberships(supabase, [
    ...sectionPaperIds,
    ...(batch.exam_paper_id ? [String(batch.exam_paper_id)] : []),
  ]);
  // Use the same membership snapshot for the summary and the post-save checklist.
  for (const section of sections) {
    if (section.examPaperId && section.linkedPaper && membersByPaper.has(section.examPaperId)) {
      section.linkedPaper.questionCount = membersByPaper.get(section.examPaperId)!.size;
    }
  }
  const membershipSummary = sections.length
    ? missingMembershipsByDestination({
        sections: sections.map((section) => ({
          id: section.id,
          kind: section.kind,
          examPaperId: section.examPaperId,
          paperTitle: section.linkedPaper?.title ?? section.paperTitle,
          paperType: section.linkedPaper?.paperType ?? null,
          questionCount: section.linkedPaper?.questionCount ?? null,
        })),
        items: withOccupancy.map((item) => ({
          sectionId: item.sectionId,
          reviewState: item.reviewState,
          savedQuestionId: item.savedQuestionId,
        })),
        membersByPaper,
      })
    : null;
  const paperMembership = membershipSummary
    ? {
        paperTotal: [...membersByPaper.values()].reduce((sum, set) => sum + set.size, 0),
        savedOnPaper: membershipSummary.overallOnPaper,
        savedTotal: membershipSummary.overallSaved,
      }
    : await loadImportPaperMembership(supabase, batch.exam_paper_id, withOccupancy);
  const sectionMemberships: ImportSectionMembership[] | undefined = membershipSummary
    ? sections.map((section, index) => {
        const row = membershipSummary.bySection[index];
        return {
          sectionId: section.id,
          kind: section.kind,
          paperId: row?.paperId ?? section.examPaperId,
          paperTitle: row?.paperTitle ?? section.paperTitle,
          paperType: row?.paperType ?? section.linkedPaper?.paperType ?? null,
          savedTotal: row?.savedTotal ?? 0,
          savedOnPaper: row?.savedOnPaper ?? 0,
          missing: row?.missing ?? 0,
          paperTotal: row?.paperTotal ?? 0,
        };
      })
    : undefined;
  const reviewerNames = await loadReviewerNames(supabase, reviewerIds(withOccupancy));
  const linkedPaperIds = new Set(
    [batch.exam_paper_id, ...sections.map((section) => section.examPaperId)].filter((id): id is string => Boolean(id)),
  );
  const displayPaperId = batch.exam_paper_id
    ? String(batch.exam_paper_id)
    : linkedPaperIds.size === 1
      ? [...linkedPaperIds][0]!
      : null;
  const paper = displayPaperId ? facts.get(displayPaperId) : undefined;
  const documentRole = parseDocumentRole(batch.document_role);
  const answerKey = parseAnswerKey(batch.answer_key);
  const answerMatchSummary = parseAnswerMatchSummary(batch.answer_match_summary);
  const summary = (batch.summary as Record<string, unknown>) ?? {};
  const destinationModePreference =
    summary.destinationMode === "mixed" || summary.destinationMode === "split" ? summary.destinationMode : null;
  const sectionPaperMap = new Map(sections.map((section) => [section.id, section.examPaperId]));
  const questionsAttachedToPaper = importSavedQuestionsFullyAttached({
    batchPaperId: batch.exam_paper_id ? String(batch.exam_paper_id) : null,
    items: withOccupancy.map((item) => ({
      reviewState: item.reviewState,
      savedQuestionId: item.savedQuestionId,
      linkedQuestionId: item.linkedQuestionId,
      sectionId: item.sectionId,
    })),
    sectionPapers: sectionPaperMap,
    membersByPaper,
  });
  const hasPublishedPaper = [...linkedPaperIds].some((id) => facts.get(id)?.status === "published");
  return {
    paperMembership,
    sectionMemberships,
    destinationModePreference,
    requestedSession: parseExamPaperSession((batch as { paper_session?: unknown }).paper_session),
    id: batch.id,
    status: batch.status as ImportBatchStatus,
    sourceFilename: batch.source_filename,
    sourceBytes: batch.source_bytes,
    sourceSha256: batch.source_sha256,
    examPaperId: batch.exam_paper_id,
    paperTitle: paper?.title ?? null,
    paperSubject: paper?.subject ?? null,
    paperYear: paper?.year ?? null,
    paperType: paper?.paperType ?? null,
    paperSession: paper?.session ?? null,
    paperStatus: paper?.status ?? (hasPublishedPaper ? "published" : null),
    documentKind: importDocumentKind(withOccupancy.map((item) => item.itemKind), paper?.paperType ?? null),
    documentRole,
    answerEntryCount: documentRole === "answers" && answerKey ? answerKey.entries.length : undefined,
    questionsAttachedToPaper,
    hasPaperLink: linkedPaperIds.size > 0,
    extractedAt: batch.extracted_at ? String(batch.extracted_at) : null,
    answerKey,
    answerMatchSummary,
    progress: batchProgress(withOccupancy),
    summary,
    paperSuggestions: (batch.paper_suggestions as ExtractionResult["paperSuggestions"]) ?? [],
    rejectionCode: batch.rejection_code,
    rejectionMessage: batch.rejection_message,
    createdAt: batch.created_at,
    updatedAt: batch.updated_at,
    items: withOccupancy,
    sections,
    reviewerNames,
  };
}

/** Attach paper-number occupants for theory items and exact matches when prompts match. */
export async function attachTheoryPaperOccupancy(
  supabase: Pick<Client, "from">,
  items: ImportBatchItemRecord[],
  sections: ImportSectionRecord[],
): Promise<ImportBatchItemRecord[]> {
  const theoryPaperIds = [
    ...new Set(
      sections
        .filter((section) => section.kind === "theory" && section.examPaperId)
        .map((section) => section.examPaperId as string),
    ),
  ];
  if (!theoryPaperIds.length) return items;

  const { data: memberships, error } = await supabase
    .from("exam_paper_questions")
    .select("paper_id, question_id, source_number")
    .in("paper_id", theoryPaperIds);
  if (error || !memberships?.length) return items;

  const questionIds = [...new Set(memberships.map((row) => String((row as { question_id: unknown }).question_id)))];
  const { data: questions } = await supabase
    .from("questions")
    .select("id, subject_id, question_type, question_text")
    .in("id", questionIds);
  const { data: parts } = await supabase
    .from("theory_question_parts")
    .select("question_id, stable_key, prompt, display_order")
    .in("question_id", questionIds)
    .order("display_order", { ascending: true });

  const questionById = new Map(
    (questions ?? []).map((row) => [
      String((row as { id: unknown }).id),
      {
        id: String((row as { id: unknown }).id),
        subjectId: String((row as { subject_id: unknown }).subject_id ?? ""),
        questionType: String((row as { question_type: unknown }).question_type ?? ""),
        questionText: String((row as { question_text: unknown }).question_text ?? ""),
      },
    ]),
  );
  const partsByQuestion = new Map<string, string>();
  for (const row of parts ?? []) {
    const questionId = String((row as { question_id: unknown }).question_id);
    const piece = `${String((row as { stable_key: unknown }).stable_key ?? "")}|${String((row as { prompt: unknown }).prompt ?? "").replace(/\s+/g, " ").trim()}`;
    const previous = partsByQuestion.get(questionId);
    partsByQuestion.set(questionId, previous ? `${previous}::${piece}` : piece);
  }

  const occupantByPaperNumber = new Map<string, { questionId: string; preview: string; contentMatch: boolean; partSignature: string }>();
  for (const row of memberships) {
    const paperId = String((row as { paper_id: unknown }).paper_id);
    const sourceNumber = (row as { source_number: unknown }).source_number;
    if (sourceNumber == null) continue;
    const questionId = String((row as { question_id: unknown }).question_id);
    const question = questionById.get(questionId);
    if (!question || question.questionType !== "theory") continue;
    occupantByPaperNumber.set(`${paperId}:${Number(sourceNumber)}`, {
      questionId,
      preview: question.questionText.slice(0, 160),
      contentMatch: false,
      partSignature: partsByQuestion.get(questionId) ?? "",
    });
  }

  const sectionPaper = new Map(sections.map((section) => [section.id, section.examPaperId]));
  return items.map((item) => {
    if (item.itemKind !== "theory" || item.sourceNumber == null || !item.sectionId) return item;
    const paperId = sectionPaper.get(item.sectionId);
    if (!paperId) return item;
    const occupant = occupantByPaperNumber.get(`${paperId}:${item.sourceNumber}`);
    if (!occupant) return { ...item, paperNumberOccupancy: null };

    const itemPrompt = normalizeTheoryPrompt(item.working.questionText || theoryPromptText(item.theory));
    const bankPrompt = normalizeTheoryPrompt(questionById.get(occupant.questionId)?.questionText ?? "");
    const itemParts = theoryPartSignature(item.theory);
    const contentMatch =
      Boolean(itemPrompt) &&
      itemPrompt === bankPrompt &&
      (!itemParts || !occupant.partSignature || itemParts === occupant.partSignature);

    const occupancy: PaperNumberOccupancy = {
      questionId: occupant.questionId,
      preview: occupant.preview,
      contentMatch,
    };

    let duplicateMatches = item.duplicateMatches;
    if (contentMatch && item.reviewState !== "saved") {
      const already = duplicateMatches.some(
        (match) => match.kind === "exact" && match.targetType === "bank_question" && match.questionId === occupant.questionId,
      );
      if (!already) {
        duplicateMatches = [
          ...duplicateMatches,
          {
            targetType: "bank_question" as const,
            questionId: occupant.questionId,
            preview: occupant.preview,
            kind: "exact" as const,
          },
        ];
      }
    } else if (!contentMatch && item.reviewState !== "saved") {
      const already = duplicateMatches.some(
        (match) => match.targetType === "bank_question" && match.questionId === occupant.questionId,
      );
      if (!already) {
        duplicateMatches = [
          ...duplicateMatches,
          {
            targetType: "bank_question" as const,
            questionId: occupant.questionId,
            preview: occupant.preview,
            kind: "possible" as const,
            score: 0,
          },
        ];
      }
    }

    const unresolved =
      item.duplicateDecision !== "link_existing" &&
      item.duplicateDecision !== "new" &&
      item.reviewState !== "saved";

    return {
      ...item,
      paperNumberOccupancy: occupancy,
      duplicateMatches,
      // Occupied numbers are never Ready until reuse or an explicit decision.
      theoryCanSave: unresolved ? false : item.theoryCanSave,
    };
  });
}

export async function attachDuplicateMatches(supabase: Client, batch: ImportBatchRecord) {
  const { error } = await supabase.rpc("admin_refresh_import_batch_duplicates", {
    p_batch_id: batch.id,
  });
  if (error) return;
  const refreshed = await loadImportBatch(supabase, batch.id);
  if (refreshed) batch.items = refreshed.items;
}

export function buildItemsFromExtraction(result: ExtractionResult) {
  return result.questions.map((question) => ({
    sequence: question.sequence,
    source_number: question.sourceNumber,
    extracted: question,
    working: workingFromExtracted(question),
    answer_candidate: question.answer,
    warnings: question.warnings,
  }));
}

function summaryContentMeta(
  declared: "objective" | "theory" | "mixed" | null | undefined,
  detected: string | null | undefined,
) {
  const declaredContentKind = declared ?? null;
  const contentKind = detected ?? null;
  return {
    ...(declaredContentKind ? { declaredContentKind } : {}),
    ...(contentKind ? { contentKind } : {}),
    contentKindMismatch: Boolean(
      declaredContentKind &&
        contentKind &&
        declaredContentKind !== contentKind &&
        !(declaredContentKind === "mixed" && (contentKind === "objective" || contentKind === "theory")),
    ),
  };
}

export async function finalizeExtractedBatch(
  supabase: Client,
  input: {
    batchId: string;
    result: ExtractionResult;
    storagePath: string;
    declaredContentKind?: "objective" | "theory" | "mixed" | null;
  },
) {
  const summary = {
    paragraphs: input.result.summary.paragraphs,
    questions: input.result.summary.questions,
    options: input.result.summary.options,
    byStatus: input.result.summary.byStatus,
    missingExplanations: input.result.summary.missingExplanations,
    extractorVersion: EXTRACTOR_VERSION,
    ...summaryContentMeta(input.declaredContentKind, "objective"),
  };
  const rows = buildItemsFromExtraction(input.result);
  const { error: itemsError } = await supabase.rpc("admin_insert_import_batch_items", {
    p_batch_id: input.batchId,
    p_items: rows,
  });
  if (itemsError) throw new Error("import_items_create_failed");
  await materializeRecoverableObjectiveAssets(supabase, input.batchId, input.storagePath);
  const { error } = await supabase
    .from("import_batches")
    .update({
      status: "in_review",
      storage_path: input.storagePath,
      extractor_version: EXTRACTOR_VERSION,
      format: input.result.format,
      paper_suggestions: input.result.paperSuggestions,
      summary,
      extracted_at: new Date().toISOString(),
      rejection_code: null,
      rejection_message: null,
    })
    .eq("id", input.batchId);
  if (error) throw new Error("import_batch_update_failed");
}

/** Upload recoverable embeds / synthesised diagrams and inject figure markers into working text. */
async function materializeRecoverableObjectiveAssets(supabase: Client, batchId: string, storagePath: string) {
  const hasRecoverable = (working: ImportWorking | null | undefined) =>
    Boolean(working?.assets?.some((asset) => asset.recovered && !asset.storagePath));
  const { data: rows, error } = await supabase
    .from("import_batch_items")
    .select("id, source_number, sequence, updated_at, working, warnings, resolved_warnings, item_kind")
    .eq("batch_id", batchId)
    .eq("item_kind", "objective");
  if (error) throw new Error(error.message);
  const candidates = (rows ?? [])
    .map((row) => {
      const working = (row.working ?? {}) as ImportWorking;
      return {
        id: String(row.id),
        updatedAt: String(row.updated_at),
        sourceNumber: row.source_number == null ? null : Number(row.source_number),
        sequence: Number(row.sequence ?? 0),
        working,
        warnings: Array.isArray(row.warnings) ? (row.warnings as ImportBatchItemRecord["warnings"]) : [],
        resolvedWarnings: Array.isArray(row.resolved_warnings) ? row.resolved_warnings.map(String) : [],
        needsMaterialize: hasRecoverable(working),
      };
    })
    .filter((row) => row.needsMaterialize);
  if (!candidates.length) return;

  const { materializeDocxAssets } = await import("@/lib/import/import-asset-recovery");
  const { updates } = await materializeDocxAssets({
    batchId,
    storagePath,
    items: candidates.map((row) => ({
      id: row.id,
      sourceNumber: row.sourceNumber,
      sequence: row.sequence,
      working: row.working,
      warnings: row.warnings,
      resolvedWarnings: row.resolvedWarnings,
    })),
  });
  for (const update of updates) {
    const expected = candidates.find((row) => row.id === update.itemId)?.updatedAt;
    if (!expected) throw new Error("import_asset_recovery_stamp_missing");
    const { error: updateError } = await supabase.rpc("admin_record_import_asset_recovery", {
      p_item_id: update.itemId,
      p_expected_updated_at: expected,
      p_working: update.working,
    });
    if (updateError) throw new Error(updateError.message);
  }
}

export async function finalizePaperBatch(
  supabase: Client,
  input: {
    batchId: string;
    result: PaperExtractionResult;
    storagePath: string;
    declaredContentKind?: "objective" | "theory" | "mixed" | null;
  },
) {
  const plan = buildPaperImportPlan(input.result);
  const staged = await supabase.rpc("admin_stage_theory_import", {
    p_batch_id: input.batchId,
    p_sections: plan.sections,
    p_items: plan.theoryItems,
  });
  if (staged.error) throw new Error(staged.error.message);
  await materializeNewTheoryAssets(supabase, input);
  if (plan.objectiveItems.length) {
    const { error: itemsError } = await supabase.rpc("admin_insert_import_batch_items", {
      p_batch_id: input.batchId,
      p_items: plan.objectiveItems,
    });
    if (itemsError) throw new Error("import_items_create_failed");
    const bySection = new Map<number, number[]>();
    for (const item of plan.objectiveItems) {
      const ordinal = item.sectionOrdinal;
      const sequences = bySection.get(ordinal) ?? [];
      sequences.push(item.sequence);
      bySection.set(ordinal, sequences);
    }
    for (const [ordinal, sequences] of bySection) {
      const attached = await supabase.rpc("admin_attach_objective_import_section", {
        p_batch_id: input.batchId,
        p_ordinal: ordinal,
        p_sequences: sequences,
      });
      if (attached.error) throw new Error(attached.error.message);
    }
    // Attach stamps item_kind = 'objective'. Materialise after that, or the
    // item_kind filter matches nothing and figures never reach storage.
    await materializeRecoverableObjectiveAssets(supabase, input.batchId, input.storagePath);
  }
  const objective = input.result.sections.find((section) => section.kind === "objective");
  const summary = {
    paragraphs: objective?.kind === "objective" ? objective.extraction.summary.paragraphs : 0,
    questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
    objectiveQuestions: plan.summary.objectiveQuestions,
    theoryQuestions: plan.summary.theoryQuestions,
    options: objective?.kind === "objective" ? objective.extraction.summary.options : 0,
    extractorVersion: EXTRACTOR_VERSION,
    ...summaryContentMeta(input.declaredContentKind, input.result.contentKind),
  };
  const { error } = await supabase
    .from("import_batches")
    .update({
      status: "in_review",
      storage_path: input.storagePath,
      extractor_version: EXTRACTOR_VERSION,
      format: plan.format,
      paper_suggestions: plan.paperSuggestions,
      summary,
      extracted_at: new Date().toISOString(),
      rejection_code: null,
      rejection_message: null,
    })
    .eq("id", input.batchId);
  if (error) throw new Error("import_batch_update_failed");
}

async function materializeNewTheoryAssets(
  supabase: Client,
  input: { batchId: string; storagePath: string; result: PaperExtractionResult },
) {
  const questions = input.result.sections.flatMap<{ question: ExtractedTheoryQuestion | null }>((section) => section.kind === "theory"
    ? section.extraction.questions.map((question) => ({ question }))
    : section.extraction.questions.map(() => ({ question: null })));
  if (!questions.some(({ question }) => question?.assets?.some((asset) => asset.recoverable))) return;

  const { downloadImportSource, importAssetObjectPath, uploadImportAsset } = await import("@/lib/import/import-storage");
  const { recoverDocxAssets } = await import("@/lib/import/docx");
  const { enrichTheoryStageItem } = await import("@/lib/import/theory-reprocess");
  const recovered = recoverDocxAssets(await downloadImportSource(input.storagePath));
  if (recovered.status !== "ok") throw new Error(recovered.code);
  const byKey = new Map(recovered.assets.map((asset) => [asset.key, asset]));
  const { data, error } = await supabase.from("import_batch_items")
    .select("id, sequence, updated_at, extracted, warnings, resolved_warnings")
    .eq("batch_id", input.batchId)
    .eq("item_kind", "theory");
  if (error) throw new Error(error.message);

  for (const row of data ?? []) {
    const question = questions[Number(row.sequence) - 1]?.question;
    if (!question?.assets?.length) continue;
    const assets: NonNullable<ImportWorking["assets"]> = [];
    for (const asset of question.assets) {
      if (!asset.recoverable) continue;
      const recoveredAsset = byKey.get(asset.key);
      if (!recoveredAsset) continue;
      let bytes = recoveredAsset.bytes;
      let mime = asset.mime;
      try {
        if (mime === "image/svg+xml") {
          const { rasterizeSvgToPng } = await import("@/lib/import/docx/rasterize-svg");
          bytes = await rasterizeSvgToPng(bytes);
          mime = "image/png";
        }
        const storagePath = importAssetObjectPath(input.batchId, String(row.id), asset.key, mime);
        await uploadImportAsset(storagePath, bytes, mime, {
          id: asset.key, paragraph: asset.paragraph, role: asset.role, sourcePath: asset.path,
        });
        assets.push({ id: asset.key, paragraph: asset.paragraph, role: asset.role, alt: asset.alt,
          mime, sourcePath: asset.path, storagePath, recovered: true });
      } catch {
        // The source paragraph warning stays open if any asset could not be materialized.
      }
    }
    if (!assets.length) continue;
    const enriched = enrichTheoryStageItem({
      sequence: Number(row.sequence), sourceNumber: question.sourceNumber, sectionOrdinal: 1,
      extracted: row.extracted, warnings: row.warnings,
    }, question, assets);
    const update = await supabase.rpc("admin_record_import_asset_recovery", {
      p_item_id: row.id,
      p_expected_updated_at: row.updated_at,
      p_working: enriched.working,
    });
    if (update.error) throw new Error(update.error.message);
  }
}
