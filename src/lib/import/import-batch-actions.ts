"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { canApproveItem, type ImportWorking } from "@/lib/import/batch-rules";
import {
  attachDuplicateMatches,
  buildItemsFromExtraction,
  findOpenImportBatchByHash,
  finalizeExtractedBatch,
  loadImportBatch,
} from "@/lib/import/import-batch-supabase";
import { downloadImportSource, removeImportSource, safeDocxFilename, sha256Hex, uploadImportSource } from "@/lib/import/import-storage";
import { extractDocx } from "@/lib/import/docx";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const importRoot = `${adminRoutes.questions}/import`;

function importPath(batchId: string, query?: Record<string, string>) {
  const params = new URLSearchParams(query);
  const suffix = params.toString();
  return suffix ? `${importRoot}/${batchId}?${suffix}` : `${importRoot}/${batchId}`;
}

async function editor() {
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

export async function uploadImportDocxAction(_previous: ImportUploadState, formData: FormData): Promise<ImportUploadState> {
  const session = await editor();
  if (!session) return { error: "permission" };

  const file = formData.get("file");
  const examPaperId = String(formData.get("examPaperId") ?? "") || null;
  if (!(file instanceof File)) return { error: "missingFile" };
  const filename = safeDocxFilename(file.name);
  if (!filename.toLowerCase().endsWith(".docx")) return { error: "unsupportedFormat" };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = sha256Hex(bytes);
  const existing = await findOpenImportBatchByHash(session.supabase, sha256);
  if (existing?.status === "failed") {
    await session.supabase.from("import_batches").update({ status: "abandoned" }).eq("id", existing.id);
  } else if (existing) {
    redirect(importPath(existing.id, { resume: "1" }));
  }

  const extracted = extractDocx(bytes);
  if (extracted.status === "rejected") {
    const { data: failed } = await session.supabase
      .from("import_batches")
      .insert({
        created_by: session.adminId,
        status: "failed",
        source_filename: filename,
        source_bytes: bytes.byteLength,
        source_sha256: sha256,
        rejection_code: extracted.code,
        rejection_message: extracted.message,
        exam_paper_id: examPaperId,
      })
      .select("id")
      .single();
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload_rejected",
      entityType: "import_batches",
      entityId: failed?.id,
      metadata: { code: extracted.code, sha256, bytes: bytes.byteLength },
    });
    return { error: extracted.code };
  }

  const { data: created, error: createError } = await session.supabase
    .from("import_batches")
    .insert({
      created_by: session.adminId,
      status: "uploaded",
      source_filename: filename,
      source_bytes: bytes.byteLength,
      source_sha256: sha256,
      exam_paper_id: examPaperId,
    })
    .select("id")
    .single();
  if (createError || !created) return { error: "uploadFailed" };

  const batchId = created.id as string;
  try {
    const storagePath = await uploadImportSource(batchId, sha256, bytes, filename);
    await finalizeExtractedBatch(session.supabase, { batchId, storagePath, result: extracted.result });
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload",
      entityType: "import_batches",
      entityId: batchId,
      metadata: { sha256, bytes: bytes.byteLength, questions: extracted.result.summary.questions },
    });
  } catch {
    await session.supabase.from("import_batches").update({ status: "failed", rejection_code: "storage_failed" }).eq("id", batchId);
    await removeImportSource(`${batchId}/${sha256}.docx`);
    return { error: "storageFailed" };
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
    const { data: paper } = await session.supabase.from("exam_papers").select("subject_id").eq("id", batch.examPaperId).maybeSingle();
    if (paper?.subject_id) await attachDuplicateMatches(session.supabase, batch);
  }
  redirect(importPath(batchId));
}

export type UpdateImportItemResult =
  | { ok: true; updatedAt: string }
  | { error: "permission" | "invalid" | "conflict" | "saveFailed" };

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
  if (error) {
    if (error.code === "40001" || error.message?.includes("IMPORT_CONFLICT")) return { error: "conflict" };
    return { error: "saveFailed" };
  }
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  return { ok: true, updatedAt: data as string };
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
  });
  if (error) {
    if (error.code === "40001" || error.message?.includes("IMPORT_CONFLICT")) return { error: "conflict" };
    return { error: "saveFailed" };
  }
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  return { ok: true, updatedAt: data as string };
}

export async function bulkConfirmImportAnswersAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  const { data: count, error } = await session.supabase.rpc("admin_bulk_confirm_import_answers", {
    p_batch_id: batchId,
  });
  if (error) return { error: "saveFailed" };
  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_confirm",
    entityType: "import_batches",
    entityId: batchId,
    metadata: { count: count ?? 0 },
  });
  revalidatePath(importPath(batchId));
  return { ok: true, count: count ?? 0 };
}

export type SaveImportDraftsResult =
  | { error: "permission" | "notFound" | "paperRequired" }
  | { ok: true; newlySaved: number; failed: number; alreadySaved: number; failedIds: string[] };

export async function saveImportDraftsAction(formData: FormData): Promise<SaveImportDraftsResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  if (!batch.examPaperId) return { error: "paperRequired" };

  const alreadySaved: string[] = [];
  const newlySaved: string[] = [];
  const failed: string[] = [];
  for (const item of batch.items) {
    if (!canApproveItem({
      reviewState: item.reviewState,
      answerConfirmed: item.answerConfirmed,
      duplicateDecision: item.duplicateDecision,
      linkedQuestionId: item.linkedQuestionId,
      duplicateMatches: item.duplicateMatches,
      warnings: item.warnings,
      resolvedWarnings: item.resolvedWarnings,
      working: item.working,
    })) continue;
    if (item.reviewState === "saved") {
      alreadySaved.push(item.id);
      continue;
    }
    const { data, error } = await session.supabase.rpc("admin_save_import_batch_item", { p_item_id: item.id });
    if (error || !data) failed.push(item.id);
    else newlySaved.push(item.id);
  }

  if (newlySaved.length) {
    const fresh = await loadImportBatch(session.supabase, batchId);
    const allSettled =
      fresh &&
      failed.length === 0 &&
      fresh.items.every((row) => row.reviewState === "saved" || row.reviewState === "excluded");
    if (allSettled) {
      await session.supabase.from("import_batches").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", batchId);
    } else {
      await session.supabase.from("import_batches").update({ status: "in_review" }).eq("id", batchId);
    }
  }

  revalidatePath(importRoot);
  revalidatePath(importPath(batchId));
  revalidatePath(adminRoutes.examPapers, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  return { ok: true, newlySaved: newlySaved.length, failed: failed.length, alreadySaved: alreadySaved.length, failedIds: failed };
}

export async function abandonImportBatchAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const { data: batch } = await session.supabase.from("import_batches").select("storage_path").eq("id", batchId).maybeSingle();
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
  const extracted = extractDocx(bytes);
  if (extracted.status === "rejected") return { error: extracted.code };
  await session.supabase.rpc("admin_reset_import_batch_items", { p_batch_id: batchId });
  await finalizeExtractedBatch(session.supabase, { batchId, storagePath: batch.storage_path, result: extracted.result });
  revalidatePath(importPath(batchId));
  return { ok: true };
}
