"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { parseExamPaperSession, type ExamPaperSession } from "@/lib/content/exam-paper-rules";
import { applyTheoryReadiness, mapImportItemRow, type ImportSectionRecord } from "@/lib/import/import-batch-supabase";
import { importItemContentKey } from "@/lib/import/import-content-key";
import { importSaveError, type ImportSaveError } from "@/lib/import/rpc-errors";
import { pendingSuggestionKeys, theoryDisplayStatus, theoryReviewBlocked } from "@/lib/import/theory-review-status";
import { correctionTree, storedMark, type TheoryContentTree, type TheoryRubricPoint } from "@/lib/import/theory-stage";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const importRoot = `${adminRoutes.questions}/import`;

async function editor() {
  if (isImportHarnessActive()) {
    const { harnessEditor } = await loadHarnessDb();
    return harnessEditor() as unknown as { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string };
  }
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return null;
  const supabase = await createSupabaseServerClient();
  return { supabase, adminId: gate.auth.profile.id };
}

function batchPath(batchId: string) {
  const root = isImportHarnessActive() ? "/dev/import-save-harness" : importRoot;
  return `${root}/${batchId}`;
}

async function itemStamp(supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"], itemId: string) {
  const { data } = await supabase.from("import_batch_items").select("updated_at, review_state, saved_question_id").eq("id", itemId).maybeSingle();
  return {
    updatedAt: data?.updated_at ? String(data.updated_at) : "",
    reviewState: data?.review_state ? String(data.review_state) : undefined,
    savedQuestionId: data?.saved_question_id ? String(data.saved_question_id) : null,
  };
}

export type PossiblePaperMatch = {
  id: string;
  title: string;
  status: string;
  session: string | null;
  paperNumber: string;
  questionCount: number;
};

export type TheoryActionResult =
  | { ok: true; updatedAt: string; savedQuestionId?: string | null; reviewState?: string; resolvedWarnings?: string[] }
  | { error: ImportSaveError; paperId?: string; possibleMatches?: PossiblePaperMatch[] };

async function loadPossiblePaperMatches(
  supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"],
  input: {
    subjectId: string;
    year: number;
    paperType: string;
    paperNumber: string;
    session: ExamPaperSession;
  },
): Promise<{ exactId: string | null; possible: PossiblePaperMatch[] }> {
  const { data: existing } = await supabase
    .from("exam_papers")
    .select("id, title, status, paper_number, session")
    .eq("subject_id", input.subjectId)
    .eq("paper_type", input.paperType)
    .eq("year", input.year);
  const rows = existing ?? [];
  let exactId: string | null = null;
  const possible: PossiblePaperMatch[] = [];
  for (const paper of rows) {
    const existingSession = parseExamPaperSession(paper.session);
    const sameNumber = String(paper.paper_number ?? "") === input.paperNumber;
    if (sameNumber && existingSession === input.session) {
      exactId = String(paper.id);
      continue;
    }
    // A different confirmed session is a different sitting, never a duplicate. Legacy papers with no
    // session, or same-session papers with another number, still need a human check.
    if (existingSession === null || existingSession === input.session) {
      const { count } = await supabase
        .from("exam_paper_questions")
        .select("question_id", { count: "exact", head: true })
        .eq("paper_id", paper.id);
      possible.push({
        id: String(paper.id),
        title: String(paper.title ?? "").trim() || "Untitled paper",
        status: String(paper.status ?? ""),
        session: existingSession,
        paperNumber: String(paper.paper_number ?? ""),
        questionCount: count ?? 0,
      });
    }
  }
  return { exactId, possible };
}

/** Explicit Review choice wins; otherwise the session staff chose at upload. Never inferred from filenames. */
async function importPaperSession(
  supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"],
  requested: unknown,
  batchId: string | null,
): Promise<ExamPaperSession | null> {
  const explicit = parseExamPaperSession(requested);
  if (explicit || !batchId) return explicit;
  const { data } = await supabase.from("import_batches").select("paper_session").eq("id", batchId).maybeSingle();
  return parseExamPaperSession(data?.paper_session);
}

async function theoryCall(
  itemId: string,
  run: (supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"]) => PromiseLike<{ error: { message?: string | null; code?: string | null } | null }>,
): Promise<TheoryActionResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { error } = await run(session.supabase);
  if (error) return { error: importSaveError(error) };
  revalidatePath(importRoot, "layout");
  return { ok: true, ...(await itemStamp(session.supabase, itemId)) };
}

export async function correctTheoryImportItemAction(itemId: string, expectedUpdatedAt: string, tree: TheoryContentTree): Promise<TheoryActionResult> {
  // Empty root is valid when the source is part-only; parts carry the prompts.
  if (!itemId || !expectedUpdatedAt || !tree) return { error: "invalid" };
  const rootOk = Boolean(tree.prompt?.trim());
  const partsOk = Array.isArray(tree.parts) && tree.parts.some((part) => Boolean(part.prompt?.trim()) || part.parts?.length);
  if (!rootOk && !partsOk) return { error: "invalid" };
  return theoryCall(itemId, (supabase) => supabase.rpc("admin_correct_theory_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: correctionTree(tree),
  }));
}

async function stampIfContentUnchanged(
  supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"],
  itemId: string,
  expectedUpdatedAt: string,
  contentKey?: string,
) {
  if (!contentKey) return expectedUpdatedAt;
  const { data: row } = await supabase.from("import_batch_items").select("*").eq("id", itemId).maybeSingle();
  if (!row) return expectedUpdatedAt;
  const current = mapImportItemRow(row as Record<string, unknown>);
  if (current.updatedAt === expectedUpdatedAt) return expectedUpdatedAt;
  if (importItemContentKey(current) === contentKey) return current.updatedAt;
  return null;
}

export async function approveTheoryImportItemAction(itemId: string, expectedUpdatedAt: string, contentKey?: string): Promise<TheoryActionResult> {
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };
  const session = await editor();
  if (!session) return { error: "permission" };
  const stamp = await stampIfContentUnchanged(session.supabase, itemId, expectedUpdatedAt, contentKey);
  if (!stamp) return { error: "conflict" };
  return theoryCall(itemId, (supabase) => supabase.rpc("admin_approve_theory_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: stamp,
  }));
}

export async function approveTheorySuggestionAction(itemId: string, expectedUpdatedAt: string, stableKey: string): Promise<TheoryActionResult> {
  if (!itemId || !expectedUpdatedAt || !stableKey.trim()) return { error: "invalid" };
  return theoryCall(itemId, (supabase) => supabase.rpc("admin_approve_theory_suggestion", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_stable_key: stableKey,
  }));
}

export async function setTheoryImportRubricAction(itemId: string, expectedUpdatedAt: string, rubric: TheoryRubricPoint[]): Promise<TheoryActionResult> {
  if (!itemId || !expectedUpdatedAt || !Array.isArray(rubric)) return { error: "invalid" };
  return theoryCall(itemId, (supabase) => supabase.rpc("admin_set_theory_import_rubric", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_rubric: rubric.map((point) => ({
      partKey: point.partKey || null,
      pointText: point.pointText,
      marks: point.marks,
    })),
  }));
}

export async function saveTheoryImportItemAction(itemId: string, expectedUpdatedAt: string, contentKey?: string): Promise<TheoryActionResult> {
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };
  const session = await editor();
  if (!session) return { error: "permission" };
  let stamp = expectedUpdatedAt;
  const refreshed = await stampIfContentUnchanged(session.supabase, itemId, stamp, contentKey);
  if (!refreshed) return { error: "conflict" };
  stamp = refreshed;
  const { data, error } = await session.supabase.rpc("admin_commit_theory_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: stamp,
  });
  if (error) return { error: importSaveError(error) };
  await applyExplicitPaperMarks(session, itemId);
  await applyConfirmedSelectionForItem(session, itemId);
  revalidatePath(importRoot, "layout");
  const savedStamp = await itemStamp(session.supabase, itemId);
  return { ok: true, ...savedStamp, savedQuestionId: data ? String(data) : savedStamp.savedQuestionId, reviewState: savedStamp.reviewState ?? "saved" };
}

export async function resetTheoryImportItemAction(itemId: string, expectedUpdatedAt: string): Promise<TheoryActionResult> {
  const session = await editor();
  if (!session || !itemId || !expectedUpdatedAt) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_reset_theory_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) return { error: importSaveError(error) };
  revalidatePath(importRoot, "layout");
  return { ok: true, updatedAt: data ? String(data) : "", reviewState: "pending", savedQuestionId: null };
}

export async function resolveTheoryScopeReviewAction(
  itemId: string,
  expectedUpdatedAt: string,
  resolution: "corrected" | "confirmed",
): Promise<TheoryActionResult> {
  const session = await editor();
  if (!session || !itemId || !expectedUpdatedAt || !["corrected", "confirmed"].includes(resolution)) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_resolve_theory_scope_review", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_resolution: resolution,
  });
  if (error) return { error: importSaveError(error) };
  revalidatePath(importRoot, "layout");
  const result = data && typeof data === "object" ? data as Record<string, unknown> : {};
  return {
    ok: true,
    updatedAt: String(result.updatedAt ?? ""),
    resolvedWarnings: Array.isArray(result.resolvedWarnings) ? result.resolvedWarnings.map(String) : [],
  };
}

export async function linkImportSectionPaperAction(sectionId: string, paperId: string): Promise<TheoryActionResult> {
  const session = await editor();
  if (!session || !sectionId || !paperId) return { error: "permission" };
  const { data: section } = await session.supabase.from("import_batch_sections").select("id, batch_id, kind").eq("id", sectionId).maybeSingle();
  if (!section) return { error: "invalid" };
  const { error } = await session.supabase.rpc("admin_link_import_section_paper", { p_section_id: sectionId, p_paper_id: paperId });
  if (error) return { error: importSaveError(error) };
  if (section.kind === "objective") {
    const { data: batch } = await session.supabase.from("import_batches").select("exam_paper_id").eq("id", section.batch_id).maybeSingle();
    if (batch && !batch.exam_paper_id) {
      await session.supabase.from("import_batches").update({ exam_paper_id: paperId }).eq("id", section.batch_id);
    }
  }
  revalidatePath(batchPath(String(section.batch_id)));
  return { ok: true, updatedAt: new Date().toISOString() };
}

/** Link both Mixed import sections to one Mixed draft. Does not move saved section links. */
export async function linkImportMixedPaperAction(batchId: string, paperId: string): Promise<TheoryActionResult> {
  const session = await editor();
  if (!session || !batchId || !paperId) return { error: "permission" };
  const { error } = await session.supabase.rpc("admin_link_import_mixed_paper", {
    p_batch_id: batchId,
    p_paper_id: paperId,
  });
  if (error) return { error: importSaveError(error) };
  revalidatePath(batchPath(batchId));
  return { ok: true, updatedAt: new Date().toISOString() };
}

/** Staff choice between one Mixed paper and separate Objective/Theory papers. */
export async function setImportDestinationModeAction(
  batchId: string,
  mode: "mixed" | "split",
): Promise<TheoryActionResult> {
  const session = await editor();
  if (!session || !batchId || (mode !== "mixed" && mode !== "split")) return { error: "permission" };
  const { data: batch } = await session.supabase.from("import_batches").select("id, summary").eq("id", batchId).maybeSingle();
  if (!batch) return { error: "invalid" };
  const summary =
    batch.summary && typeof batch.summary === "object" && !Array.isArray(batch.summary)
      ? { ...(batch.summary as Record<string, unknown>), destinationMode: mode }
      : { destinationMode: mode };
  const { error } = await session.supabase.from("import_batches").update({ summary }).eq("id", batchId);
  if (error) return { error: importSaveError(error) };
  revalidatePath(batchPath(batchId));
  return { ok: true, updatedAt: new Date().toISOString() };
}

export async function createImportMixedPaperAction(input: {
  batchId: string;
  subjectId: string;
  year: string;
  paperNumber: string;
  examBody: string;
  expectedQuestionCount?: string;
  session?: string | null;
  /** Staff reviewed possibleMatches and still want a distinct paper. */
  acknowledgePossible?: boolean;
}): Promise<TheoryActionResult & { paperId?: string; possibleMatches?: PossiblePaperMatch[] }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const year = input.year.trim();
  if (!input.batchId || !input.subjectId || !/^\d{4}$/.test(year)) return { error: "invalid" };
  const paperNumber = input.paperNumber.trim();
  const paperSession = await importPaperSession(session.supabase, input.session, input.batchId);
  if (!paperSession) return { error: "sessionRequired" };
  const expectedRaw = String(input.expectedQuestionCount ?? "").trim();
  const expectedQuestionCount = expectedRaw ? Number(expectedRaw) : null;
  if (expectedRaw && (!Number.isInteger(expectedQuestionCount) || expectedQuestionCount! < 1 || expectedQuestionCount! > 500)) {
    return { error: "invalid" };
  }
  const matches = await loadPossiblePaperMatches(session.supabase, {
    subjectId: input.subjectId,
    year: Number(year),
    paperType: "mixed",
    paperNumber,
    session: paperSession,
  });
  if (matches.exactId) return { error: "duplicatePaper", paperId: matches.exactId };
  if (matches.possible.length && input.acknowledgePossible !== true) {
    return { error: "possiblePaperMatch", possibleMatches: matches.possible };
  }
  const { data: created, error } = await session.supabase.rpc("admin_save_exam_paper", {
    payload: {
      subject_id: input.subjectId,
      year: Number(year),
      paper_number: paperNumber || null,
      paper_type: "mixed",
      exam_body: input.examBody.trim() || null,
      duration_minutes: null,
      instructions: null,
      expected_question_count: expectedQuestionCount,
      country_code: null,
      session: paperSession,
    },
  });
  if (error || !created) return { error: error ? importSaveError(error) : "saveFailed" };
  const linked = await linkImportMixedPaperAction(input.batchId, String(created));
  if ("error" in linked) return linked;
  return { ok: true, updatedAt: linked.updatedAt, paperId: String(created) };
}

export async function createImportSectionPaperAction(input: {
  sectionId: string;
  subjectId: string;
  year: string;
  paperNumber: string;
  examBody: string;
  expectedQuestionCount?: string;
  /** Stored exam session only — never inferred from the filename. */
  session?: string | null;
  acknowledgePossible?: boolean;
}): Promise<TheoryActionResult & { paperId?: string; possibleMatches?: PossiblePaperMatch[] }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const year = input.year.trim();
  if (!input.sectionId || !input.subjectId || !/^\d{4}$/.test(year)) return { error: "invalid" };
  const { data: section } = await session.supabase.from("import_batch_sections").select("id, batch_id, kind").eq("id", input.sectionId).maybeSingle();
  if (!section || (section.kind !== "objective" && section.kind !== "theory")) return { error: "invalid" };
  const paperNumber = input.paperNumber.trim();
  const paperSession = await importPaperSession(session.supabase, input.session, String(section.batch_id));
  if (!paperSession) return { error: "sessionRequired" };
  const expectedRaw = String(input.expectedQuestionCount ?? "").trim();
  const expectedQuestionCount = expectedRaw ? Number(expectedRaw) : null;
  if (expectedRaw && (!Number.isInteger(expectedQuestionCount) || expectedQuestionCount! < 1 || expectedQuestionCount! > 500)) {
    return { error: "invalid" };
  }
  const matches = await loadPossiblePaperMatches(session.supabase, {
    subjectId: input.subjectId,
    year: Number(year),
    paperType: String(section.kind),
    paperNumber,
    session: paperSession,
  });
  if (matches.exactId) return { error: "duplicatePaper", paperId: matches.exactId };
  if (matches.possible.length && input.acknowledgePossible !== true) {
    return { error: "possiblePaperMatch", possibleMatches: matches.possible };
  }
  const { data: created, error } = await session.supabase.rpc("admin_save_exam_paper", {
    payload: {
      subject_id: input.subjectId,
      year: Number(year),
      paper_number: paperNumber || null,
      paper_type: section.kind,
      exam_body: input.examBody.trim() || null,
      duration_minutes: null,
      instructions: null,
      expected_question_count: expectedQuestionCount,
      country_code: null,
      session: paperSession,
    },
  });
  if (error || !created) return { error: error ? importSaveError(error) : "saveFailed" };
  const linked = await linkImportSectionPaperAction(input.sectionId, String(created));
  if ("error" in linked) return linked;
  return { ok: true, updatedAt: linked.updatedAt, paperId: String(created) };
}

export async function prepareImportPaperAction(input: {
  subjectId: string;
  year: string;
  paperType: "objective" | "theory";
  paperNumber: string;
  session?: string | null;
  /** Import whose upload-time session is the fallback when Review sends none. */
  batchId?: string | null;
  acknowledgePossible?: boolean;
}): Promise<TheoryActionResult & { paperId?: string; possibleMatches?: PossiblePaperMatch[] }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const year = input.year.trim();
  if (!input.subjectId || (input.paperType !== "objective" && input.paperType !== "theory") || !/^\d{4}$/.test(year)) return { error: "invalid" };
  const paperNumber = input.paperNumber.trim();
  const paperSession = await importPaperSession(session.supabase, input.session, input.batchId ?? null);
  if (!paperSession) return { error: "sessionRequired" };
  const matches = await loadPossiblePaperMatches(session.supabase, {
    subjectId: input.subjectId,
    year: Number(year),
    paperType: input.paperType,
    paperNumber,
    session: paperSession,
  });
  if (matches.exactId) return { error: "duplicatePaper", paperId: matches.exactId };
  if (matches.possible.length && input.acknowledgePossible !== true) {
    return { error: "possiblePaperMatch", possibleMatches: matches.possible };
  }
  const { data: created, error } = await session.supabase.rpc("admin_save_exam_paper", {
    payload: {
      subject_id: input.subjectId,
      year: Number(year),
      paper_number: paperNumber || null,
      paper_type: input.paperType,
      exam_body: null,
      duration_minutes: null,
      instructions: null,
      expected_question_count: null,
      country_code: null,
      session: paperSession,
    },
  });
  if (error || !created) return { error: error ? importSaveError(error) : "saveFailed" };
  return { ok: true, updatedAt: new Date().toISOString(), paperId: String(created) };
}

/** Item approval is the database gate before the first bank write. Save performs it, then the existing save RPC. */
async function approveAndSaveTheoryItem(
  session: NonNullable<Awaited<ReturnType<typeof editor>>>,
  itemId: string,
  reviewState: string,
  expectedUpdatedAt: string,
) {
  let stamp = expectedUpdatedAt;
  if (reviewState !== "approved" && reviewState !== "saved") {
    const { data, error } = await session.supabase.rpc("admin_approve_theory_import_item", {
      p_item_id: itemId,
      p_expected_updated_at: stamp,
    });
    if (error) return { error: importSaveError(error) };
    stamp = data ? String(data) : (await itemStamp(session.supabase, itemId)).updatedAt;
  }
  const { data, error } = await session.supabase.rpc("admin_commit_theory_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: stamp,
  });
  if (error) return { error: importSaveError(error) };
  await applyExplicitPaperMarks(session, itemId);
  await applyConfirmedSelectionForItem(session, itemId);
  const saved = await itemStamp(session.supabase, itemId);
  return {
    ok: true as const,
    updatedAt: saved.updatedAt,
    reviewState: saved.reviewState ?? "saved",
    savedQuestionId: data ? String(data) : saved.savedQuestionId,
  };
}

export async function saveReadyTheoryItemsAction(batchId: string, entries: { itemId: string; expectedUpdatedAt: string; contentKey?: string }[]) {
  const session = await editor();
  if (!session) return { error: "permission" as const };
  if (!batchId || !Array.isArray(entries) || entries.length === 0 || entries.length > 8) return { error: "invalid" as const };
  if (entries.some((entry) => !entry?.itemId || !entry.expectedUpdatedAt)) return { error: "invalid" as const };
  const { data: rows, error: rowsError } = await session.supabase.from("import_batch_items").select("*").eq("batch_id", batchId).in("id", entries.map((entry) => entry.itemId));
  if (rowsError) return { error: "notFound" as const };
  const sectionIds = [...new Set((rows ?? []).map((row) => (row as { section_id?: string | null }).section_id).filter((id): id is string => Boolean(id)))];
  const { data: sectionRows } = sectionIds.length
    ? await session.supabase.from("import_batch_sections").select("id, batch_id, kind, ordinal, source_label, source_title, detected, exam_paper_id").in("id", sectionIds)
    : { data: [] };
  const sections = (sectionRows ?? []).map((section) => ({
    id: String(section.id),
    batchId: String(section.batch_id),
    kind: section.kind === "theory" ? "theory" as const : "objective" as const,
    ordinal: Number(section.ordinal),
    sourceLabel: null,
    sourceTitle: null,
    detected: { subject: null, year: null, paperNumber: null, examBody: null, paperType: null, sharedPrompts: [], durationMinutes: null, marks: null, selectionRule: null, instructions: null, proposalConfident: false, sectionPrompts: [] },
    examPaperId: section.exam_paper_id ? String(section.exam_paper_id) : null,
    paperTitle: null,
    linkedPaper: null,
  })) satisfies ImportSectionRecord[];
  const byId = new Map((rows ?? []).map((row) => [String((row as { id: unknown }).id), applyTheoryReadiness([mapImportItemRow(row as Record<string, unknown>)], sections)[0]!]));
  const results = [];
  for (const entry of entries) {
    const item = byId.get(entry.itemId);
    if (!item || item.itemKind !== "theory") {
      results.push({ itemId: entry.itemId, outcome: "failed" as const, error: "saveFailed" as const });
      continue;
    }
    const sectionPaperId = item.sectionId ? sections.find((section) => section.id === item.sectionId)?.examPaperId ?? null : null;
    const display = theoryDisplayStatus({
      reviewState: item.reviewState,
      warnings: item.warnings,
      resolvedWarnings: item.resolvedWarnings,
      sectionPaperId,
      theory: item.theory,
      theoryExtracted: item.theoryExtracted,
    });
    if (display === "saved") {
      results.push({ itemId: item.id, outcome: "already_saved" as const, updatedAt: item.updatedAt, reviewState: item.reviewState, savedQuestionId: item.savedQuestionId });
      continue;
    }
    if (display !== "ready") {
      results.push({ itemId: item.id, outcome: "needs_review" as const, updatedAt: item.updatedAt, reviewState: item.reviewState, savedQuestionId: item.savedQuestionId });
      continue;
    }
    let stamp = entry.expectedUpdatedAt;
    if (entry.contentKey && stamp !== item.updatedAt && importItemContentKey(item) === entry.contentKey) {
      // The row version moved, but the question text the administrator reviewed is unchanged.
      stamp = item.updatedAt;
    } else if (entry.contentKey && stamp !== item.updatedAt && importItemContentKey(item) !== entry.contentKey) {
      results.push({ itemId: item.id, outcome: "failed" as const, error: "conflict" as const });
      continue;
    }
    const saved = await approveAndSaveTheoryItem(session, item.id, item.reviewState, stamp);
    if ("error" in saved) {
      results.push({ itemId: item.id, outcome: "failed" as const, error: saved.error });
      continue;
    }
    results.push({ itemId: item.id, outcome: "saved" as const, updatedAt: saved.updatedAt, reviewState: saved.reviewState, savedQuestionId: saved.savedQuestionId });
  }
  revalidatePath(batchPath(batchId));
  return { ok: true as const, results };
}

export type TheoryBulkSkipReason = "blocked" | "permission" | "conflict" | "notPending" | "notReady" | "paper" | "saveFailed" | "unsaved";

export type TheoryBulkSkip = { itemId: string; sourceNumber: number | null; reason: TheoryBulkSkipReason };

export type TheoryBulkResult =
  | { error: ImportSaveError | "notFound" }
  | { ok: true; completed: number; completedIds: string[]; approvedSuggestions: { itemId: string; key: string }[]; updated: { itemId: string; updatedAt: string }[]; skipped: TheoryBulkSkip[] };

/** Applies a confirmed section structure once every referenced question is on the draft paper. */
async function applyConfirmedSelection(session: NonNullable<Awaited<ReturnType<typeof editor>>>, paperId: string) {
  if (!paperId) return;
  const { data: paper, error } = await session.supabase
    .from("exam_papers")
    .select("status, structure, question_selection_rule")
    .eq("id", paperId)
    .maybeSingle();
  if (error || !paper || paper.status !== "draft" || !paper.structure || paper.question_selection_rule) return;
  const structure = paper.structure as { totalQuestions?: unknown };
  const expected = typeof structure.totalQuestions === "number" ? structure.totalQuestions : null;
  const { count } = await session.supabase.from("exam_paper_questions").select("question_id", { count: "exact", head: true }).eq("paper_id", paperId);
  if (!expected || (count ?? 0) < expected) return;
  const applied = await session.supabase.rpc("admin_apply_exam_structure_selection", { p_paper_id: paperId });
  if (applied.error && !/STRUCTURE_SELECTION_INCOMPLETE|STRUCTURE_SELECTION_NO_QUESTIONS|EXAM_STRUCTURE_MISSING/.test(applied.error.message ?? "")) {
    console.error("[import-setup] selection", applied.error.code ?? "unknown");
  }
}

async function applyConfirmedSelectionForItem(session: NonNullable<Awaited<ReturnType<typeof editor>>>, itemId: string) {
  const { data: item } = await session.supabase.from("import_batch_items").select("section_id").eq("id", itemId).maybeSingle();
  if (!item?.section_id) return;
  const { data: section } = await session.supabase.from("import_batch_sections").select("exam_paper_id").eq("id", item.section_id).maybeSingle();
  if (section?.exam_paper_id) await applyConfirmedSelection(session, String(section.exam_paper_id));
}

/** Copies an explicit question total onto the paper membership. Unknown marks stay null and never block the import save. */
async function applyExplicitPaperMarks(session: NonNullable<Awaited<ReturnType<typeof editor>>>, itemId: string) {
  try {
    const { data: item, error } = await session.supabase
      .from("import_batch_items")
      .select("saved_question_id, section_id, working")
      .eq("id", itemId)
      .maybeSingle();
    if (error || !item?.saved_question_id || !item.section_id) {
      if (error) console.error("theory marks lookup", error.code, error.message);
      return;
    }
    const total = storedMark((item.working as { totalMarks?: unknown } | null)?.totalMarks);
    const { data: section, error: sectionError } = await session.supabase
      .from("import_batch_sections")
      .select("exam_paper_id")
      .eq("id", item.section_id)
      .maybeSingle();
    if (sectionError) {
      console.error("theory marks section", sectionError.code, sectionError.message);
      return;
    }
    const paperId = section?.exam_paper_id ? String(section.exam_paper_id) : "";
    if (!paperId) return;
    const { data: member, error: memberError } = await session.supabase
      .from("exam_paper_questions")
      .select("source_number, source_label, display_order, section, marks")
      .eq("paper_id", paperId)
      .eq("question_id", item.saved_question_id)
      .maybeSingle();
    if (memberError || !member) {
      if (memberError) console.error("theory marks membership", memberError.code, memberError.message);
      return;
    }
    const current = member.marks == null ? null : storedMark(member.marks);
    if (current === total) return;
    const { error: saveError } = await session.supabase.rpc("admin_save_exam_paper_question", {
      payload: {
        paper_id: paperId,
        question_id: item.saved_question_id,
        source_number: member.source_number,
        source_label: member.source_label,
        display_order: member.display_order,
        section: member.section,
        marks: total,
      },
    });
    if (saveError) console.error("theory marks save", saveError.code, saveError.message);
    else revalidatePath(`${adminRoutes.examPapers}/${paperId}`);
  } catch (error) {
    console.error("theory marks", error instanceof Error ? error.message : "failed");
  }
}

function bulkReason(error: ImportSaveError): TheoryBulkSkipReason {
  if (error === "permission") return "permission";
  if (error === "conflict") return "conflict";
  if (error === "paperRequired") return "paper";
  if (error === "scope" || error === "warnings") return "blocked";
  if (error === "notApproved") return "notReady";
  return "saveFailed";
}

/** Runs the existing per-item approval and save RPCs. Eligibility is read from the database on each call. */
export async function bulkReviewTheoryAction(
  batchId: string,
  itemIds: string[],
  mode: "suggestions" | "items" | "save",
): Promise<TheoryBulkResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const ids = [...new Set(itemIds)].filter((id) => id.trim());
  if (!batchId || !ids.length || ids.length > 40 || (mode !== "suggestions" && mode !== "items" && mode !== "save")) return { error: "invalid" };
  const { data: rows, error: rowsError } = await session.supabase.from("import_batch_items").select("*").eq("batch_id", batchId).in("id", ids);
  if (rowsError) return { error: "notFound" };
  const sectionIds = [...new Set((rows ?? []).map((row) => (row as { section_id?: string | null }).section_id).filter((id): id is string => Boolean(id)))];
  const { data: sectionRows } = sectionIds.length
    ? await session.supabase.from("import_batch_sections").select("id, exam_paper_id").in("id", sectionIds)
    : { data: [] };
  const papers = new Map((sectionRows ?? []).map((section) => [String(section.id), section.exam_paper_id ? String(section.exam_paper_id) : null]));
  const skipped: TheoryBulkSkip[] = [];
  const completedIds: string[] = [];
  const approvedSuggestions: { itemId: string; key: string }[] = [];
  const updated: { itemId: string; updatedAt: string }[] = [];
  let completed = 0;
  for (const id of ids) {
    const row = (rows ?? []).find((entry) => String((entry as { id: unknown }).id) === id) as Record<string, unknown> | undefined;
    if (!row) {
      skipped.push({ itemId: id, sourceNumber: null, reason: "notReady" });
      continue;
    }
    const item = applyTheoryReadiness([mapImportItemRow(row)], [])[0]!;
    const sourceNumber = item.sourceNumber;
    const paperId = item.sectionId ? papers.get(item.sectionId) ?? null : null;
    if (item.itemKind !== "theory" || !item.theory || !item.theoryExtracted) {
      skipped.push({ itemId: id, sourceNumber, reason: "notReady" });
      continue;
    }
    const blocked = theoryReviewBlocked(item.warnings, item.resolvedWarnings);
    if (blocked) {
      skipped.push({ itemId: id, sourceNumber, reason: "blocked" });
      continue;
    }
    if (mode === "suggestions") {
      const keys = pendingSuggestionKeys(item.theoryExtracted, item.theory);
      let stamp = item.updatedAt;
      let failed = false;
      for (const key of keys) {
        const { data, error } = await session.supabase.rpc("admin_approve_theory_suggestion", {
          p_item_id: item.id,
          p_expected_updated_at: stamp,
          p_stable_key: key,
        });
        if (error) {
          skipped.push({ itemId: id, sourceNumber, reason: bulkReason(importSaveError(error)) });
          failed = true;
          break;
        }
        completed += 1;
        approvedSuggestions.push({ itemId: id, key });
        stamp = data ? String(data) : (await itemStamp(session.supabase, item.id)).updatedAt;
      }
      if (!failed && keys.length) {
        completedIds.push(id);
        updated.push({ itemId: id, updatedAt: stamp });
      }
      continue;
    }
    if (mode === "items") {
      if (item.reviewState === "approved" || item.reviewState === "saved") continue;
      if (item.reviewState !== "pending") {
        skipped.push({ itemId: id, sourceNumber, reason: "notPending" });
        continue;
      }
      const { error } = await session.supabase.rpc("admin_approve_theory_import_item", {
        p_item_id: item.id,
        p_expected_updated_at: item.updatedAt,
      });
      if (error) skipped.push({ itemId: id, sourceNumber, reason: bulkReason(importSaveError(error)) });
      else {
        completed += 1;
        completedIds.push(id);
      }
      continue;
    }
    const display = theoryDisplayStatus({
      reviewState: item.reviewState,
      warnings: item.warnings,
      resolvedWarnings: item.resolvedWarnings,
      sectionPaperId: paperId,
      theory: item.theory,
      theoryExtracted: item.theoryExtracted,
    });
    if (display !== "ready" && display !== "saved") {
      skipped.push({ itemId: id, sourceNumber, reason: display === "needs_review" && !paperId ? "paper" : "notReady" });
      continue;
    }
    const saved = await approveAndSaveTheoryItem(session, item.id, item.reviewState, item.updatedAt);
    if ("error" in saved) skipped.push({ itemId: id, sourceNumber, reason: bulkReason(saved.error ?? "saveFailed") });
    else {
      completed += 1;
      completedIds.push(id);
    }
  }
  revalidatePath(batchPath(batchId));
  for (const id of completedIds) {
    if (updated.some((row) => row.itemId === id)) continue;
    const stamp = await itemStamp(session.supabase, id);
    if (stamp.updatedAt) updated.push({ itemId: id, updatedAt: stamp.updatedAt });
  }
  return { ok: true, completed, completedIds, approvedSuggestions, updated, skipped };
}

const REPLACE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"]);
const MAX_REPLACE_BYTES = 8 * 1024 * 1024;

export type TheoryUnsupportedResult =
  | {
      ok: true;
      updatedAt: string;
      reviewState?: string;
      resolvedWarnings: string[];
      previewUrl?: string | null;
      asset?: {
        id: string;
        paragraph: number;
        role: "question" | "explanation" | "shared";
        alt: string;
        mime: string;
        sourcePath: string;
        storagePath: string | null;
        recovered: boolean;
        staffReplacement?: boolean;
      };
    }
  | { error: ImportSaveError };

async function loadOwnedImportItem(
  supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"],
  itemId: string,
) {
  const { data: item } = await supabase
    .from("import_batch_items")
    .select("id, batch_id, item_kind, review_state, warnings, resolved_warnings, working, updated_at")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) return null;
  const { data: batch } = await supabase
    .from("import_batches")
    .select("id, storage_path")
    .eq("id", item.batch_id)
    .maybeSingle();
  if (!batch) return null;
  return { item, batch };
}

function resolvedWarningList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map(String) : [];
}

export async function attachTheoryUnsupportedReplacementAction(
  itemId: string,
  expectedUpdatedAt: string,
  paragraph: number,
  formData: FormData,
  targetField?: "question" | "explanation" | "prompt" | null,
): Promise<TheoryUnsupportedResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemId || !expectedUpdatedAt || !Number.isFinite(paragraph) || paragraph < 0) return { error: "invalid" };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size < 1) return { error: "invalid" };
  if (file.size > MAX_REPLACE_BYTES) return { error: "invalid" };
  const mime = (file.type || "application/octet-stream").toLowerCase();
  if (!REPLACE_IMAGE_TYPES.has(mime) && !/\.(png|jpe?g|gif|bmp|webp)$/i.test(file.name)) {
    return { error: "invalid" };
  }
  const owned = await loadOwnedImportItem(session.supabase, itemId);
  if (!owned) return { error: "notFound" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { importAssetObjectPath, signImportAsset, uploadImportAsset } = await import("@/lib/import/import-storage");
  const assetId = `replace-p${paragraph}-${Date.now()}`;
  const objectPath = importAssetObjectPath(String(owned.batch.id), itemId, assetId, mime.startsWith("image/") ? mime : "image/png");
  try {
    await uploadImportAsset(objectPath, bytes, mime.startsWith("image/") ? mime : "image/png");
  } catch {
    return { error: "storageFailed" };
  }
  const field =
    targetField === "explanation" || targetField === "prompt" || targetField === "question"
      ? targetField
      : owned.item.item_kind === "theory"
        ? "prompt"
        : "question";
  const role = field === "explanation" ? ("explanation" as const) : ("question" as const);
  const asset = {
    id: assetId,
    paragraph,
    role,
    alt: `Replacement figure for paragraph ${paragraph}`,
    mime: mime.startsWith("image/") ? mime : "image/png",
    sourcePath: file.name || objectPath,
    storagePath: objectPath,
    recovered: false,
    staffReplacement: true,
  };
  const { data, error } = await session.supabase.rpc("admin_attach_import_unsupported_replacement", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_paragraph: paragraph,
    p_asset: asset,
    p_inject_prompt: true,
    p_target_field: field,
  });
  if (error) return { error: importSaveError(error) };
  const stamp = await itemStamp(session.supabase, itemId);
  const { data: refreshed } = await session.supabase.from("import_batch_items").select("resolved_warnings").eq("id", itemId).maybeSingle();
  let previewUrl: string | null = null;
  try {
    previewUrl = await signImportAsset(objectPath);
  } catch {
    previewUrl = null;
  }
  revalidatePath(importRoot, "layout");
  return {
    ok: true,
    updatedAt: data ? String(data) : stamp.updatedAt,
    reviewState: stamp.reviewState,
    resolvedWarnings: resolvedWarningList(refreshed?.resolved_warnings),
    previewUrl,
    asset,
  };
}

export async function adoptTheoryRecoveredUnsupportedAction(
  itemId: string,
  expectedUpdatedAt: string,
  paragraph: number,
): Promise<TheoryUnsupportedResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemId || !expectedUpdatedAt || !Number.isFinite(paragraph) || paragraph < 0) return { error: "invalid" };
  const owned = await loadOwnedImportItem(session.supabase, itemId);
  if (!owned?.batch.storage_path) return { error: "invalid" };
  const { downloadImportSource, importAssetObjectPath, signImportAsset, uploadImportAsset } = await import("@/lib/import/import-storage");
  const { recoverDocxAssets } = await import("@/lib/import/docx");
  let bytes: Uint8Array;
  try {
    bytes = await downloadImportSource(String(owned.batch.storage_path));
  } catch {
    return { error: "storageFailed" };
  }
  const recovered = recoverDocxAssets(bytes);
  if (recovered.status === "rejected") return { error: "invalid" };
  const match = recovered.assets.find((asset) => asset.paragraph === paragraph && asset.bytes?.byteLength);
  if (!match) return { error: "invalid" };
  let mime = match.mime;
  let payload = match.bytes;
  if (mime === "image/svg+xml") {
    const { rasterizeSvgToPng } = await import("@/lib/import/docx/rasterize-svg");
    payload = await rasterizeSvgToPng(payload);
    mime = "image/png";
  }
  const assetId = `recovered-p${paragraph}-${match.key}`.slice(0, 120);
  const objectPath = importAssetObjectPath(String(owned.batch.id), itemId, assetId, mime);
  try {
    await uploadImportAsset(objectPath, payload, mime);
  } catch {
    return { error: "storageFailed" };
  }
  const field = owned.item.item_kind === "theory" ? "prompt" : "question";
  const asset = {
    id: assetId,
    paragraph,
    role: "question" as const,
    alt: `Recovered figure for paragraph ${paragraph}`,
    mime,
    sourcePath: match.path || match.key,
    storagePath: objectPath,
    recovered: true,
    staffReplacement: true,
  };
  const { data, error } = await session.supabase.rpc("admin_attach_import_unsupported_replacement", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_paragraph: paragraph,
    p_asset: asset,
    p_inject_prompt: true,
    p_target_field: field,
  });
  if (error) return { error: importSaveError(error) };
  const stamp = await itemStamp(session.supabase, itemId);
  const { data: refreshed } = await session.supabase.from("import_batch_items").select("resolved_warnings").eq("id", itemId).maybeSingle();
  let previewUrl: string | null = null;
  try {
    previewUrl = await signImportAsset(objectPath);
  } catch {
    previewUrl = null;
  }
  revalidatePath(importRoot, "layout");
  return {
    ok: true,
    updatedAt: data ? String(data) : stamp.updatedAt,
    reviewState: stamp.reviewState,
    resolvedWarnings: resolvedWarningList(refreshed?.resolved_warnings),
    previewUrl,
    asset,
  };
}

export async function resolveTheoryUnsupportedBlankAction(
  itemId: string,
  expectedUpdatedAt: string,
  paragraph: number,
): Promise<TheoryUnsupportedResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemId || !expectedUpdatedAt || !Number.isFinite(paragraph) || paragraph < 0) return { error: "invalid" };
  const { data, error } = await session.supabase.rpc("admin_resolve_import_unsupported_blank", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_paragraph: paragraph,
  });
  if (error) return { error: importSaveError(error) };
  const stamp = await itemStamp(session.supabase, itemId);
  const { data: refreshed } = await session.supabase.from("import_batch_items").select("resolved_warnings").eq("id", itemId).maybeSingle();
  revalidatePath(importRoot, "layout");
  return {
    ok: true,
    updatedAt: data ? String(data) : stamp.updatedAt,
    reviewState: stamp.reviewState,
    resolvedWarnings: resolvedWarningList(refreshed?.resolved_warnings),
  };
}

export async function reopenImportUnsupportedAction(
  itemId: string,
  expectedUpdatedAt: string,
  paragraph: number,
): Promise<TheoryUnsupportedResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemId || !expectedUpdatedAt || !Number.isFinite(paragraph) || paragraph < 0) return { error: "invalid" };
  const { data, error } = await session.supabase.rpc("admin_reopen_import_unsupported", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_paragraph: paragraph,
  });
  if (error) return { error: importSaveError(error) };
  const stamp = await itemStamp(session.supabase, itemId);
  const { data: refreshed } = await session.supabase.from("import_batch_items").select("resolved_warnings").eq("id", itemId).maybeSingle();
  revalidatePath(importRoot, "layout");
  return {
    ok: true,
    updatedAt: data ? String(data) : stamp.updatedAt,
    reviewState: stamp.reviewState,
    resolvedWarnings: resolvedWarningList(refreshed?.resolved_warnings),
  };
}

export async function deferImportUnsupportedAction(
  itemId: string,
  expectedUpdatedAt: string,
  paragraph: number,
): Promise<TheoryUnsupportedResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemId || !expectedUpdatedAt || !Number.isFinite(paragraph) || paragraph < 0) return { error: "invalid" };
  const { data, error } = await session.supabase.rpc("admin_defer_import_unsupported", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_paragraph: paragraph,
  });
  if (error) return { error: importSaveError(error) };
  const stamp = await itemStamp(session.supabase, itemId);
  const { data: refreshed } = await session.supabase.from("import_batch_items").select("resolved_warnings").eq("id", itemId).maybeSingle();
  revalidatePath(importRoot, "layout");
  return {
    ok: true,
    updatedAt: data ? String(data) : stamp.updatedAt,
    reviewState: stamp.reviewState,
    resolvedWarnings: resolvedWarningList(refreshed?.resolved_warnings),
  };
}

export type ReassignUnsupportedResult =
  | {
      ok: true;
      updatedAt: string;
      reviewState?: string;
      resolvedWarnings: string[];
      targetItemId: string;
      targetUpdatedAt: string;
      targetResolvedWarnings: string[];
      targetSourceNumber: number | null;
      targetField: "question" | "explanation";
    }
  | { error: ImportSaveError };

/** Move an unsupported diagram paragraph (and bridge instruction) onto another objective item. */
export async function reassignImportUnsupportedParagraphAction(
  sourceItemId: string,
  expectedUpdatedAt: string,
  paragraph: number,
  targetItemId: string,
  targetField: "question" | "explanation" = "question",
): Promise<ReassignUnsupportedResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!sourceItemId || !targetItemId || !expectedUpdatedAt || !Number.isFinite(paragraph) || paragraph < 0) {
    return { error: "invalid" };
  }
  const { data, error } = await session.supabase.rpc("admin_reassign_import_unsupported_paragraph", {
    p_source_item_id: sourceItemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_paragraph: paragraph,
    p_target_item_id: targetItemId,
    p_target_field: targetField,
  });
  if (error) return { error: importSaveError(error) };
  const row = (data ?? {}) as Record<string, unknown>;
  const stamp = await itemStamp(session.supabase, sourceItemId);
  revalidatePath(importRoot, "layout");
  return {
    ok: true,
    updatedAt: row.sourceUpdatedAt ? String(row.sourceUpdatedAt) : stamp.updatedAt,
    reviewState: stamp.reviewState,
    resolvedWarnings: resolvedWarningList(row.sourceResolvedWarnings),
    targetItemId: String(row.targetItemId ?? targetItemId),
    targetUpdatedAt: row.targetUpdatedAt ? String(row.targetUpdatedAt) : "",
    targetResolvedWarnings: resolvedWarningList(row.targetResolvedWarnings),
    targetSourceNumber: row.targetSourceNumber == null ? null : Number(row.targetSourceNumber),
    targetField: targetField,
  };
}

export async function previewTheoryUnsupportedRecoveredAction(
  itemId: string,
  paragraph: number,
): Promise<{ ok: true; url: string; mime: string } | { error: ImportSaveError }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemId || !Number.isFinite(paragraph) || paragraph < 0) return { error: "invalid" };
  const owned = await loadOwnedImportItem(session.supabase, itemId);
  if (!owned?.batch.storage_path) return { error: "invalid" };
  const { downloadImportSource, importAssetObjectPath, signImportAsset, uploadImportAsset } = await import("@/lib/import/import-storage");
  const { recoverDocxAssets } = await import("@/lib/import/docx");
  let bytes: Uint8Array;
  try {
    bytes = await downloadImportSource(String(owned.batch.storage_path));
  } catch {
    return { error: "storageFailed" };
  }
  const recovered = recoverDocxAssets(bytes);
  if (recovered.status === "rejected") return { error: "invalid" };
  const match = recovered.assets.find((asset) => asset.paragraph === paragraph && asset.bytes?.byteLength);
  if (!match) return { error: "invalid" };
  let mime = match.mime;
  let payload = match.bytes;
  if (mime === "image/svg+xml") {
    const { rasterizeSvgToPng } = await import("@/lib/import/docx/rasterize-svg");
    payload = await rasterizeSvgToPng(payload);
    mime = "image/png";
  }
  const assetId = `preview-p${paragraph}-${match.key}`.slice(0, 120);
  const objectPath = importAssetObjectPath(String(owned.batch.id), itemId, assetId, mime);
  try {
    await uploadImportAsset(objectPath, payload, mime);
    return { ok: true, url: await signImportAsset(objectPath), mime };
  } catch {
    return { error: "storageFailed" };
  }
}
