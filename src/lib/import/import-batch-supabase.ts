import "server-only";

import type { QuestionDifficulty } from "@/lib/content/question-rules";
import {
  EXTRACTOR_VERSION,
  batchProgress,
  itemHeldForReview,
  type ImportStatusInput,
  type ImportBatchStatus,
  type ImportDuplicateDecision,
  type ImportDuplicateMatch,
  type ImportReviewHistoryEntry,
  type ImportReviewState,
  type ImportWorking,
  workingFromExtracted,
} from "@/lib/import/batch-rules";
import type { ExtractionResult, ExtractedQuestion } from "@/lib/import/docx/extract";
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
  /** Item counts. Null only when the list could not load items. */
  progress: ReturnType<typeof batchProgress> | null;
  summary: Record<string, unknown>;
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
};

export type ImportPaperMembership = {
  /** Every question on the linked paper. */
  paperTotal: number;
  /** Saved items from this import whose bank question is on the linked paper. */
  savedOnPaper: number;
  savedTotal: number;
};

export type ImportBatchRecord = ImportBatchListItem & {
  sourceSha256: string;
  paperMembership?: ImportPaperMembership | null;
  paperSuggestions: ExtractionResult["paperSuggestions"];
  rejectionCode: string | null;
  rejectionMessage: string | null;
  items: ImportBatchItemRecord[];
};

type PaperFact = {
  title: string | null;
  subject: string | null;
  year: number | null;
  paperType: string | null;
};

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
    .select("id, title, year, paper_type, subjects(name)")
    .in("id", unique);
  for (const row of data ?? []) {
    const title = String(row.title ?? "").trim();
    facts.set(String(row.id), {
      title: title || null,
      subject: subjectName(row.subjects),
      year: row.year == null ? null : Number(row.year),
      paperType: row.paper_type ? String(row.paper_type) : null,
    });
  }
  return facts;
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
  };
}

export function mapImportItemRow(row: Record<string, unknown>): ImportBatchItemRecord {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    sequence: Number(row.sequence),
    sourceNumber: row.source_number == null ? null : Number(row.source_number),
    extracted: row.extracted as ExtractedQuestion,
    working: mapWorking(row.working),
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
  };
}

function statusInput(row: Record<string, unknown>): ImportStatusInput {
  return {
    reviewState: row.review_state as ImportReviewState,
    answerConfirmed: Boolean(row.answer_confirmed),
    warnings: Array.isArray(row.warnings) ? (row.warnings as ImportStatusInput["warnings"]) : [],
    resolvedWarnings: Array.isArray(row.resolved_warnings) ? row.resolved_warnings.map(String) : [],
    duplicateMatches: Array.isArray(row.duplicate_matches) ? row.duplicate_matches : [],
    duplicateDecision: (row.duplicate_decision as ImportDuplicateDecision | null) ?? null,
    linkedQuestionId: row.linked_question_id ? String(row.linked_question_id) : null,
    working: { correctOptionLabel: row.correct_option_label == null ? null : String(row.correct_option_label) },
  };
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

export async function listImportBatches(supabase: Client): Promise<ImportBatchListItem[] | null> {
  const { data, error } = await supabase
    .from("import_batches")
    .select("id, status, source_filename, source_bytes, exam_paper_id, summary, created_at, updated_at")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return null;
  const rows = data ?? [];
  const ids = rows.map((row) => row.id);
  const [papers, itemRows] = await Promise.all([
    loadPaperFacts(supabase, rows.map((row) => row.exam_paper_id).filter((id): id is string => Boolean(id))),
    ids.length
      ? supabase
          .from("import_batch_items")
          .select("batch_id, review_state, answer_confirmed, warnings, resolved_warnings, duplicate_matches, duplicate_decision, linked_question_id, correct_option_label:working->>correctOptionLabel")
          .in("batch_id", ids)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const grouped = new Map<string, ImportStatusInput[]>();
  for (const item of (itemRows.data ?? []) as Record<string, unknown>[]) {
    const batchId = String(item.batch_id);
    const list = grouped.get(batchId) ?? [];
    list.push(statusInput(item));
    grouped.set(batchId, list);
  }
  return rows.map((row) => {
    const paper = row.exam_paper_id ? papers.get(row.exam_paper_id) : undefined;
    const items = grouped.get(row.id) ?? [];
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
      progress: items.length ? batchProgress(items) : batchProgress([]),
      summary: (row.summary as Record<string, unknown>) ?? {},
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export async function findOpenImportBatchByHash(supabase: Client, sha256: string) {
  const { data } = await supabase
    .from("import_batches")
    .select("id, status")
    .eq("source_sha256", sha256)
    .not("status", "eq", "abandoned")
    .maybeSingle();
  return data ? { id: data.id as string, status: data.status as ImportBatchStatus } : null;
}

export async function loadImportBatch(supabase: Client, batchId: string): Promise<ImportBatchRecord | null> {
  const { data: batch, error } = await supabase
    .from("import_batches")
    .select("id, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary, paper_suggestions, rejection_code, rejection_message, created_at, updated_at")
    .eq("id", batchId)
    .maybeSingle();
  if (error || !batch) return null;
  const { data: items, error: itemsError } = await supabase
    .from("import_batch_items")
    .select("*")
    .eq("batch_id", batchId)
    .order("sequence", { ascending: true });
  if (itemsError) return null;
  const mapped = (items ?? []).map((row) => mapImportItemRow(row as Record<string, unknown>));
  const [facts, paperMembership] = await Promise.all([
    batch.exam_paper_id ? loadPaperFacts(supabase, [batch.exam_paper_id]) : Promise.resolve(new Map<string, PaperFact>()),
    loadImportPaperMembership(supabase, batch.exam_paper_id, mapped),
  ]);
  const paper = batch.exam_paper_id ? facts.get(batch.exam_paper_id) : undefined;
  return {
    paperMembership,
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
    progress: batchProgress(mapped),
    summary: (batch.summary as Record<string, unknown>) ?? {},
    paperSuggestions: (batch.paper_suggestions as ExtractionResult["paperSuggestions"]) ?? [],
    rejectionCode: batch.rejection_code,
    rejectionMessage: batch.rejection_message,
    createdAt: batch.created_at,
    updatedAt: batch.updated_at,
    items: mapped,
  };
}

export async function attachDuplicateMatches(supabase: Client, batch: ImportBatchRecord) {
  const { error } = await supabase.rpc("admin_refresh_import_batch_duplicates", {
    p_batch_id: batch.id,
  });
  if (error) return;
  const refreshed = await loadImportBatch(supabase, batch.id);
  if (refreshed) {
    batch.items = refreshed.items;
  }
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

export async function finalizeExtractedBatch(
  supabase: Client,
  input: {
    batchId: string;
    result: ExtractionResult;
    storagePath: string;
  },
) {
  const summary = {
    paragraphs: input.result.summary.paragraphs,
    questions: input.result.summary.questions,
    options: input.result.summary.options,
    byStatus: input.result.summary.byStatus,
    missingExplanations: input.result.summary.missingExplanations,
    extractorVersion: EXTRACTOR_VERSION,
  };
  const rows = buildItemsFromExtraction(input.result);
  const { error: itemsError } = await supabase.rpc("admin_insert_import_batch_items", {
    p_batch_id: input.batchId,
    p_items: rows,
  });
  if (itemsError) throw new Error("import_items_create_failed");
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
