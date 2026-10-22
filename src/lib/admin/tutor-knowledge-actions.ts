"use server";

import { requireAdminPermission } from "@/lib/admin/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { validateTutorDraft, validateWithdrawalReason } from "@/lib/tutor/knowledge/validate.ts";
import { tutorActionCode } from "@/lib/tutor/knowledge/action-code.ts";
import type { TutorKnowledgeActionResult } from "@/lib/tutor/knowledge/types.ts";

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
    return saved(data);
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
