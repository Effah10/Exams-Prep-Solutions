"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { saveTutorKnowledgeDraftAction } from "@/lib/admin/tutor-knowledge-actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tutorActionCode } from "@/lib/tutor/knowledge/action-code.ts";
import { parseTutorDeskVersion, parseTutorOriginal, parseTutorSourceList, parseTutorWorkspace } from "@/lib/tutor/knowledge/desk-parse.ts";
import { TUTOR_SOURCE_PAGE_SIZE, type TutorDeskSnapshot } from "@/lib/tutor/knowledge/desk-state.ts";
import { previewTutorDeskFlow, promoteTutorWorkspaceFlow, saveTutorWorkspaceFlow, type TutorDeskRpc } from "@/lib/tutor/knowledge/desk-flow.ts";
import { abortTutorCurriculumUpload, beginTutorCurriculumUpload, completeTutorCurriculumUpload, deleteUnusedTutorCurriculumFile, extractTutorCurriculumRange, reconcileTutorCurriculumObjects } from "@/lib/tutor/knowledge/curriculum-commit.ts";
import { parseTutorCurriculumBatch, parseTutorCurriculumRanges, tutorSectionOutsideAuthorizedPages } from "@/lib/tutor/knowledge/curriculum-range.ts";
import { tutorDocumentSummary, type TutorDocumentSummary } from "@/lib/tutor/knowledge/document-approve.ts";
import type { TutorSourceListItem } from "@/lib/tutor/knowledge/desk-parse.ts";
import { tutorCurriculumObjectStore } from "@/lib/tutor/knowledge/curriculum-storage.ts";
import { commitTutorPdfOriginal } from "@/lib/tutor/knowledge/pdf-commit.ts";
import { prepareTutorOriginal } from "@/lib/tutor/knowledge/stage-file.ts";
import { adminRoutes } from "@/lib/constants/routes";

function hex(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("hex");
}

function pdfName(filename: string) {
  return /\.pdf$/i.test(filename.split(/[/\\]/).pop()?.trim() ?? "");
}

async function commitPdf(filename: string, bytes: Uint8Array, originalId?: string) {
  const supabase = await createSupabaseServerClient();
  return commitTutorPdfOriginal({
    permitted: true,
    filename,
    bytes,
    secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
    originalId,
    call: async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      return { data, error: error ? { message: error.message } : null };
    },
  });
}

export async function stageTutorOriginalAction(
  _previous: { status: "error"; code: string } | null,
  formData: FormData,
): Promise<{ status: "error"; code: string }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const file = formData.get("file");
  if (!(file instanceof File)) return { status: "error", code: "invalid" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (pdfName(file.name)) {
    try {
      const committed = await commitPdf(file.name, bytes);
      if (!committed.ok) return { status: "error", code: committed.code };
      redirect(`${adminRoutes.tutorSources}/original/${committed.originalId}`);
    } catch (error) {
      if (error && typeof error === "object" && "digest" in error) throw error;
      return { status: "error", code: "generic" };
    }
  }
  const prepared = await prepareTutorOriginal(file.name, bytes);
  if (!prepared.ok) return { status: "error", code: prepared.code };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_stage_tutor_original", {
      p_filename: prepared.file.filename,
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

function curriculumCall(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>) {
  return async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  };
}

export async function beginTutorCurriculumUploadAction(filename: string, byteSize: number) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const begun = await beginTutorCurriculumUpload({
    permitted: true,
    filename,
    byteSize,
    store: tutorCurriculumObjectStore(),
    call: curriculumCall(supabase),
  });
  return begun.ok ? { status: "ok" as const, fileId: begun.fileId, storagePath: begun.uploadPath, token: begun.token } : { status: "error" as const, code: begun.code };
}

export async function abortTutorCurriculumUploadAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const store = tutorCurriculumObjectStore();
  const call = curriculumCall(supabase);
  const aborted = await abortTutorCurriculumUpload({ fileId, store, call });
  if (aborted.ok) return { status: "ok" as const };
  if (aborted.code === "busy") return { status: "error" as const, code: "busy" };
  const reconciled = await reconcileTutorCurriculumObjects({ fileId, store, call });
  if (reconciled.ok) return { status: "ok" as const };
  return { status: "error" as const, code: reconciled.code };
}

export async function completeTutorCurriculumUploadAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  try {
    const completed = await completeTutorCurriculumUpload({
      permitted: true,
      fileId,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store: tutorCurriculumObjectStore(),
      call: curriculumCall(supabase),
    });
    if (!completed.ok) return { status: "error" as const, code: completed.code };
    return { status: "ok" as const, fileId: completed.fileId };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

export async function extractTutorCurriculumRangeAction(fileId: string, pageStart: number, pageEnd: number, sourceId?: string | null) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_read_tutor_curriculum_file", { p_file_id: fileId });
  if (error || !data || typeof data !== "object" || typeof (data as { contentSha256?: unknown }).contentSha256 !== "string") {
    return { status: "error" as const, code: error ? tutorActionCode(error.message) : "not_found" };
  }
  try {
    const extracted = await extractTutorCurriculumRange({
      permitted: true,
      fileId,
      pageStart,
      pageEnd,
      sha256: (data as { contentSha256: string }).contentSha256,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store: tutorCurriculumObjectStore(),
      call: curriculumCall(supabase),
    });
    if (!extracted.ok) return { status: "error" as const, code: extracted.code };
    if (extracted.retry) {
      const existing = await supabase.rpc("admin_read_tutor_original", { p_original_id: extracted.originalId });
      const linked = existing.data && typeof existing.data === "object" && typeof (existing.data as { sourceId?: unknown }).sourceId === "string";
      if (linked) return { status: "error" as const, code: "duplicate" };
    }
    const continuationSource = sourceId && /^[0-9a-f-]{36}$/i.test(sourceId) ? sourceId : null;
    if (continuationSource) {
      const seeded = await supabase.rpc("admin_seed_tutor_curriculum_workspace", {
        p_original_id: extracted.originalId,
        p_source_id: continuationSource,
      });
      if (seeded.error) {
        const code = tutorActionCode(seeded.error.message);
        if (code === "linked") return { status: "error" as const, code: "duplicate" };
        if (code === "busy" || code === "forbidden") return { status: "error" as const, code };
      }
    }
    return { status: "ok" as const, originalId: extracted.originalId };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

function draftSectionPages(input: unknown) {
  const row = input && typeof input === "object" ? input as { sections?: unknown } : null;
  if (!Array.isArray(row?.sections)) return [];
  return row.sections.map((section) => {
    const item = section && typeof section === "object" ? section as { pageStart?: unknown; pageEnd?: unknown } : {};
    const page = (value: unknown) => typeof value === "number" && Number.isInteger(value) ? value : null;
    return { pageStart: page(item.pageStart), pageEnd: page(item.pageEnd) };
  });
}

/**
 * Refuses typed pages outside authorised extraction.
 * Standalone originals stay fragment-strict; consolidated curriculum drafts use
 * every extracted span on that PDF (not a min–max envelope).
 */
async function outsideStoredBatch(
  originalId: string | null,
  input: unknown,
  mode: "fragment" | "document" = "fragment",
) {
  if (!originalId || !/^[0-9a-f-]{36}$/i.test(originalId)) return null;
  const sections = draftSectionPages(input);
  if (sections.length === 0) return null;
  const supabase = await createSupabaseServerClient();
  const batch = await supabase.rpc("admin_read_tutor_curriculum_batch", { p_original_id: originalId });
  if (!batch.error) {
    const continuation = parseTutorCurriculumBatch(batch.data);
    if (continuation) {
      // Source/correction drafts: document mode. Workspace: fragment mode.
      // Standalone originals (one extracted span) behave the same in both.
      return sections.some((section) => tutorSectionOutsideAuthorizedPages(continuation, section, mode))
        ? "outside"
        : null;
    }
  }
  const located = await supabase.rpc("admin_locate_tutor_pdf", { p_original_id: originalId });
  if (located.error) return tutorActionCode(located.error.message);
  const row = located.data && typeof located.data === "object" ? located.data as { kind?: unknown; rangeStart?: unknown; rangeEnd?: unknown } : null;
  if (row?.kind !== "object" || typeof row.rangeStart !== "number" || typeof row.rangeEnd !== "number") return null;
  const fragment = {
    fileId: "",
    filename: "",
    pageCount: row.rangeEnd as number,
    rangeStart: row.rangeStart as number,
    rangeEnd: row.rangeEnd as number,
    ranges: [{ start: row.rangeStart as number, end: row.rangeEnd as number }],
  };
  return sections.some((section) => tutorSectionOutsideAuthorizedPages(fragment, section, "fragment")) ? "outside" : null;
}

export async function readTutorCurriculumFileAction(fileId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_read_tutor_curriculum_file", { p_file_id: fileId });
  if (error || !data || typeof data !== "object") return { status: "error" as const, code: error ? tutorActionCode(error.message) : "not_found" };
  const row = data as { fileId?: unknown; filename?: unknown; byteSize?: unknown; pageCount?: unknown };
  if (typeof row.fileId !== "string" || typeof row.filename !== "string" || typeof row.byteSize !== "number" || typeof row.pageCount !== "number") {
    return { status: "error" as const, code: "generic" };
  }
  return { status: "ok" as const, file: { fileId: row.fileId, filename: row.filename, byteSize: row.byteSize, pageCount: row.pageCount } };
}

export async function readTutorCurriculumRangesAction(fileId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_tutor_curriculum_ranges", { p_file_id: fileId });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
  const listed = parseTutorCurriculumRanges(data);
  return listed ? { status: "ok" as const, ranges: listed } : { status: "error" as const, code: "generic" };
}

export async function readTutorCurriculumBatchAction(originalId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_read_tutor_curriculum_batch", { p_original_id: originalId });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
  return { status: "ok" as const, batch: parseTutorCurriculumBatch(data) };
}

async function deskRpc(): Promise<TutorDeskRpc> {
  const supabase = await createSupabaseServerClient();
  return async (fn, args) => {
    const { data, error } = await supabase.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  };
}

export async function saveTutorSourceDeskAction(input: unknown, originalId: string | null) {
  // Source / correction drafts may already consolidate pages across the PDF.
  const outside = await outsideStoredBatch(originalId, input, "document");
  if (outside) return { status: "error" as const, code: outside, linked: false as const };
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
  sort?: string;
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
      p_sort: filters.sort || "newest",
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const page = parseTutorSourceList(data);
    return page ? { status: "ok" as const, items: page.items, total: page.total } : { status: "error" as const, code: "generic" };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

/** Read-only duplicate candidate report. Does not delete or merge. */
export async function reportTutorDuplicateCandidatesAction() {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_report_tutor_duplicate_candidates");
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    return { status: "ok" as const, report: data };
  } catch {
    return { status: "error" as const, code: "generic" as const };
  }
}

/**
 * Explicit repair for fragmented curriculum ranges. Does not approve staged pages.
 * Call only after reviewing admin_report_tutor_duplicate_candidates / list originals.
 */
export async function repairTutorCurriculumDocumentAction(input: {
  curriculumFileId: string;
  canonicalSourceId?: string | null;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  if (!/^[0-9a-f-]{36}$/i.test(input.curriculumFileId)) {
    return { status: "error" as const, code: "invalid" as const };
  }
  if (input.canonicalSourceId && !/^[0-9a-f-]{36}$/i.test(input.canonicalSourceId)) {
    return { status: "error" as const, code: "invalid" as const };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_repair_tutor_curriculum_document", {
      p_curriculum_file_id: input.curriculumFileId,
      p_canonical_source_id: input.canonicalSourceId || null,
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    revalidatePath(adminRoutes.tutorSources);
    const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    return {
      status: "ok" as const,
      result: data,
      outcome: typeof row?.outcome === "string" ? row.outcome : null,
      needsManualReview: row?.needsManualReview === true,
      conflicts: Array.isArray(row?.conflicts) ? row.conflicts : [],
      supersededDraftSourceIds: Array.isArray(row?.supersededDraftSourceIds) ? row.supersededDraftSourceIds : [],
    };
  } catch {
    return { status: "error" as const, code: "generic" as const };
  }
}

export async function listTutorCurriculumOriginalsAction(curriculumFileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  if (!/^[0-9a-f-]{36}$/i.test(curriculumFileId)) return { status: "error" as const, code: "invalid" as const };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_list_tutor_curriculum_originals", {
      p_curriculum_file_id: curriculumFileId,
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const row = data && typeof data === "object" ? (data as { originals?: unknown }) : null;
    const originals = Array.isArray(row?.originals) ? row.originals : [];
    return {
      status: "ok" as const,
      originals: originals.flatMap((item) => {
        const entry = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        return entry && typeof entry.originalId === "string"
          ? [{
            originalId: entry.originalId,
            sourceId: typeof entry.sourceId === "string" ? entry.sourceId : null,
            rangeStart: typeof entry.rangeStart === "number" ? entry.rangeStart : null,
            rangeEnd: typeof entry.rangeEnd === "number" ? entry.rangeEnd : null,
            linked: entry.linked === true || typeof entry.sourceId === "string",
            workspaceSaved: entry.workspaceSaved === true,
            extractionReviewed: entry.extractionReviewed === true,
            workspaceContentSha256: typeof entry.workspaceContentSha256 === "string" ? entry.workspaceContentSha256 : null,
            documentTitle: typeof entry.documentTitle === "string" ? entry.documentTitle : null,
          }]
          : [];
      }),
    };
  } catch {
    return { status: "error" as const, code: "generic" as const };
  }
}

/** Confirm suggested workspace metadata without changing field values. */
export async function confirmTutorWorkspaceMetadataAction(
  originalId: string,
  expectedRevision: string | null,
) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: "error" as const, code: "invalid" };
  if (!expectedRevision || !/^[a-f0-9]{64}$/i.test(expectedRevision)) {
    return { status: "error" as const, code: "stale" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_confirm_tutor_workspace_metadata", {
      p_original_id: originalId,
      p_expected_revision: expectedRevision.toLowerCase(),
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    revalidatePath(adminRoutes.tutorSources);
    return {
      status: "ok" as const,
      originalId,
      contentSha256: typeof row?.contentSha256 === "string" ? row.contentSha256 : null,
      extractionReviewed: row?.extractionReviewed === true,
      rangeStart: typeof row?.rangeStart === "number" ? row.rangeStart : null,
      rangeEnd: typeof row?.rangeEnd === "number" ? row.rangeEnd : null,
      documentTitle: typeof row?.documentTitle === "string" ? row.documentTitle : null,
      outcome: typeof row?.outcome === "string" ? row.outcome : "confirmed",
    };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

function coverageFromFind(value: unknown) {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!row) return null;
  const pages = Array.isArray(row.pages) ? row.pages.filter((page): page is number => typeof page === "number") : [];
  const blankPages = Array.isArray(row.blankPages)
    ? row.blankPages.filter((page): page is number => typeof page === "number" && Number.isInteger(page) && page > 0)
    : [];
  return {
    start: typeof row.start === "number" ? row.start : null,
    end: typeof row.end === "number" ? row.end : null,
    pages,
    blankPages,
    gaps: Array.isArray(row.gaps)
      ? row.gaps.flatMap((gap) => {
        const item = gap && typeof gap === "object" ? (gap as { start?: unknown; end?: unknown }) : null;
        return typeof item?.start === "number" && typeof item.end === "number" ? [{ start: item.start, end: item.end }] : [];
      })
      : [],
    complete: row.complete === true,
  };
}

function pageListFromJson(value: unknown) {
  return Array.isArray(value)
    ? value.filter((page): page is number => typeof page === "number" && Number.isInteger(page) && page > 0)
    : [];
}

function documentSummaryFromFind(row: Record<string, unknown>, sourceId: string): TutorDocumentSummary {
  const item = {
    sourceId,
    documentTitle: "",
    countryCode: "",
    curriculumCode: "",
    subjectId: "",
    levelCode: "",
    languageCode: "",
    resourceKind: "teaching_explanation",
    status: typeof row.draftVersionId === "string" ? "draft" : typeof row.approvedVersionId === "string" ? "approved" : "staged",
    draftVersionId: typeof row.draftVersionId === "string" ? row.draftVersionId : null,
    draftNumber: typeof row.draftNumber === "number" ? row.draftNumber : null,
    draftSha: null,
    approvedVersionId: typeof row.approvedVersionId === "string" ? row.approvedVersionId : null,
    approvedNumber: typeof row.approvedNumber === "number" ? row.approvedNumber : null,
    originalId: typeof row.originalId === "string" ? row.originalId : null,
    originalFilename: typeof row.originalFilename === "string" ? row.originalFilename : null,
    originalSha256: typeof row.originalSha256 === "string" ? row.originalSha256 : null,
    originalByteSize: typeof row.originalByteSize === "number" ? row.originalByteSize : null,
    rangeStart: null,
    rangeEnd: null,
    curriculumFileId: typeof row.curriculumFileId === "string" ? row.curriculumFileId : null,
    details: "saved",
    rowKind: "source",
    mixedStatus: row.documentStatus === "mixed",
    documentStatus: typeof row.documentStatus === "string" ? row.documentStatus : null,
    approvedCoverage: coverageFromFind(row.approvedCoverage),
    extractedCoverage: coverageFromFind(row.extractedCoverage),
    approvedPageCount: typeof row.approvedPageCount === "number" ? row.approvedPageCount : null,
    extractedPageCount: typeof row.extractedPageCount === "number" ? row.extractedPageCount : null,
  } as TutorSourceListItem;
  return tutorDocumentSummary(item);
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
    return {
      ...loaded,
      documentSummary: documentSummaryFromFind(row, sourceId),
    };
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
  const originalId = input && typeof input === "object" ? (input as { originalId?: unknown }).originalId : null;
  // Workspace edits stay tied to the single original fragment.
  const outside = await outsideStoredBatch(typeof originalId === "string" ? originalId : null, input, "fragment");
  if (outside) return { status: "error" as const, code: outside };
  try {
    return await saveTutorWorkspaceFlow(await deskRpc(), input);
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

/** Document empty:N pages still needing visual confirm, plus verified blanks. */
export async function readTutorDocumentPageReviewAction(curriculumFileId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(curriculumFileId)) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_read_tutor_document_page_review", {
      p_curriculum_file_id: curriculumFileId,
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    return {
      status: "ok" as const,
      emptyPages: pageListFromJson(row?.emptyPages),
      blankPages: pageListFromJson(row?.blankPages),
    };
  } catch {
    return { status: "error" as const, code: "generic" };
  }
}

/** Records a visual blank confirmation for a page that already has empty:N (no selectable text). */
export async function confirmTutorPdfBlankPageAction(curriculumFileId: string, page: number) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(curriculumFileId) || !Number.isInteger(page) || page < 1) {
    return { status: "error" as const, code: "invalid" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_confirm_tutor_pdf_blank_page", {
      p_curriculum_file_id: curriculumFileId,
      p_page: page,
    });
    if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
    const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    const blankPages = pageListFromJson(row?.blankPages);
    const emptyPages = pageListFromJson(row?.emptyPages).filter((item) => !blankPages.includes(item));
    revalidatePath(adminRoutes.tutorSources);
    return { status: "ok" as const, page, blankPages, emptyPages };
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

export async function deleteUnusedTutorCurriculumFileAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return { status: "error" as const, code: "invalid" };
  try {
    const supabase = await createSupabaseServerClient();
    const removed = await deleteUnusedTutorCurriculumFile({
      fileId,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store: tutorCurriculumObjectStore(),
      call: curriculumCall(supabase),
    });
    return removed.ok ? { status: "ok" as const, outcome: removed.outcome } : { status: "error" as const, code: removed.code };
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
  if (!(file instanceof File)) return { status: "error" as const, code: "invalid" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (pdfName(file.name)) {
    try {
      const committed = await commitPdf(file.name, bytes, originalId);
      if (!committed.ok) return { status: "error" as const, code: committed.code };
      redirect(`${adminRoutes.tutorSources}/original/${committed.originalId}`);
    } catch (error) {
      if (error && typeof error === "object" && "digest" in error) throw error;
      return { status: "error" as const, code: "generic" };
    }
  }
  const prepared = await prepareTutorOriginal(file.name, bytes);
  if (!prepared.ok) return { status: "error" as const, code: prepared.code };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_replace_unlinked_tutor_original", {
      p_original_id: originalId,
      p_filename: prepared.file.filename,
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
