"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  emptyMarkingSchemeRules,
  parseMarkingScheme,
  resolveSchemeSource,
  validateMarkingSchemeRules,
  type PaperMarkingScheme,
  type PaperMarkingSchemeRules,
} from "@/lib/content/marking-scheme";
import { isUuid } from "@/lib/content/question-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type MarkingSchemeTemplateRow = {
  id: string;
  name: string;
  subjectId: string;
  syllabusVersion: string | null;
  paperType: string;
  source: string;
  verified: boolean;
  rules: PaperMarkingSchemeRules;
  conflicts: string[];
};

export async function setExamPaperAiTheoryMarkingAction(input: {
  paperId: string;
  enabled: boolean;
}): Promise<{ ok: true; enabled: boolean } | { error: "permission" | "invalid" | "saveFailed" }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId)) return { error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_set_exam_paper_ai_theory_marking", {
    p_paper_id: input.paperId,
    p_enabled: input.enabled,
  });
  if (error) {
    const message = String(error.message ?? "");
    if (message.includes("ADMIN_PUBLISH_PERMISSION_DENIED")) return { error: "permission" };
    if (message.includes("PAPER_ARCHIVED") || message.includes("PAPER_MISSING")) return { error: "invalid" };
    return { error: "saveFailed" };
  }
  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return { ok: true, enabled: data === true };
}

export async function readPaperMarkingSchemeAction(
  paperId: string,
): Promise<{ ok: true; scheme: PaperMarkingScheme | null } | { error: "permission" | "invalid" | "loadFailed" }> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(paperId)) return { error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_read_exam_paper_marking_scheme", { p_paper_id: paperId });
  if (error) return { error: "loadFailed" };
  if (!data) return { ok: true, scheme: null };
  const scheme = parseMarkingScheme(data);
  return { ok: true, scheme };
}

export async function savePaperMarkingSchemeAction(input: {
  paperId: string;
  rules: PaperMarkingSchemeRules;
  source: string;
  label?: string;
  verified?: boolean;
  conflicts?: string[];
  templateId?: string | null;
  approve?: boolean;
  paperQuestionIds: string[];
}): Promise<
  | { ok: true; id: string; version: number; status: string }
  | { error: "permission" | "invalid" | "saveFailed" | "validation"; issues?: string[] }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId)) return { error: "invalid" };

  const issues = validateMarkingSchemeRules(input.rules, input.paperQuestionIds);
  if (issues.length) return { error: "validation", issues };

  const sourceMeta = resolveSchemeSource({
    printedInstructions: null,
    printedMarksFound: input.source === "printed",
    extractedMarksFound: input.source === "extracted",
    staffEdited: input.source === "staff",
    verified: Boolean(input.verified),
  });
  const source = input.source === "practice" || sourceMeta.practiceFallback && !input.verified ? "practice" : input.source;
  // Never allow AI/practice to be saved as verified official.
  const verified = source === "practice" ? false : Boolean(input.verified);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_save_exam_paper_marking_scheme", {
    p_paper_id: input.paperId,
    p_rules: input.rules,
    p_source: source,
    p_label: input.label ?? null,
    p_verified: verified,
    p_conflicts: input.conflicts ?? sourceMeta.conflicts,
    p_template_id: input.templateId ?? null,
    p_approve: Boolean(input.approve),
  });
  if (error) return { error: "saveFailed" };
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!row || typeof row.id !== "string") return { error: "saveFailed" };
  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return {
    ok: true,
    id: String(row.id),
    version: Number(row.version) || 1,
    status: String(row.status ?? "draft"),
  };
}

export async function listMarkingSchemeTemplatesAction(input: {
  subjectId: string;
  paperType?: string | null;
}): Promise<{ ok: true; templates: MarkingSchemeTemplateRow[] } | { error: "permission" | "invalid" | "loadFailed" }> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.subjectId)) return { error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_marking_scheme_templates", {
    p_subject_id: input.subjectId,
    p_paper_type: input.paperType ?? null,
  });
  if (error) return { error: "loadFailed" };
  const rows = Array.isArray(data) ? data : [];
  const templates: MarkingSchemeTemplateRow[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const rules = (row.rules as PaperMarkingSchemeRules) ?? emptyMarkingSchemeRules();
    templates.push({
      id: String(row.id),
      name: String(row.name ?? ""),
      subjectId: String(row.subjectId ?? ""),
      syllabusVersion: row.syllabusVersion ? String(row.syllabusVersion) : null,
      paperType: String(row.paperType ?? ""),
      source: String(row.source ?? "practice"),
      verified: Boolean(row.verified),
      rules,
      conflicts: Array.isArray(row.conflicts) ? row.conflicts.filter((c): c is string => typeof c === "string") : [],
    });
  }
  return { ok: true, templates };
}

export async function saveMarkingSchemeTemplateAction(input: {
  subjectId: string;
  paperType: string;
  name: string;
  rules: PaperMarkingSchemeRules;
  source: string;
  syllabusVersion?: string | null;
  verified?: boolean;
  conflicts?: string[];
  id?: string | null;
}): Promise<{ ok: true; id: string } | { error: "permission" | "invalid" | "saveFailed" }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.subjectId) || !input.name.trim()) return { error: "invalid" };
  const verified = input.source === "practice" ? false : Boolean(input.verified);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_save_marking_scheme_template", {
    p_subject_id: input.subjectId,
    p_paper_type: input.paperType,
    p_name: input.name.trim(),
    p_rules: input.rules,
    p_source: input.source,
    p_syllabus_version: input.syllabusVersion ?? null,
    p_verified: verified,
    p_conflicts: input.conflicts ?? [],
    p_id: input.id ?? null,
  });
  if (error) return { error: "saveFailed" };
  const id = data && typeof data === "object" && "id" in data ? String((data as { id: unknown }).id) : "";
  if (!id) return { error: "saveFailed" };
  return { ok: true, id };
}
