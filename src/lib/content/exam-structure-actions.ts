"use server";

import { parseObjectiveOptions } from "./objective-options";

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { parseExamPaperSession } from "@/lib/content/exam-paper-rules";
import {
  englishPaper1Structure,
  englishPaper2Structure,
  examStructureIssues,
  parseExamStructure,
  structureFromRows,
  structureComponents,
  type SectionRow,
} from "@/lib/content/exam-structure";
import { isUuid } from "@/lib/content/question-rules";
import { parsePaperSourceClassification } from "@/lib/content/paper-source";
import { findSharedPassages, type PassageCandidate } from "@/lib/content/shared-passages";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type Permission = "content.view" | "content.edit" | "content.publish" | "content.draftWrite";

export type StructureActionError =
  | "permission"
  | "invalid"
  | "notFound"
  | "archived"
  | "duplicate"
  | "structureInvalid"
  | "selectionUnsupported"
  | "selectionInvalid"
  | "scopeInvalid"
  | "notDraft"
  | "conflict"
  | "passageChanged"
  | "passageShared"
  | "passageMismatch"
  | "sourceConflict"
  | "saveFailed";

export type StructureActionResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: StructureActionError; detail?: string };

async function client(permission: Permission): Promise<Client | null> {
  const gate = await requireAdminPermission(permission);
  if (!gate.ok) return null;
  return createSupabaseServerClient();
}

function refresh(...paperIds: string[]) {
  revalidatePath(adminRoutes.examPapers, "layout");
  revalidatePath(adminRoutes.questionImport, "layout");
  for (const id of paperIds) revalidatePath(`${adminRoutes.examPapers}/${id}`);
  revalidatePath("/student/exams");
}

function rpcError(error: { code?: string; message?: string; details?: string } | null): StructureActionError {
  const message = error?.message ?? "";
  if (error?.code === "42501" || message.includes("PERMISSION_DENIED")) return "permission";
  if (message.includes("PAPER_NOT_FOUND") || error?.code === "P0002") return "notFound";
  if (message.includes("PAPER_ARCHIVED")) return "archived";
  if (message.includes("PAPER_CANDIDATE_CATEGORY_INVALID") || message.includes("PAPER_EXAM_VERSION_INVALID")) return "invalid";
  if (message.includes("PAPER_IDENTITY_DUPLICATE") || error?.code === "23505") return "duplicate";
  if (message.includes("EXAM_STRUCTURE_INVALID")) return "structureInvalid";
  if (message.includes("STRUCTURE_SELECTION_UNSUPPORTED")) return "selectionUnsupported";
  if (message.includes("STRUCTURE_SELECTION_") || message.includes("THEORY_SELECTION_INVALID")) return "selectionInvalid";
  if (message.includes("EXAM_STRUCTURE_MISSING")) return "structureInvalid";
  if (message.includes("PUBLICATION_")) return "scopeInvalid";
  if (message.includes("PAPER_CONFLICT")) return "conflict";
  if (message.includes("PAPER_NOT_DRAFT")) return "notDraft";
  if (message.includes("PASSAGE_QUESTION_CHANGED")) return "passageChanged";
  if (message.includes("PASSAGE_QUESTION_SHARED")) return "passageShared";
  if (message.includes("PASSAGE_STRIP_MISMATCH")) return "passageMismatch";
  return "saveFailed";
}

function parseCandidateCategory(value: unknown): "school" | "private" | null | undefined {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return text === "school" || text === "private" ? text : undefined;
}

const EXAM_VERSION = /^[A-Za-z0-9][A-Za-z0-9 ._/()-]{0,39}$/;

function parseExamVersion(value: unknown): string | null | undefined {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return EXAM_VERSION.test(text) ? text : undefined;
}

/** Saves instructions, sections and the answer rule of any paper in one operation. */
export async function saveExamSectionsAction(input: {
  paperId: string;
  updatedAt: string;
  instructions: string;
  rows: SectionRow[];
}): Promise<StructureActionResult<{ ruleApplied: boolean }>> {
  const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;
  const count = (value: unknown, max: number) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max;
  if (
    !isUuid(input.paperId) || !text(input.instructions, 4000) || !Array.isArray(input.rows) || input.rows.length > 20 ||
    input.rows.some((row) => !text(row.key, 20) || !text(row.label, 80) || !row.label.trim() || !text(row.instructions, 4000) || !count(row.from, 500) || !count(row.to, 500) ||
      (row.pick !== null && !count(row.pick, 500)) || (row.questionMarks !== null && !(row.questionMarks > 0 && row.questionMarks <= 1000)))
  ) return { ok: false, error: "invalid" };
  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };
  const { data: paper } = await supabase.from("exam_papers").select("structure, paper_type").eq("id", input.paperId).maybeSingle();
  if (!paper) return { ok: false, error: "notFound" };
  const structure = structureFromRows(input.rows, parseExamStructure(paper.structure), paper.paper_type === "theory" ? "theory" : "objective");
  if (structure && examStructureIssues(structure).length) return { ok: false, error: "structureInvalid", detail: examStructureIssues(structure).join(",") };
  const { data, error } = await supabase.rpc("admin_save_exam_sections", {
    p_paper_id: input.paperId,
    p_updated_at: input.updatedAt,
    p_instructions: input.instructions,
    p_structure: structure,
  });
  if (error) return { ok: false, error: rpcError(error), detail: error.details ?? undefined };
  refresh(input.paperId);
  return { ok: true, ruleApplied: (data as { ruleApplied?: boolean })?.ruleApplied === true };
}

/** Derives the theory selection rule (essay choice, Section B choice) from the stored structure. */
export async function applyStructureSelectionAction(paperId: string): Promise<StructureActionResult<{ rule: string }>> {
  if (!isUuid(paperId)) return { ok: false, error: "invalid" };
  const supabase = await client("content.publish");
  if (!supabase) return { ok: false, error: "permission" };
  const { data, error } = await supabase.rpc("admin_apply_exam_structure_selection", { p_paper_id: paperId });
  if (error) return { ok: false, error: rpcError(error), detail: error.details ?? undefined };
  refresh(paperId);
  return { ok: true, rule: String((data as { rule?: string } | null)?.rule ?? "") };
}

/** Draft papers only: publish the whole paper, or only approved components for practice. */
export async function setPublicationScopeAction(input: {
  paperId: string;
  scope: "complete" | "component";
  components?: string[];
}): Promise<StructureActionResult> {
  if (!isUuid(input.paperId) || (input.scope !== "complete" && input.scope !== "component")) return { ok: false, error: "invalid" };
  const components = input.scope === "component"
    ? [...new Set((input.components ?? []).filter((value) => /^[a-z0-9_]{1,40}$/.test(value)))]
    : null;
  if (input.scope === "component" && !components?.length) return { ok: false, error: "invalid" };
  const supabase = await client("content.publish");
  if (!supabase) return { ok: false, error: "permission" };
  const { error } = await supabase.rpc("admin_set_exam_paper_publication_scope", {
    p_paper_id: input.paperId,
    p_scope: input.scope,
    p_components: components,
  });
  if (error) return { ok: false, error: rpcError(error), detail: error.details ?? undefined };
  refresh(input.paperId);
  return { ok: true };
}

async function paperPassageQuestions(supabase: Client, paperId: string) {
  const { data, error } = await supabase
    .from("exam_paper_questions")
    .select("question_id, source_number, passage_id, questions!inner(id, question_text, question_type)")
    .eq("paper_id", paperId);
  if (error) return null;
  return (data ?? []).flatMap((row) => {
    const question = row.questions as { id?: string; question_text?: string; question_type?: string } | null;
    if (!question?.id || question.question_type !== "objective") return [];
    return [{
      id: question.id,
      sourceNumber: row.source_number == null ? null : Number(row.source_number),
      text: String(question.question_text ?? ""),
      passageId: (row.passage_id as string | null) ?? null,
    }];
  });
}

function passageKey(body: string) {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

export type SharedPassagePreview = {
  key: string;
  kind: PassageCandidate["kind"];
  body: string;
  sourceNumbers: number[];
  questionCount: number;
  sampleBefore: string;
  sampleAfter: string;
};

/** Read-only: lists passages repeated verbatim across consecutive objective questions. */
export async function previewSharedPassagesAction(paperId: string): Promise<StructureActionResult<{ candidates: SharedPassagePreview[] }>> {
  if (!isUuid(paperId)) return { ok: false, error: "invalid" };
  const supabase = await client("content.view");
  if (!supabase) return { ok: false, error: "permission" };
  const questions = await paperPassageQuestions(supabase, paperId);
  if (!questions) return { ok: false, error: "notFound" };
  const candidates = findSharedPassages(questions).map((candidate) => ({
    key: passageKey(candidate.body),
    kind: candidate.kind,
    body: candidate.body,
    sourceNumbers: candidate.sourceNumbers,
    questionCount: candidate.questionIds.length,
    sampleBefore: candidate.items[0]?.expectedText ?? "",
    sampleAfter: candidate.items[0]?.newText ?? "",
  }));
  return { ok: true, candidates };
}

/**
 * Stores one detected passage once and links its questions. The candidate is recomputed on the
 * server from current question text; the client only names which candidate to apply.
 */
export async function linkSharedPassageAction(input: {
  paperId: string;
  key: string;
  title?: string;
}): Promise<StructureActionResult<{ linked: number }>> {
  if (!isUuid(input.paperId) || !/^[0-9a-f]{64}$/.test(input.key)) return { ok: false, error: "invalid" };
  const title = String(input.title ?? "").trim().slice(0, 200) || null;
  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };
  const questions = await paperPassageQuestions(supabase, input.paperId);
  if (!questions) return { ok: false, error: "notFound" };
  const candidate = findSharedPassages(questions).find((entry) => passageKey(entry.body) === input.key);
  if (!candidate) return { ok: false, error: "passageChanged" };
  const { error } = await supabase.rpc("admin_link_exam_paper_passage", {
    p_paper_id: input.paperId,
    p_kind: candidate.kind,
    p_title: title,
    p_body: candidate.body,
    p_items: candidate.items,
  });
  if (error) return { ok: false, error: rpcError(error), detail: error.details ?? undefined };
  refresh(input.paperId);
  return { ok: true, linked: candidate.items.length };
}

export type EnglishExamPapers = { paper1Id: string; paper2Id: string };

type IdentityRow = {
  id: string;
  paper_number: string | null;
  status: string;
  candidate_category: string | null;
  exam_version: string | null;
  source_classification: string | null;
  structure: unknown;
};

/**
 * Opens the English Language Paper 1 and Paper 2 drafts for one examination identity,
 * creating them when absent. Existing papers are reused, never duplicated, and papers
 * from another session, category or version are never merged.
 */
export async function openEnglishExamAction(formData: FormData): Promise<StructureActionResult<EnglishExamPapers>> {
  const subjectId = String(formData.get("subjectId") ?? "");
  const year = Number(formData.get("year"));
  const session = parseExamPaperSession(formData.get("session"));
  const countryCode = String(formData.get("countryCode") ?? "").trim().toUpperCase();
  const examBody = String(formData.get("examBody") ?? "WAEC").trim();
  const examination = String(formData.get("examination") ?? "WASSCE").trim();
  const candidateCategory = parseCandidateCategory(formData.get("candidateCategory"));
  const examVersion = parseExamVersion(formData.get("examVersion"));
  const source = parsePaperSourceClassification(formData.get("source"));
  if (
    !isUuid(subjectId) ||
    !Number.isInteger(year) || year < 1950 || year > 2100 ||
    !session ||
    (countryCode && !/^[A-Z]{2}$/.test(countryCode)) ||
    !examBody || examBody.length > 40 || !examination || examination.length > 80 ||
    candidateCategory === undefined || examVersion === undefined || !source
  ) {
    return { ok: false, error: "invalid" };
  }
  const supabase = await client("content.publish");
  if (!supabase) return { ok: false, error: "permission" };

  const lookup = supabase
    .from("exam_papers")
    .select("id, paper_number, status, candidate_category, exam_version, source_classification, structure")
    .eq("subject_id", subjectId)
    .eq("year", year)
    .eq("session", session)
    .eq("exam_body", examBody)
    .in("paper_number", ["1", "2"])
    .neq("status", "archived");
  const { data: rows, error: lookupError } = countryCode ? await lookup.eq("country_code",countryCode) : { data: [], error: null };
  if (lookupError) return { ok: false, error: "saveFailed" };
  const sameIdentity = ((rows ?? []) as IdentityRow[]).filter(
    (row) =>
      (row.candidate_category ?? null) === candidateCategory &&
      (row.exam_version ?? "").toLowerCase() === (examVersion ?? "").toLowerCase(),
  );
  // Provenance of an existing paper is changed only from its own page, where staff confirm it;
  // opening the builder may record it on new papers and unclassified drafts only.
  if (
    sameIdentity.some(
      (row) => row.source_classification !== source && (row.source_classification !== null || row.status !== "draft"),
    )
  ) {
    return { ok: false, error: "sourceConflict" };
  }

  const ensure = async (paperNumber: "1" | "2"): Promise<StructureActionResult<{ id: string }>> => {
    const expected = paperNumber === "1" ? englishPaper1Structure() : englishPaper2Structure();
    const existing = sameIdentity.find((row) => row.paper_number === paperNumber);
    let id = existing?.id ?? null;
    if (!id) {
      const { data, error } = await supabase.rpc("admin_save_exam_paper", {
        payload: {
          id: null,
          subject_id: subjectId,
          exam_body: examBody,
          examination,
          year: String(year),
          paper_number: paperNumber,
          paper_type: paperNumber === "1" ? "objective" : "theory",
          session,
          country_code: countryCode || null,
          duration_minutes: paperNumber === "1" ? "60" : "120",
          section_a_duration_minutes: null,
          section_b_duration_minutes: null,
          instructions: expected.instructions ?? null,
          expected_question_count: String(expected.totalQuestions ?? ""),
          question_selection_rule: null,
          question_selection_config: null,
          candidate_category: candidateCategory,
          exam_version: examVersion,
        },
      });
      if (error || typeof data !== "string") return { ok: false, error: rpcError(error) };
      id = data;
    }
    const current = parseExamStructure(existing?.structure);
    if (!current || current.profile !== expected.profile || !existing) {
      if (current && current.profile !== expected.profile) return { ok: false, error: "structureInvalid" };
      const { error } = await supabase.rpc("admin_set_exam_paper_profile", {
        p_paper_id: id,
        p_structure: expected,
        p_candidate_category: candidateCategory,
        p_exam_version: examVersion,
      });
      if (error) return { ok: false, error: rpcError(error), detail: error.details ?? undefined };
    }
    return { ok: true, id };
  };

  const paper1 = await ensure("1");
  if (!paper1.ok) return paper1;
  const paper2 = await ensure("2");
  if (!paper2.ok) return paper2;

  const { error: sourceError } = await supabase.rpc("admin_set_exam_paper_source_classification", {
    p_paper_ids: [paper1.id, paper2.id],
    p_classification: source,
  });
  if (sourceError) return { ok: false, error: rpcError(sourceError) };
  refresh(paper1.id, paper2.id);
  return { ok: true, paper1Id: paper1.id, paper2Id: paper2.id };
}

export type ComponentStatus = {
  key: string;
  label: string;
  from: number;
  to: number;
  expected: number;
  present: number;
  missing: number[];
  ready: number;
};

/** Read-only checklist of each component's questions on a structured paper. */
export async function componentChecklistAction(paperId: string): Promise<StructureActionResult<{ components: ComponentStatus[] }>> {
  if (!isUuid(paperId)) return { ok: false, error: "invalid" };
  const supabase = await client("content.view");
  if (!supabase) return { ok: false, error: "permission" };
  const { data: paper } = await supabase.from("exam_papers").select("structure").eq("id", paperId).maybeSingle();
  const structure = parseExamStructure(paper?.structure);
  if (!structure) return { ok: false, error: "notFound" };
  const { data: members } = await supabase
    .from("exam_paper_questions")
    .select("source_number, questions!inner(status)")
    .eq("paper_id", paperId);
  const rows = (members ?? []).map((row) => ({
    number: row.source_number == null ? null : Number(row.source_number),
    status: String((row.questions as { status?: string } | null)?.status ?? ""),
  }));
  const components = structureComponents(structure).map((component) => {
    const inRange = rows.filter((row) => row.number != null && row.number >= component.from && row.number <= component.to);
    const numbers = new Set(inRange.map((row) => row.number as number));
    const missing: number[] = [];
    for (let value = component.from; value <= component.to; value += 1) if (!numbers.has(value)) missing.push(value);
    return {
      key: component.key,
      label: component.label,
      from: component.from,
      to: component.to,
      expected: component.to - component.from + 1,
      present: numbers.size,
      missing,
      ready: inRange.filter((row) => row.status === "published").length,
    };
  });
  return { ok: true, components };
}

export async function confirmObjectiveOptions(form: FormData) {
  const id = String(form.get("paperId"));
  const rules = parseObjectiveOptions(String(form.get("ranges") ?? ""), Number(form.get("count")));
  const db = await client("content.edit");
  if (!db || !isUuid(id) || !rules) return false;
  const { error } = await db.rpc("admin_confirm_objective_options", { p_id: id, p_rules: rules.length ? rules : null });
  if (!error) refresh(id);
  return !error;
}
