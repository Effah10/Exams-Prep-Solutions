"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  chunkTutorBulkApproveTargets,
  parseTutorBulkApproveRequest,
  type TutorBulkApproveItemResult,
} from "@/lib/tutor/knowledge/bulk-approve.ts";
import { validateTutorDraft, validateWithdrawalReason } from "@/lib/tutor/knowledge/validate.ts";
import { tutorActionCode } from "@/lib/tutor/knowledge/action-code.ts";
import type { TutorKnowledgeActionResult } from "@/lib/tutor/knowledge/types.ts";

function revalidateTutorSourcePaths(sourceId?: string | null) {
  revalidatePath(adminRoutes.tutorSources);
  if (sourceId) revalidatePath(`${adminRoutes.tutorSources}/${sourceId}`);
}

function saved(value: unknown): TutorKnowledgeActionResult {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (
    !row ||
    typeof row.sourceId !== "string" ||
    typeof row.versionId !== "string" ||
    typeof row.versionNumber !== "number" ||
    typeof row.contentSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.contentSha256)
  ) {
    return { status: "error", code: "generic" };
  }
  return {
    status: "ok",
    sourceId: row.sourceId,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    contentSha256: row.contentSha256,
  };
}

export async function saveTutorKnowledgeDraftAction(input: unknown): Promise<TutorKnowledgeActionResult> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const parsed = validateTutorDraft(input);
  if (!parsed.ok) return { status: "error", code: parsed.code };
  const draft = parsed.value;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_save_tutor_knowledge_draft", {
      p_source_id: draft.sourceId,
      p_country_code: draft.countryCode,
      p_curriculum_code: draft.curriculumCode,
      p_subject_id: draft.subjectId,
      p_level_code: draft.levelCode,
      p_language_code: draft.languageCode,
      p_document_title: draft.documentTitle,
      p_resource_kind: draft.resourceKind,
      p_provenance_label: draft.provenanceLabel,
      p_provenance_note: draft.provenanceNote,
      p_source_uri: draft.sourceUri,
      p_sections: draft.sections,
      p_expected_revision: draft.expectedRevision,
      p_accepted_partial_extraction: draft.acceptedPartialExtraction === true,
    });
    if (error) return { status: "error", code: tutorActionCode(error.message) };
    return saved(data);
  } catch {
    return { status: "error", code: "generic" };
  }
}

export async function approveTutorKnowledgeVersionAction(
  versionId: string,
  expectedRevision: string,
): Promise<TutorKnowledgeActionResult> {
  const gate = await requireAdminPermission("content.publish");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const revision = expectedRevision.trim().toLowerCase();
  if (!/^[0-9a-f-]{36}$/i.test(versionId) || !/^[a-f0-9]{64}$/.test(revision)) return { status: "error", code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_approve_tutor_knowledge_version", {
      p_version_id: versionId,
      p_expected_revision: revision,
    });
    if (error) return { status: "error", code: tutorActionCode(error.message) };
    const result = saved(data);
    if (result.status === "ok") revalidateTutorSourcePaths(result.sourceId);
    return result;
  } catch {
    return { status: "error", code: "generic" };
  }
}

/**
 * Approves each selected draft with the existing single-version RPC, exact revision hash,
 * content.publish gate, and audit trail. Never substitutes a newer revision on stale.
 */
export async function approveTutorKnowledgeVersionsBulkAction(
  input: unknown,
): Promise<
  | { status: "ok"; results: TutorBulkApproveItemResult[] }
  | { status: "error"; code: "forbidden" | "invalid" | "empty" | "busy" | "generic" }
> {
  const gate = await requireAdminPermission("content.publish");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const parsed = parseTutorBulkApproveRequest(input);
  if (!parsed.ok) return { status: "error", code: parsed.code };
  try {
    const supabase = await createSupabaseServerClient();
    const results: TutorBulkApproveItemResult[] = [];
    for (const batch of chunkTutorBulkApproveTargets(parsed.targets)) {
      for (const target of batch) {
        const { data, error } = await supabase.rpc("admin_approve_tutor_knowledge_version", {
          p_version_id: target.versionId,
          p_expected_revision: target.expectedRevision,
        });
        if (error) {
          results.push({
            status: "error",
            sourceId: target.sourceId,
            versionId: target.versionId,
            expectedRevision: target.expectedRevision,
            documentTitle: target.documentTitle,
            draftNumber: target.draftNumber,
            code: tutorActionCode(error.message),
          });
          continue;
        }
        const ok = saved(data);
        if (ok.status !== "ok") {
          results.push({
            status: "error",
            sourceId: target.sourceId,
            versionId: target.versionId,
            expectedRevision: target.expectedRevision,
            documentTitle: target.documentTitle,
            draftNumber: target.draftNumber,
            code: ok.code,
          });
          continue;
        }
        results.push({
          status: "ok",
          sourceId: ok.sourceId,
          versionId: ok.versionId,
          versionNumber: ok.versionNumber,
          contentSha256: ok.contentSha256,
        });
        revalidateTutorSourcePaths(ok.sourceId);
      }
    }
    revalidatePath(adminRoutes.tutorSources);
    return { status: "ok", results };
  } catch {
    return { status: "error", code: "generic" };
  }
}

export async function withdrawTutorKnowledgeVersionAction(versionId: string, reason: string): Promise<TutorKnowledgeActionResult> {
  const gate = await requireAdminPermission("content.publish");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const cleanReason = validateWithdrawalReason(reason);
  if (!/^[0-9a-f-]{36}$/i.test(versionId) || !cleanReason) return { status: "error", code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_withdraw_tutor_knowledge_version", {
      p_version_id: versionId,
      p_reason: cleanReason,
    });
    if (error) return { status: "error", code: tutorActionCode(error.message) };
    return saved(data);
  } catch {
    return { status: "error", code: "generic" };
  }
}

/** Withdraw every currently approved fragment linked to one stored curriculum PDF. History is kept. */
export async function withdrawTutorCurriculumDocumentAction(
  curriculumFileId: string,
  reason: string,
): Promise<
  | { status: "ok"; withdrawnCount: number; fileId: string }
  | { status: "error"; code: string }
> {
  const gate = await requireAdminPermission("content.publish");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const cleanReason = validateWithdrawalReason(reason);
  if (!/^[0-9a-f-]{36}$/i.test(curriculumFileId) || !cleanReason) return { status: "error", code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_withdraw_tutor_curriculum_document", {
      p_curriculum_file_id: curriculumFileId,
      p_reason: cleanReason,
    });
    if (error) return { status: "error", code: tutorActionCode(error.message) };
    const row = data && typeof data === "object" ? (data as { withdrawnCount?: unknown; fileId?: unknown }) : null;
    const withdrawnCount = typeof row?.withdrawnCount === "number" ? row.withdrawnCount : 0;
    const fileId = typeof row?.fileId === "string" ? row.fileId : curriculumFileId;
    if (withdrawnCount < 1) return { status: "error", code: "not_found" };
    revalidatePath(adminRoutes.tutorSources);
    return { status: "ok", withdrawnCount, fileId };
  } catch {
    return { status: "error", code: "generic" };
  }
}
