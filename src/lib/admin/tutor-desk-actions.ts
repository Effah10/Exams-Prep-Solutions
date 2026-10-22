"use server";

import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import {
  saveTutorKnowledgeDraftAction,
  withdrawTutorKnowledgeVersionAction,
  approveTutorKnowledgeVersionAction,
} from "@/lib/admin/tutor-knowledge-actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tutorActionCode } from "@/lib/tutor/knowledge/action-code.ts";
import { parseTutorDeskVersion, parseTutorOriginal, parseTutorSourceList, parseTutorWorkspace } from "@/lib/tutor/knowledge/desk-parse.ts";
import { TUTOR_SOURCE_PAGE_SIZE, type TutorDeskSnapshot } from "@/lib/tutor/knowledge/desk-state.ts";
import { previewTutorDeskFlow, promoteTutorWorkspaceFlow, saveTutorWorkspaceFlow, type TutorDeskRpc } from "@/lib/tutor/knowledge/desk-flow.ts";
import { adminRoutes } from "@/lib/constants/routes";

const ORIGINAL_BYTES = 1_500_000;

function hex(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("hex");
}

export async function stageTutorOriginalAction(
  _previous: { status: "error"; code: string } | null,
  formData: FormData,
): Promise<{ status: "error"; code: string }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size < 1 || file.size > ORIGINAL_BYTES) return { status: "error", code: "invalid" };
  const filename = file.name.split(/[/\\]/).pop()?.trim() ?? "";
  if (!/\.(txt|md)$/i.test(filename)) return { status: "error", code: "invalid" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { status: "error", code: "invalid" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_stage_tutor_original", {
      p_filename: filename,
      p_bytes_hex: hex(bytes),
    });
    if (error) return { status: "error", code: tutorActionCode(error.message) };
    const originalId = data && typeof data === "object" && typeof (data as { originalId?: unknown }).originalId === "string"
      ? (data as { originalId: string }).originalId
      : null;
    if (!originalId) return { status: "error", code: "generic" };
    redirect(`${adminRoutes.tutorSources}/original/${originalId}`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return { status: "error", code: "generic" };
  }
}

async function deskRpc(): Promise<TutorDeskRpc> {
  const supabase = await createSupabaseServerClient();
  return async (fn, args) => {
    const { data, error } = await supabase.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  };
}

export async function saveTutorSourceDeskAction(input: unknown, originalId: string | null) {
  const row = input && typeof input === "object" ? (input as { sourceId?: unknown }) : null;
  const creating = row?.sourceId === null || row?.sourceId === undefined || row?.sourceId === "";
  if (creating && originalId) {
    const gate = await requireAdminPermission("content.edit");
    if (!gate.ok) return { status: "error" as const, code: "forbidden", linked: false as const };
    try {
      return await promoteTutorWorkspaceFlow(await deskRpc(), input, originalId);
    } catch {
      return { status: "error" as const, code: "generic", linked: false as const };
    }
  }
  const saved = await saveTutorKnowledgeDraftAction(input);
  if (saved.status !== "ok" || !originalId) return { ...saved, linked: false as const };
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { ...saved, linked: false as const };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("admin_link_tutor_original", {
      p_original_id: originalId,
      p_source_id: saved.sourceId,
    });
    return { ...saved, linked: !error };
  } catch {
    return { ...saved, linked: false as const };
  }
}

export async function readTutorDeskVersionAction(versionId: string, original: TutorDeskSnapshot["original"]) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(versionId)) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_read_tutor_knowledge_version", { p_version_id: versionId });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const model = parseTutorDeskVersion(data, original);
    return model ? { status: "ok" as const, model } : { status: "error" as const, code: "generic" };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function previewTutorDeskAction(input: unknown) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  try {
    return await previewTutorDeskFlow(await deskRpc(), input);
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : "search request failed";
    console.error("[tutor-source-search]", "generic", detail);
    return { status: "error" as const, code: "generic" };
  }
}

export async function listTutorSourcesAction(filters: {
  country: string;
  curriculum: string;
  subject: string;
  level: string;
  language: string;
  kind: string;
  status: string;
  q: string;
  limit?: number;
  offset?: number;
}) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_list_tutor_knowledge", {
      p_country: filters.country,
      p_curriculum: filters.curriculum,
      p_subject_id: filters.subject || null,
      p_level: filters.level,
      p_language: filters.language,
      p_kind: filters.kind,
      p_status: filters.status,
      p_query: filters.q,
      p_limit: filters.limit ?? TUTOR_SOURCE_PAGE_SIZE,
      p_offset: filters.offset ?? 0,
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const page = parseTutorSourceList(data);
    return page ? { status: "ok" as const, items: page.items, total: page.total } : { status: "error" as const, code: "generic" };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function loadTutorSourceDesk(sourceId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(sourceId)) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_find_tutor_source", { p_source_id: sourceId });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    const versionId = [row?.draftVersionId, row?.approvedVersionId, row?.withdrawnVersionId].find((value) => typeof value === "string") as string | undefined;
    if (!row || !versionId) return { status: "error" as const, code: "not_found" };
    const original = typeof row.originalId === "string" && typeof row.originalFilename === "string" && typeof row.originalSha256 === "string" && typeof row.originalByteSize === "number"
      ? { id: row.originalId, filename: row.originalFilename, byteSize: row.originalByteSize, sha256: row.originalSha256 }
      : null;
    const loaded = await readTutorDeskVersionAction(versionId, original);
    if (loaded.status !== "ok") return loaded;
    loaded.model.approvedNumber = typeof row.approvedNumber === "number" ? row.approvedNumber : null;
    return loaded;
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function readTutorOriginalAction(originalId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_read_tutor_original", { p_original_id: originalId });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const original = parseTutorOriginal(data);
    return original ? { status: "ok" as const, original } : { status: "error" as const, code: "generic" };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function saveTutorWorkspaceAction(input: unknown) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  try {
    return await saveTutorWorkspaceFlow(await deskRpc(), input);
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function readTutorWorkspaceAction(originalId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_read_tutor_workspace", { p_original_id: originalId });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    return { status: "ok" as const, workspace: parseTutorWorkspace(data) };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function deleteTutorDeskItemAction(input: { originalId?: string | null; sourceId?: string | null }) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const originalId = input.originalId && /^[0-9a-f-]{36}$/i.test(input.originalId) ? input.originalId : null;
  const sourceId = input.sourceId && /^[0-9a-f-]{36}$/i.test(input.sourceId) ? input.sourceId : null;
  if (!originalId && !sourceId) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = sourceId
      ? await supabase.rpc("admin_delete_tutor_draft_source", { p_source_id: sourceId })
      : await supabase.rpc("admin_delete_unlinked_tutor_original", { p_original_id: originalId });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const outcome = data && typeof data === "object" && (data as { outcome?: unknown }).outcome === "already_removed" ? "already_removed" : "deleted";
    return { status: "ok" as const, outcome };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function replaceUnlinkedTutorOriginalAction(originalId: string, formData: FormData) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid" };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size < 1 || file.size > ORIGINAL_BYTES) return { status: "error" as const, code: "invalid" };
  const filename = file.name.split(/[/\\]/).pop()?.trim() ?? "";
  if (!/\.(txt|md)$/i.test(filename)) return { status: "error" as const, code: "invalid" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { status: "error" as const, code: "invalid" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_replace_unlinked_tutor_original", {
      p_original_id: originalId,
      p_filename: filename,
      p_bytes_hex: hex(bytes),
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const nextId = data && typeof data === "object" ? (data as { originalId?: unknown }).originalId : null;
    if (typeof nextId !== "string") return { status: "error" as const, code: "generic" };
    redirect(`${adminRoutes.tutorSources}/original/${nextId}`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return { status: "error" as const, code: "generic" };
  }
}

export { approveTutorKnowledgeVersionAction, withdrawTutorKnowledgeVersionAction };
