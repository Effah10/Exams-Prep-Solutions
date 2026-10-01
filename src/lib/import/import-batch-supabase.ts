import "server-only";

import type { QuestionDifficulty } from "@/lib/content/question-rules";
import {
  EXTRACTOR_VERSION,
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
  updatedAt: string;
};

export type ImportBatchRecord = ImportBatchListItem & {
  sourceSha256: string;
  paperSuggestions: ExtractionResult["paperSuggestions"];
  rejectionCode: string | null;
  rejectionMessage: string | null;
  items: ImportBatchItemRecord[];
};

function embeddedTitle(value: unknown): string | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || !("title" in row)) return null;
  const title = String((row as { title?: string }).title ?? "").trim();
  return title || null;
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

function mapItem(row: Record<string, unknown>): ImportBatchItemRecord {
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
    updatedAt: String(row.updated_at),
  };
}

export async function listImportBatches(supabase: Client): Promise<ImportBatchListItem[] | null> {
  const { data, error } = await supabase
    .from("import_batches")
    .select("id, status, source_filename, source_bytes, exam_paper_id, summary, created_at, updated_at, exam_papers(title)")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return null;
  return (data ?? []).map((row) => ({
    id: row.id,
    status: row.status as ImportBatchStatus,
    sourceFilename: row.source_filename,
    sourceBytes: row.source_bytes,
    examPaperId: row.exam_paper_id,
    paperTitle: embeddedTitle(row.exam_papers),
    summary: (row.summary as Record<string, unknown>) ?? {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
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
    .select("id, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary, paper_suggestions, rejection_code, rejection_message, created_at, updated_at, exam_papers(title)")
    .eq("id", batchId)
    .maybeSingle();
  if (error || !batch) return null;
  const { data: items, error: itemsError } = await supabase
    .from("import_batch_items")
    .select("*")
    .eq("batch_id", batchId)
    .order("sequence", { ascending: true });
  if (itemsError) return null;
  return {
    id: batch.id,
    status: batch.status as ImportBatchStatus,
    sourceFilename: batch.source_filename,
    sourceBytes: batch.source_bytes,
    sourceSha256: batch.source_sha256,
    examPaperId: batch.exam_paper_id,
    paperTitle: embeddedTitle(batch.exam_papers),
    summary: (batch.summary as Record<string, unknown>) ?? {},
    paperSuggestions: (batch.paper_suggestions as ExtractionResult["paperSuggestions"]) ?? [],
    rejectionCode: batch.rejection_code,
    rejectionMessage: batch.rejection_message,
    createdAt: batch.created_at,
    updatedAt: batch.updated_at,
    items: (items ?? []).map((row) => mapItem(row as Record<string, unknown>)),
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
