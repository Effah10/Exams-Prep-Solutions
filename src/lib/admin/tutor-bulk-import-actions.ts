"use server";

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tutorActionCode } from "@/lib/tutor/knowledge/action-code.ts";
import {
  abortTutorCurriculumUpload,
  beginTutorCurriculumUpload,
  completeTutorCurriculumUpload,
  curriculumUploadPath,
  extractTutorCurriculumRange,
} from "@/lib/tutor/knowledge/curriculum-commit.ts";
import { tutorCurriculumObjectStore } from "@/lib/tutor/knowledge/curriculum-storage.ts";
import { promoteTutorWorkspaceFlow, saveTutorWorkspaceFlow } from "@/lib/tutor/knowledge/desk-flow.ts";
import { parseTutorPdfExtraction } from "@/lib/tutor/knowledge/pdf-extract.ts";
import { commitTutorPdfOriginal } from "@/lib/tutor/knowledge/pdf-commit.ts";
import { TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_ORIGINAL_BYTES, TUTOR_MAX_PDF_PAGES, type TutorResourceKind } from "@/lib/tutor/knowledge/limits.ts";
import { suggestTutorImportMetadata } from "@/lib/tutor/knowledge/import-suggest.ts";
import { tutorBulkPendingRange } from "@/lib/tutor/knowledge/bulk-import.ts";
import { validateTutorDraft } from "@/lib/tutor/knowledge/validate.ts";

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function curriculumCall(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>) {
  return async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  };
}

async function lookupBySha(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, contentSha256: string) {
  const { data, error } = await supabase.rpc("admin_lookup_tutor_pdf_by_sha", { p_sha: contentSha256 });
  if (error) {
    const code = tutorActionCode(error.message);
    if (code === "unavailable" || code === "generic" || code === "invalid") return null;
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const row = data as {
    kind?: unknown;
    originalId?: unknown;
    curriculumFileId?: unknown;
    sourceId?: unknown;
    pageCount?: unknown;
    rangeStart?: unknown;
    rangeEnd?: unknown;
    contentSha256?: unknown;
  };
  if (row.kind === "absent") return { kind: "absent" as const, contentSha256 };
  if (row.kind === "original" && typeof row.originalId === "string") {
    return {
      kind: "original" as const,
      originalId: row.originalId,
      curriculumFileId: typeof row.curriculumFileId === "string" ? row.curriculumFileId : null,
      sourceId: typeof row.sourceId === "string" ? row.sourceId : null,
      pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
      rangeStart: typeof row.rangeStart === "number" ? row.rangeStart : null,
      rangeEnd: typeof row.rangeEnd === "number" ? row.rangeEnd : null,
      contentSha256,
    };
  }
  if (row.kind === "curriculum" && typeof row.curriculumFileId === "string") {
    return {
      kind: "curriculum" as const,
      originalId: null,
      curriculumFileId: row.curriculumFileId,
      sourceId: null,
      pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
      rangeStart: null,
      rangeEnd: null,
      contentSha256,
    };
  }
  return null;
}

export type TutorBulkStageResult =
  | {
      status: "ok";
      contentSha256: string;
      originalId: string | null;
      curriculumFileId: string | null;
      sourceId: string | null;
      pageCount: number | null;
      extractedPageStart: number | null;
      extractedPageEnd: number | null;
      pendingPageStart: number | null;
      pendingPageEnd: number | null;
      identicalReuse: boolean;
      incomplete: boolean;
      suggestion: ReturnType<typeof suggestTutorImportMetadata>;
    }
  | { status: "error"; code: string; contentSha256?: string };

/** Stages one PDF. Large files use private storage; small files use the sealed original path. */
export async function stageTutorBulkPdfAction(formData: FormData): Promise<TutorBulkStageResult> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  const file = formData.get("file");
  if (!(file instanceof File) || !/\.pdf$/i.test(file.name)) return { status: "error", code: "invalid" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength < 1) return { status: "error", code: "invalid" };
  if (bytes.byteLength > TUTOR_MAX_CURRICULUM_BYTES) return { status: "error", code: "curriculum_too_large" };
  const contentSha256 = sha256(bytes);
  const supabase = await createSupabaseServerClient();
  const existing = await lookupBySha(supabase, contentSha256);
  if (existing && existing.kind !== "absent") {
    const pageCount = existing.pageCount;
    const extractedEnd = existing.rangeEnd;
    const pending = pageCount && extractedEnd ? tutorBulkPendingRange(pageCount, extractedEnd) : pageCount && pageCount > TUTOR_MAX_PDF_PAGES
      ? tutorBulkPendingRange(pageCount, 0)
      : null;
    return {
      status: "ok",
      contentSha256,
      originalId: existing.originalId,
      curriculumFileId: existing.curriculumFileId,
      sourceId: existing.sourceId,
      pageCount,
      extractedPageStart: existing.rangeStart,
      extractedPageEnd: existing.rangeEnd,
      pendingPageStart: pending?.start ?? null,
      pendingPageEnd: pending?.end ?? null,
      identicalReuse: true,
      incomplete: Boolean(pending) || (existing.kind === "curriculum" && !existing.originalId),
      suggestion: suggestTutorImportMetadata(file.name),
    };
  }

  if (bytes.byteLength <= TUTOR_MAX_ORIGINAL_BYTES) {
    try {
      const committed = await commitTutorPdfOriginal({
        permitted: true,
        filename: file.name,
        bytes,
        secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
        call: async (fn, args) => {
          const { data, error } = await supabase.rpc(fn, args);
          return { data, error: error ? { message: error.message } : null };
        },
      });
      if (!committed.ok) {
        console.error("[tutor-bulk-import]", JSON.stringify({
          stage: "original-extract",
          code: committed.code,
          bytes: bytes.byteLength,
          contentSha256,
          filename: file.name.slice(0, 180),
        }));
        return { status: "error", code: committed.code, contentSha256 };
      }
      const parsed = parseTutorPdfExtraction(committed.extractionText);
      const pageCount = parsed.sections.reduce((max, section) => Math.max(max, section.pageEnd ?? section.pageStart ?? 0), 0) || null;
      const suggestion = suggestTutorImportMetadata(file.name, committed.extractionText);
      await saveTutorWorkspaceFlow(curriculumCall(supabase), {
        originalId: committed.originalId,
        documentTitle: suggestion.title,
        subjectId: "",
        resourceKind: "",
        countryCode: suggestion.countryCode,
        curriculumCode: suggestion.curriculumCode,
        levelCode: suggestion.levelCode,
        languageCode: suggestion.languageCode,
        provenanceLabel: "",
        provenanceNote: "",
        sourceUri: "",
        sections: parsed.sections,
        expectedRevision: null,
      });
      return {
        status: "ok",
        contentSha256,
        originalId: committed.originalId,
        curriculumFileId: null,
        sourceId: null,
        pageCount,
        extractedPageStart: pageCount ? 1 : null,
        extractedPageEnd: pageCount,
        pendingPageStart: null,
        pendingPageEnd: null,
        identicalReuse: false,
        incomplete: false,
        suggestion,
      };
    } catch (error) {
      if (error && typeof error === "object" && "digest" in error) throw error;
      console.error("[tutor-bulk-import]", JSON.stringify({ stage: "original", message: error instanceof Error ? error.message : "failed" }));
      return { status: "error", code: "generic", contentSha256 };
    }
  }

  return { status: "error", code: "invalid", contentSha256 };
}

/** Reserves a curriculum upload for one oversized PDF in the bulk queue. */
export async function beginTutorBulkCurriculumAction(filename: string, byteSize: number, contentSha256: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[a-f0-9]{64}$/i.test(contentSha256)) return { status: "error" as const, code: "invalid" };
  if (byteSize <= TUTOR_MAX_ORIGINAL_BYTES || byteSize > TUTOR_MAX_CURRICULUM_BYTES) {
    return { status: "error" as const, code: byteSize > TUTOR_MAX_CURRICULUM_BYTES ? "curriculum_too_large" : "invalid" };
  }
  const supabase = await createSupabaseServerClient();
  const existing = await lookupBySha(supabase, contentSha256.toLowerCase());
  if (existing?.kind === "curriculum" || existing?.kind === "original") {
    return {
      status: "reuse" as const,
      contentSha256: contentSha256.toLowerCase(),
      originalId: existing.originalId,
      curriculumFileId: existing.curriculumFileId,
      sourceId: existing.sourceId,
      pageCount: existing.pageCount,
      identicalReuse: true,
    };
  }
  const begun = await beginTutorCurriculumUpload({
    permitted: true,
    filename,
    byteSize,
    store: tutorCurriculumObjectStore(),
    call: curriculumCall(supabase),
  });
  if (!begun.ok) return { status: "error" as const, code: begun.code };
  return {
    status: "ok" as const,
    fileId: begun.fileId,
    storagePath: begun.uploadPath,
    token: begun.token,
    contentSha256: contentSha256.toLowerCase(),
  };
}

export async function completeTutorBulkCurriculumAction(fileId: string, filename: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const store = tutorCurriculumObjectStore();
  const call = curriculumCall(supabase);
  try {
    const completed = await completeTutorCurriculumUpload({
      permitted: true,
      fileId,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store,
      call,
    });
    if (!completed.ok) return { status: "error" as const, code: completed.code };
    const read = await supabase.rpc("admin_read_tutor_curriculum_file", { p_file_id: completed.fileId });
    const row = read.data && typeof read.data === "object" ? (read.data as { pageCount?: unknown; contentSha256?: unknown }) : null;
    const pageCount = typeof row?.pageCount === "number" ? row.pageCount : null;
    const contentSha256 = typeof row?.contentSha256 === "string" ? row.contentSha256 : null;
    if (!pageCount || !contentSha256) return { status: "error" as const, code: "generic" };

    const firstEnd = Math.min(pageCount, TUTOR_MAX_PDF_PAGES);
    const extracted = await extractTutorCurriculumRange({
      permitted: true,
      fileId: completed.fileId,
      pageStart: 1,
      pageEnd: firstEnd,
      sha256: contentSha256,
      secret: process.env.TUTOR_PDF_EXTRACTION_SEAL?.trim() ?? "",
      store,
      call,
      pageCount,
    });
    if (!extracted.ok) {
      const pending = tutorBulkPendingRange(pageCount, 0);
      return {
        status: "ok" as const,
        contentSha256,
        originalId: null,
        curriculumFileId: completed.fileId,
        sourceId: null,
        pageCount,
        extractedPageStart: null,
        extractedPageEnd: null,
        pendingPageStart: pending?.start ?? 1,
        pendingPageEnd: pending?.end ?? Math.min(pageCount, TUTOR_MAX_PDF_PAGES),
        identicalReuse: false,
        incomplete: true,
        suggestion: suggestTutorImportMetadata(filename),
      };
    }

    const original = await supabase.rpc("admin_read_tutor_original", { p_original_id: extracted.originalId });
    const text = original.data && typeof original.data === "object" && typeof (original.data as { text?: unknown }).text === "string"
      ? (original.data as { text: string }).text
      : "";
    const suggestion = suggestTutorImportMetadata(filename, text);
    const parsed = parseTutorPdfExtraction(text);
    await saveTutorWorkspaceFlow(call, {
      originalId: extracted.originalId,
      documentTitle: suggestion.title,
      subjectId: "",
      resourceKind: "",
      countryCode: suggestion.countryCode,
      curriculumCode: suggestion.curriculumCode,
      levelCode: suggestion.levelCode,
      languageCode: suggestion.languageCode,
      provenanceLabel: "",
      provenanceNote: pageCount > firstEnd ? `Incomplete extraction: pages 1–${firstEnd} of ${pageCount}. Pending ${firstEnd + 1}–${pageCount}.` : "",
      sourceUri: "",
      sections: parsed.sections,
      expectedRevision: null,
    });
    const pending = tutorBulkPendingRange(pageCount, firstEnd);
    return {
      status: "ok" as const,
      contentSha256,
      originalId: extracted.originalId,
      curriculumFileId: completed.fileId,
      sourceId: null,
      pageCount,
      extractedPageStart: 1,
      extractedPageEnd: firstEnd,
      pendingPageStart: pending?.start ?? null,
      pendingPageEnd: pending?.end ?? null,
      identicalReuse: false,
      incomplete: Boolean(pending),
      suggestion,
    };
  } catch (error) {
    console.error("[tutor-bulk-import]", JSON.stringify({ stage: "curriculum", message: error instanceof Error ? error.message : "failed" }));
    return { status: "error" as const, code: "generic" };
  }
}

export async function abortTutorBulkCurriculumAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  const supabase = await createSupabaseServerClient();
  const aborted = await abortTutorCurriculumUpload({
    fileId,
    store: tutorCurriculumObjectStore(),
    call: curriculumCall(supabase),
  });
  return aborted.ok ? { status: "ok" as const } : { status: "error" as const, code: aborted.code };
}

/** Re-signs a still-pending private upload so the client can resume without creating a duplicate reservation. */
export async function resignTutorBulkCurriculumAction(fileId: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return { status: "error" as const, code: "invalid" as const };
  const supabase = await createSupabaseServerClient();
  const state = await supabase.rpc("admin_read_tutor_curriculum_upload_state", { p_file_id: fileId });
  if (state.error) return { status: "error" as const, code: tutorActionCode(state.error.message) };
  const status = state.data && typeof state.data === "object" ? (state.data as { status?: unknown }).status : null;
  if (status === "ready") {
    return { status: "ready" as const, fileId };
  }
  if (status !== "pending") return { status: "error" as const, code: "busy" as const };
  const store = tutorCurriculumObjectStore();
  const uploadPath = curriculumUploadPath(fileId);
  const existing = await store.get(uploadPath);
  if (existing && existing.byteLength > 0) {
    return { status: "uploaded" as const, fileId };
  }
  const signed = await store.sign(uploadPath);
  if (!signed) return { status: "error" as const, code: "unavailable" as const };
  return { status: "ok" as const, fileId, storagePath: uploadPath, token: signed.token };
}

export async function saveTutorBulkWorkspaceAction(input: {
  originalId: string;
  documentTitle: string;
  subjectId: string;
  resourceKind: TutorResourceKind | "";
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  provenanceLabel: string;
  provenanceNote: string;
  expectedRevision: string | null;
  metadataConfirmed: boolean;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!input.metadataConfirmed) return { status: "error" as const, code: "review" };
  const supabase = await createSupabaseServerClient();
  const original = await supabase.rpc("admin_read_tutor_original", { p_original_id: input.originalId });
  if (original.error) return { status: "error" as const, code: tutorActionCode(original.error.message) };
  const text = original.data && typeof original.data === "object" && typeof (original.data as { text?: unknown }).text === "string"
    ? (original.data as { text: string }).text
    : "";
  const sections = parseTutorPdfExtraction(text).sections;
  const workspace = await supabase.rpc("admin_read_tutor_workspace", { p_original_id: input.originalId });
  const loaded = workspace.data && typeof workspace.data === "object" && typeof (workspace.data as { contentSha256?: unknown }).contentSha256 === "string"
    ? (workspace.data as { contentSha256: string }).contentSha256
    : null;
  return saveTutorWorkspaceFlow(curriculumCall(supabase), {
    originalId: input.originalId,
    documentTitle: input.documentTitle,
    subjectId: input.subjectId,
    resourceKind: input.resourceKind,
    countryCode: input.countryCode,
    curriculumCode: input.curriculumCode,
    levelCode: input.levelCode,
    languageCode: input.languageCode,
    provenanceLabel: input.provenanceLabel,
    provenanceNote: input.provenanceNote,
    sourceUri: "",
    sections,
    expectedRevision: input.expectedRevision ?? loaded,
  });
}

export type TutorBulkFinalizeItemInput = {
  localId: string;
  originalId: string;
  documentTitle: string;
  subjectId: string;
  resourceKind: TutorResourceKind;
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  provenanceLabel: string;
  provenanceNote: string;
  incomplete: boolean;
  expectedRevision: string | null;
};

export type TutorBulkFinalizeItemResult =
  | {
      status: "ok";
      localId: string;
      originalId: string;
      sourceId: string;
      versionId: string;
      versionNumber: number;
      contentSha256: string;
      approved: boolean;
      rangesMerged?: number;
      alreadyLinked?: boolean;
      resumeReview?: boolean;
      metadataHint?: "apply_on_existing_source";
    }
  | {
      status: "error";
      localId: string;
      originalId: string;
      code: string;
      stage: "validate" | "promote" | "partial" | "approve" | "blocked" | "sibling";
      diagnostic?: string;
    };

type CurriculumSibling = {
  originalId: string;
  sourceId: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
};

async function readOriginalText(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  originalId: string,
) {
  const original = await supabase.rpc("admin_read_tutor_original", { p_original_id: originalId });
  if (original.error) return { status: "error" as const, code: tutorActionCode(original.error.message) };
  const text = original.data && typeof original.data === "object" && typeof (original.data as { text?: unknown }).text === "string"
    ? (original.data as { text: string }).text
    : "";
  return { status: "ok" as const, text };
}

async function curriculumFileIdForOriginal(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  originalId: string,
) {
  const { data, error } = await supabase.rpc("admin_revalidate_tutor_import_item", {
    p_original_id: originalId,
    p_curriculum_file_id: null,
    p_content_sha256: null,
  });
  if (error || !data || typeof data !== "object") return null;
  const row = data as { ok?: unknown; curriculumFileId?: unknown };
  return row.ok === true && typeof row.curriculumFileId === "string" ? row.curriculumFileId : null;
}

async function listCurriculumSiblings(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  curriculumFileId: string,
): Promise<CurriculumSibling[]> {
  const { data, error } = await supabase.rpc("admin_list_tutor_curriculum_originals", {
    p_curriculum_file_id: curriculumFileId,
  });
  if (error || !data || typeof data !== "object") return [];
  const originals = Array.isArray((data as { originals?: unknown }).originals)
    ? ((data as { originals: unknown[] }).originals)
    : [];
  return originals.flatMap((item) => {
    const entry = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!entry || typeof entry.originalId !== "string") return [];
    return [{
      originalId: entry.originalId,
      sourceId: typeof entry.sourceId === "string" ? entry.sourceId : null,
      rangeStart: typeof entry.rangeStart === "number" ? entry.rangeStart : null,
      rangeEnd: typeof entry.rangeEnd === "number" ? entry.rangeEnd : null,
    }];
  });
}

/** Unlinked ranges only. Never invent a fake unlinked preferred row after convert. */
function listUnlinkedCurriculumSiblings(siblings: CurriculumSibling[]): CurriculumSibling[] {
  return siblings
    .filter((row) => !row.sourceId)
    .sort((a, b) => {
      const start = (a.rangeStart ?? Number.MAX_SAFE_INTEGER) - (b.rangeStart ?? Number.MAX_SAFE_INTEGER);
      if (start !== 0) return start;
      return a.originalId.localeCompare(b.originalId);
    });
}

async function resolveLinkedDocumentState(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  originalId: string,
) {
  const { data, error } = await supabase.rpc("admin_revalidate_tutor_import_item", {
    p_original_id: originalId,
    p_curriculum_file_id: null,
    p_content_sha256: null,
  });
  if (error || !data || typeof data !== "object") return null;
  const row = data as {
    ok?: unknown;
    sourceId?: unknown;
    documentStatus?: unknown;
    hasDraft?: unknown;
    hasApproved?: unknown;
    pendingUnlinked?: unknown;
  };
  if (row.ok !== true || typeof row.sourceId !== "string") return null;
  const documentStatus = typeof row.documentStatus === "string" ? row.documentStatus : null;
  return {
    sourceId: row.sourceId,
    documentStatus,
    fullyApproved: documentStatus === "approved" && row.hasApproved === true && row.hasDraft !== true && row.pendingUnlinked !== true,
    pendingWork: row.hasDraft === true || row.pendingUnlinked === true || documentStatus === "mixed" || documentStatus === "draft",
  };
}

async function readLinkedSourceRevision(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  sourceId: string,
) {
  const { data, error } = await supabase.rpc("admin_list_tutor_knowledge", {
    p_country: "",
    p_curriculum: "",
    p_subject_id: null,
    p_level: "",
    p_language: "",
    p_kind: "",
    p_status: "",
    p_query: "",
    p_limit: 100,
    p_offset: 0,
    p_sort: "newest",
  });
  if (error || !data || typeof data !== "object") return null;
  const items = Array.isArray((data as { items?: unknown }).items) ? (data as { items: unknown[] }).items : [];
  const match = items.find((item) => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : null;
    return row && row.sourceId === sourceId;
  }) as Record<string, unknown> | undefined;
  if (!match) return null;
  if (typeof match.draftVersionId === "string" && typeof match.draftSha === "string" && /^[a-f0-9]{64}$/i.test(String(match.draftSha))) {
    return {
      sourceId,
      versionId: match.draftVersionId,
      versionNumber: typeof match.draftNumber === "number" ? match.draftNumber : 0,
      contentSha256: String(match.draftSha).toLowerCase(),
      approved: false,
    };
  }
  if (typeof match.approvedVersionId === "string") {
    return {
      sourceId,
      versionId: match.approvedVersionId,
      versionNumber: typeof match.approvedNumber === "number" ? match.approvedNumber : 0,
      contentSha256: typeof match.draftSha === "string" && /^[a-f0-9]{64}$/i.test(String(match.draftSha))
        ? String(match.draftSha).toLowerCase()
        : "0".repeat(64),
      approved: true,
    };
  }
  return {
    sourceId,
    versionId: sourceId,
    versionNumber: 0,
    contentSha256: "0".repeat(64),
    approved: false,
  };
}

/**
 * Save workspace metadata, convert every unlinked curriculum range onto one draft source,
 * then approve with the post-save revision hash when requested.
 * Save-only does not require the review acknowledgement. Approval does.
 * Never approves using a hash from before the metadata write. Incomplete drafts require the
 * accepted-partial flag and a page-range note before approval.
 */
export async function finalizeTutorBulkImportItemsAction(input: {
  items: TutorBulkFinalizeItemInput[];
  reviewedAcknowledgement: boolean;
  approve: boolean;
}): Promise<
  | { status: "ok"; results: TutorBulkFinalizeItemResult[] }
  | { status: "error"; code: "forbidden" | "review" | "invalid" | "empty" | "generic" }
> {
  const editGate = await requireAdminPermission("content.edit");
  if (!editGate.ok) return { status: "error", code: "forbidden" };
  if (input.approve && !input.reviewedAcknowledgement) return { status: "error", code: "review" };
  if (!Array.isArray(input.items) || input.items.length === 0) return { status: "error", code: "empty" };
  if (input.items.length > 100) return { status: "error", code: "invalid" };

  let publishOk = false;
  if (input.approve) {
    const publishGate = await requireAdminPermission("content.publish");
    if (!publishGate.ok) return { status: "error", code: "forbidden" };
    publishOk = true;
  }

  const supabase = await createSupabaseServerClient();
  const call = curriculumCall(supabase);
  const results: TutorBulkFinalizeItemResult[] = [];

  for (const item of input.items) {
    if (!/^[0-9a-f-]{36}$/i.test(item.originalId)) {
      results.push({
        status: "error",
        localId: item.localId,
        originalId: item.originalId,
        code: "invalid",
        stage: "validate",
        diagnostic: `validate:invalid:${item.localId}`,
      });
      continue;
    }

    const provenanceNote = item.incomplete
      ? (item.provenanceNote.trim() || "Incomplete extraction. Partial page scope accepted for this draft.")
      : item.provenanceNote;
    if (item.incomplete && !/partial|incomplete|pages?\s+[0-9]/i.test(provenanceNote)) {
      results.push({
        status: "error",
        localId: item.localId,
        originalId: item.originalId,
        code: "incomplete",
        stage: "blocked",
        diagnostic: `blocked:incomplete:${item.originalId}`,
      });
      continue;
    }

    const curriculumFileId = await curriculumFileIdForOriginal(supabase, item.originalId);
    const allSiblings = curriculumFileId
      ? await listCurriculumSiblings(supabase, curriculumFileId)
      : [];
    const siblings = curriculumFileId
      ? listUnlinkedCurriculumSiblings(allSiblings)
      : [];

    let versionId = "";
    let versionNumber = 0;
    let contentSha256 = "";
    let sourceId = "";
    let rangesMerged = 0;
    let failed: TutorBulkFinalizeItemResult | null = null;

    // Already linked with nothing left to convert: reconcile instead of re-promote.
    if (siblings.length === 0) {
      const linked = await resolveLinkedDocumentState(supabase, item.originalId);
      if (!linked) {
        results.push({
          status: "error",
          localId: item.localId,
          originalId: item.originalId,
          code: "linked",
          stage: "promote",
          diagnostic: `promote:linked:${item.originalId}`,
        });
        continue;
      }
      const revision = await readLinkedSourceRevision(supabase, linked.sourceId);
      if (!revision) {
        results.push({
          status: "error",
          localId: item.localId,
          originalId: item.originalId,
          code: "linked",
          stage: "promote",
          diagnostic: `promote:linked:${item.originalId}`,
        });
        continue;
      }
      // Metadata edits on an already-linked source must be applied on the sources editor.
      // Finalize must not convert again.
      results.push({
        status: "ok",
        localId: item.localId,
        originalId: item.originalId,
        sourceId: revision.sourceId,
        versionId: revision.versionId,
        versionNumber: revision.versionNumber,
        contentSha256: revision.contentSha256,
        approved: linked.fullyApproved,
        rangesMerged: 0,
        alreadyLinked: true,
        resumeReview: linked.pendingWork && !linked.fullyApproved,
        metadataHint: "apply_on_existing_source",
      });
      continue;
    }

    for (const sibling of siblings) {
      const loaded = await readOriginalText(supabase, sibling.originalId);
      if (loaded.status !== "ok") {
        failed = {
          status: "error",
          localId: item.localId,
          originalId: sibling.originalId,
          code: loaded.code,
          stage: sibling.originalId === item.originalId ? "validate" : "sibling",
          diagnostic: `${sibling.originalId === item.originalId ? "validate" : "sibling"}:${loaded.code}:${sibling.originalId}`,
        };
        break;
      }
      const sections = parseTutorPdfExtraction(loaded.text).sections;
      if (sections.length < 1) {
        failed = {
          status: "error",
          localId: item.localId,
          originalId: sibling.originalId,
          code: "invalid",
          stage: sibling.originalId === item.originalId ? "validate" : "sibling",
          diagnostic: `validate:empty-sections:${sibling.originalId}`,
        };
        break;
      }

      // Promote resolves the live workspace revision itself. Pass the latest known
      // client hash only as a hint; never require it when a workspace already exists.
      const draftInput = {
        sourceId: null,
        documentTitle: item.documentTitle,
        subjectId: item.subjectId,
        resourceKind: item.resourceKind,
        countryCode: item.countryCode,
        curriculumCode: item.curriculumCode,
        levelCode: item.levelCode,
        languageCode: item.languageCode,
        provenanceLabel: item.provenanceLabel,
        provenanceNote,
        sourceUri: "",
        sections,
        expectedRevision: sibling.originalId === item.originalId ? item.expectedRevision : null,
        acceptedPartialExtraction: item.incomplete,
      };
      const parsed = validateTutorDraft(draftInput);
      if (!parsed.ok) {
        failed = {
          status: "error",
          localId: item.localId,
          originalId: sibling.originalId,
          code: parsed.code,
          stage: "validate",
          diagnostic: `validate:${parsed.code}:${sibling.originalId}`,
        };
        break;
      }

      const promoted = await promoteTutorWorkspaceFlow(call, parsed.value, sibling.originalId);
      if (promoted.status !== "ok") {
        if (promoted.code === "linked") {
          // Sibling became linked after a lost response: keep going with remaining unlinked ranges.
          const linked = await resolveLinkedDocumentState(supabase, sibling.originalId);
          if (linked?.sourceId) {
            sourceId = linked.sourceId;
            const revision = await readLinkedSourceRevision(supabase, linked.sourceId);
            if (revision) {
              versionId = revision.versionId;
              versionNumber = revision.versionNumber;
              contentSha256 = revision.contentSha256;
            }
            continue;
          }
        }
        failed = {
          status: "error",
          localId: item.localId,
          originalId: sibling.originalId,
          code: promoted.code,
          stage: sibling.originalId === item.originalId ? "promote" : "sibling",
          diagnostic: `promote:${promoted.code}:${sibling.originalId}`,
        };
        break;
      }

      versionId = promoted.versionId;
      versionNumber = promoted.versionNumber;
      contentSha256 = promoted.contentSha256;
      sourceId = promoted.sourceId;
      rangesMerged += 1;
    }

    if (failed) {
      results.push(failed);
      continue;
    }
    if (!sourceId || !versionId || !contentSha256) {
      results.push({
        status: "error",
        localId: item.localId,
        originalId: item.originalId,
        code: "generic",
        stage: "promote",
        diagnostic: `promote:empty-result:${item.originalId}`,
      });
      continue;
    }

    if (item.incomplete) {
      // Re-read the merged draft sections so the partial stamp does not drop sibling ranges.
      const versionRead = await supabase.rpc("admin_read_tutor_knowledge_version", { p_version_id: versionId });
      const versionRow = versionRead.data && typeof versionRead.data === "object"
        ? (versionRead.data as { sections?: unknown })
        : null;
      const mergedSections = Array.isArray(versionRow?.sections)
        ? versionRow.sections.flatMap((entry, index) => {
          const section = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
          if (!section) return [];
          const body = typeof section.bodyText === "string"
            ? section.bodyText
            : typeof section.text === "string"
              ? section.text
              : "";
          if (!body.trim()) return [];
          return [{
            order: index,
            label: typeof section.sectionLabel === "string"
              ? section.sectionLabel
              : typeof section.label === "string"
                ? section.label
                : `Section ${index + 1}`,
            pageStart: typeof section.pageStart === "number" ? section.pageStart : null,
            pageEnd: typeof section.pageEnd === "number" ? section.pageEnd : null,
            text: body,
          }];
        })
        : [];
      if (mergedSections.length < 1) {
        results.push({
          status: "error",
          localId: item.localId,
          originalId: item.originalId,
          code: "generic",
          stage: "partial",
          diagnostic: `partial:empty-merged:${versionId}`,
        });
        continue;
      }
      const { data, error } = await supabase.rpc("admin_save_tutor_knowledge_draft", {
        p_source_id: sourceId,
        p_country_code: item.countryCode,
        p_curriculum_code: item.curriculumCode,
        p_subject_id: item.subjectId,
        p_level_code: item.levelCode,
        p_language_code: item.languageCode,
        p_document_title: item.documentTitle,
        p_resource_kind: item.resourceKind,
        p_provenance_label: item.provenanceLabel,
        p_provenance_note: provenanceNote,
        p_source_uri: "",
        p_sections: mergedSections,
        p_expected_revision: contentSha256,
        p_accepted_partial_extraction: true,
      });
      if (error) {
        results.push({
          status: "error",
          localId: item.localId,
          originalId: item.originalId,
          code: tutorActionCode(error.message),
          stage: "partial",
          diagnostic: `partial:${tutorActionCode(error.message)}:${item.originalId}`,
        });
        continue;
      }
      const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
      if (
        !row
        || typeof row.versionId !== "string"
        || typeof row.sourceId !== "string"
        || typeof row.versionNumber !== "number"
        || typeof row.contentSha256 !== "string"
        || !/^[a-f0-9]{64}$/.test(row.contentSha256)
      ) {
        results.push({
          status: "error",
          localId: item.localId,
          originalId: item.originalId,
          code: "generic",
          stage: "partial",
          diagnostic: `partial:generic:${item.originalId}`,
        });
        continue;
      }
      versionId = row.versionId;
      sourceId = row.sourceId;
      versionNumber = row.versionNumber;
      contentSha256 = row.contentSha256;
    }

    if (!publishOk || !input.approve) {
      results.push({
        status: "ok",
        localId: item.localId,
        originalId: item.originalId,
        sourceId,
        versionId,
        versionNumber,
        contentSha256,
        approved: false,
        rangesMerged,
      });
      continue;
    }

    const { data: approved, error: approveError } = await supabase.rpc("admin_approve_tutor_knowledge_version", {
      p_version_id: versionId,
      p_expected_revision: contentSha256,
    });
    if (approveError) {
      results.push({
        status: "error",
        localId: item.localId,
        originalId: item.originalId,
        code: tutorActionCode(approveError.message),
        stage: "approve",
        diagnostic: `approve:${tutorActionCode(approveError.message)}:${versionId}`,
      });
      continue;
    }
    const ok = approved && typeof approved === "object" ? (approved as Record<string, unknown>) : null;
    if (
      !ok
      || typeof ok.versionId !== "string"
      || typeof ok.sourceId !== "string"
      || typeof ok.versionNumber !== "number"
      || typeof ok.contentSha256 !== "string"
    ) {
      results.push({
        status: "error",
        localId: item.localId,
        originalId: item.originalId,
        code: "generic",
        stage: "approve",
        diagnostic: `approve:generic:${versionId}`,
      });
      continue;
    }
    results.push({
      status: "ok",
      localId: item.localId,
      originalId: item.originalId,
      sourceId: ok.sourceId,
      versionId: ok.versionId,
      versionNumber: ok.versionNumber,
      contentSha256: ok.contentSha256,
      approved: true,
      rangesMerged,
    });
    revalidatePath(`${adminRoutes.tutorSources}/${ok.sourceId}`);
  }

  revalidatePath(adminRoutes.tutorSources);
  revalidatePath(`${adminRoutes.tutorSources}/import`);
  return { status: "ok", results };
}

export async function lookupTutorBulkPdfAction(contentSha256: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" };
  if (!/^[a-f0-9]{64}$/i.test(contentSha256)) return { status: "error" as const, code: "invalid" };
  const supabase = await createSupabaseServerClient();
  const found = await lookupBySha(supabase, contentSha256.toLowerCase());
  if (!found || found.kind === "absent") return { status: "ok" as const, kind: "absent" as const, contentSha256: contentSha256.toLowerCase() };
  return { status: "ok" as const, ...found };
}

/** Same normalised filename with different content — not an exact duplicate. */
export async function lookupTutorBulkFilenameConflictAction(filename: string, contentSha256: string) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  if (!filename.trim() || !/^[a-f0-9]{64}$/i.test(contentSha256)) return { status: "error" as const, code: "invalid" as const };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_lookup_tutor_pdf_by_filename", {
    p_filename: filename,
    p_content_sha256: contentSha256.toLowerCase(),
  });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
  if (!data || typeof data !== "object") return { status: "ok" as const, kind: "absent" as const };
  const row = data as { kind?: unknown; matches?: unknown; normalizedFilename?: unknown };
  if (row.kind === "absent") return { status: "ok" as const, kind: "absent" as const };
  if (row.kind !== "filename_conflict" || !Array.isArray(row.matches) || row.matches.length < 1) {
    return { status: "ok" as const, kind: "absent" as const };
  }
  const first = row.matches[0] && typeof row.matches[0] === "object" ? (row.matches[0] as Record<string, unknown>) : null;
  return {
    status: "ok" as const,
    kind: "filename_conflict" as const,
    normalizedFilename: typeof row.normalizedFilename === "string" ? row.normalizedFilename : filename.toLowerCase(),
    matchCount: row.matches.length,
    existingOriginalId: typeof first?.originalId === "string" ? first.originalId : null,
    existingCurriculumFileId: typeof first?.curriculumFileId === "string" ? first.curriculumFileId : null,
    existingSourceId: typeof first?.sourceId === "string" ? first.sourceId : null,
    existingFilename: typeof first?.filename === "string" ? first.filename : null,
  };
}

/** Revalidates remembered queue IDs for the signed-in admin. Dropped or foreign rows are rejected. */
export async function revalidateTutorBulkImportItemAction(input: {
  originalId?: string | null;
  curriculumFileId?: string | null;
  contentSha256?: string | null;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  const originalId = typeof input.originalId === "string" && /^[0-9a-f-]{36}$/i.test(input.originalId) ? input.originalId : null;
  const curriculumFileId = typeof input.curriculumFileId === "string" && /^[0-9a-f-]{36}$/i.test(input.curriculumFileId)
    ? input.curriculumFileId
    : null;
  const contentSha256 = typeof input.contentSha256 === "string" && /^[a-f0-9]{64}$/i.test(input.contentSha256)
    ? input.contentSha256.toLowerCase()
    : null;
  if (!originalId && !curriculumFileId) return { status: "error" as const, code: "invalid" as const };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_revalidate_tutor_import_item", {
    p_original_id: originalId,
    p_curriculum_file_id: curriculumFileId,
    p_content_sha256: contentSha256,
  });
  if (error) return { status: "error" as const, code: tutorActionCode(error.message) };
  if (!data || typeof data !== "object") return { status: "error" as const, code: "generic" as const };
  const row = data as {
    ok?: unknown;
    code?: unknown;
    kind?: unknown;
    originalId?: unknown;
    curriculumFileId?: unknown;
    sourceId?: unknown;
    contentSha256?: unknown;
    pageCount?: unknown;
    rangeStart?: unknown;
    rangeEnd?: unknown;
    extractionNotes?: unknown;
    documentStatus?: unknown;
    hasDraft?: unknown;
    hasApproved?: unknown;
    pendingUnlinked?: unknown;
  };
  if (row.ok !== true) {
    return { status: "error" as const, code: typeof row.code === "string" ? row.code : "not_found" };
  }
  const notes = Array.isArray(row.extractionNotes)
    ? row.extractionNotes.filter((note): note is string => typeof note === "string")
    : [];
  return {
    status: "ok" as const,
    kind: row.kind === "curriculum" ? "curriculum" as const : "original" as const,
    originalId: typeof row.originalId === "string" ? row.originalId : null,
    curriculumFileId: typeof row.curriculumFileId === "string" ? row.curriculumFileId : null,
    sourceId: typeof row.sourceId === "string" ? row.sourceId : null,
    contentSha256: typeof row.contentSha256 === "string" ? row.contentSha256 : contentSha256,
    pageCount: typeof row.pageCount === "number" ? row.pageCount : null,
    rangeStart: typeof row.rangeStart === "number" ? row.rangeStart : null,
    rangeEnd: typeof row.rangeEnd === "number" ? row.rangeEnd : null,
    extractionNotes: notes,
    documentStatus: typeof row.documentStatus === "string" ? row.documentStatus : null,
    hasDraft: row.hasDraft === true,
    hasApproved: row.hasApproved === true,
    pendingUnlinked: row.pendingUnlinked === true,
  };
}
