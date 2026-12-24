"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { adminRoutes } from "@/lib/constants/routes";
import { nextPaperQueueQuestionId, sanitizePaperQueue, sanitizePaperReturnPath } from "@/lib/content/exam-paper-rules";
import { questionStatusFlow, saveQuestionDraftFlow, saveQuestionFlow, type QuestionPermissions, type QuestionStore } from "@/lib/content/question-flows";
import {
  draftToFormData,
  isUuid,
  questionPath,
  readQuestionForm,
  sanitizeReturnQuery,
  type QuestionEntryResult,
  type QuestionFormState,
  type QuestionStatusState,
} from "@/lib/content/question-rules";
import { supabaseQuestionStore } from "@/lib/content/question-supabase";

/**
 * Early, friendly permission check from the live membership. The database enforces the same rules
 * again: draft saves allow content.edit or content.contribute; content.publish is required to
 * publish or to change a question that is already published.
 */
async function editor(): Promise<{ store: QuestionStore; permissions: QuestionPermissions } | null> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return null;
  return {
    store: supabaseQuestionStore(await createSupabaseServerClient(), gate.auth.profile.id),
    permissions: {
      edit: true,
      publish: hasAdminPermission(gate.access, "content.publish"),
    },
  };
}

async function deleter() {
  const gate = await requireAdminPermission("content.delete");
  if (!gate.ok) return null;
  return { supabase: await createSupabaseServerClient(), adminId: gate.auth.profile.id };
}

function revalidateQuestions(id?: string) {
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.subjects, "layout");
  revalidatePath(adminRoutes.topics, "layout");
  revalidatePath(adminRoutes.dashboard);
  if (id) revalidatePath(`${adminRoutes.questions}/${id}`);
}

export async function saveQuestionAction(previous: QuestionFormState, formData: FormData): Promise<QuestionFormState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const session = await editor();
  if (!session) return { error: "permission", attempt };

  const result = await saveQuestionFlow(session.store, formData, session.permissions);
  if (!result.ok) return { ...result.state, attempt };

  revalidateQuestions(result.id);
  const from = sanitizeReturnQuery(String(formData.get("from") ?? ""));
  const paperReturn = sanitizePaperReturnPath(String(formData.get("paperReturn") ?? ""));
  const paperQueue = sanitizePaperQueue(String(formData.get("paperQueue") ?? ""));
  const extra: Record<string, string> = {};
  if (paperReturn) extra.paperReturn = paperReturn;
  if (paperQueue) extra.paperQueue = paperQueue;
  const saveNext = formData.get("saveNext") === "1";
  const nextId = saveNext && paperReturn ? nextPaperQueueQuestionId(paperQueue, result.id) : null;
  if (nextId) {
    redirect(questionPath(adminRoutes.questions, nextId, { from, extra }));
  }
  redirect(questionPath(adminRoutes.questions, result.id, { notice: result.notice, from, extra }));
}

/**
 * Saves one draft sent as data and returns the outcome instead of redirecting. New questions are
 * retry-safe: a repeat of a request whose response was lost returns the question already created.
 */
export async function saveQuestionEntryAction(input: { draft: unknown; intent: unknown }): Promise<QuestionEntryResult> {
  const session = await editor();
  if (!session) return { status: "error", error: "permission" };
  try {
    const { draft, intent } = readQuestionForm(draftToFormData(input?.draft, input?.intent));
    const result = await saveQuestionDraftFlow(session.store, draft, intent, session.permissions, { retrySafe: true });
    if (!result.ok) return { status: "error", error: result.state.error ?? "saveFailed", fieldErrors: result.state.fieldErrors };
    revalidateQuestions(result.id);
    return { status: "ok", id: result.id, saved: result.status, alreadySaved: Boolean(result.alreadySaved) };
  } catch {
    return { status: "error", error: "saveFailed" };
  }
}

export async function questionStatusAction(previous: QuestionStatusState, formData: FormData): Promise<QuestionStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const session = await editor();
  if (!session) return { error: "permission", attempt };

  const result = await questionStatusFlow(session.store, formData, session.permissions);
  if (!result.ok) return { error: result.error, attempt };

  revalidateQuestions(result.id);
  redirect(questionPath(adminRoutes.questions, result.id, { notice: result.notice, from: sanitizeReturnQuery(String(formData.get("from") ?? "")) }));
}

/** Signs import-bucket figure paths for the question editor student preview (content admins only). */
export async function signEpsAssetsAction(
  paths: string[],
): Promise<{ ok: true; urls: Record<string, string> } | { error: string }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  try {
    const { signEpsAssetPaths } = await import("@/lib/content/sign-eps-assets");
    return { ok: true, urls: await signEpsAssetPaths(paths) };
  } catch {
    return { error: "storageFailed" };
  }
}

const FIGURE_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"]);

/**
 * Uploads one figure for the question editor into the existing question-imports bucket.
 * Returns a storage path suitable for an `eps-asset:` markdown marker (no duplicate when upserting).
 */
export async function uploadQuestionFigureAction(
  formData: FormData,
): Promise<{ ok: true; path: string; mime: string; url: string } | { error: string }> {
  const session = await editor();
  if (!session) return { error: "permission" };

  const file = formData.get("file");
  const namespace = String(formData.get("namespace") ?? "").trim();
  const assetId = String(formData.get("assetId") ?? "").trim() || crypto.randomUUID();
  if (!(file instanceof File) || file.size === 0) return { error: "invalid" };
  if (!/^[0-9a-f-]{36}$/i.test(namespace)) return { error: "invalid" };
  if (file.size > 8 * 1024 * 1024) return { error: "file_too_large" };

  let mime = file.type || "application/octet-stream";
  if (mime === "image/jpg") mime = "image/jpeg";
  if (!FIGURE_MIME.has(mime) && mime !== "application/octet-stream") return { error: "unsupportedFormat" };

  let bytes = new Uint8Array(await file.arrayBuffer());
  const { sniffFigureMime } = await import("@/lib/content/figure-signature");
  const sniffed = sniffFigureMime(bytes);
  if (!sniffed) return { error: "unsupportedFormat" };
  mime = sniffed;

  try {
    const { importAssetObjectPath, uploadImportAsset, signImportAsset } = await import("@/lib/import/import-storage");
    // WebP is accepted from paste/crop tools; convert to PNG for the import bucket allow-list.
    if (mime === "image/webp") {
      const sharp = (await import("sharp")).default;
      bytes = new Uint8Array(await sharp(Buffer.from(bytes)).png().toBuffer());
      mime = "image/png";
    }
    const path = importAssetObjectPath(namespace, "editor", assetId, mime);
    await uploadImportAsset(path, bytes, mime);
    const url = await signImportAsset(path);
    return { ok: true, path, mime, url };
  } catch {
    return { error: "storageFailed" };
  }
}

export type DraftQuestionDeleteUsageAction = "remove_draft_paper_link" | "withdraw_published" | "retain_history";

export type DraftQuestionDeleteUsage = {
  kind: string;
  id: string;
  title: string;
  status: string;
  action: DraftQuestionDeleteUsageAction;
};

export type DraftQuestionDeletePreviewResult =
  | { ok: true; question: { id: string; preview: string; status: string; questionType: string; version: number } }
  | { ok: false; error: "permission" | "invalid" | "not_found" | "not_draft" | "in_use" | "saveFailed"; usages?: DraftQuestionDeleteUsage[]; status?: string };

export type DraftQuestionDeleteConfirmResult =
  | { ok: true; questionId: string; alreadyDeleted?: boolean }
  | { ok: false; error: "permission" | "invalid" | "not_found" | "not_draft" | "in_use" | "saveFailed"; usages?: DraftQuestionDeleteUsage[]; status?: string };

function parseDraftQuestionDeleteUsages(value: unknown): DraftQuestionDeleteUsage[] {
  if (!Array.isArray(value)) return [];
  const actions = new Set<DraftQuestionDeleteUsageAction>(["remove_draft_paper_link", "withdraw_published", "retain_history"]);
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const action = String(row.action ?? "") as DraftQuestionDeleteUsageAction;
    if (!actions.has(action)) return [];
    const id = String(row.id ?? "");
    if (!isUuid(id)) return [];
    return [{
      kind: String(row.kind ?? "unknown"),
      id,
      title: String(row.title ?? ""),
      status: String(row.status ?? ""),
      action,
    }];
  });
}

function parseDraftQuestionDeleteRpc(data: unknown): DraftQuestionDeletePreviewResult | DraftQuestionDeleteConfirmResult {
  if (!data || typeof data !== "object") return { ok: false, error: "saveFailed" };
  const payload = data as Record<string, unknown>;
  if (payload.ok === true) {
    if (payload.alreadyDeleted === true) {
      return { ok: true, questionId: String(payload.questionId ?? ""), alreadyDeleted: true };
    }
    const question = payload.question;
    if (question && typeof question === "object") {
      const row = question as Record<string, unknown>;
      return {
        ok: true,
        question: {
          id: String(row.id ?? ""),
          preview: String(row.preview ?? ""),
          status: String(row.status ?? "draft"),
          questionType: String(row.questionType ?? ""),
          version: Number(row.version ?? 0),
        },
      };
    }
    const questionId = String(payload.questionId ?? "");
    if (isUuid(questionId)) return { ok: true, questionId };
    return { ok: false, error: "saveFailed" };
  }
  const error = String(payload.error ?? "saveFailed");
  const usages = parseDraftQuestionDeleteUsages(payload.usages);
  if (error === "in_use") return { ok: false, error, usages };
  if (error === "not_draft") return { ok: false, error, status: String(payload.status ?? "") };
  if (error === "not_found" || error === "invalid") return { ok: false, error };
  return { ok: false, error: "saveFailed" };
}

export async function previewDraftQuestionDeleteAction(questionId: string): Promise<DraftQuestionDeletePreviewResult> {
  if (!isUuid(questionId)) return { ok: false, error: "invalid" };
  const session = await deleter();
  if (!session) return { ok: false, error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_preview_draft_question_delete", { p_question_id: questionId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "permission" };
    return { ok: false, error: "saveFailed" };
  }
  return parseDraftQuestionDeleteRpc(data) as DraftQuestionDeletePreviewResult;
}

export async function confirmDraftQuestionDeleteAction(questionId: string, from: string): Promise<DraftQuestionDeleteConfirmResult> {
  if (!isUuid(questionId)) return { ok: false, error: "invalid" };
  const session = await deleter();
  if (!session) return { ok: false, error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_confirm_draft_question_delete", { p_question_id: questionId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "permission" };
    return { ok: false, error: "saveFailed" };
  }
  const result = parseDraftQuestionDeleteRpc(data) as DraftQuestionDeleteConfirmResult;
  if (result.ok) {
    revalidateQuestions(questionId);
    // Client shows a one-shot toast and navigates; avoid sticky ?notice= that replays on refresh.
    void from;
  }
  return result;
}
