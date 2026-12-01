"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { nextPaperQueueQuestionId, sanitizePaperQueue, sanitizePaperReturnPath } from "@/lib/content/exam-paper-rules";
import { questionStatusFlow, saveQuestionDraftFlow, saveQuestionFlow, type QuestionPermissions, type QuestionStore } from "@/lib/content/question-flows";
import {
  draftToFormData,
  questionPath,
  readQuestionForm,
  sanitizeReturnQuery,
  type QuestionEntryResult,
  type QuestionFormState,
  type QuestionStatusState,
} from "@/lib/content/question-rules";
import { supabaseQuestionStore } from "@/lib/content/question-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
  if (!FIGURE_MIME.has(mime)) return { error: "unsupportedFormat" };

  try {
    const { importAssetObjectPath, uploadImportAsset, signImportAsset } = await import("@/lib/import/import-storage");
    let bytes = new Uint8Array(await file.arrayBuffer());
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
