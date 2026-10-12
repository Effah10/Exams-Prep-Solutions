"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { MAX_IMPORT_BYTES, importUiStatus, type ImportWorking } from "@/lib/import/batch-rules";
import {
  attachDuplicateMatches,
  findOpenImportBatchByHash,
  finalizeExtractedBatch,
  finalizePaperBatch,
  loadImportBatch,
  mapImportItemRow,
} from "@/lib/import/import-batch-supabase";
import { downloadImportSource, removeImportSource, safeDocxFilename, sha256Hex, uploadImportSource } from "@/lib/import/import-storage";
import { importSaveError, type ImportSaveError } from "@/lib/import/rpc-errors";
import { extractPaperDocx } from "@/lib/import/docx";
import { buildPaperImportPlan, paperHasTheorySection } from "@/lib/import/theory-stage";
import { classifyImportUploadFailure } from "@/lib/import/upload-errors";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const importRoot = `${adminRoutes.questions}/import`;

function importHome() {
  return process.env.NODE_ENV !== "production" && process.env.EPS_IMPORT_HARNESS_URL ? "/dev/import-save-harness" : importRoot;
}

function importPath(batchId: string, query?: Record<string, string>) {
  const params = new URLSearchParams(query);
  const suffix = params.toString();
  const root = importHome();
  return suffix ? `${root}/${batchId}?${suffix}` : `${root}/${batchId}`;
}

async function editor(): Promise<{ supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string } | null> {
  if (process.env.NODE_ENV !== "production" && process.env.EPS_IMPORT_HARNESS_URL) {
    const { harnessEditor } = await import("@/lib/import/harness-db");
    return harnessEditor() as unknown as { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string };
  }
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return null;
  const supabase = await createSupabaseServerClient();
  return { supabase, adminId: gate.auth.profile.id };
}

function parseWorking(raw: FormData): ImportWorking {
  const options = JSON.parse(String(raw.get("optionsJson") ?? "[]")) as ImportWorking["options"];
  return {
    questionText: String(raw.get("questionText") ?? ""),
    options,
    correctOptionLabel: String(raw.get("correctOptionLabel") ?? "") || null,
    explanation: String(raw.get("explanation") ?? "") || null,
    topicId: String(raw.get("topicId") ?? "") || null,
    difficulty: (String(raw.get("difficulty") ?? "") || null) as ImportWorking["difficulty"],
    sourceLabel: String(raw.get("sourceLabel") ?? "") || null,
  };
}

export type ImportUploadState = { error?: string; batchId?: string; resume?: boolean };

function logImportUploadFailure(stage: string, error: unknown) {
  const record = error && typeof error === "object" ? (error as { message?: unknown; name?: unknown; code?: unknown }) : null;
  const message = error instanceof Error ? error.message : typeof record?.message === "string" ? record.message : "unknown";
  const name = typeof record?.name === "string" && record.name !== "Error" ? `${record.name} ` : "";
  const code = typeof record?.code === "string" ? ` [${record.code}]` : "";
  console.error(`[import-upload] ${stage}: ${name}${message}${code}`);
}

export async function uploadImportDocxAction(_previous: ImportUploadState, formData: FormData): Promise<ImportUploadState> {
  const session = await editor();
  if (!session) return { error: "permission" };

  const file = formData.get("file");
  const examPaperId = String(formData.get("examPaperId") ?? "") || null;
  if (!(file instanceof File) || file.size === 0) return { error: "missingFile" };
  const originalName = file.name.split(/[/\\]/).pop()?.trim() ?? "";
  if (!originalName.toLowerCase().endsWith(".docx")) return { error: "unsupportedFormat" };
  const filename = safeDocxFilename(originalName);

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_IMPORT_BYTES) return { error: "file_too_large" };
  const sha256 = sha256Hex(bytes);
  const existing = await findOpenImportBatchByHash(session.supabase, sha256);
  if (existing?.status === "failed") {
    await retireEmptyFailedImport(session.supabase, existing.id);
    const stillOpen = await findOpenImportBatchByHash(session.supabase, sha256);
    if (stillOpen) redirect(importPath(stillOpen.id, { resume: "1" }));
  } else if (existing) {
    redirect(importPath(existing.id, { resume: "1" }));
  }

  const batchId = randomUUID();
  let storagePath = "";
  try {
    storagePath = await uploadImportSource(batchId, sha256, bytes);
  } catch (error) {
    logImportUploadFailure("storage", error);
    return { error: classifyImportUploadFailure(error) };
  }

  const extracted = extractPaperDocx(bytes);
  if (extracted.status === "rejected") {
    logImportUploadFailure("parse", new Error(extracted.code));
    await removeImportSource(storagePath);
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload_rejected",
      entityType: "import_batches",
      metadata: { code: extracted.code, sha256, bytes: bytes.byteLength },
    });
    return { error: extracted.code };
  }

  const theoryDocument = paperHasTheorySection(extracted.result);
  if (theoryDocument) {
    try {
      buildPaperImportPlan(extracted.result);
    } catch (error) {
      logImportUploadFailure("parse", error);
      await removeImportSource(storagePath);
      return { error: classifyImportUploadFailure(error) };
    }
  }

  const { error: createError } = await session.supabase
    .from("import_batches")
    .insert({
      id: batchId,
      created_by: session.adminId,
      status: "uploaded",
      source_filename: filename,
      source_bytes: bytes.byteLength,
      source_sha256: sha256,
      exam_paper_id: examPaperId,
      storage_path: storagePath,
    });
  if (createError) {
    logImportUploadFailure("batch", createError);
    await removeImportSource(storagePath);
    return { error: "uploadFailed" };
  }

  try {
    if (theoryDocument) {
      await finalizePaperBatch(session.supabase, { batchId, storagePath, result: extracted.result });
    } else {
      const objective = extracted.result.sections.find((section) => section.kind === "objective");
      if (!objective || objective.kind !== "objective") throw new Error("objective_section_missing");
      await finalizeExtractedBatch(session.supabase, { batchId, storagePath, result: objective.extraction });
    }
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload",
      entityType: "import_batches",
      entityId: batchId,
      metadata: {
        sha256,
        bytes: bytes.byteLength,
        questions: theoryDocument
          ? extracted.result.summary.objectiveQuestions + extracted.result.summary.theoryQuestions
          : extracted.result.summary.objectiveQuestions,
        theory: theoryDocument,
      },
    });
  } catch (error) {
    logImportUploadFailure("stage", error);
    const code = classifyImportUploadFailure(error);
    await removeImportSource(storagePath);
    await discardUnsavedImport(session.supabase, batchId);
    return { error: code };
  }

  const batch = await loadImportBatch(session.supabase, batchId);
  if (batch?.examPaperId) {
    const objectiveSection = batch.sections.find((section) => section.kind === "objective" && !section.examPaperId);
    if (objectiveSection) {
      await session.supabase.rpc("admin_link_import_section_paper", {
        p_section_id: objectiveSection.id,
        p_paper_id: batch.examPaperId,
      });
    }
    const { data: paper } = await session.supabase.from("exam_papers").select("subject_id").eq("id", batch.examPaperId).maybeSingle();
    if (paper?.subject_id) await attachDuplicateMatches(session.supabase, batch);
  }
  revalidatePath(importRoot);
  redirect(importPath(batchId));
}

export async function attachImportPaperAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const examPaperId = String(formData.get("examPaperId") ?? "");
  if (!batchId || !examPaperId) return { error: "invalid" };
  const { error } = await session.supabase.from("import_batches").update({ exam_paper_id: examPaperId }).eq("id", batchId);
  if (error) return { error: "saveFailed" };
  const batch = await loadImportBatch(session.supabase, batchId);
  if (batch?.examPaperId) {
    const objectiveSection = batch.sections.find((section) => section.kind === "objective" && !section.examPaperId);
    if (objectiveSection) {
      await session.supabase.rpc("admin_link_import_section_paper", {
        p_section_id: objectiveSection.id,
        p_paper_id: batch.examPaperId,
      });
    }
    const { data: paper } = await session.supabase.from("exam_papers").select("subject_id").eq("id", batch.examPaperId).maybeSingle();
    if (paper?.subject_id) await attachDuplicateMatches(session.supabase, batch);
  }
  revalidatePath(importRoot, "layout");
  redirect(importPath(batchId));
}

export type ImportItemState = {
  updatedAt: string;
  reviewState?: string;
  answerConfirmed?: boolean;
  savedQuestionId?: string | null;
  resolvedWarnings?: string[];
  explanation?: string | null;
  held?: boolean;
};

export type UpdateImportItemResult =
  | ({ ok: true } & ImportItemState)
  | { error: ImportSaveError };

function acknowledgeCodes(raw: FormData) {
  const text = String(raw.get("acknowledgeWarnings") ?? "").trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

export async function resolveImportWarningAction(formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  const warningCode = String(formData.get("warningCode") ?? "");
  const note = String(formData.get("resolutionNote") ?? "") || null;
  if (!itemId || !expectedUpdatedAt || !warningCode) return { error: "invalid" };

  const { data, error } = await session.supabase.rpc("admin_resolve_import_item_warning", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_warning_code: warningCode,
    p_resolution_note: note,
  });
  if (error) return { error: importSaveError(error) };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  return { ok: true, updatedAt: data as string };
}

export async function saveImportItemAction(_previous: unknown, formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };
  const working = parseWorking(formData);
  const duplicateDecision = String(formData.get("duplicateDecision") ?? "") || null;
  const linkedQuestionId = String(formData.get("linkedQuestionId") ?? "") || null;
  const { data, error } = await session.supabase.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: working,
    p_answer_confirmed: formData.get("answerConfirmed") === "true",
    p_acknowledge_warnings: acknowledgeCodes(formData),
    p_duplicate_decision: duplicateDecision,
    p_linked_question_id: linkedQuestionId,
  });
  if (error) return { error: importSaveError(error) };
  const state = (data ?? {}) as {
    updatedAt?: string;
    reviewState?: string;
    answerConfirmed?: boolean;
    savedQuestionId?: string | null;
    resolvedWarnings?: string[];
    explanation?: string | null;
    held?: boolean;
  };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return {
    ok: true,
    updatedAt: String(state.updatedAt ?? ""),
    reviewState: state.reviewState,
    answerConfirmed: state.answerConfirmed,
    savedQuestionId: state.savedQuestionId ?? null,
    resolvedWarnings: state.resolvedWarnings,
    explanation: state.explanation ?? working.explanation,
    held: Boolean(state.held),
  };
}

export async function updateImportItemAction(_previous: unknown, formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };

  const working = parseWorking(formData);
  const reviewState = String(formData.get("reviewState") ?? "pending");
  const duplicateDecision = String(formData.get("duplicateDecision") ?? "") || null;
  const linkedQuestionId = String(formData.get("linkedQuestionId") ?? "") || null;
  const answerConfirmed = formData.get("answerConfirmed") === "true";
  const reviewEvent = String(formData.get("reviewEvent") ?? "") || null;
  const eventRef = String(formData.get("eventRef") ?? "") || null;

  const { data, error } = await session.supabase.rpc("admin_update_import_batch_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: working,
    p_review_state: reviewState,
    p_duplicate_decision: duplicateDecision,
    p_linked_question_id: linkedQuestionId,
    p_answer_confirmed: answerConfirmed,
    p_review_event: reviewEvent,
    p_event_ref: eventRef,
    p_acknowledge_warnings: acknowledgeCodes(formData),
  });
  if (error) return { error: importSaveError(error) };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  return { ok: true, updatedAt: data as string };
}

export async function approveAndSaveImportItemAction(_previous: unknown, formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };
  const working = parseWorking(formData);
  const duplicateDecision = String(formData.get("duplicateDecision") ?? "") || null;
  const linkedQuestionId = String(formData.get("linkedQuestionId") ?? "") || null;
  const { data, error } = await session.supabase.rpc("admin_approve_and_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: working,
    p_answer_confirmed: formData.get("answerConfirmed") === "true",
    p_acknowledge_warnings: acknowledgeCodes(formData),
    p_duplicate_decision: duplicateDecision,
    p_linked_question_id: linkedQuestionId,
  });
  if (error) return { error: importSaveError(error) };
  const state = (data ?? {}) as {
    updatedAt?: string;
    reviewState?: string;
    answerConfirmed?: boolean;
    savedQuestionId?: string | null;
    resolvedWarnings?: string[];
    explanation?: string | null;
  };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return {
    ok: true,
    updatedAt: String(state.updatedAt ?? ""),
    reviewState: state.reviewState,
    answerConfirmed: state.answerConfirmed,
    savedQuestionId: state.savedQuestionId ?? null,
    resolvedWarnings: state.resolvedWarnings,
    explanation: state.explanation ?? working.explanation,
  };
}

export type ImportItemVersion = {
  id: string;
  updatedAt: string;
};

export async function bulkConfirmImportAnswersAction(formData: FormData): Promise<
  | { error: "permission" | "notFound" | "saveFailed" }
  | { ok: true; count: number; items: ImportItemVersion[] }
> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  const { data, error } = await session.supabase.rpc("admin_bulk_confirm_import_answers", {
    p_batch_id: batchId,
  });
  if (error) return { error: "saveFailed" };
  const payload = (data ?? {}) as { count?: number; items?: { id?: string; updatedAt?: string }[] } | number;
  const count = typeof payload === "number" ? payload : Number(payload.count ?? 0);
  const items = typeof payload === "number"
    ? []
    : (payload.items ?? []).flatMap((item) => {
        const id = String(item.id ?? "");
        const updatedAt = String(item.updatedAt ?? "");
        return id && updatedAt ? [{ id, updatedAt }] : [];
      });
  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_confirm",
    entityType: "import_batches",
    entityId: batchId,
    metadata: { count },
  });
  revalidatePath(importPath(batchId));
  return { ok: true, count, items };
}

export async function loadImportItemVersionAction(itemId: string): Promise<
  | { error: "permission" | "notFound" }
  | {
      ok: true;
      updatedAt: string;
      questionText: string;
      explanation: string;
      answerLabel: string;
      answerConfirmed: boolean;
      working: ImportWorking;
    }
> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase
    .from("import_batch_items")
    .select("working, updated_at, answer_confirmed")
    .eq("id", itemId)
    .maybeSingle();
  if (error || !data) return { error: "notFound" };
  const raw = data.working && typeof data.working === "object" ? data.working as Partial<ImportWorking> : {};
  const working: ImportWorking = {
    questionText: String(raw.questionText ?? ""),
    options: Array.isArray(raw.options) ? raw.options.map((option) => ({
      label: String(option.label ?? ""),
      text: String(option.text ?? ""),
    })) : [],
    correctOptionLabel: raw.correctOptionLabel ?? null,
    explanation: raw.explanation ?? null,
    topicId: raw.topicId ?? null,
    difficulty: raw.difficulty ?? null,
    sourceLabel: raw.sourceLabel ?? null,
  };
  return {
    ok: true,
    updatedAt: String(data.updated_at ?? ""),
    questionText: working.questionText,
    explanation: String(working.explanation ?? ""),
    answerLabel: String(working.correctOptionLabel ?? ""),
    answerConfirmed: Boolean(data.answer_confirmed),
    working,
  };
}

export type BulkSaveEntry = { itemId: string; expectedUpdatedAt: string };

export type BulkSaveItemResult = {
  itemId: string;
  outcome: "saved" | "already_saved" | "needs_review" | "skipped" | "failed";
  /** The row's version after this call, exactly as PostgreSQL returned it. */
  updatedAt?: string;
  reviewState?: string;
  savedQuestionId?: string | null;
  error?: ImportSaveError | "busy";
};

export type BulkSaveResult =
  | { error: "permission" | "notFound" | "paperRequired" | "invalid" }
  | { ok: true; results: BulkSaveItemResult[] };

/** A few items per call keeps progress visible without one request per question. */
const BULK_SAVE_CHUNK_LIMIT = 8;

/**
 * One at a time, in the order given. Saves lock the batch row and the paper, so parallel calls
 * would only queue behind each other.
 */
async function inOrder<T, R>(values: T[], run: (value: T) => Promise<R>) {
  const results: R[] = [];
  for (const value of values) results.push(await run(value));
  return results;
}

/**
 * Saves stored working copies through admin_save_import_item, the same function as the editor's Save.
 * It never confirms answers or acknowledges warnings: only items that already pass every check are written,
 * each against the exact version the caller last saw.
 */
export async function saveReadyImportItemsAction(batchId: string, entries: BulkSaveEntry[]): Promise<BulkSaveResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!batchId || !Array.isArray(entries) || entries.length === 0 || entries.length > BULK_SAVE_CHUNK_LIMIT) return { error: "invalid" };
  if (entries.some((entry) => !entry?.itemId || !entry.expectedUpdatedAt)) return { error: "invalid" };

  const { data: batch } = await session.supabase.from("import_batches").select("id, exam_paper_id").eq("id", batchId).maybeSingle();
  if (!batch) return { error: "notFound" };
  if (!batch.exam_paper_id) return { error: "paperRequired" };

  const { data: rows, error: rowsError } = await session.supabase
    .from("import_batch_items")
    .select("*")
    .eq("batch_id", batchId)
    .in("id", entries.map((entry) => entry.itemId));
  if (rowsError) return { error: "notFound" };
  const byId = new Map((rows ?? []).map((row) => [String((row as { id: unknown }).id), row as Record<string, unknown>]));

  const results = await inOrder(entries, async (entry): Promise<BulkSaveItemResult> => {
    const raw = byId.get(entry.itemId);
    if (!raw) return { itemId: entry.itemId, outcome: "failed", error: "saveFailed" };
    const item = mapImportItemRow(raw);
    const status = importUiStatus(item);
    const current = { itemId: item.id, updatedAt: item.updatedAt, reviewState: item.reviewState, savedQuestionId: item.savedQuestionId };
    if (status === "saved") return { ...current, outcome: "already_saved" };
    if (status === "skipped") return { ...current, outcome: "skipped" };
    if (status === "needs_review") return { ...current, outcome: "needs_review" };

    if (raw.item_kind === "theory") return { itemId: entry.itemId, outcome: "needs_review" };
    const { data, error } = await session.supabase.rpc("admin_save_import_item", {
      p_item_id: item.id,
      p_expected_updated_at: entry.expectedUpdatedAt,
      p_working: raw.working,
      p_answer_confirmed: item.answerConfirmed,
      p_acknowledge_warnings: null,
      p_duplicate_decision: item.duplicateDecision,
      p_linked_question_id: item.linkedQuestionId,
    });
    if (error) {
      return { itemId: item.id, outcome: "failed", error: error.code === "55P03" ? "busy" : importSaveError(error) };
    }
    const state = (data ?? {}) as { updatedAt?: string; reviewState?: string; savedQuestionId?: string | null };
    return {
      itemId: item.id,
      outcome: state.reviewState === "saved" ? "saved" : "needs_review",
      updatedAt: String(state.updatedAt ?? ""),
      reviewState: state.reviewState,
      savedQuestionId: state.savedQuestionId ?? null,
    };
  });

  if (results.some((result) => result.outcome === "saved")) {
    revalidatePath(importRoot, "layout");
    revalidatePath(importPath(batchId));
    revalidatePath(adminRoutes.questions, "layout");
    revalidatePath(adminRoutes.examPapers, "layout");
  }
  return { ok: true, results };
}

export async function recordBulkImportSaveAction(batchId: string, summary: { saved: number; alreadySaved: number; needsReview: number; failed: number }) {
  const session = await editor();
  if (!session) return { error: "permission" as const };
  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_save",
    entityType: "import_batches",
    entityId: batchId,
    metadata: {
      saved: Number(summary.saved) || 0,
      alreadySaved: Number(summary.alreadySaved) || 0,
      needsReview: Number(summary.needsReview) || 0,
      failed: Number(summary.failed) || 0,
    },
  });
  return { ok: true as const };
}

export async function abandonImportBatchAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  await session.supabase.from("import_batches").update({ status: "abandoned" }).eq("id", batchId);
  await writeAuditLog({ adminId: session.adminId, action: "import_abandon", entityType: "import_batches", entityId: batchId });
  revalidatePath(importRoot);
  return { ok: true };
}

export async function reextractImportBatchAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const { data: batch } = await session.supabase.from("import_batches").select("storage_path, source_filename, source_bytes, source_sha256, exam_paper_id").eq("id", batchId).maybeSingle();
  if (!batch?.storage_path) return { error: "notFound" };
  const bytes = await downloadImportSource(batch.storage_path);
  const extracted = extractPaperDocx(bytes);
  if (extracted.status === "rejected") return { error: extracted.code };
  if (paperHasTheorySection(extracted.result)) return { error: "invalid" };
  const objective = extracted.result.sections.find((section) => section.kind === "objective");
  if (!objective || objective.kind !== "objective") return { error: "invalid" };
  await session.supabase.rpc("admin_reset_import_batch_items", { p_batch_id: batchId });
  await finalizeExtractedBatch(session.supabase, { batchId, storagePath: batch.storage_path, result: objective.extraction });
  revalidatePath(importPath(batchId));
  return { ok: true };
}

export type ImportRemovalItem = {
  itemId: string;
  sourceNumber: number | null;
  sequence: number;
  preview: string;
  questionId: string | null;
  disposition: "delete_draft" | "remove_item";
  reason: string | null;
};

export type ImportRemovalPreview = {
  filename: string;
  itemCount: number;
  items: ImportRemovalItem[];
};

export type PublishIssue = { code: string; number?: number; expected?: number; actual?: number };

export async function publishImportPaperAction(batchId: string): Promise<{ ok: true; paperId: string } | { error: "permission" | "blocked" | "saveFailed"; issues?: PublishIssue[] }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_publish_import_paper", { p_batch_id: batchId });
  if (error) {
    const message = error.message ?? "";
    if (message.includes("ADMIN_PUBLISH_PERMISSION_DENIED") || error.code === "42501") return { error: "permission" };
    const ready = message.includes("PAPER_NOT_READY:") ? message.slice(message.indexOf("PAPER_NOT_READY:") + "PAPER_NOT_READY:".length) : "";
    if (ready) {
      try {
        const parsed = JSON.parse(ready) as { issues?: string[]; missingDetails?: string[] };
        const codes = [
          ...(Array.isArray(parsed.missingDetails) ? parsed.missingDetails : []),
          ...(Array.isArray(parsed.issues) ? parsed.issues : []),
        ];
        if (codes.length) return { error: "blocked", issues: codes.map((code) => ({ code })) };
      } catch {
        // The readiness payload is advisory. A blocked result is enough when it cannot be parsed.
      }
    }
    return { error: "blocked", issues: [{ code: "not_ready" }] };
  }
  const payload = (data ?? {}) as { ok?: boolean; paperId?: string; issues?: PublishIssue[] };
  if (!payload.ok) return { error: "blocked", issues: Array.isArray(payload.issues) ? payload.issues : [] };
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true, paperId: String(payload.paperId ?? "") };
}

export async function deleteAbandonedImportAction(batchId: string, deleteDrafts: boolean): Promise<{ ok: true } | { error: "permission" | "storage" | "cleanup" }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data: batch } = await session.supabase.from("import_batches").select("storage_path, status").eq("id", batchId).maybeSingle();
  if (!batch || batch.status !== "abandoned") return { error: "cleanup" };
  const storagePath = (batch.storage_path as string | null) ?? null;
  if (storagePath) {
    const removed = await removeImportSource(storagePath);
    if (!removed.ok) return { error: "storage" };
  }
  const { error } = await session.supabase.rpc("admin_delete_abandoned_import", {
    p_batch_id: batchId,
    p_delete_drafts: deleteDrafts,
  });
  if (error) return { error: "cleanup" };
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true };
}

async function discardUnsavedImport(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, batchId: string) {
  const { count } = await supabase
    .from("import_batch_items")
    .select("id", { count: "exact", head: true })
    .eq("batch_id", batchId)
    .not("saved_question_id", "is", null);
  if ((count ?? 0) > 0) return false;
  const { data: batch } = await supabase.from("import_batches").select("status, storage_path, source_sha256").eq("id", batchId).maybeSingle();
  if (!batch || batch.status === "abandoned") return false;
  const storagePath = (batch.storage_path as string | null) ?? (batch.source_sha256 ? `${batchId}/${batch.source_sha256}.docx` : null);
  if (storagePath) await removeImportSource(storagePath);
  const { error: abandonError } = await supabase
    .from("import_batches")
    .update({ status: "abandoned", storage_path: null })
    .eq("id", batchId)
    .neq("status", "abandoned");
  if (abandonError) return false;
  const { error } = await supabase.rpc("admin_delete_abandoned_import", { p_batch_id: batchId, p_delete_drafts: false });
  return !error;
}

async function retireEmptyFailedImport(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, batchId: string) {
  const { data: batch } = await supabase.from("import_batches").select("status").eq("id", batchId).maybeSingle();
  if (batch?.status !== "failed") return;
  await discardUnsavedImport(supabase, batchId);
}

export async function removeFailedImportAction(batchId: string): Promise<{ ok: true } | { error: "permission" | "storage" | "cleanup" }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data: batch } = await session.supabase.from("import_batches").select("status, storage_path").eq("id", batchId).maybeSingle();
  if (!batch || batch.status !== "failed") return { error: "cleanup" };
  const { count } = await session.supabase
    .from("import_batch_items")
    .select("id", { count: "exact", head: true })
    .eq("batch_id", batchId)
    .not("saved_question_id", "is", null);
  if ((count ?? 0) > 0) return { error: "cleanup" };
  const storagePath = (batch.storage_path as string | null) ?? null;
  if (storagePath) {
    const removed = await removeImportSource(storagePath);
    if (!removed.ok) return { error: "storage" };
  }
  const { error: abandonError } = await session.supabase.from("import_batches").update({ status: "abandoned", storage_path: null }).eq("id", batchId).eq("status", "failed");
  if (abandonError) return { error: "cleanup" };
  const { error } = await session.supabase.rpc("admin_delete_abandoned_import", { p_batch_id: batchId, p_delete_drafts: false });
  if (error) return { error: "cleanup" };
  revalidatePath(importRoot, "layout");
  return { ok: true };
}

export async function previewImportRemovalAction(batchId: string): Promise<{ error: "permission" | "notFound" | "saveFailed" } | { ok: true; preview: ImportRemovalPreview }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_preview_import_removal", { p_batch_id: batchId });
  if (error || !data || typeof data !== "object") return { error: "notFound" };
  const payload = data as { filename?: string; itemCount?: number; items?: ImportRemovalItem[] };
  return {
    ok: true,
    preview: {
      filename: String(payload.filename ?? ""),
      itemCount: Number(payload.itemCount ?? 0),
      items: Array.isArray(payload.items) ? payload.items : [],
    },
  };
}

export async function removeImportItemAction(itemId: string, deleteDraft: boolean) {
  const session = await editor();
  if (!session) return { error: "permission" as const };
  const { data: row } = await session.supabase.from("import_batch_items").select("item_kind").eq("id", itemId).maybeSingle();
  const { error } = row?.item_kind === "theory"
    ? await session.supabase.rpc("admin_remove_theory_import_item", {
      p_item_id: itemId,
      p_delete_draft: deleteDraft,
    })
    : await session.supabase.rpc("admin_remove_import_item", {
      p_item_id: itemId,
      p_delete_draft: deleteDraft,
    });
  if (error) return { error: "saveFailed" as const };
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true as const };
}

export async function removeImportBatchAction(batchId: string, deleteDrafts: boolean) {
  const session = await editor();
  if (!session) return { error: "permission" as const };
  const { data, error } = await session.supabase.rpc("admin_remove_import_batch", {
    p_batch_id: batchId,
    p_delete_drafts: deleteDrafts,
  });
  if (error || !data) return { error: "saveFailed" as const };
  const path = (data as { storagePath?: string | null }).storagePath ?? null;
  if (path) {
    try {
      await removeImportSource(path);
    } catch {
      // The import is already abandoned, so a later upload of the same file starts a new review.
    }
  }
  revalidatePath(importHome(), "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  redirect(importHome());
}
